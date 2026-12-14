import React from 'react';
import { Label } from '@/components/ui/label';
import { DocumentUploadSection } from '@/components/gemini/DocumentUploadSection';
import type { VerificationResult } from '@/types/geminiDocumentVerification';

interface VerifiedDocumentUploadProps {
  fieldName: string;
  formId: string;
  label: string;
  documentType: 'cac' | 'individual' | 'naicom';
  verificationFormData: Record<string, unknown>;
  formMethods: any;
  uploadedFiles: Record<string, File>;
  setUploadedFiles: React.Dispatch<React.SetStateAction<Record<string, File>>>;
  required?: boolean;
}

/**
 * Shared CDD document control. A required upload is not treated as verified
 * merely because a file was selected: Document AI must process and match it.
 */
const VerifiedDocumentUpload: React.FC<VerifiedDocumentUploadProps> = ({
  fieldName,
  formId,
  label,
  documentType,
  verificationFormData,
  formMethods,
  uploadedFiles,
  setUploadedFiles,
  required = true,
}) => {
  const statusField = `${fieldName}VerificationStatus`;
  const resultField = `${fieldName}Verification`;
  const error = formMethods.formState.errors[fieldName];

  return (
    <div className="space-y-2">
      <Label className="text-foreground">
        {label} {required && <span className="required-asterisk" aria-hidden>*</span>}
        {required && <span className="sr-only"> (required)</span>}
      </Label>
      <DocumentUploadSection
        formId={formId}
        documentType={documentType}
        formData={verificationFormData}
        currentFile={uploadedFiles[fieldName] || null}
        verificationResult={formMethods.watch(resultField) || null}
        onVerificationComplete={(result: VerificationResult) => {
          formMethods.setValue(resultField, result, { shouldDirty: true });
          const hasCriticalMismatch = (result.mismatches || []).some((m) => m.isCritical);
          const status = result.isMatch ? 'verified' : hasCriticalMismatch ? 'failed' : 'inconclusive';
          formMethods.setValue(statusField, status, { shouldDirty: true });
          if (status !== 'failed') formMethods.clearErrors(fieldName);
        }}
        onStatusChange={(status) => {
          formMethods.setValue(statusField, status, { shouldDirty: true });
          if (status === 'failed') {
            formMethods.setError(fieldName, {
              type: 'document-verification',
              message: 'The uploaded document does not match the information entered in the form.',
            });
          } else {
            formMethods.clearErrors(fieldName);
          }
        }}
        onFileSelect={(file) => {
          setUploadedFiles(previous => ({ ...previous, [fieldName]: file }));
          formMethods.setValue(fieldName, file, { shouldDirty: true, shouldValidate: true });
        }}
        onFileRemove={() => {
          setUploadedFiles(previous => {
            const next = { ...previous };
            delete next[fieldName];
            return next;
          });
          formMethods.setValue(fieldName, undefined, { shouldDirty: true, shouldValidate: true });
          formMethods.setValue(statusField, 'idle');
          formMethods.setValue(resultField, null);
        }}
      />
      {error && <p role="alert" className="text-sm font-medium text-destructive">{error.message?.toString()}</p>}
    </div>
  );
};

export default VerifiedDocumentUpload;
