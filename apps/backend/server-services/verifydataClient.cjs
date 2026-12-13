/**
 * VerifyData CAC Verification API Client
 * 
 * This module provides a secure, production-ready client for the VerifyData CAC verification API.
 * Mirrors the structure of dataproClient.cjs for consistency and maintainability.
 * 
 * Features:
 * - Retry logic with exponential backoff (max 3 retries)
 * - 30-second timeout per request
 * - Comprehensive error handling for all response codes
 * - Structured logging with masked RC number data
 * - Response parsing and validation
 * - Rate limiting (max 50 requests per minute)
 * 
 * Security:
 * - SECRET_KEY stored in environment variables
 * - RC number masked in logs (only first 4 chars shown)
 * - No sensitive data in error messages
 */

const https = require('https');
const { URL } = require('url');

// Import rate limiter
const { applyVerifydataRateLimit } = require('../server-utils/rateLimiter.cjs');
const { safeJSONParse } = require('../server-utils/jsonParser.cjs');
const { identityTariff } = require('../server-utils/costCalculator.cjs');

// Note: API usage tracking is done in server.js to access Firestore db instance

// Configuration
const VERIFYDATA_API_URL = process.env.VERIFYDATA_API_URL || 'https://vd.villextra.com';
const VERIFYDATA_SECRET_KEY = process.env.VERIFYDATA_SECRET_KEY;
// Same knobs as dataproClient: production uses the defaults, the live-path test shortens them.
const positiveInt = (value, fallback) => (Number.parseInt(value, 10) > 0 ? Number.parseInt(value, 10) : fallback);
const REQUEST_TIMEOUT = positiveInt(process.env.IDENTITY_PROVIDER_TIMEOUT_MS, 30000); // 30 seconds
const MAX_RETRIES = 3;
const RETRY_DELAY_BASE = positiveInt(process.env.IDENTITY_PROVIDER_RETRY_DELAY_MS, 1000); // 1 second base delay

/**
 * Mask RC number for logging (show only first 4 chars)
 * @param {string} rcNumber - The RC number to mask
 * @returns {string} Masked RC number (e.g., "RC12*******")
 */
function maskRCNumber(rcNumber) {
  if (!rcNumber || rcNumber.length < 4) return '****';
  return rcNumber.substring(0, 4) + '*'.repeat(Math.max(0, rcNumber.length - 4));
}

/**
 * Sleep for specified milliseconds
 * @param {number} ms - Milliseconds to sleep
 * @returns {Promise<void>}
 */
function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * Make HTTPS POST request with timeout
 * @param {string} url - Full URL to request
 * @param {object} body - Request body
 * @param {object} headers - Request headers
 * @param {number} timeout - Timeout in milliseconds
 * @returns {Promise<{statusCode: number, data: string}>}
 */
function httpsPost(url, body, headers, timeout) {
  return new Promise((resolve, reject) => {
    const urlObj = new URL(url);
    const postData = JSON.stringify(body);
    
    const options = {
      hostname: urlObj.hostname,
      port: urlObj.port || 443,
      path: urlObj.pathname + urlObj.search,
      method: 'POST',
      headers: {
        ...headers,
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(postData)
      },
      timeout: timeout
    };

    const req = https.request(options, (res) => {
      let data = '';

      res.on('data', (chunk) => {
        data += chunk;
      });

      res.on('end', () => {
        resolve({
          statusCode: res.statusCode,
          data: data
        });
      });
    });

    req.on('error', (error) => {
      reject(error);
    });

    req.on('timeout', () => {
      req.destroy();
      reject(new Error('Request timeout'));
    });

    req.write(postData);
    req.end();
  });
}

/** Turns "null"/"" into null. */
function cleanValue(val) {
  if (val === null || val === undefined || val === 'null' || val === '') return null;
  return val;
}

const failure = (errorCode, error, details = {}) => ({ success: false, cost: 0, error, errorCode, details });

/**
 * VerifyData's account codes (vendor sample: HTTP 400 with statusCode FF/IB/BR/EE). They are
 * checked whatever the HTTP status, so an account problem is never reported as "not found".
 */
