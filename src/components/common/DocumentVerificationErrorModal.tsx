import React from 'react';
import { XCircle, AlertTriangle, FileText, RefreshCw, X } from 'lucide-react';

interface DocumentVerificationError {
  code: string;
  message: string;
  details?: {
    field?: string;
    expected?: string;
    actual?: string;
    reason?: string;
  }[];
}

interface DocumentVerificationErrorModalProps {
  isOpen: boolean;
  onClose: () => void;
  onRetry?: () => void;
  error: DocumentVerificationError;
  documentType?: 'cac' | 'nin' | 'document';
}

export const DocumentVerificationErrorModal: React.FC<DocumentVerificationErrorModalProps> = ({
  isOpen,
  onClose,
  onRetry,
  error,
  documentType = 'document'
}) => {
  if (!isOpen) return null;

  const getErrorTitle = () => {
    switch (error.code) {
      case 'OCR_FAILED':
        return 'We could not read this document';
      case 'VERIFICATION_FAILED':
        return 'This document does not match the form';
      case 'DATA_MISMATCH':
        return 'Some details on the document are different';
      case 'UNSUPPORTED_FORMAT':
        return 'This file type cannot be used';
      case 'FILE_TOO_LARGE':
        return 'This file is too large';
      case 'CORRUPTED_FILE':
        return 'This file cannot be opened';
      case 'PROCESSING_TIMEOUT':
        return 'Checking the document took too long';
      default:
        return 'We could not check this document';
    }
  };

  const getErrorIcon = () => {
    switch (error.code) {
      case 'OCR_FAILED':
      case 'CORRUPTED_FILE':
        return <FileText className="w-6 h-6 text-destructive" />;
      case 'VERIFICATION_FAILED':
      case 'DATA_MISMATCH':
        return <XCircle className="w-6 h-6 text-destructive" />;
      case 'PROCESSING_TIMEOUT':
        return <AlertTriangle className="w-6 h-6 text-warning" />;
      default:
        return <XCircle className="w-6 h-6 text-destructive" />;
    }
  };

  const getHelpfulSuggestions = () => {
    switch (error.code) {
      case 'OCR_FAILED':
        return [
          'Ensure the document is clear and not blurry',
          'Check that the text is not too small or faded',
          'Try scanning at a higher resolution',
          'Make sure the document is well-lit in the photo'
        ];
      case 'VERIFICATION_FAILED':
      case 'DATA_MISMATCH':
        return [
          'Double-check that you uploaded the correct document',
          'Verify that the information in your form matches the document exactly',
          'Check for typos in names, dates, or numbers',
          'Ensure the document belongs to the person/company in the form'
        ];
      case 'UNSUPPORTED_FORMAT':
        return [
          'Use PDF, PNG, or JPEG format only',
          'Convert your document to a supported format',
          'Avoid using HEIC, WEBP, or other uncommon formats'
        ];
      case 'FILE_TOO_LARGE':
        return [
          'Compress your document to reduce file size',
          'Use a lower resolution when scanning',
          `Keep file size under ${documentType === 'cac' ? '50MB' : '10MB'}`
        ];
      case 'CORRUPTED_FILE':
        return [
          'Try uploading the document again',
          'Re-scan or re-photograph the document',
          'Check that the file opens correctly on your device'
        ];
      case 'PROCESSING_TIMEOUT':
        return [
          'Try uploading a smaller file',
          'Ensure you have a stable internet connection',
          'Try again during off-peak hours'
        ];
      default:
        return [
          'Check your internet connection',
          'Try uploading the document again',
          'Contact support if the problem persists'
        ];
    }
  };

  const titleId = 'document-verification-error-title';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-2xl border border-border bg-white text-foreground shadow-lg"
      >
        <div className="p-5 sm:p-6">
          {/* Header */}
          <div className="mb-4 flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-destructive-soft [&_svg]:h-5 [&_svg]:w-5" aria-hidden>
              {getErrorIcon()}
            </span>
            <div className="min-w-0 flex-1">
              <h3 id={titleId} className="text-lg font-semibold leading-snug">
                {getErrorTitle()}
              </h3>
              <p className="mt-1 text-[15px] text-muted-foreground">
                {error.message}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="-mr-2 -mt-2 flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
            >
              <X className="h-5 w-5" aria-hidden />
            </button>
          </div>

          {/* Specific field errors */}
          {error.details && error.details.length > 0 && (
            <div className="mb-4">
              <h4 className="mb-2 text-sm font-semibold">
                What did not match
              </h4>
              <ul className="space-y-2">
                {error.details.map((detail, index) => (
                  <li key={index} className="rounded-xl border border-destructive-line bg-destructive-soft p-3">
                    {detail.field && (
                      <p className="text-sm font-semibold text-destructive">
                        {detail.field}
                      </p>
                    )}
                    {detail.reason && (
                      <p className="mt-1 text-sm text-muted-foreground">
                        {detail.reason}
                      </p>
                    )}
                    {detail.expected && detail.actual && (
                      <dl className="mt-2 space-y-1 text-[13px] text-muted-foreground">
                        <div>
                          <dt className="inline font-semibold">Expected:</dt> <dd className="inline">{detail.expected}</dd>
                        </div>
                        <div>
                          <dt className="inline font-semibold">Found:</dt> <dd className="inline">{detail.actual}</dd>
                        </div>
                      </dl>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Helpful suggestions */}
          <div className="mb-6">
            <h4 className="mb-2 text-sm font-semibold">
              What you can try
            </h4>
            <ul className="list-disc space-y-1 pl-5 text-[15px] text-muted-foreground marker:text-subtle">
              {getHelpfulSuggestions().map((suggestion, index) => (
                <li key={index}>{suggestion}</li>
              ))}
            </ul>
          </div>

          {/* Actions */}
          <div className="flex flex-col-reverse gap-2 sm:flex-row">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex min-h-[48px] flex-1 items-center justify-center rounded-xl border border-input bg-white px-4 font-semibold hover:border-primary hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
            >
              Close
            </button>
            {onRetry && (
              <button
                type="button"
                onClick={() => {
                  onRetry();
                  onClose();
                }}
                className="inline-flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-xl bg-primary px-4 font-semibold text-white hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:ring-offset-2"
              >
                <RefreshCw className="h-4 w-4" aria-hidden />
                Try again
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};