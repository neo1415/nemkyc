/**
 * Datapro NIN Verification API Client
 * 
 * This module provides a secure, production-ready client for the Datapro NIN verification API.
 * 
 * Features:
 * - Retry logic with exponential backoff (max 3 retries)
 * - 30-second timeout per request
 * - Comprehensive error handling for all response codes
 * - Structured logging with masked NIN data
 * - Response parsing and validation
 * - Rate limiting (max 50 requests per minute)
 * 
 * Security:
 * - SERVICEID stored in environment variables
 * - NIN masked in logs (only first 4 digits shown)
 * - No sensitive data in error messages
 */

const https = require('https');
const { URL } = require('url');

// Import rate limiter
const { applyDataproRateLimit } = require('../server-utils/rateLimiter.cjs');
const { safeJSONParse } = require('../server-utils/jsonParser.cjs');
const { identityTariff } = require('../server-utils/costCalculator.cjs');

// Note: API usage tracking is done in server.js to access Firestore db instance

// Configuration
const DATAPRO_API_URL = process.env.DATAPRO_API_URL || 'https://api.datapronigeria.com';
const DATAPRO_SERVICE_ID = process.env.DATAPRO_SERVICE_ID;
// Per-try timeout and first retry delay. Production uses the defaults; the live-path test shortens
// them (IDENTITY_PROVIDER_TIMEOUT_MS / IDENTITY_PROVIDER_RETRY_DELAY_MS) so a "no answer" case
// finishes in seconds. The code path is the same.
const positiveInt = (value, fallback) => (Number.parseInt(value, 10) > 0 ? Number.parseInt(value, 10) : fallback);
const REQUEST_TIMEOUT = positiveInt(process.env.IDENTITY_PROVIDER_TIMEOUT_MS, 30000); // 30 seconds
const MAX_RETRIES = 3;
const RETRY_DELAY_BASE = positiveInt(process.env.IDENTITY_PROVIDER_RETRY_DELAY_MS, 1000); // 1 second base delay

/**
 * Mask NIN for logging (show only first 4 digits)
 * @param {string} nin - The NIN to mask
 * @returns {string} Masked NIN (e.g., "1234*******")
 */