const ACCOUNT_CODES = {
  FF: ['CREDENTIALS_REJECTED', 'VerifyData rejected our credentials (check VERIFYDATA_SECRET_KEY).'],
  IB: ['INSUFFICIENT_BALANCE', 'VerifyData account has insufficient balance.'],
  BR: ['CONTACT_ADMINISTRATOR', 'VerifyData asks us to contact their administrator.'],
  EE: ['NO_ACTIVE_SERVICE', 'VerifyData account has no active CAC service.'],
};

/**
 * What one VerifyData HTTP answer means. Pure, so every branch is unit-tested against the fake
 * provider's real-format bodies.
 * @returns {{ result: object, retryable: boolean }}
 */
function interpretVerifydataResponse(statusCode, data, { rcNumber = '****', attempt = 1 } = {}) {
  const done = (result, retryable = false) => ({ result, retryable });
  const parseResult = safeJSONParse(data, { source: 'VerifydataClient', rcNumber, statusCode, responseLength: data ? data.length : 0 });
  const parsedData = parseResult.success && parseResult.data && typeof parseResult.data === 'object' ? parseResult.data : null;
  const accountCode = parsedData ? String(parsedData.statusCode ?? '').toUpperCase() : '';

  if (ACCOUNT_CODES[accountCode]) {
    const [errorCode, error] = ACCOUNT_CODES[accountCode];
    return done(failure(errorCode, error, { statusCode, responseStatusCode: accountCode }));
  }
  if (statusCode === 401 || statusCode === 403) {
    return done(failure('CREDENTIALS_REJECTED', 'VerifyData rejected our credentials (check VERIFYDATA_SECRET_KEY).', { statusCode }));
  }
  if (statusCode === 429) {
    return done(failure('PROVIDER_RATE_LIMITED', 'VerifyData is limiting our requests. Please try again later.', { statusCode }), true);
  }
  if (statusCode >= 500 && statusCode <= 599) {
    return done(failure('SERVER_ERROR', 'Network error. Please try again later.', { statusCode, attempt }), true);
  }
  if (statusCode === 400) {
    return done(failure('BAD_REQUEST', 'Invalid RC number format. Please check and try again.', { statusCode, responseStatusCode: accountCode || undefined }));
  }
  if (statusCode !== 200) {
    return done(failure('UNEXPECTED_STATUS', 'Unexpected error from verification service', { statusCode }));
  }

  if (!parseResult.success) {
    console.error(`[VerifydataClient] ${parseResult.error}`);
    if (parseResult.errorCode === 'EMPTY_RESPONSE') {
      // Empty response usually means RC not found
      return done(failure('CAC_NOT_FOUND', 'RC number not found in CAC database. Please verify the RC number and try again.', parseResult.details));
    }
    return done(failure(parseResult.errorCode || 'PARSE_ERROR', 'Invalid response from verification service', parseResult.details));
  }
  if (!parsedData) {
    return done(failure('INVALID_RESPONSE', 'Invalid response structure from verification service'));
  }

  if (parsedData.success === true && parsedData.data && typeof parsedData.data === 'object') {
    const record = parsedData.data;
    return done({
      success: true,
      cost: identityTariff('CAC'), // price from costCalculator (the one place prices live)
      data: {
        name: cleanValue(record.name),
        registrationNumber: cleanValue(record.registrationNumber),
        companyStatus: cleanValue(record.companyStatus),
        registrationDate: cleanValue(record.registrationDate),
        typeOfEntity: cleanValue(record.typeOfEntity)
      },
      responseInfo: {
        statusCode: parsedData.statusCode,
        message: parsedData.message
      }
    });
  }

  // Success is false or data is missing
  return done(failure('CAC_NOT_FOUND', parsedData.message || 'RC number not found in CAC database', {
    statusCode: parsedData.statusCode,
    message: parsedData.message
  }));
}

/**
 * Verify CAC using VerifyData API
 * 
 * @param {string} rcNumber - The RC number to verify
 * @returns {Promise<object>} Verification result
 * 
 * Success response:
 * {
 *   success: true,
 *   data: {
 *     name: string,
 *     registrationNumber: string,
 *     companyStatus: string,
 *     registrationDate: string,
 *     typeOfEntity: string
 *   },
 *   responseInfo: {
 *     statusCode: number,
 *     message: string
 *   }
 * }
 * 
 * Error response:
 * {
 *   success: false,
 *   error: string,
 *   errorCode: string,
 *   details: object
 * }
 */
