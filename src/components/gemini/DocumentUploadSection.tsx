// Document Upload Section Component - drag-and-drop interface with real-time verification

import React, { useState, useCallback, useRef } from 'react';

/**
 * verified     - Document AI read the document and it matches the form.
 * failed       - Document AI read the document and it contradicts the form (blocks submission).
 * inconclusive - verification could not be completed (service outage, timeout, unreadable scan,
 *                or a bug). Submission continues and compliance reviews the document manually.
 */
export type DocumentVerificationStatus = 'idle' | 'uploading' | 'processing' | 'verified' | 'failed' | 'inconclusive';

// Definitive rejections of what the customer uploaded (wrong document, unreadable format). Everything
// else (outage, timeout, bug) is our problem and must never block the customer.
/** Thrown when the processor has definitively rejected the customer's document (their problem to fix). */
class DefinitiveRejection extends Error {}

/**
 * Shown when the check could not run on our side (service down or not set up, busy, network):
 * the customer is not told their document is unreadable, and may continue.
 */
export const DOCUMENT_CHECK_UNAVAILABLE_MESSAGE =
  "We couldn't check this document automatically right now. You can still continue; our team will check it.";

const DEFINITIVE_ERROR_CODES = new Set(['VERIFICATION_FAILED', 'UNSUPPORTED_FORMAT', 'FILE_TOO_LARGE', 'CORRUPTED_FILE', 'INVALID_DOCUMENT_TYPE']);
// Problems on our side (limits, outages, timeouts, unknown failures). These never reject the
// customer's document, even when the processor marks them not retryable: a 429 from the backend's
// rate limit or daily cap (audit S-23) arrives as UNKNOWN_ERROR with retryable false.
const SERVICE_ERROR_CODES = new Set([
  'UNKNOWN_ERROR', 'API_UNAVAILABLE', 'API_RATE_LIMITED', 'API_AUTHENTICATION_FAILED', 'API_QUOTA_EXCEEDED',
  'OFFICIAL_RECORDS_UNAVAILABLE', 'PROCESSING_TIMEOUT', 'PROCESSING_INTERRUPTED', 'CONCURRENT_LIMIT_EXCEEDED',
  'STORAGE_ERROR', 'DATABASE_ERROR', 'NETWORK_ERROR',
]);

const isClientSideRejection = (message: string) =>
  /invalid|unsupported|format|too large|corrupt|password|not the requested|wrong document|does not appear to be|not a valid|could not read|unreadable|could not extract text/i.test(message);
import { Upload, FileText, CheckCircle, XCircle, AlertCircle, Loader2 } from 'lucide-react';
import { documentProcessor } from '../../services/geminiDocumentProcessor';
import { formSubmissionController } from '../../services/geminiFormSubmissionController';
import { mismatchAnalyzer } from '../../services/geminiMismatchAnalyzer';
import { 
  ProcessingResult, 
  VerificationResult, 
  MismatchAnalysis 
} from '../../types/geminiDocumentVerification';
import { BRAND } from '@/theme/brand';

interface DocumentUploadSectionProps {
  formId: string;
  documentType: 'cac' | 'individual' | 'naicom';
  formData?: any;
  onVerificationComplete?: (result: VerificationResult) => void;
  onStatusChange?: (status: DocumentVerificationStatus) => void;
  onFileSelect?: (file: File) => void; // New: for form integration
  onFileRemove?: () => void; // New: for form integration
  currentFile?: File | null; // New: for showing existing file
  verificationResult?: VerificationResult | null; // New: for restoring verification state
  disabled?: boolean;
  className?: string;
}

interface UploadState {
  status: DocumentVerificationStatus;
  file?: File;
  progress: number;
  result?: ProcessingResult;
  analysis?: MismatchAnalysis;
  error?: string;
}

