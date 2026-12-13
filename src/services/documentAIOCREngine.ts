// Document AI OCR Engine service for document text extraction
// Replaces Gemini API with Google Cloud Document AI for NDPA compliance

import { 
  ProcessedDocument, 
  CACExtractionResult, 
  IndividualExtractionResult,
  CACData,
  IndividualData
} from '../types/geminiDocumentVerification';
import { 
  GeminiErrorHandler, 
  ErrorCode, 
  withRetry,
  type GeminiError
} from '../utils/geminiErrorHandling';
import {
  DocumentValidator,
  sanitizeExtractedData
} from '../utils/geminiDocumentValidation';
import { auth } from '../firebase/config';
import { getGuestSessionHeaders } from '../utils/guestSession';

interface DocumentAIRequest {
  document: {
    content: string; // Base64 encoded document
    mimeType: string;
  };
  documentType: 'individual' | 'cac' | 'naicom';
}

interface DocumentAIResponse {
  success: boolean;
  extractedData?: any;
  confidence: number;
  error?: string;
}

/** A Document AI failure that is worth retrying and, if it persists, never blocks a submission. */
/**
 * The document service itself could not answer (not configured, down, busy, refused us, timed
 * out, or the network failed). Says nothing about the customer's document.
 */
export class DocumentAIServiceError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'DocumentAIServiceError';
    this.status = status;
  }
}

/** A service failure worth retrying: 5xx, timeouts and network failures. */
export class DocumentAITransientError extends DocumentAIServiceError {
  constructor(message: string, status: number) {
    super(message, status);
    this.name = 'DocumentAITransientError';
  }
}

/** True when the failure was the service's, not the document's (the retry helper wraps errors in `details`). */
export const isDocumentServiceFailure = (error: unknown): boolean => {
  let current: unknown = error;
  for (let depth = 0; current && depth < 4; depth++) {
    if (current instanceof DocumentAIServiceError) return true;
    current = (current as { details?: unknown }).details;
  }
  return false;
};

export class DocumentAIOCREngine {
  private rateLimiter: Map<string, number[]> = new Map();
  private readonly apiBaseUrl: string;

  constructor() {
    this.apiBaseUrl = import.meta.env.VITE_API_BASE_URL || import.meta.env.VITE_API_URL || 'http://localhost:3001';
  }

  /**
   * Extract CAC data from document using Document AI
   */
  async extractCACData(document: ProcessedDocument): Promise<CACExtractionResult> {
    const startTime = Date.now();

    try {
      // Check rate limits
      await this.checkRateLimit();

      // Prepare request
      const request = this.buildRequest(document, 'cac');

      // Make API call with retry
      const response = await withRetry(
        () => this.makeApiCall(request),
        3 // retry attempts
      );

      if (!response.success) {
        throw GeminiErrorHandler.createError(
          ErrorCode.OCR_FAILED,
          response.error || 'Document AI extraction failed'
        );
      }

      // Validate extracted data
      const validation = DocumentValidator.validateCACData(response.extractedData);
      if (!validation.isValid) {
        throw GeminiErrorHandler.createError(
          ErrorCode.EXTRACTION_FAILED,
          `Invalid CAC data: ${validation.errors.join(', ')}`,
          validation
        );
      }

      // Sanitize data
      const sanitizedData = sanitizeExtractedData(response.extractedData) as CACData;

      return {
        success: true,
        data: sanitizedData,
        confidence: response.confidence,
        error: undefined
      };

    } catch (error) {
      const geminiError: GeminiError = error instanceof Error 
        ? GeminiErrorHandler.handleApiError(error)
        : (error as GeminiError);

      GeminiErrorHandler.logError(geminiError, {
        documentId: document.id,
        fileName: document.metadata.fileName,
        processingTime: Date.now() - startTime
      });

      return {
        success: false,
        data: undefined,
        confidence: 0,
        error: geminiError.userMessage || geminiError.message || 'Document processing failed. Please contact support.',
        serviceUnavailable: isDocumentServiceFailure(error)
      };
    }
  }