function maskNIN(nin) {
  if (!nin || nin.length < 4) return '****';
  return nin.substring(0, 4) + '*'.repeat(nin.length - 4);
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
 * Make HTTPS GET request with timeout
 * @param {string} url - Full URL to request
 * @param {object} headers - Request headers
 * @param {number} timeout - Timeout in milliseconds
 * @returns {Promise<{statusCode: number, data: string}>}
 */
function httpsGet(url, headers, timeout) {
  return new Promise((resolve, reject) => {
    const urlObj = new URL(url);
    
    const options = {
      hostname: urlObj.hostname,
      port: urlObj.port || 443,
      path: urlObj.pathname + urlObj.search,
      method: 'GET',
      headers: headers,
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

    req.end();
  });
}

/** Turns "null"/"" into null: the provider sends the string "null" for empty fields. */
function cleanValue(val) {
  if (val === null || val === undefined || val === 'null' || val === '') return null;
  return val;
}

const failure = (errorCode, error, details = {}) => ({ success: false, cost: 0, error, errorCode, details });

// Messages Datapro may put in ResponseInfo.Message for account problems. The vendor sample only
// documents codes 87 (invalid service id) and 88 (network error); the wording checks are a safety net
// so that an account problem is never reported to a customer as "NIN not found".
const CREDENTIAL_MESSAGE = /service\s*id|unauthori[sz]ed|not\s+authenticated|authori[sz]ation\s+failed|invalid\s+(api\s+)?key|access\s+denied/i;
const BALANCE_MESSAGE = /insufficient|balance|wallet|credit|subscription|no\s+active\s+service/i;

/**
 * What one Datapro HTTP answer means. Pure, so every branch is unit-tested against the fake
 * provider's real-format bodies.
 *
 * @returns {{ result: object, retryable: boolean }}
 *   result is what verifyNIN returns; retryable says whether another try may help.
 */
function interpretDataproResponse(statusCode, data, { nin = '****', attempt = 1 } = {}) {
  const done = (result, retryable = false) => ({ result, retryable });

  if (statusCode === 401 || statusCode === 403) {
    return done(failure('CREDENTIALS_REJECTED', 'Datapro rejected our credentials (check DATAPRO_SERVICE_ID).', { statusCode }));
  }
  if (statusCode === 402) {
    return done(failure('INSUFFICIENT_BALANCE', 'Datapro account has insufficient balance.', { statusCode }));
  }
  if (statusCode === 400) {
    return done(failure('BAD_REQUEST', 'Invalid NIN format. Please check and try again.', { statusCode }));
  }
  if (statusCode === 429) {
    return done(failure('PROVIDER_RATE_LIMITED', 'Datapro is limiting our requests. Please try again later.', { statusCode }), true);
  }
  if (statusCode >= 500 && statusCode <= 599) {
    return done(failure('SERVER_ERROR', 'Network error. Please try again later.', { statusCode, attempt }), true);
  }
  if (statusCode !== 200) {
    return done(failure('UNEXPECTED_STATUS', 'Unexpected error from verification service', { statusCode }));
  }

  const parseResult = safeJSONParse(data, { source: 'DataproClient', nin, statusCode, responseLength: data ? data.length : 0 });
  if (!parseResult.success) {
    console.error(`[DataproClient] ${parseResult.error}`);
    if (parseResult.errorCode === 'EMPTY_RESPONSE') {
      // Empty response usually means NIN not found
      return done(failure('NIN_NOT_FOUND', 'NIN not found in NIMC database. Please verify the NIN and try again.', parseResult.details));
    }
    return done(failure(parseResult.errorCode || 'PARSE_ERROR', 'Invalid response from verification service', parseResult.details));
  }

  const parsedData = parseResult.data || {};
  const info = parsedData.ResponseInfo;
  if (!info || typeof info !== 'object') {
    return done(failure('INVALID_RESPONSE', 'Invalid response structure from verification service'));
  }
  const code = String(info.ResponseCode ?? '').trim();
  const message = String(info.Message || '');
  const details = { responseCode: code, message };

  if (code !== '00') {
    // A "not found" answer carries no ResponseData, so ResponseInfo alone decides.
    if (code === '87' || CREDENTIAL_MESSAGE.test(message)) {
      return done(failure('CREDENTIALS_REJECTED', 'Datapro rejected our credentials (check DATAPRO_SERVICE_ID).', details));
    }
    if (code === '88') {
      return done(failure('NETWORK_ERROR', 'Network error. Please try again later.', { ...details, attempt }), true);
    }
    if (BALANCE_MESSAGE.test(message)) {
      return done(failure('INSUFFICIENT_BALANCE', 'Datapro account has insufficient balance.', details));
    }
    console.warn(`[DataproClient] Verification failed with code: ${code}`);
    return done(failure('NIN_NOT_FOUND', message || 'NIN not found in NIMC database', details));
  }

  const record = parsedData.ResponseData;
  if (!record || typeof record !== 'object') {
    return done(failure('INVALID_RESPONSE', 'Invalid response structure from verification service', details));
  }

  return done({
    success: true,
    cost: identityTariff('NIN'), // price from costCalculator (the one place prices live)
    data: {
      firstName: cleanValue(record.FirstName || record.firstname),
      middleName: cleanValue(record.MiddleName || record.middlename),
      lastName: cleanValue(record.LastName || record.lastname || record.surname),
      gender: cleanValue(record.Gender || record.gender),
      dateOfBirth: cleanValue(record.DateOfBirth || record.birthdate),
      phoneNumber: cleanValue(record.PhoneNumber || record.telephoneno),
      birthdate: cleanValue(record.birthdate),
      birthlga: cleanValue(record.birthlga),
      birthstate: cleanValue(record.birthstate),
      trackingId: cleanValue(record.trackingId)
    },
    responseInfo: {
      responseCode: info.ResponseCode,
      parameter: info.Parameter,
      source: info.Source,
      message: info.Message,
      timestamp: info.Timestamp
    }
  });
}

/**
 * Verify NIN using Datapro API
 * 
 * @param {string} nin - The 11-digit NIN to verify
 * @returns {Promise<object>} Verification result
 * 
 * Success response:
 * {
 *   success: true,
 *   data: {
 *     firstName: string,
 *     middleName: string | null,
 *     lastName: string,
 *     gender: string,
 *     dateOfBirth: string,
 *     phoneNumber: string,
 *     birthdate: string,
 *     birthlga: string,
 *     birthstate: string,
 *     trackingId: string
 *   },
 *   responseInfo: {
 *     responseCode: string,
 *     parameter: string,
 *     source: string,
 *     message: string,
 *     timestamp: string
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
async function verifyNIN(nin) {
  // Count the HTTP requests actually sent, so usage tracking can tell a lookup that reached the
  // provider from one refused here (bad input, not configured, our own rate limit).
  const meter = { httpCalls: 0 };
  const result = await runVerifyNIN(nin, meter);
  return { ...result, httpCalls: meter.httpCalls, reachedProvider: meter.httpCalls > 0 };
}

async function runVerifyNIN(nin, meter) {
  // Validate input
  if (!nin) {
    console.error('[DataproClient] NIN is required');
    return {
      success: false,
      cost: 0, // Failed verifications cost ₦0
      error: 'NIN is required',
      errorCode: 'INVALID_INPUT',
      details: {}
    };
  }

  // Validate NIN format (11 digits)
  if (!/^\d{11}$/.test(nin)) {
    console.error(`[DataproClient] Invalid NIN format: ${maskNIN(nin)}`);
    return {
      success: false,
      cost: 0, // Failed verifications cost ₦0
      error: 'Invalid NIN format. NIN must be 11 digits.',
      errorCode: 'INVALID_FORMAT',
      details: { nin: maskNIN(nin) }
    };
  }

  // Check if SERVICEID is configured
  if (!DATAPRO_SERVICE_ID) {
    console.error('[DataproClient] DATAPRO_SERVICE_ID not configured');
    return {
      success: false,
      cost: 0, // Failed verifications cost ₦0
      error: 'Datapro API not configured. Please contact support.',
      errorCode: 'NOT_CONFIGURED',
      details: {}
    };
  }

  // Construct request URL
  const url = `${DATAPRO_API_URL}/verifynin/?regNo=${nin}`;
  const headers = {
    'SERVICEID': DATAPRO_SERVICE_ID,
    'Content-Type': 'application/json'
  };

  console.log(`[DataproClient] Verifying NIN: ${maskNIN(nin)}`);

  // Apply rate limiting
  try {
    await applyDataproRateLimit();
  } catch (rateLimitError) {
    console.error(`[DataproClient] Rate limit exceeded: ${rateLimitError.message}`);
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
      console.log(`[DataproClient] Attempt ${attempt}/${MAX_RETRIES} for NIN: ${maskNIN(nin)}`);
      meter.httpCalls++;
      response = await httpsGet(url, headers, REQUEST_TIMEOUT);
    } catch (error) {
      console.error(`[DataproClient] Request error on attempt ${attempt}: ${error.message}`);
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
        console.log(`[DataproClient] Retrying after ${delay}ms...`);
        await sleep(delay);
      }
      continue;
    }

    const { statusCode, data } = response;
    console.log(`[DataproClient] Response status: ${statusCode} for NIN: ${maskNIN(nin)}`);
    const result = interpretDataproResponse(statusCode, data, { nin: maskNIN(nin), attempt });

    if (result.retryable && attempt < MAX_RETRIES) {
      lastError = result.result;
      const delay = RETRY_DELAY_BASE * Math.pow(2, attempt - 1);
      console.log(`[DataproClient] ${result.result.errorCode} - retrying after ${delay}ms...`);
      await sleep(delay);
      continue;
    }
    if (result.result.success) {
      console.log(`[DataproClient] Verification successful for NIN: ${maskNIN(nin)}`);
    } else {
      console.warn(`[DataproClient] Verification failed: ${result.result.errorCode} for NIN: ${maskNIN(nin)}`);
    }
    return result.result;
  }

  // All retries exhausted
  console.error(`[DataproClient] All ${MAX_RETRIES} attempts failed for NIN: ${maskNIN(nin)}`);
  return lastError || {
    success: false,
    cost: 0, // Failed verifications cost ₦0
    error: 'Network error. Please try again later.',
    errorCode: 'MAX_RETRIES_EXCEEDED',
    details: { maxRetries: MAX_RETRIES }
  };
}

/**
 * Normalize a string for comparison
 * - Convert to lowercase
 * - Trim whitespace
 * - Remove extra spaces
 * @param {string} str - String to normalize
 * @returns {string} Normalized string
 */
function normalizeString(str) {
  if (!str) return '';
  return str.toString().toLowerCase().trim().replace(/\s+/g, ' ');
}

/**
 * Normalize gender value
 * - M, Male, MALE → male
 * - F, Female, FEMALE → female
 * @param {string} gender - Gender value to normalize
 * @returns {string} Normalized gender ('male' or 'female')
 */
function normalizeGender(gender) {
  if (!gender) return '';
  const normalized = normalizeString(gender);
  
  if (normalized === 'm' || normalized === 'male') return 'male';
  if (normalized === 'f' || normalized === 'female') return 'female';
  
  return normalized;
}

/**
 * Parse date from various formats to a comparable format
 * Supports: DD/MM/YYYY, DD-MMM-YYYY, YYYY-MM-DD
 * @param {string} dateStr - Date string to parse
 * @returns {string|null} Normalized date in YYYY-MM-DD format or null if invalid
 */
function parseDate(dateStr) {
  if (dateStr === null || dateStr === undefined || dateStr === '') return null;

  // Excel stores dates as serial day numbers (1 = 1900-01-01); spreadsheets exported without date
  // formatting send them as plain numbers, e.g. 32874 = 1990-01-01 (audit L-08).
  // Five digits only (1927 onwards), so a bare year such as "1990" is not mistaken for a serial.
  if (/^\d{5}(\.0+)?$/.test(String(dateStr).trim())) {
    const ms = Date.UTC(1899, 11, 30) + Math.round(Number(dateStr)) * 86400000;
    return new Date(ms).toISOString().slice(0, 10);
  }

  // ISO timestamps, e.g. "1990-01-01T00:00:00.000Z": keep the date part (audit L-08).
  const str = dateStr.toString().trim().replace(/^(\d{4}-\d{1,2}-\d{1,2})[T ].*$/, '$1');
  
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
 * Normalize phone number for comparison
 * - Remove spaces, dashes, parentheses
 * - Handle +234 vs 0 prefix
 * @param {string} phone - Phone number to normalize
 * @returns {string} Normalized phone number
 */
function normalizePhone(phone) {
  if (!phone) return '';
  
  // Remove all non-digit characters
  let normalized = phone.toString().replace(/\D/g, '');
  
  // Handle +234 prefix (Nigeria country code)
  if (normalized.startsWith('234')) {
    normalized = '0' + normalized.substring(3);
  }
  
  return normalized;
}

/**
 * Match fields between Datapro API response and Excel data
 * 
 * @param {object} apiData - Data from Datapro API
 * @param {object} excelData - Data from Excel upload
 * @returns {object} Match result
 * 
 * Result format:
 * {
 *   matched: boolean,
 *   failedFields: string[],
 *   details: {
 *     firstName: { api: string, excel: string, matched: boolean },
 *     lastName: { api: string, excel: string, matched: boolean },
 *     gender: { api: string, excel: string, matched: boolean },
 *     dateOfBirth: { api: string, excel: string, matched: boolean },
 *     phoneNumber: { api: string, excel: string, matched: boolean, optional: true }
 *   }
 * }
 */
function matchFields(apiData, excelData) {
  const failedFields = [];
  const details = {};
  
  // Match First Name (required)
  const apiFirstName = normalizeString(apiData.firstName);
  const excelFirstName = normalizeString(excelData.firstName || excelData['First Name'] || excelData['first name']);
  const firstNameMatched = apiFirstName === excelFirstName;
  
  details.firstName = {
    api: apiData.firstName,
    excel: excelData.firstName || excelData['First Name'] || excelData['first name'],
    matched: firstNameMatched
  };
  
  if (!firstNameMatched) {
    failedFields.push('First Name');
  }
  
  // Match Last Name (required)
  const apiLastName = normalizeString(apiData.lastName);
  const excelLastName = normalizeString(excelData.lastName || excelData['Last Name'] || excelData['last name']);
  const lastNameMatched = apiLastName === excelLastName;
  
  details.lastName = {
    api: apiData.lastName,
    excel: excelData.lastName || excelData['Last Name'] || excelData['last name'],
    matched: lastNameMatched
  };
  
  if (!lastNameMatched) {
    failedFields.push('Last Name');
  }
  
  // Match Gender (required when the uploaded list has it; many lists have no gender column, and a
  // missing value must not fail the customer — audit L-08)
  const apiGender = normalizeGender(apiData.gender);
  const excelGender = normalizeGender(excelData.gender || excelData['Gender']);
  const genderMatched = !excelGender || apiGender === excelGender;
  
  details.gender = {
    api: apiData.gender,
    excel: excelData.gender || excelData['Gender'],
    matched: genderMatched
  };
  
  if (!genderMatched) {
    failedFields.push('Gender');
  }
  
  // Match Date of Birth (required)
  const apiDOB = parseDate(apiData.dateOfBirth);
  const excelDOB = parseDate(excelData.dateOfBirth || excelData['Date of Birth'] || excelData['date of birth'] || excelData['DOB']);
  const dobMatched = apiDOB && excelDOB && apiDOB === excelDOB;
  
  details.dateOfBirth = {
    api: apiData.dateOfBirth,
    excel: excelData.dateOfBirth || excelData['Date of Birth'] || excelData['date of birth'] || excelData['DOB'],
    apiParsed: apiDOB,
    excelParsed: excelDOB,
    matched: dobMatched
  };
  
  if (!dobMatched) {
    failedFields.push('Date of Birth');
  }
  
  // Match Phone Number (optional - loose matching)
  // People change phone numbers, so this is not a hard requirement
  const apiPhone = normalizePhone(apiData.phoneNumber);
  const excelPhone = normalizePhone(excelData.phoneNumber || excelData['Phone Number'] || excelData['phone number']);
  const phoneMatched = apiPhone === excelPhone;
  
  details.phoneNumber = {
    api: apiData.phoneNumber,
    excel: excelData.phoneNumber || excelData['Phone Number'] || excelData['phone number'],
    matched: phoneMatched,
    optional: true
  };
  
  // Phone number mismatch is logged but not considered a failure
  if (!phoneMatched && apiPhone && excelPhone) {
    console.warn('[DataproClient] Phone number mismatch (optional field)');
  }
  
  // Overall match result
  const matched = failedFields.length === 0;
  
  console.log(`[DataproClient] Field matching result: ${matched ? 'MATCHED' : 'FAILED'}`);
  if (!matched) {
    console.log(`[DataproClient] Failed fields: ${failedFields.join(', ')}`);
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
    'INVALID_INPUT': 'NIN is required. Please provide a valid NIN.',
    'INVALID_FORMAT': 'Invalid NIN format. Please check and try again.',
    'NOT_CONFIGURED': 'Verification service is not configured. Please contact support.',
    'BAD_REQUEST': 'Invalid NIN format. Please check and try again.',
    'UNAUTHORIZED': 'Verification service unavailable. Please contact support.',
    'INVALID_SERVICE_ID': 'Verification service unavailable. Please contact support.',
    'CREDENTIALS_REJECTED': 'Verification service unavailable. Please contact support.',
    'INSUFFICIENT_BALANCE': 'Verification service unavailable. Please contact support.',
    'SERVER_ERROR': 'Network error. Please try again later.',
    'PROVIDER_RATE_LIMITED': 'Too many verification requests. Please try again later.',
    'NETWORK_ERROR': 'Network error. Please try again later.',
    'UNEXPECTED_STATUS': 'Unexpected error from verification service. Please contact support.',
    'PARSE_ERROR': 'Invalid response from verification service. Please contact support.',
    'INVALID_RESPONSE': 'Invalid response from verification service. Please contact support.',
    'NIN_NOT_FOUND': 'NIN not found in NIMC database. Please verify your NIN and try again.',
    'MAX_RETRIES_EXCEEDED': 'Network error. Please try again later.',
    'FIELD_MISMATCH': 'The information provided does not match our records. Please contact your broker.'
  };
  
  return errorMessages[errorCode] || 'An error occurred during verification. Please contact support.';
}

/** Plain words for staff on the account-side failures (shown in lists, logs and the health check). */
const STAFF_EXPLANATIONS = {
  CREDENTIALS_REJECTED: 'Provider rejected credentials: Datapro refused our DATAPRO_SERVICE_ID',
  INSUFFICIENT_BALANCE: 'Datapro account balance is too low to run lookups',
  NOT_CONFIGURED: 'Datapro is not configured: DATAPRO_SERVICE_ID is not set',
};

/**
 * Get technical error message for staff
 * @param {string} errorCode - Error code from verification
 * @param {object} details - Additional error details
 * @returns {string} Technical error message
 */
function getTechnicalError(errorCode, details = {}) {
  let message = `Error Code: ${errorCode}`;
  if (STAFF_EXPLANATIONS[errorCode]) {
    message = `${STAFF_EXPLANATIONS[errorCode]} | ${message}`;
  }
  
  if (details.statusCode) {
    message += ` | Status Code: ${details.statusCode}`;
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
  verifyNIN,
  interpretDataproResponse,
  STAFF_EXPLANATIONS,
  maskNIN,
  matchFields,
  getUserFriendlyError,
  getTechnicalError,
  // Export utility functions for testing
  normalizeString,
  normalizeGender,
  parseDate,
  normalizePhone
};
