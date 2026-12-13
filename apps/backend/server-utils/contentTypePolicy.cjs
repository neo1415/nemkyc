'use strict';

const BODYLESS_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const CONTENT_TYPE_EXEMPT_PATHS = new Set(['/health', '/csrf-token']);

function isMultipartUploadPath(requestPath) {
  return requestPath === '/api/public/upload' || requestPath === '/api/public/evidence-upload' ||
    requestPath === '/api/form-cms/import' ||
    /^\/api\/identity\/verify\/[^/]+\/upload-document$/.test(requestPath) ||
    // "Request more information" uploads, by the emailed link or from the owner's dashboard.
    /^\/api\/public\/info-requests\/[A-Za-z0-9_-]{43}\/files$/.test(requestPath) ||
    /^\/api\/my-info-requests\/[A-Za-z0-9_-]{1,128}\/files$/.test(requestPath);
}

/** Support routes take JSON, or multipart/form-data when screenshots or PDFs come with the message. */
function acceptsOptionalMultipart(requestPath) {
  return requestPath === '/api/public/support-tickets' ||
    /^\/api\/support-tickets\/(mine\/)?NEM-T-\d{4,9}\/messages$/.test(requestPath);
}

function validateRequestContentType({ method, path, contentType }) {
  if (BODYLESS_METHODS.has(String(method || '').toUpperCase()) || CONTENT_TYPE_EXEMPT_PATHS.has(path)) {
    return null;
  }

  const normalizedContentType = String(contentType || '').toLowerCase();

  if (isMultipartUploadPath(path)) {
    if (!normalizedContentType.startsWith('multipart/form-data;') || !normalizedContentType.includes('boundary=')) {
      return {
        error: 'Unsupported Media Type',
        message: 'This document upload must use multipart/form-data.'
      };
    }
    return null;
  }

  if (acceptsOptionalMultipart(path) && normalizedContentType.startsWith('multipart/form-data;') && normalizedContentType.includes('boundary=')) {
    return null;
  }

  if (!normalizedContentType) {
    return {
      error: 'Unsupported Media Type',
      message: 'Content-Type header is required. Please set Content-Type to application/json.'
    };
  }

  if (!normalizedContentType.includes('application/json')) {
    return {
      error: 'Unsupported Media Type',
      message: `Content-Type must be application/json. Received: ${contentType}`
    };
  }

  return null;
}

module.exports = { acceptsOptionalMultipart, isMultipartUploadPath, validateRequestContentType };