  /**
   * Extract individual document data using Document AI
   */
  async extractIndividualData(document: ProcessedDocument): Promise<IndividualExtractionResult> {
    const startTime = Date.now();

    try {
      // Check rate limits
      await this.checkRateLimit();

      // Prepare request
      const request = this.buildRequest(document, 'individual');

      // Make API call with retry
      const response = await withRetry(
        () => this.makeApiCall(request),
        3 // retry attempts
      );

      if (!response.success) {
        throw GeminiErrorHandler.createError(
          ErrorCode.OCR_FAILED,
          response.error || 'Document AI extraction failed'
        );
      }

      // Validate extracted data
      const validation = DocumentValidator.validateIndividualData(response.extractedData);
      if (!validation.isValid) {
        throw GeminiErrorHandler.createError(
          ErrorCode.EXTRACTION_FAILED,
          `Invalid individual data: ${validation.errors.join(', ')}`,
          validation
        );
      }

      // Sanitize data
      const sanitizedData = sanitizeExtractedData(response.extractedData) as IndividualData;

      return {
        success: true,
        data: sanitizedData,
        confidence: response.confidence,
        error: undefined
      };

    } catch (error) {
      const geminiError: GeminiError = error instanceof Error 
        ? GeminiErrorHandler.handleApiError(error)
        : (error as GeminiError);

      GeminiErrorHandler.logError(geminiError, {
        documentId: document.id,
        fileName: document.metadata.fileName,
        processingTime: Date.now() - startTime
      });

      return {
        success: false,
        data: undefined,
        confidence: 0,
        error: geminiError.userMessage || geminiError.message || 'Document processing failed. Please contact support.',
        serviceUnavailable: isDocumentServiceFailure(error)
      };
    }
  }

  /** Extract the licensed company name from a NAICOM certificate. */
  async extractNAICOMData(document: ProcessedDocument): Promise<CACExtractionResult> {
    const startTime = Date.now();
    try {
      await this.checkRateLimit();
      const response = await withRetry(() => this.makeApiCall(this.buildRequest(document, 'naicom')), 3);
      const companyName = response.extractedData?.companyName?.trim();
      if (!response.success || !companyName) {
        throw GeminiErrorHandler.createError(ErrorCode.EXTRACTION_FAILED, response.error || 'The company name could not be read from this NAICOM certificate.');
      }
      return {
        success: true,
        data: sanitizeExtractedData(response.extractedData) as CACData,
        confidence: response.confidence,
        error: undefined,
      };
    } catch (error) {
      const geminiError = error instanceof Error ? GeminiErrorHandler.handleApiError(error) : error as any;
      GeminiErrorHandler.logError(geminiError, { documentId: document.id, fileName: document.metadata.fileName, processingTime: Date.now() - startTime });
      return { success: false, data: undefined, confidence: 0, error: geminiError.userMessage || geminiError.message || 'NAICOM certificate verification failed.', serviceUnavailable: isDocumentServiceFailure(error) };
    }
  }

  /**
   * Build Document AI request
   */
  private buildRequest(document: ProcessedDocument, documentType: 'individual' | 'cac' | 'naicom'): DocumentAIRequest {
    // Convert Uint8Array to base64 (browser-compatible)
    const base64Data = this.uint8ArrayToBase64(document.processedContent);

    return {
      document: {
        content: base64Data,
        mimeType: document.metadata.mimeType
      },
      documentType
    };
  }

  /**
   * Convert Uint8Array to base64 string (browser-compatible)
   */
  private uint8ArrayToBase64(uint8Array: Uint8Array): string {
    let binary = '';
    const len = uint8Array.byteLength;
    for (let i = 0; i < len; i++) {
      binary += String.fromCharCode(uint8Array[i]);
    }
    return btoa(binary);
  }