async function verifyCAC(rcNumber) {
  // Count the HTTP requests actually sent, so usage tracking can tell a lookup that reached the
  // provider from one refused here (bad input, not configured, our own rate limit).
  const meter = { httpCalls: 0 };
  const result = await runVerifyCAC(rcNumber, meter);
  return { ...result, httpCalls: meter.httpCalls, reachedProvider: meter.httpCalls > 0 };
}

async function runVerifyCAC(rcNumber, meter) {
  // Validate input
  if (!rcNumber) {
    console.error('[VerifydataClient] RC number is required');
    return {
      success: false,
      cost: 0, // Failed verifications cost ₦0
      error: 'RC number is required',
      errorCode: 'INVALID_INPUT',
      details: {}
    };
  }

  // Check if SECRET_KEY is configured
  if (!VERIFYDATA_SECRET_KEY) {
    console.error('[VerifydataClient] VERIFYDATA_SECRET_KEY not configured');
    return {
      success: false,
      cost: 0, // Failed verifications cost ₦0
      error: 'VerifyData API not configured. Please contact support.',
      errorCode: 'NOT_CONFIGURED',
      details: {}
    };
  }

  // Construct request URL and body
  const url = `${VERIFYDATA_API_URL}/api/ValidateRcNumber/Initiate`;
  const requestBody = {
    rcNumber: rcNumber,
    secretKey: VERIFYDATA_SECRET_KEY
  };

  console.log(`[VerifydataClient] Verifying RC number: ${maskRCNumber(rcNumber)}`);

  // Apply rate limiting
  try {
    await applyVerifydataRateLimit();
  } catch (rateLimitError) {
    console.error(`[VerifydataClient] Rate limit exceeded: ${rateLimitError.message}`);
    return {
      success: false,
      cost: 0, // Failed verifications cost ₦0
      error: 'Too many verification requests. Please try again later.',
      errorCode: 'RATE_LIMIT_EXCEEDED',
      details: { message: rateLimitError.message }
    };
  }

  // Retry logic with exponential backoff
  let lastError = null;
  
  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    let response;
    try {
      console.log(`[VerifydataClient] Attempt ${attempt}/${MAX_RETRIES} for RC: ${maskRCNumber(rcNumber)}`);
      meter.httpCalls++;
      response = await httpsPost(url, requestBody, {}, REQUEST_TIMEOUT);
    } catch (error) {
      console.error(`[VerifydataClient] Request error on attempt ${attempt}: ${error.message}`);
      lastError = {
        success: false,
        cost: 0, // Failed verifications cost ₦0
        error: 'Network error. Please try again later.',
        errorCode: 'NETWORK_ERROR',
        details: { 
          message: error.message,
          attempt,
          isTimeout: error.message.includes('timeout')
        }
      };
      if (attempt < MAX_RETRIES) {
        const delay = RETRY_DELAY_BASE * Math.pow(2, attempt - 1);
        console.log(`[VerifydataClient] Retrying after ${delay}ms...`);
        await sleep(delay);
      }
      continue;
    }

    const { statusCode, data } = response;
    // Status and size only: the body holds the company record (audit S-10, no registry data in logs).
    console.log(`[VerifydataClient] Response status: ${statusCode} (${data ? data.length : 0} bytes) for RC: ${maskRCNumber(rcNumber)}`);
    const result = interpretVerifydataResponse(statusCode, data, { rcNumber: maskRCNumber(rcNumber), attempt });

    if (result.retryable && attempt < MAX_RETRIES) {
      lastError = result.result;
      const delay = RETRY_DELAY_BASE * Math.pow(2, attempt - 1);
      console.log(`[VerifydataClient] ${result.result.errorCode} - retrying after ${delay}ms...`);
      await sleep(delay);
      continue;
    }
    if (result.result.success) {
      console.log(`[VerifydataClient] Verification successful for RC: ${maskRCNumber(rcNumber)}`);
    } else {
      console.warn(`[VerifydataClient] Verification failed: ${result.result.errorCode} for RC: ${maskRCNumber(rcNumber)}`);
    }
    return result.result;
  }

  // All retries exhausted
  console.error(`[VerifydataClient] All ${MAX_RETRIES} attempts failed for RC: ${maskRCNumber(rcNumber)}`);
  return lastError || {
    success: false,
    cost: 0, // Failed verifications cost ₦0
    error: 'Network error. Please try again later.',
    errorCode: 'MAX_RETRIES_EXCEEDED',
    details: { maxRetries: MAX_RETRIES }
  };
}