export const DocumentUploadSection: React.FC<DocumentUploadSectionProps> = ({
  formId,
  documentType,
  formData,
  onVerificationComplete,
  onStatusChange,
  onFileSelect,
  onFileRemove,
  currentFile,
  verificationResult,
  disabled = false,
  className = ''
}) => {
  const [uploadState, setUploadState] = useState<UploadState>({
    status: 'idle',
    progress: 0
  });
  
  const fileInputRef = useRef<HTMLInputElement>(null);
  const dropZoneRef = useRef<HTMLDivElement>(null);
  const previousCurrentFileRef = useRef<File | null | undefined>(currentFile);

  // Debug: Log component state changes (for development only)
  React.useEffect(() => {
    // Only log in development mode
    if (process.env.NODE_ENV === 'development') {
      console.log('📊 DocumentUploadSection state changed:', {
        status: uploadState.status,
        progress: uploadState.progress,
        hasFile: !!uploadState.file,
        fileName: uploadState.file?.name,
        disabled,
        documentType,
        hasFormData: !!formData,
        hasError: !!uploadState.error
      });
    }
  }, [uploadState, disabled, documentType, formData]);

  // Check for existing file on mount or when currentFile changes
  React.useEffect(() => {
    const previousCurrentFile = previousCurrentFileRef.current;
    previousCurrentFileRef.current = currentFile;

    if (currentFile && uploadState.status === 'idle' && !uploadState.file) {
      // Check if we have a verification result to restore
      if (verificationResult && verificationResult.isMatch) {
        // Restore the file AND verification state
        setUploadState({
          status: 'verified',
          file: currentFile,
          progress: 100,
          result: {
            success: true,
            verificationResult: verificationResult,
            processingId: `restored_${Date.now()}`
          }
        });
        onStatusChange?.('verified');
      } else {
        // Restore the file but show as uploaded (not verified)
        setUploadState({
          status: 'idle',
          file: currentFile,
          progress: 0
        });
      }
    } else if (previousCurrentFile && !currentFile && uploadState.status !== 'uploading' && uploadState.status !== 'processing') {
      // Reset only for an actual parent-driven file removal. A failed verification
      // must remain visible even when the parent started with no currentFile.
      setUploadState({
        status: 'idle',
        progress: 0
      });
      onStatusChange?.('idle');
    }
  }, [currentFile, verificationResult, uploadState.status, uploadState.file, onStatusChange]);

  // Handle file selection
  const handleFileSelect = useCallback(async (file: File) => {
    if (disabled) {
      return;
    }

    // Validate file size (5MB limit as mentioned in UI)
    const maxSizeBytes = 5 * 1024 * 1024; // 5MB
    if (file.size > maxSizeBytes) {
      setUploadState({
        status: 'failed',
        file,
        progress: 0,
        error: `File size (${(file.size / (1024 * 1024)).toFixed(1)} MB) exceeds the 5MB limit. Please upload a smaller file.`
      });
      onStatusChange?.('failed');
      return;
    }

    // Validate file type
    const allowedTypes = ['application/pdf', 'image/jpeg', 'image/jpg', 'image/png'];
    const fileExtension = file.name.toLowerCase().split('.').pop();
    const allowedExtensions = ['pdf', 'jpg', 'jpeg', 'png'];
    
    if (!allowedTypes.includes(file.type) && !allowedExtensions.includes(fileExtension || '')) {
      setUploadState({
        status: 'failed',
        file,
        progress: 0,
        error: `File type not supported. Please upload a PDF, JPG, or PNG file. Current file type: ${file.type || 'unknown'}`
      });
      onStatusChange?.('failed');
      return;
    }

    // Only log in development mode
    if (process.env.NODE_ENV === 'development') {
      console.log('🔄 Starting document upload:', {
        fileName: file.name,
        fileSize: file.size,
        documentType,
        formId,
        hasFormData: !!formData
      });
    }

    // Start with uploading state and show progress immediately
    setUploadState({
      status: 'uploading',
      file,
      progress: 5
    });

    onStatusChange?.('uploading');
    // Persist the accepted file immediately. Verification can fail independently,
    // but the UI and eventual form submission must retain the selected filename.
    onFileSelect?.(file);

    try {
      // Simulate upload progress with more visible steps
      setUploadState(prev => ({ ...prev, progress: 15 }));

      setUploadState(prev => ({ ...prev, progress: 25 }));

      setUploadState(prev => ({ ...prev, progress: 35 }));

      // Start processing
      setUploadState(prev => ({ ...prev, status: 'processing', progress: 45 }));
      onStatusChange?.('processing');

      // Simulate OCR processing progress with longer delays
      setUploadState(prev => ({ ...prev, progress: 55 }));

      setUploadState(prev => ({ ...prev, progress: 65 }));

      // Process document with error handling
      let result: ProcessingResult;
      try {
        result = await documentProcessor.processDocument(file, documentType, formData);
      } catch (processingError) {
        console.error('❌ Document processor failed:', processingError);
        
        // Check if it's a rate limit error and provide better messaging
        if (processingError instanceof Error && (
          processingError.message.includes('Rate limit exceeded') ||
          processingError.message.includes('Too many requests') ||
          processingError.message.includes('429') ||
          processingError.message.includes('quota') ||
          processingError.message.includes('RESOURCE_EXHAUSTED')
        )) {
          throw new Error('Service is temporarily busy. Please wait a few minutes and try again.');
        }
        
        // Check for other specific error types that should be shown to user
        if (processingError instanceof Error) {
          if (processingError.message.includes('network') || processingError.message.includes('connection')) {
            throw new Error('Connection issue. Please check your internet and try again.');
          } else if (processingError.message.includes('timeout')) {
            throw new Error('Processing took too long. Please try again with a smaller file.');
          } else if (processingError.message.includes('invalid') || processingError.message.includes('corrupt')) {
            throw new Error('Document appears to be corrupted or invalid. Please try uploading a different file.');
          } else if (processingError.message.includes('unsupported') || processingError.message.includes('format')) {
            throw new Error('Document format not supported. Please upload a PDF, JPG, or PNG file.');
          }
        }
        
        // For unknown errors, don't use fallback - show the actual error to user
        throw new Error(processingError instanceof Error ? processingError.message : 'Document processing failed. Please try again.');
      }

      // Simulate verification progress
      setUploadState(prev => ({ ...prev, progress: 80 }));

      if (result.success) {
        // Only log detailed info in development mode
        if (process.env.NODE_ENV === 'development') {
          console.log('✅ Document processing successful:', {
            hasVerificationResult: !!result.verificationResult,
            isMatch: result.verificationResult?.isMatch,
            confidence: result.verificationResult?.confidence,
            mismatchCount: result.verificationResult?.mismatches?.length || 0
          });
          
          // Log verification matching details
          if (result.verificationResult) {
            console.log('🔍 Verification result:', {
              success: result.verificationResult.success,
              isMatch: result.verificationResult.isMatch,
              confidence: result.verificationResult.confidence,
              mismatchCount: result.verificationResult.mismatches?.length || 0
            });
            
            if (result.verificationResult.mismatches && result.verificationResult.mismatches.length > 0) {
              console.log('📋 Mismatches found:', result.verificationResult.mismatches.map(m => ({
                field: m.field,
                isCritical: m.isCritical,
                reason: m.reason
              })));
            }
          }
        }

        // Analyze mismatches if any
        let analysis: MismatchAnalysis | undefined;
        if (result.verificationResult?.mismatches && result.verificationResult.mismatches.length > 0) {
          analysis = mismatchAnalyzer.analyzeMismatches(result.verificationResult.mismatches);
        }

        // Check verification result BEFORE updating form session
                if (result.verificationResult) {
          if (!result.verificationResult.isMatch) {
            const criticalMismatches = (result.verificationResult.mismatches || []).filter((m: any) => m.isCritical);
            if (criticalMismatches.length > 0) {
              // The document was read and definitively contradicts what was typed: block and explain.
              const mismatchReasons = criticalMismatches.map((m: any) => m.reason).join(', ');
              setUploadState({
                status: 'failed',
                file,
                progress: 100,
                result,
                analysis,
                error: `Verification failed: ${mismatchReasons}`
              });
              onStatusChange?.('failed');
              return;
            }
            // No definitive contradiction (low confidence, partial read): do not block.
            setUploadState({
              status: 'inconclusive',
              file,
              progress: 100,
              result,
              analysis,
              error: result.verificationResult.error || 'We could not confirm this document automatically. You can continue; our team will check it.'
            });
            onStatusChange?.('inconclusive');
            onFileSelect?.(file);
            return;
          }
        }

        // Update form submission controller if verification was performed and session exists
        if (result.verificationResult) {
          try {
            // Check if session exists before trying to update
            if (formSubmissionController.hasFormSession(formId)) {
              await formSubmissionController.updateDocumentVerification(
                formId,
                documentType,
                result.verificationResult
              );
            } else {
              // Only log in development mode
              if (process.env.NODE_ENV === 'development') {
                console.log('No form session found for formId:', formId, '- skipping form controller update');
              }
              // Don't fail - document verification can work without form session
            }
          } catch (sessionError) {
            // If session update fails, log error but don't fail the verification
            console.error('❌ Form session update failed:', sessionError);
            // Only log in development mode
            if (process.env.NODE_ENV === 'development') {
              console.log('Continuing with verification despite session update failure');
            }
            // Don't return early - continue to show success
          }
        }

        // Final progress update with longer delay
        setUploadState(prev => ({ ...prev, progress: 95 }));

        // SUCCESS CASE: Show success UI when isMatch is true
        // Set the verified state with all necessary data
        const verifiedState: UploadState = {
          status: 'verified',
          file,
          progress: 100,
          result,
          analysis
        };
        
        setUploadState(verifiedState);
        onStatusChange?.('verified');
        
        // Only call onVerificationComplete if there was actual verification against form data
        if (result.verificationResult) {
          onVerificationComplete?.(result.verificationResult);
        }

        // Log successful completion
        if (process.env.NODE_ENV === 'development') {
          console.log('✅ Workflow completed successfully:', {
            processingId: result.processingId,
            processingTime: Date.now() - new Date().getTime(),
            hasVerificationResult: !!result.verificationResult
          });
        }

      } else {
        // Processing failed - show specific error message. The processor reports either an error
        // object { code, message, retryable } or a plain string.
        const rawError: any = result.error;
        const errorCode: string | undefined = typeof rawError === 'object' && rawError ? rawError.code : undefined;
        const rawMessage: string = typeof rawError === 'string' ? rawError : rawError?.message || '';
        let errorMessage = rawMessage || 'Document processing failed';
        const serviceProblem = Boolean(errorCode && SERVICE_ERROR_CODES.has(errorCode));
        const definitive = !serviceProblem && (
          (errorCode ? DEFINITIVE_ERROR_CODES.has(errorCode) : false)
          || (rawError?.retryable === false && Boolean(errorCode))
          || isClientSideRejection(rawMessage)
        );
        // An outage, a limit or an unknown failure on our side: never blame the document.
        if (!definitive) throw new Error(DOCUMENT_CHECK_UNAVAILABLE_MESSAGE);
        
        // Provide user-friendly error messages
        if (result.error?.code === 'OCR_FAILED') {
          errorMessage = 'Could not extract text from document. Please ensure the document is clear and readable.';
        } else if (result.error?.code === 'VERIFICATION_FAILED') {
          errorMessage = result.error.message || 'Document verification failed. Please check that the document matches your form data.';
        } else if (result.error?.code === 'UNSUPPORTED_FORMAT') {
          errorMessage = 'Document format not supported. Please upload a PDF, JPG, or PNG file.';
        } else if (result.error?.code === 'FILE_TOO_LARGE') {
          errorMessage = 'Document file is too large. Please upload a smaller file.';
        } else if (result.error?.code === 'CORRUPTED_FILE') {
          errorMessage = 'Document appears to be corrupted. Please try uploading a different file.';
        } else if (result.error?.code === 'PROCESSING_TIMEOUT') {
          errorMessage = 'Document processing timed out. Please try again with a smaller file.';
        } else if (result.error?.message?.includes('Rate limit exceeded') || 
                   result.error?.message?.includes('Too many requests') ||
                   result.error?.message?.includes('429') ||
                   result.error?.message?.includes('quota') ||
                   result.error?.message?.includes('RESOURCE_EXHAUSTED')) {
                    errorMessage = 'Service is temporarily busy. Please wait a few minutes and try again.';
        }
        throw definitive ? new DefinitiveRejection(errorMessage) : new Error(errorMessage);
      }
    } catch (error) {
      // Always log errors for debugging, but keep them concise
      console.error('❌ Document processing failed:', {
        error: error instanceof Error ? error.message : 'Unknown error',
        fileName: file.name,
        documentType
      });
      
      let errorMessage = error instanceof Error ? error.message : 'Document processing failed. Please try again.';
      
      // Provide user-friendly error messages for common issues
      if (errorMessage.includes('Rate limit exceeded') || 
          errorMessage.includes('Too many requests') || 
          errorMessage.includes('429') ||
          errorMessage.includes('quota') ||
          errorMessage.includes('RESOURCE_EXHAUSTED')) {
        errorMessage = 'Service is temporarily busy. Please wait a few minutes and try again.';
      } else if (errorMessage.includes('timeout')) {
        errorMessage = 'Processing took too long. Please try again with a smaller file.';
      } else if (errorMessage.includes('network') || errorMessage.includes('connection')) {
        errorMessage = 'Connection issue. Please check your internet and try again.';
      }
      
            if (error instanceof DefinitiveRejection || isClientSideRejection(errorMessage)) {
        setUploadState({
          status: 'failed',
          file,
          progress: 0,
          error: errorMessage
        });
        onStatusChange?.('failed');
        return;
      }
      // Anything else is our problem, not the customer's (5xx, network, timeouts, limits): keep the
      // file, let them continue, and say so in neutral words.
      setUploadState({
        status: 'inconclusive',
        file,
        progress: 100,
        error: DOCUMENT_CHECK_UNAVAILABLE_MESSAGE
      });
      onStatusChange?.('inconclusive');
      onFileSelect?.(file);
    }
  }, [disabled, documentType, formId, formData, onFileSelect, onStatusChange, onVerificationComplete]);

  // Handle drag and drop
  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
  }, []);

  const handleDragEnter = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
  }, []);

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
  }, []);

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();

    if (disabled) {
      return;
    }

    const files = Array.from(e.dataTransfer.files);
    if (files.length === 0) {
      // Show error if no files were dropped
      setUploadState({
        status: 'failed',
        progress: 0,
        error: 'No files detected. Please try dropping a file again.'
      });
      onStatusChange?.('failed');
      return;
    }
    
    if (files.length > 1) {
      // Show error if multiple files were dropped
      setUploadState({
        status: 'failed',
        progress: 0,
        error: 'Please drop only one file at a time.'
      });
      onStatusChange?.('failed');
      return;
    }
    
    handleFileSelect(files[0]);
  }, [disabled, handleFileSelect, onStatusChange]);

  // Handle file input change
  const handleFileInputChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    
    if (!files || files.length === 0) {
      // User cancelled file selection - no error needed
      return;
    }
    
    if (files.length > 1) {
      // Multiple files selected (shouldn't happen with single file input, but just in case)
      setUploadState({
        status: 'failed',
        progress: 0,
        error: 'Please select only one file.'
      });
      onStatusChange?.('failed');
      e.target.value = '';
      return;
    }
    
    handleFileSelect(files[0]);
    
    // Reset the input value so the same file can be selected again
    e.target.value = '';
  }, [handleFileSelect, onStatusChange]);

  // Handle click to select file
  const handleClick = useCallback(() => {
    if (disabled) {
      return;
    }
    
    if (uploadState.status !== 'idle') {
      return;
    }
    
    fileInputRef.current?.click();
  }, [disabled, uploadState.status]);

  // Retry upload
  const handleRetry = useCallback(() => {
    if (uploadState.file) {
      handleFileSelect(uploadState.file);
    } else {
      setUploadState({ status: 'idle', progress: 0 });
      onStatusChange?.('idle');
    }
  }, [uploadState.file, handleFileSelect, onStatusChange]);

  const handleSelectDifferentDocument = useCallback(() => {
    setUploadState({ status: 'idle', progress: 0 });
    if (fileInputRef.current) fileInputRef.current.value = '';
    onFileRemove?.();
    onStatusChange?.('idle');
    window.setTimeout(() => fileInputRef.current?.click(), 0);
  }, [onFileRemove, onStatusChange]);

  // Get status icon
  const getStatusIcon = () => {
    switch (uploadState.status) {
      case 'uploading':
      case 'processing':
        return (
          <div className="relative">
            <Loader2 className="w-10 h-10 text-info animate-spin" />
            <div className="absolute inset-0 w-10 h-10 border-3 border-info border-t-transparent rounded-full animate-spin" 
                 style={{ animationDuration: '3s', animationDirection: 'reverse' }} />
          </div>
        );
      case 'verified':
        // Check if verification actually succeeded (isMatch: true)
        const isVerificationSuccess = uploadState.result?.verificationResult?.isMatch === true;
        
        if (isVerificationSuccess) {
          // SUCCESS: Show green checkmark
          return <CheckCircle className="w-10 h-10 text-success" />;
        } else if (uploadState.error) {
          // WARNING: Show yellow alert for low confidence or other warnings
          return <AlertCircle className="w-10 h-10 text-warning" />;
        } else {
          // Default verified state
          return <CheckCircle className="w-10 h-10 text-success" />;
        }
      case 'failed':
        return <XCircle className="w-10 h-10 text-destructive" />;
      case 'inconclusive':
        return <AlertCircle className="w-10 h-10 text-warning" />;
      default:
        return <Upload className="w-10 h-10 text-line-strong" />;
    }
  };

  // Get status message
  const getStatusMessage = () => {
    switch (uploadState.status) {
      case 'uploading':
        if (uploadState.progress < 20) {
          return 'Starting upload...';
        } else if (uploadState.progress < 40) {
          return 'Uploading document...';
        } else {
          return 'Upload complete, preparing for processing...';
        }
      case 'processing':
        if (uploadState.progress < 60) {
          return 'Extracting text from document...';
        } else if (uploadState.progress < 80) {
          return 'Verifying document data...';
        } else if (uploadState.progress < 95) {
          return 'Finalizing verification...';
        } else {
          return 'Almost complete...';
        }
      case 'verified':
        // Check if verification actually succeeded (isMatch: true)
        const isVerificationSuccess = uploadState.result?.verificationResult?.isMatch === true;
        
        if (isVerificationSuccess) {
          // SUCCESS: Show success message
          return 'Document successfully verified';
        } else if (uploadState.error) {
          // WARNING: Show warning message
          return 'Document processed with warnings';
        } else {
          // Default verified message
          return 'Document successfully verified';
        }
      case 'failed':
        return getDetailedErrorMessage();
      default:
        return `Upload your ${documentType === 'cac' ? 'CAC certificate' : documentType === 'naicom' ? 'NAICOM certificate' : 'identification document'} here or click to browse`;
    }
  };

  // Get detailed error message based on error type
  const getDetailedErrorMessage = () => {
    if (!uploadState.error) {
      return 'Document processing failed';
    }

    // Check if it's a verification failure with specific field mismatches
    if (uploadState.result?.verificationResult?.mismatches) {
      const mismatches = uploadState.result.verificationResult.mismatches;
      const criticalMismatches = mismatches.filter(m => m.isCritical);
      
      if (criticalMismatches.length > 0) {
        const fieldNames = criticalMismatches.map(m => m.field).join(', ');
        return `Document verification failed: ${fieldNames} ${criticalMismatches.length > 1 ? 'do not match' : 'does not match'} your form data`;
      }
    }

    // Return the original error message if it's already descriptive
    return uploadState.error;
  };

  // Get border color based on status
  const getBorderColor = () => {
    switch (uploadState.status) {
      case 'verified':
        // Check if verification actually succeeded (isMatch: true)
        const isVerificationSuccess = uploadState.result?.verificationResult?.isMatch === true;
        
        if (isVerificationSuccess) {
          // SUCCESS: Green border
          return 'border-success-line';
        } else if (uploadState.error) {
          // WARNING: Yellow border for low confidence or warnings
          return 'border-warning-line';
        } else {
          // Default verified state - green
          return 'border-success-line';
        }
      case 'failed':
        return 'border-destructive-line';
      case 'inconclusive':
        return 'border-warning-line';
      case 'processing':
      case 'uploading':
        return 'border-info';
      default:
        return 'border-input hover:border-line-strong';
    }
  };

  // Format value for display (handles Date objects and strings)
  const formatValueForDisplay = (value: any): string => {
    if (!value) return 'N/A';
    
    // If it's a Date object, format it as YYYY-MM-DD using local time
    if (value instanceof Date) {
      if (isNaN(value.getTime())) return 'Invalid Date';
      const year = value.getFullYear();
      const month = String(value.getMonth() + 1).padStart(2, '0');
      const day = String(value.getDate()).padStart(2, '0');
      return `${year}-${month}-${day}`;
    }
    
    // If it's a string that looks like a date in YYYY-MM-DD format, keep it as is
    if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
      return value;
    }
    
    // If it's a string that looks like DD/MM/YYYY, convert to YYYY-MM-DD
    if (typeof value === 'string') {
      const ddmmyyyyMatch = value.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
      if (ddmmyyyyMatch) {
        const [, day, month, year] = ddmmyyyyMatch;
        return `${year}-${month}-${day}`;
      }
    }
    
    // For everything else, convert to string
    return String(value);
  };

  return (
    <div className={`space-y-4 ${className}`}>
      {/* Upload Zone */}
      <div
        ref={dropZoneRef}
        className={`
          relative border-2 border-dashed rounded-lg p-8 text-center transition-colors
          ${getBorderColor()}
          ${disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}
          ${uploadState.status === 'idle' ? 'hover:bg-background' : ''}
          ${(uploadState.status === 'uploading' || uploadState.status === 'processing') ? 'animate-pulse' : ''}
        `}
        onDragOver={handleDragOver}
        onDragEnter={handleDragEnter}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        onClick={uploadState.status === 'verified' ? undefined : handleClick}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept=".pdf,.jpg,.jpeg,.png"
          onChange={handleFileInputChange}
          className="hidden"
          disabled={disabled}
        />

        <div className="flex flex-col items-center space-y-4">
          {getStatusIcon()}
          
          <div>
            <p className="text-lg font-medium text-foreground">
              {getStatusMessage()}
            </p>
            
            {uploadState.status === 'idle' && (
              <p className="text-sm text-subtle mt-2">
                Upload your {documentType === 'cac' ? 'CAC certificate' : documentType === 'naicom' ? 'NAICOM certificate' : 'identification document'} for verification.
                Supports PDF, JPG, PNG files up to 5MB
              </p>
            )}
          </div>

          {/* Progress Bar */}
          {(uploadState.status === 'uploading' || uploadState.status === 'processing') && (
            <div className="w-full max-w-md">
              <div className="bg-border rounded-full h-4 mb-3 shadow-inner">
                <div 
                  className={`h-4 rounded-full transition-all duration-1000 ease-out ${
                    uploadState.status === 'uploading' ? 'bg-info' : 'bg-success'
                  } ${uploadState.progress > 0 ? 'shadow-sm' : ''}`}
                  style={{ 
                    width: `${Math.max(uploadState.progress, 5)}%`,
                    background: uploadState.status === 'uploading' 
                      ? `linear-gradient(90deg, ${BRAND.info}, ${BRAND.info})` 
                      : `linear-gradient(90deg, ${BRAND.success}, ${BRAND.success})`
                  }}
                />
              </div>
              <div className="flex justify-between text-sm text-ink-soft font-medium">
                <span>{uploadState.progress}% complete</span>
                <span className="text-right">
                  {uploadState.status === 'uploading' ? 
                    (uploadState.progress < 20 ? 'Starting upload...' :
                     uploadState.progress < 40 ? 'Uploading file...' : 'Upload complete') :
                   uploadState.progress < 60 ? 'Reading document...' :
                   uploadState.progress < 80 ? 'Verifying data...' : 'Almost done...'}
                </span>
              </div>
            </div>
          )}

          {/* File Info */}
          {uploadState.file && (
            <div className="flex items-center justify-center space-x-2 text-sm text-muted-foreground">
              <FileText className="w-4 h-4" />
              <span>{uploadState.file.name}</span>
              <span>({(uploadState.file.size / (1024 * 1024)).toFixed(1)} MB)</span>
            </div>
          )}

          {/* Success Actions - Show when verified and isMatch is true */}
          {uploadState.status === 'verified' && uploadState.result?.verificationResult?.isMatch === true && (
            <div className="mt-4 space-y-2">
              <div className="bg-success-soft border border-success-line rounded-lg p-3">
                <p className="text-sm text-success font-medium">
                  ✓ Document verified successfully
                </p>
                <p className="text-xs text-success mt-1">
                  File is ready for submission
                </p>
              </div>
              
              <button
                type="button"
                onClick={handleSelectDifferentDocument}
                className="text-sm text-destructive hover:text-destructive-strong hover:underline transition-colors"
              >
                Remove and upload different document
              </button>
            </div>
          )}
        </div>
      </div>



      {/* Low Confidence Warning */}
      {uploadState.status === 'verified' && uploadState.error && (
        <div className="bg-warning-soft border border-warning-line rounded-lg p-4">
          <div className="flex items-start space-x-3">
            <AlertCircle className="w-5 h-5 text-warning mt-0.5" />
            <div className="flex-1">
              <h4 className="font-medium text-warning-strong">Verification Warning</h4>
              <p className="text-sm text-warning-strong mt-1">{uploadState.error}</p>
              
              <button
                type="button"
                onClick={handleSelectDifferentDocument}
                className="mt-3 text-sm bg-warning-soft hover:bg-warning-line text-warning-strong px-3 py-1 rounded transition-colors"
              >
                Try Different Document
              </button>
            </div>
          </div>
        </div>
      )}

      {uploadState.status === 'inconclusive' && (
        <div className="bg-warning-soft border border-warning-line rounded-lg p-4">
          <div className="flex items-start space-x-3">
            <AlertCircle className="w-5 h-5 text-warning mt-0.5" />
            <div className="flex-1">
              <h4 className="font-medium text-warning-strong">Document kept, automatic check unavailable</h4>
              <p className="text-sm text-warning-strong mt-1">{uploadState.error}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={handleRetry}
                  className="text-sm bg-warning-soft hover:bg-warning-line text-warning-strong px-3 py-1 rounded transition-colors"
                >
                  Try the check again
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      {/* Error Display */}
      {uploadState.status === 'failed' && (
        <div className="bg-destructive-soft border border-destructive-line rounded-lg p-4">
          <div className="flex items-start space-x-3">
            <XCircle className="w-5 h-5 text-destructive mt-0.5" />
            <div className="flex-1">
              <h4 className="font-medium text-destructive-strong">Document Verification Failed</h4>
              <p className="text-sm text-destructive-strong mt-1">{getDetailedErrorMessage()}</p>
              
              {/* Show specific field mismatches if available */}
              {uploadState.result?.verificationResult?.mismatches && (
                <div className="mt-3 space-y-2">
                  <p className="text-sm font-medium text-destructive-strong">Issues found:</p>
                  {uploadState.result.verificationResult.mismatches
                    .filter(m => m.isCritical)
                    .map((mismatch, index) => (
                      <div key={index} className="bg-destructive-soft rounded p-2">
                        <p className="text-sm font-medium text-destructive-strong">{mismatch.field}</p>
                        <p className="text-xs text-destructive-strong">{mismatch.reason}</p>
                        {(mismatch as any).expectedValue && (mismatch as any).extractedValue && (
                          <div className="text-xs text-destructive mt-1">
                            <span>Expected: {formatValueForDisplay((mismatch as any).expectedValue)}</span><br />
                            <span>Found: {formatValueForDisplay((mismatch as any).extractedValue)}</span>
                          </div>
                        )}
                      </div>
                    ))}
                </div>
              )}
              
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={handleRetry}
                  className="text-sm bg-destructive-soft hover:bg-destructive-line text-destructive-strong px-3 py-1 rounded transition-colors"
                >
                  Retry same document
                </button>
                <button
                  type="button"
                  onClick={handleSelectDifferentDocument}
                  className="text-sm bg-white hover:bg-destructive-soft border border-destructive-line text-destructive-strong px-3 py-1 rounded transition-colors"
                >
                  Choose a different document
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Mismatch Details */}
      {uploadState.analysis && uploadState.analysis.totalMismatches > 0 && (
        <div className="bg-warning-soft border border-warning-line rounded-lg p-4">
          <div className="flex items-start space-x-3">
            <AlertCircle className="w-5 h-5 text-warning mt-0.5" />
            <div className="flex-1">
              <h4 className="font-medium text-warning-strong">
                {uploadState.analysis.totalMismatches} Issue{uploadState.analysis.totalMismatches > 1 ? 's' : ''} Found
              </h4>
              
              <div className="mt-2 space-y-2">
                {uploadState.analysis.fieldAnalyses.map((field, index) => (
                  <div key={index} className="text-sm">
                    <p className="font-medium text-warning-strong">
                      {field.field}: {field.severity} issue
                    </p>
                    <p className="text-warning-strong">{field.explanation}</p>
                    <p className="text-warning text-xs mt-1">{field.suggestedResolution}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