  /**
   * Make API call to Document AI via backend
   */
  private async makeApiCall(request: DocumentAIRequest): Promise<DocumentAIResponse> {
    // Transient failures (rate limits, 5xx, timeouts, network) are retried with backoff so a
    // momentary hiccup never reaches the customer as a verification failure.
    const maxAttempts = 3;
    let lastError: unknown;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        return await this.makeApiCallOnce(request);
      } catch (error) {
        lastError = error;
        const transient = error instanceof DocumentAITransientError;
        if (!transient || attempt === maxAttempts) throw error;
        const delayMs = 1000 * 2 ** (attempt - 1);
        console.warn(`Document AI attempt ${attempt} failed (${(error as Error).message}); retrying in ${delayMs}ms`);
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }
    throw lastError;
  }

  private async makeApiCallOnce(request: DocumentAIRequest): Promise<DocumentAIResponse> {
    const url = `${this.apiBaseUrl}/api/document-ai/process`;

    console.log('Making Document AI API call to backend:', url);
    console.log('Request payload structure:', {
      documentType: request.documentType,
      mimeType: request.document.mimeType,
      contentLength: request.document.content.length
    });

    const controller = new AbortController();
    const timeoutId = setTimeout(() => {
      controller.abort(new Error('Request timeout after 30000ms'));
    }, 30000);

    try {
      const user = auth.currentUser;
      const idToken = user ? await user.getIdToken().catch(() => null) : null;
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(idToken ? { Authorization: `Bearer ${idToken}` } : await getGuestSessionHeaders()),
        },
        body: JSON.stringify(request),
        signal: controller.signal
      });

      clearTimeout(timeoutId);

      console.log('Backend API response status:', response.status, response.statusText);

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        console.error('Backend API error response:', errorData);
        
        let errorMessage = errorData.message || `API request failed: ${response.status} ${response.statusText}`;
        if (response.status === 400) {
          errorMessage = errorData.message || 'The document format or request is invalid. Please upload a PDF, JPG, or PNG.';
        } else if (response.status === 401) {
          errorMessage = errorData.message || 'Document verification is temporarily unavailable. Please try again later.';
        } else if (response.status === 403) {
          errorMessage = errorData.message || 'Document verification is temporarily unavailable. Please try again later.';
                } else if (response.status === 429) {
          errorMessage = errorData.message || 'Document verification is temporarily busy. Please wait a few minutes and try again.';
        } else if (response.status >= 500) {
          errorMessage = errorData.message || 'Document verification is temporarily unavailable. Please try again later.';
        }

        // A 429 is a limit, not a blip: retrying within the hour only spends more of it.
        if (response.status >= 500) {
          throw new DocumentAITransientError(errorMessage, response.status);
        }
        if ([401, 403, 429].includes(response.status)) {
          throw new DocumentAIServiceError(errorMessage, response.status);
        }
        throw new Error(errorMessage);
      }

      const data = await response.json();
      console.log('Document AI API response received successfully');
      return data as DocumentAIResponse;

    } catch (error) {
      clearTimeout(timeoutId);
      
            if (error instanceof Error && error.name === 'AbortError') {
        console.error('Document AI API call aborted:', error.message);
        throw new DocumentAITransientError(`Request timeout: ${error.message || 'The request took too long to complete'}`, 0);
      }
      if (error instanceof TypeError) {
        // fetch() rejects with a TypeError on network failure
        throw new DocumentAITransientError('Connection issue while contacting document verification', 0);
      }

      console.error('Document AI API call failed:', error);
      throw error;
    }
  }

  /**
   * Check rate limits
   */
  private async checkRateLimit(): Promise<void> {
    const now = Date.now();
    const windowStart = now - 60000; // 1 minute window
    const key = 'document_ai_api';

    // Get current requests in window
    const requests = this.rateLimiter.get(key) || [];
    const recentRequests = requests.filter(timestamp => timestamp > windowStart);

    // Check if we're at the limit (60 requests per minute for Document AI)
    if (recentRequests.length >= 60) {
      const oldestRequest = Math.min(...recentRequests);
      const waitTime = oldestRequest + 60000 - now;
      
      throw GeminiErrorHandler.createError(
        ErrorCode.API_RATE_LIMITED,
        `Rate limit exceeded. Wait ${Math.ceil(waitTime / 1000)} seconds`,
        { waitTime },
        true
      );
    }

    // Add current request
    recentRequests.push(now);
    this.rateLimiter.set(key, recentRequests);
  }
}

// Export singleton instance
export const documentAIOCREngine = new DocumentAIOCREngine();