/**
 * Normalize company name for comparison
 * - Convert to lowercase
 * - Trim whitespace
 * - Remove extra spaces
 * - Handle Ltd/Limited/PLC variations
 * @param {string} name - Company name to normalize
 * @returns {string} Normalized company name
 */
function normalizeCompanyName(name) {
  if (!name) return '';
  
  let normalized = name.toString().toLowerCase().trim().replace(/\s+/g, ' ');
  
  // Normalize common company suffixes
  normalized = normalized
    // Multi-word forms first: replacing "limited" first turned "public limited company" into
    // "public ltd company", so it never matched "PLC".
    .replace(/\bpublic limited company\b/g, 'plc')
    .replace(/\bprivate limited company\b/g, 'ltd')
    .replace(/\blimited liability company\b/g, 'llc')
    .replace(/\blimited\b/g, 'ltd')
    .replace(/\bincorporated\b/g, 'inc');
  
  // Remove trailing punctuation
  normalized = normalized.replace(/[.,;]+$/, '');
  
  return normalized;
}

/**
 * Normalize RC number for comparison
 * - Remove RC prefix (case-insensitive)
 * - Remove spaces, dashes, slashes
 * - Convert to uppercase
 * @param {string} rcNumber - RC number to normalize
 * @returns {string} Normalized RC number
 */
function normalizeRCNumber(rcNumber) {
  if (!rcNumber) return '';
  
  let normalized = rcNumber.toString().trim().toUpperCase();
  
  // Remove RC prefix (with or without space/dash)
  normalized = normalized.replace(/^RC[\s\-\/]*/i, '');
  
  // Remove all non-alphanumeric characters
  normalized = normalized.replace(/[^A-Z0-9]/g, '');
  
  return normalized;
}

/**
 * Parse date from various formats to a comparable format
 * Supports: DD/MM/YYYY, DD-MM-YYYY, DD-MMM-YYYY, YYYY-MM-DD
 * Reused from dataproClient for consistency
 * @param {string} dateStr - Date string to parse
 * @returns {string|null} Normalized date in YYYY-MM-DD format or null if invalid
 */
function parseDate(dateStr) {
  if (!dateStr) return null;
  
  const str = dateStr.toString().trim();
  
  // Try DD/MM/YYYY format (e.g., "04/01/1980")
  const ddmmyyyyMatch = str.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (ddmmyyyyMatch) {
    const [, day, month, year] = ddmmyyyyMatch;
    return `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
  }
  
  // Try DD-MM-YYYY format (e.g., "14-12-1998")
  const ddmmyyyyDashMatch = str.match(/^(\d{1,2})-(\d{1,2})-(\d{4})$/);
  if (ddmmyyyyDashMatch) {
    const [, day, month, year] = ddmmyyyyDashMatch;
    return `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
  }
  
  // Try DD-MMM-YYYY format (e.g., "12-May-1969")
  const ddmmmyyyyMatch = str.match(/^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/);
  if (ddmmmyyyyMatch) {
    const [, day, monthName, year] = ddmmmyyyyMatch;
    const monthMap = {
      'jan': '01', 'feb': '02', 'mar': '03', 'apr': '04',
      'may': '05', 'jun': '06', 'jul': '07', 'aug': '08',
      'sep': '09', 'oct': '10', 'nov': '11', 'dec': '12'
    };
    const month = monthMap[monthName.toLowerCase()];
    if (month) {
      return `${year}-${month}-${day.padStart(2, '0')}`;
    }
  }
  
  // Try YYYY-MM-DD format (e.g., "1980-01-04")
  const yyyymmddMatch = str.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (yyyymmddMatch) {
    const [, year, month, day] = yyyymmddMatch;
    return `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
  }
  
  // Try YYYY/MM/DD format (e.g., "1980/01/04")
  const yyyymmddSlashMatch = str.match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})$/);
  if (yyyymmddSlashMatch) {
    const [, year, month, day] = yyyymmddSlashMatch;
    return `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
  }
  
  return null;
}

