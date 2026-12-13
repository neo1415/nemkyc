'use strict';

const { trackDocumentAiCall } = require('../../server-utils/documentAiUsage.cjs');

/**
 * Options for DocumentProcessorServiceClient.
 * - Google serves each processor from its location's host: a processor in 'eu' must be called on
 *   eu-documentai.googleapis.com (the default host only knows 'us'), see
 *   https://cloud.google.com/document-ai/docs/regions.
 * - DOCUMENT_AI_API_ENDPOINT ("host" or "host:port") overrides the host. Tests point it at the local
 *   fake (redesign/tools/fake-providers); production leaves it unset. Same gRPC transport, same
 *   credentials either way.
 */
function documentAiClientOptions(keyFilename, location, env = process.env) {
  const options = { keyFilename };
  const override = String(env.DOCUMENT_AI_API_ENDPOINT || '').trim();
  if (override) {
    const [host, port] = override.replace(/^https?:\/\//, '').split(':');
    options.apiEndpoint = host;
    if (port) options.port = Number(port);
  } else if (location && location !== 'us') {
    options.apiEndpoint = `${location}-documentai.googleapis.com`;
  }
  return options;
}

/** The processor every read goes to. Set all three in production (see the analytics report). */
function processorName(env = process.env) {
  const projectId = env.GOOGLE_CLOUD_PROJECT_ID || 'nem-salvage';
  const location = env.DOCUMENT_AI_LOCATION || 'us';
  const processorId = env.DOCUMENT_AI_PROCESSOR_ID || '5c39926b56cbb9f0';
  return `projects/${projectId}/locations/${location}/processors/${processorId}`;
}

/**
 * The Google Document AI client. Credentials come from GOOGLE_APPLICATION_CREDENTIALS (a file) or
 * GOOGLE_CREDENTIALS_JSON (inline, raw or base64); resolving them throws a clear error when
 * neither is set, before anything is sent to Google (so no usage row is written). Resolving first
 * also keeps background authentication promises from becoming unhandled rejections.
 */
function createGoogleDocumentAiClient(env = process.env) {
  const { DocumentProcessorServiceClient } = require('@google-cloud/documentai').v1;
  const { resolveGoogleCredentialsPath } = require('../../server-utils/googleCredentials.cjs');
  const location = env.DOCUMENT_AI_LOCATION || 'us';
  // A processor outside 'us' must be called on its regional host, and DOCUMENT_AI_API_ENDPOINT
  // points the same client at the local fake in tests.
  return new DocumentProcessorServiceClient(documentAiClientOptions(resolveGoogleCredentialsPath(), location, env));
}

/**
 * Per-call options for processDocument. The library's own policy retries RESOURCE_EXHAUSTED
 * (quota) as well as UNAVAILABLE, with delays of 1s, 9s, 81s, 90s... for up to 10 minutes, so on
 * a quota problem the customer's upload hung until the browser gave up and the "temporarily busy"
 * message never arrived. Here a quota error fails at once (the route answers 429), a brief outage
 * gets one more try (gax counts the first try in maxRetries), and each try is capped at DOCUMENT_AI_TIMEOUT_MS (default 60s).
 */
function documentAiCallOptions(env = process.env) {
  const timeout = Number(env.DOCUMENT_AI_TIMEOUT_MS) > 0 ? Number(env.DOCUMENT_AI_TIMEOUT_MS) : 60000;
  return {
    timeout,
    retry: {
      retryCodes: [14], // UNAVAILABLE
      backoffSettings: {
        initialRetryDelayMillis: 500,
        retryDelayMultiplier: 2,
        maxRetryDelayMillis: 2000,
        initialRpcTimeoutMillis: timeout,
        rpcTimeoutMultiplier: 1,
        maxRpcTimeoutMillis: timeout,
        maxRetries: 2, // two tries in all
      },
    },
  };
}

/**
 * The HTTP status and customer message for a failed processDocument call.
 * - 8 RESOURCE_EXHAUSTED / quota: 429 "temporarily busy".
 * - 3 INVALID_ARGUMENT: Google read the request and rejected the FILE (corrupt, unsupported). That
 *   is the customer's to fix, so a 400, not a 503 the client would retry into "inconclusive".
 * - 4 DEADLINE_EXCEEDED / 14 UNAVAILABLE (also what the retry policy reports once its retries run
 *   out): Google is down or slow. 503 "temporarily unavailable"; these used to fall through to
 *   500 "upload a clear PDF", telling the customer their good document was the problem.
 * - 5/7/16/401/403/404 or credential wording: our configuration. 503 "temporarily unavailable".
 */
function classifyDocumentAiError(error) {
  const errorCode = error.code || error.status || 'DOCUMENT_PROCESSING_ERROR';
  const text = error.message || '';
  const isCapacityError = errorCode === 8 || errorCode === 429 || /quota|resource_exhausted|rate limit/i.test(text);
  const isBadDocument = errorCode === 3 ||
    /invalid.*argument|unsupported.*(format|mime)|corrupt|cannot.*parse|page.*limit|too.*large/i.test(text);
  const isOutage = !isBadDocument && [4, 14].includes(errorCode);
  const isConfigurationError = !isBadDocument && ([5, 7, 16, 401, 403, 404].includes(errorCode) ||
    /credential|permission|processor.*not found|unauthenticated/i.test(text));
  if (isCapacityError) {
    return { errorCode, statusCode: 429, customerMessage: 'Document verification is temporarily busy. Please wait a few minutes and try again.' };
  }
  if (isBadDocument) {
    return { errorCode, statusCode: 400, customerMessage: 'We could not read this document. Please upload a clear PDF, JPG, or PNG and try again.' };
  }
  if (isOutage || isConfigurationError) {
    return { errorCode, statusCode: 503, customerMessage: 'Document verification is temporarily unavailable. Please try again later or contact support.' };
  }
  return { errorCode, statusCode: 500, customerMessage: 'We could not read this document. Please upload a clear PDF, JPG, or PNG and try again.' };
}

/**
 * The name after a label such as "Surname:". OCR often puts the value on the next line, so a line
 * break is allowed, but when the field is empty the next word is the following LABEL ("Middle Name:
 * \n Date of Birth" read "Date" as the middle name). Label words are therefore never a name.
 */
const LABEL_WORDS = /^(surname|first|middle|last|given|other|names?|date|dob|birth|gender|sex|nin|national|nationality|issue|issued|expiry|address|height|signature|tracking)$/i;
function labelledName(text, pattern) {
  const match = text.match(pattern);
  if (!match || LABEL_WORDS.test(match[1])) return null;
  return match;
}

/**
 * Extract individual document data from Document AI result
 * Optimized for Nigerian NIN documents with labeled fields
 */
function extractIndividualData(document) {
  const text = document.text || '';
  const entities = document.entities || [];
  
  console.log('Document AI individual extraction:', { textLength: text.length, entityCount: entities.length });
  
  const data = {
    fullName: '',
    firstName: '',
    middleName: '',
    lastName: '',
    dateOfBirth: '',
    nin: '',
    gender: '',
    documentType: '',
    documentNumber: ''
  };

  // Extract from entities (if processor is trained)
  entities.forEach(entity => {
    const type = entity.type || '';
    const value = entity.mentionText || '';
    
    if (type.toLowerCase().includes('name') || type.toLowerCase().includes('person')) {
      data.fullName = value;
    } else if (type.toLowerCase().includes('date') || type.toLowerCase().includes('birth')) {
      data.dateOfBirth = value;
    } else if (type.toLowerCase().includes('nin') || type.toLowerCase().includes('national')) {
      data.nin = value;
    } else if (type.toLowerCase().includes('gender') || type.toLowerCase().includes('sex')) {
      data.gender = value;
    }
  });

  // Fallback: Extract from raw text using patterns optimized for Nigerian NIN documents
  
  // Extract NIN (11 digits) - prioritize this as it's most reliable
  if (!data.nin) {
    const ninMatch = text.match(/\b(\d{11})\b/);
    if (ninMatch) {
      data.nin = ninMatch[1];
      console.log('Document AI extracted an NIN field');
    }
  }

  // Extract Surname (Last Name) - Nigerian NIN format has labeled field
  const surnameMatch = labelledName(text, /Surname[:\s]+([A-Z]+)/i);
  if (surnameMatch) {
    data.lastName = surnameMatch[1].trim();
  }

  // Extract First Name - Nigerian NIN format has labeled field
  const firstNameMatch = labelledName(text, /First\s+Name[:\s]+([A-Z]+)/i);
  if (firstNameMatch) {
    data.firstName = firstNameMatch[1].trim();
  }

  // Extract Middle Name - Nigerian NIN format has labeled field
  const middleNameMatch = labelledName(text, /Middle\s+Name[:\s]+([A-Z]+)/i);
  if (middleNameMatch) {
    data.middleName = middleNameMatch[1].trim();
  }

  // Build full name from parts
  if (data.lastName || data.firstName || data.middleName) {
    data.fullName = [data.lastName, data.firstName, data.middleName].filter(n => n).join(' ');
  }

  // Fallback: If no labeled fields found, try to extract full name as before
  if (!data.fullName) {
    const nameMatch = text.match(/\b([A-Z]{2,}(?:\s+[A-Z]{2,}){1,3})\b/);
    if (nameMatch) {
      const fullName = nameMatch[1].trim();
      data.fullName = fullName;
      
      // Parse into first and last name (Nigerian format: SURNAME FIRSTNAME MIDDLENAME)
      const nameParts = fullName.split(/\s+/).filter(part => part.length > 0);
      
      if (nameParts.length >= 3) {
        data.lastName = nameParts[0];
        data.firstName = nameParts[1];
        data.middleName = nameParts[2];
      } else if (nameParts.length === 2) {
        data.lastName = nameParts[0];
        data.firstName = nameParts[1];
      } else if (nameParts.length === 1) {
        data.lastName = nameParts[0];
      }
    }
  }

  // Extract date of birth
  if (!data.dateOfBirth) {
    // Pattern 1: DD/MM/YYYY or DD-MM-YYYY
    let dobMatch = text.match(/(?:Date\s+of\s+Birth|DOB|Birth\s+Date)[:\s]*(\d{1,2}[-\/]\d{1,2}[-\/]\d{2,4})/i);
    
    // Pattern 2: Just find any date pattern
    if (!dobMatch) {
      dobMatch = text.match(/\b(\d{1,2}[-\/]\d{1,2}[-\/]\d{4})\b/);
    }
    
    if (dobMatch) {
      data.dateOfBirth = dobMatch[1];
    }
  }

  // Extract gender
  if (!data.gender) {
    // Look for gender/sex field
    const genderMatch = text.match(/(?:Gender|Sex)[:\s]*(Male|Female|M|F)\b/i);
    if (genderMatch) {
      let gender = genderMatch[1].toUpperCase();
      // Normalize to full words
      if (gender === 'M') gender = 'MALE';
      if (gender === 'F') gender = 'FEMALE';
      data.gender = gender;
    }
  }

  // Detect document type from text
  if (text.toLowerCase().includes('national identification') || 
      text.toLowerCase().includes('national identity') ||
      text.toLowerCase().includes('nimc')) {
    data.documentType = 'NIN';
  } else if (text.toLowerCase().includes('driver')) {
    data.documentType = 'Drivers License';
  } else if (text.toLowerCase().includes('passport')) {
    data.documentType = 'Passport';
  }

  // No values logged: names, date of birth and NIN are personal data.
  console.log('📄 [EXTRACT] Individual fields found:', Object.keys(data).filter((k) => data[k]).join(', '));

  return data;
}

/**
 * Extract CAC document data from Document AI result
 * Optimized for Nigerian CAC certificates with labeled fields
 */
function extractCACData(document) {
  const text = document.text || '';
  const entities = document.entities || [];
  const {
    extractCACCompanyName,
    extractCACRegistrationNumber,
    extractCACRegistrationDate
  } = require('../../server-utils/cacDocumentExtractor.cjs');
  
  
  const data = {
    companyName: '',
    rcNumber: '',
    registrationDate: '',
    address: '',
    companyType: '',
    companyStatus: ''
  };

  // Extract from entities
  entities.forEach(entity => {
    const type = entity.type || '';
    const value = entity.mentionText || '';
    
    if (type.toLowerCase().includes('company') || type.toLowerCase().includes('organization')) {
      data.companyName = value;
    } else if (type.toLowerCase().includes('rc') || type.toLowerCase().includes('registration')) {
      data.rcNumber = value;
    } else if (type.toLowerCase().includes('date')) {
      data.registrationDate = value;
    } else if (type.toLowerCase().includes('address')) {
      data.address = value;
    }
  });

  // Fallback: Extract from raw text with labeled fields
  
  // Extract Company Name
  if (!data.companyName) {
    data.companyName = extractCACCompanyName(text);

    if (data.companyName) {
      console.log('ðŸ“„ [EXTRACT CAC] Found company name:', data.companyName);
    }

    // Pattern 1: After "This is to certify that" phrase (Nigerian CAC format)
    let nameMatch = data.companyName ? null : text.match(/This\s+is\s+to\s+certify\s+that\s*\n\s*([A-Z][A-Z\s&.,'()-]+(?:LIMITED|LTD|PLC|INC|COMPANY))/i);
    
    if (!data.companyName && !nameMatch) {
      // Pattern 2: Labeled field "Company Name:" or similar
      nameMatch = text.match(/(?:Company\s+Name|Name\s+of\s+Company|Business\s+Name)[:\s]+([A-Z][^\n]+)/i);
    }
    
    if (!data.companyName && !nameMatch) {
      // Pattern 3: Find company name near the top (usually first capitalized line with LIMITED/PLC/LTD)
      nameMatch = text.match(/^([A-Z][A-Z\s&.,'()-]+(?:LIMITED|LTD|PLC|INC|COMPANY))/im);
    }
    
    if (!data.companyName && nameMatch) {
      data.companyName = nameMatch[1].trim();
      console.log('📄 [EXTRACT CAC] Found company name:', data.companyName);
    }
  }

  // Extract RC Number
  if (!data.rcNumber) {
    data.rcNumber = extractCACRegistrationNumber(text);
    if (data.rcNumber) {
      console.log('ðŸ“„ [EXTRACT CAC] Found RC number:', data.rcNumber);
    }

    // RC number format: RC followed by digits, or just digits
    let rcMatch = data.rcNumber ? null : text.match(/RC[:\s-]*(\d+)/i);
    if (!data.rcNumber && rcMatch) {
      data.rcNumber = 'RC' + rcMatch[1];
      console.log('📄 [EXTRACT CAC] Found RC number:', data.rcNumber);
    } else if (!data.rcNumber) {
      // Try to find standalone number that might be RC number (6-7 digits)
      rcMatch = text.match(/\b(\d{6,7})\b/);
      if (rcMatch) {
        data.rcNumber = 'RC' + rcMatch[1];
        console.log('📄 [EXTRACT CAC] Found RC number (inferred):', data.rcNumber);
      }
    }
  }

  // Extract Registration/Incorporation Date
  if (!data.registrationDate) {
    data.registrationDate = extractCACRegistrationDate(text);
    if (data.registrationDate) {
      console.log('ðŸ“„ [EXTRACT CAC] Found registration date:', data.registrationDate);
    }

    // Pattern 1: "originally registered on the 1st day of April 1970" (Nigerian CAC format)
    let dateMatch = data.registrationDate ? null : text.match(/originally\s+registered\s+on\s+the\s+(\d{1,2})(?:st|nd|rd|th)?\s+day\s+of\s+(\w+)\s+(\d{4})/i);
    
    if (!data.registrationDate && dateMatch) {
      // Convert "1st day of April 1970" to "01/04/1970" format
      const day = dateMatch[1].padStart(2, '0');
      const monthName = dateMatch[2];
      const year = dateMatch[3];
      
      const monthMap = {
        'january': '01', 'february': '02', 'march': '03', 'april': '04',
        'may': '05', 'june': '06', 'july': '07', 'august': '08',
        'september': '09', 'october': '10', 'november': '11', 'december': '12'
      };
      
      const month = monthMap[monthName.toLowerCase()] || '01';
      data.registrationDate = `${day}/${month}/${year}`;
      console.log('📄 [EXTRACT CAC] Found registration date (Nigerian format):', data.registrationDate);
    } else if (!data.registrationDate) {
      // Pattern 2: Labeled field "Date of Incorporation:" or similar
      dateMatch = text.match(/(?:Registration\s+Date|Date\s+of\s+Registration|Incorporation\s+Date|Date\s+of\s+Incorporation)[:\s]+(\d{1,2}[-\/]\d{1,2}[-\/]\d{2,4})/i);
      
      if (!dateMatch) {
        // Pattern 3: ISO format date (YYYY-MM-DD)
        dateMatch = text.match(/\b(\d{4}[-\/]\d{1,2}[-\/]\d{1,2})\b/);
      }
      
      if (!dateMatch) {
        // Pattern 4: Any date pattern (DD/MM/YYYY or DD-MM-YYYY)
        dateMatch = text.match(/\b(\d{1,2}[-\/]\d{1,2}[-\/]\d{4})\b/);
      }
      
      if (dateMatch) {
        data.registrationDate = dateMatch[1];
        console.log('📄 [EXTRACT CAC] Found registration date:', data.registrationDate);
      }
    }
  }

  // Extract Address
  if (!data.address) {
    const addressMatch = text.match(/(?:Address|Registered\s+Office|Office\s+Address)[:\s]+([^\n]+)/i);
    if (addressMatch) {
      data.address = addressMatch[1].trim();
      console.log('📄 [EXTRACT CAC] Found address:', data.address);
    }
  }

  // Extract company type
  if (text.toLowerCase().includes('public company') || text.toLowerCase().includes('plc')) {
    data.companyType = 'Public Limited Company';
  } else if (text.toLowerCase().includes('limited')) {
    data.companyType = 'Limited Liability Company';
  }

  // Extract status
  if (text.toLowerCase().includes('active')) {
    data.companyStatus = 'Active';
  } else if (text.toLowerCase().includes('inactive')) {
    data.companyStatus = 'Inactive';
  }

  console.log('📄 [EXTRACT CAC] Final extracted data:', {
    companyName: data.companyName,
    rcNumber: data.rcNumber,
    registrationDate: data.registrationDate,
    address: data.address ? data.address.substring(0, 50) + '...' : 'not found'
  });

  return data;
}

/**
 * Calculate confidence score from Document AI result
 */
function calculateConfidence(document) {
  if (!document.entities || document.entities.length === 0) {
    // If no entities, base confidence on text length
    const textLength = (document.text || '').length;
    if (textLength > 500) return 75;
    if (textLength > 200) return 60;
    return 50;
  }

  // Calculate average confidence from entities
  const confidences = document.entities
    .map(entity => entity.confidence || 0.5)
    .filter(conf => conf > 0);

  if (confidences.length === 0) return 50;

  const avgConfidence = confidences.reduce((sum, conf) => sum + conf, 0) / confidences.length;
  return Math.round(avgConfidence * 100);
}

module.exports = function register(app, ctx) {
  const {
    guestProtection,
    optionalAuth,
  } = ctx;
  // Tests pass a stand-in client; production builds the Google one per request.
  const createClient = ctx.createDocumentAiClient || createGoogleDocumentAiClient;

// The Gemini proxy that used to live here was removed: verification runs on Document AI only.

// ============= DOCUMENT AI API ENDPOINT =============
// Paid Google call: per-IP (guests) or per-user limits, plus the optional human check.
app.post('/api/document-ai/process',
  optionalAuth,
  guestProtection.requireHumanCheck,
  guestProtection.documentReadLimiter,
  guestProtection.documentDailyCap,
  async (req, res) => {
  console.log('📄 [DOCUMENT AI] Endpoint hit! Method:', req.method, 'Path:', req.path);
  console.log('📄 [DOCUMENT AI] Body keys:', Object.keys(req.body || {}));
  
  res.setHeader('Content-Type', 'application/json');
  
  try {
    const { document, documentType } = req.body;
    
    if (!document || !document.content || !document.mimeType) {
      console.error('❌ Invalid request: document missing or incomplete');
      return res.status(400).json({
        success: false,
        error: 'Invalid request',
        message: 'The request must include document.content and document.mimeType.'
      });
    }

    if (!documentType || !['individual', 'cac', 'naicom'].includes(documentType)) {
      console.error('❌ Invalid request: documentType must be "individual" or "cac"');
      return res.status(400).json({
        success: false,
        error: 'Invalid request',
        message: 'documentType must be "individual", "cac", or "naicom".'
      });
    }

    const client = createClient();
    const name = processorName();

    console.log('📄 Processing document with Document AI:', {
      processor: name,
      documentType,
      mimeType: document.mimeType,
      contentLength: document.content.length
    });

    // Process document. The call is paid, so every one that reaches Google is recorded (AN-30):
    // one row per processDocument call, credited like identity lookups (usageAttribution.cjs).
    const record = (pages, success, errorCode = null) => trackDocumentAiCall(ctx.db, {
      documentType,
      mimeType: document.mimeType,
      pages,
      success,
      errorCode,
      userId: req.user?.uid,
      userEmail: req.user?.email,
      userName: req.user?.name,
      guestSessionId: guestProtection.guestSessionIdOf ? guestProtection.guestSessionIdOf(req) : null,
    });
    let result;
    try {
      [result] = await client.processDocument({
        name,
        rawDocument: {
          content: Buffer.from(document.content, 'base64'),
          mimeType: document.mimeType,
        },
      }, documentAiCallOptions());
    } catch (processError) {
      await record(0, false, String(processError.code || processError.status || 'PROCESS_ERROR'));
      throw processError;
    }

    const { document: processedDoc } = result;
    await record(processedDoc?.pages?.length, Boolean(processedDoc && processedDoc.text));

    if (!processedDoc || !processedDoc.text) {
      console.error('❌ Document AI returned no text');
      return res.status(500).json({
        success: false,
        error: 'No text extracted',
        message: 'Document AI could not extract text from the document.',
        confidence: 0
      });
    }

    // The text itself is personal data (names, NIN, date of birth): log its size only.
    console.log('📄 Document AI extracted text:', processedDoc.text.length, 'characters,', processedDoc.pages?.length || 0, 'page(s)');

    // Extract structured data based on document type
    let extractedData = {};
    let confidence = 0;

    if (documentType === 'individual') {
      // Extract individual document data (NIN, ID card, etc.)
      extractedData = extractIndividualData(processedDoc);
      confidence = calculateConfidence(processedDoc);
    } else if (documentType === 'cac') {
      // Extract CAC document data
      extractedData = extractCACData(processedDoc);
      confidence = calculateConfidence(processedDoc);
    } else if (documentType === 'naicom') {
      const { extractNAICOMCompanyName } = require('../../server-utils/naicomDocumentExtractor.cjs');
      extractedData = { companyName: extractNAICOMCompanyName(processedDoc.text) };
      confidence = extractedData.companyName ? calculateConfidence(processedDoc) : 0;
    }

    console.log('✅ Document AI processing successful:', {
      documentType,
      confidence,
      extractedFields: Object.keys(extractedData)
    });

    res.json({
      success: true,
      extractedData,
      confidence,
      error: undefined
    });

  } catch (error) {
    const { errorCode, statusCode, customerMessage } = classifyDocumentAiError(error);

    console.error('Document AI endpoint error:', { code: errorCode, message: error.message });
    res.status(statusCode).json({
      success: false,
      error: 'Document processing failed',
      message: customerMessage,
      code: String(errorCode),
      confidence: 0
    });
  }
});

// ============= END DOCUMENT AI API ENDPOINT =============
};

Object.assign(module.exports, { processorName, documentAiClientOptions, documentAiCallOptions, classifyDocumentAiError, extractIndividualData, extractCACData, calculateConfidence });