/**
 * Match CAC fields between VerifyData API response and Excel data
 * 
 * @param {object} apiData - Data from VerifyData API
 * @param {object} excelData - Data from Excel upload
 * @returns {object} Match result
 * 
 * Result format:
 * {
 *   matched: boolean,
 *   failedFields: string[],
 *   details: {
 *     companyName: { api: string, excel: string, matched: boolean },
 *     registrationNumber: { api: string, excel: string, matched: boolean },
 *     registrationDate: { api: string, excel: string, matched: boolean },
 *     companyStatus: { api: string, excel: string, matched: boolean }
 *   }
 * }
 */
function matchCACFields(apiData, excelData) {
  
  const failedFields = [];
  const details = {};
  
  // Match Company Name (required)
  const apiCompanyName = normalizeCompanyName(apiData.name);
  const excelCompanyName = normalizeCompanyName(
    excelData.companyName || 
    excelData['Company Name'] || 
    excelData['company name'] ||
    excelData.name ||
    excelData['Name']
  );
  const companyNameMatched = apiCompanyName === excelCompanyName;
  
  details.companyName = {
    api: apiData.name,
    excel: excelData.companyName || excelData['Company Name'] || excelData['company name'] || excelData.name || excelData['Name'],
    matched: companyNameMatched
  };
  
  if (!companyNameMatched) {
    failedFields.push('Company Name');
  }
  
  // Match Registration Number (required)
  // IMPORTANT: If Excel data has empty registration number, skip this validation
  // The customer is providing the RC number during verification
  const excelRegNumberRaw = excelData.registrationNumber || 
    excelData['Registration Number'] || 
    excelData['registration number'] ||
    excelData.rcNumber ||
    excelData['RC Number'] ||
    excelData['rc number'] ||
    excelData.cac ||
    excelData['CAC'];
  
  const apiRegNumber = normalizeRCNumber(apiData.registrationNumber);
  const excelRegNumber = normalizeRCNumber(excelRegNumberRaw);
  
  // Skip registration number validation if Excel data is empty
  // This allows customers to provide RC number during verification
  const shouldValidateRegNumber = excelRegNumberRaw && excelRegNumberRaw.trim() !== '';
  const regNumberMatched = shouldValidateRegNumber ? (apiRegNumber === excelRegNumber) : true;
  
  details.registrationNumber = {
    api: apiData.registrationNumber,
    excel: excelRegNumberRaw || '(not provided in upload)',
    matched: regNumberMatched,
    skipped: !shouldValidateRegNumber
  };
  
  if (!regNumberMatched) {
    failedFields.push('Registration Number');
  }
  
  // Match Registration Date (required)
  const apiRegDate = parseDate(apiData.registrationDate);
  const excelRegDate = parseDate(
    excelData.registrationDate || 
    excelData['Registration Date'] || 
    excelData['registration date']
  );
  const regDateMatched = apiRegDate && excelRegDate && apiRegDate === excelRegDate;
  
  details.registrationDate = {
    api: apiData.registrationDate,
    excel: excelData.registrationDate || excelData['Registration Date'] || excelData['registration date'],
    apiParsed: apiRegDate,
    excelParsed: excelRegDate,
    matched: regDateMatched
  };
  
  if (!regDateMatched) {
    failedFields.push('Registration Date');
  }
  
  // Validate Company Status - Accept any valid CAC status
  // Valid statuses: ACTIVE, INACTIVE, VERIFIED, etc.
  // We only reject if status is missing/null or explicitly invalid
  const apiStatus = (apiData.companyStatus || '').toLowerCase().trim();
  const validStatuses = ['active', 'inactive', 'verified', 'registered'];
  const statusValid = apiStatus && validStatuses.includes(apiStatus);
  
  
  details.companyStatus = {
    api: apiData.companyStatus,
    excel: 'N/A (validated against CAC)',
    matched: statusValid
  };
  
  if (!statusValid) {
    failedFields.push('Company Status');
  }
  
  // Overall match result
  const matched = failedFields.length === 0;
  
  console.log(`[VerifydataClient] Field matching result: ${matched ? 'MATCHED' : 'FAILED'}`);
  if (!matched) {
    console.log(`[VerifydataClient] Failed fields: ${failedFields.join(', ')}`);
  }
  
  return {
    matched,
    failedFields,
    details
  };
}

/**
 * Get user-friendly error message based on error code
 * @param {string} errorCode - Error code from verification
 * @param {object} details - Additional error details
 * @returns {string} User-friendly error message
 */
function getUserFriendlyError(errorCode, details = {}) {
  const errorMessages = {
    'INVALID_INPUT': 'RC number is required. Please provide a valid RC number.',
    'NOT_CONFIGURED': 'Verification service is not configured. Please contact support.',
    'INVALID_SECRET_KEY': 'Verification service unavailable. Please contact support.',
    'CREDENTIALS_REJECTED': 'Verification service unavailable. Please contact support.',
    'PROVIDER_RATE_LIMITED': 'Too many verification requests. Please try again later.',
    'INVALID_RESPONSE': 'Invalid response from verification service. Please contact support.',
    'INSUFFICIENT_BALANCE': 'Verification service unavailable. Please contact support.',
    'CONTACT_ADMINISTRATOR': 'Verification service unavailable. Please contact support.',
    'NO_ACTIVE_SERVICE': 'Verification service unavailable. Please contact support.',
    'BAD_REQUEST': 'Invalid RC number format. Please check and try again.',
    'SERVER_ERROR': 'Network error. Please try again later.',
    'NETWORK_ERROR': 'Network error. Please try again later.',
    'UNEXPECTED_STATUS': 'Unexpected error from verification service. Please contact support.',
    'PARSE_ERROR': 'Invalid response from verification service. Please contact support.',
    'CAC_NOT_FOUND': 'RC number not found in CAC database. Please verify your RC number and try again.',
    'MAX_RETRIES_EXCEEDED': 'Network error. Please try again later.',
    'FIELD_MISMATCH': 'The company information provided does not match CAC records. Please contact your broker.',
    'RATE_LIMIT_EXCEEDED': 'Too many verification requests. Please try again later.'
  };
  
  return errorMessages[errorCode] || 'An error occurred during verification. Please contact support.';
}

/**
 * Get technical error message for staff
 * @param {string} errorCode - Error code from verification
 * @param {object} details - Additional error details
 * @returns {string} Technical error message
 */
/** Plain words for staff on the account-side failures (shown in lists, logs and the health check). */
const STAFF_EXPLANATIONS = {
  CREDENTIALS_REJECTED: 'Provider rejected credentials: VerifyData refused our VERIFYDATA_SECRET_KEY',
  INSUFFICIENT_BALANCE: 'VerifyData account balance is too low to run lookups',
  NO_ACTIVE_SERVICE: 'VerifyData account has no active CAC service',
  CONTACT_ADMINISTRATOR: 'VerifyData asks us to contact their administrator about the account',
  NOT_CONFIGURED: 'VerifyData is not configured: VERIFYDATA_SECRET_KEY is not set',
};

function getTechnicalError(errorCode, details = {}) {
  let message = `Error Code: ${errorCode}`;
  if (STAFF_EXPLANATIONS[errorCode]) {
    message = `${STAFF_EXPLANATIONS[errorCode]} | ${message}`;
  }
  
  if (details.statusCode) {
    message += ` | Status Code: ${details.statusCode}`;
  }
  
  if (details.responseStatusCode) {
    message += ` | Response Status Code: ${details.responseStatusCode}`;
  }
  
  if (details.message) {
    message += ` | Message: ${details.message}`;
  }
  
  if (details.attempt) {
    message += ` | Attempt: ${details.attempt}`;
  }
  
  if (details.failedFields && details.failedFields.length > 0) {
    message += ` | Failed Fields: ${details.failedFields.join(', ')}`;
  }
  
  return message;
}

module.exports = {
  verifyCAC,
  interpretVerifydataResponse,
  STAFF_EXPLANATIONS,
  maskRCNumber,
  normalizeCompanyName,
  normalizeRCNumber,
  parseDate,
  matchCACFields,
  getUserFriendlyError,
  getTechnicalError
};
