
import React, { useId, useRef, useState } from 'react';
import { Button } from '../ui/button';
import { Upload, File, X, Check, AlertCircle } from 'lucide-react';
import { cn } from '../../lib/utils';
import { toast } from '@/hooks/use-toast';
import {
  FILE_ACCEPT,
  MAX_FILE_SIZE_MB,
  FILE_SIZE_ERROR,
  FILE_EMPTY_ERROR,
  getFileExtension,
  isAllowedFile,
  mimeTypesForAccept,
} from '@/config/filePolicy';

const formatFileSize = (bytes: number) =>
  bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

interface FileUploadProps {
  onFileSelect: (file: File) => void;
  onFileRemove?: () => void;
  /** Narrower list of formats for this field; never wider than the shared policy. */
  accept?: string;
  /** Size ceiling in MB; capped at the shared policy maximum. */
  maxSize?: number;
  currentFile?: File | string;
  label?: string;
  required?: boolean;
  error?: string;
  documentType?: 'cac' | 'nin' | 'document';
}

const FileUpload: React.FC<FileUploadProps> = ({
  onFileSelect,
  onFileRemove,
  accept = FILE_ACCEPT,
  maxSize: requestedMaxSize,
  currentFile,
  label,
  required = false,
  error,
  documentType = 'document'
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const inputId = `file-${useId().replace(/:/g, '')}`;
  const [dragOver, setDragOver] = useState(false);

  const maxSize = Math.min(
    typeof requestedMaxSize === 'number' && requestedMaxSize > 0 ? requestedMaxSize : MAX_FILE_SIZE_MB,
    MAX_FILE_SIZE_MB,
  );

  const acceptedMimeTypes = mimeTypesForAccept(accept);

  const getDetailedErrorMessage = (errorType: string, details?: any) => {
    switch (errorType) {
      case 'INVALID_TYPE':
        return {
          title: 'Invalid File Format',
          description: `This form accepts: ${accept}. Please choose one of those file formats.`,
          suggestions: [
            'Use PDF for scanned documents',
            'Use PNG or JPG for photos',
            'Avoid HEIC, WEBP, or other formats'
          ]
        };
      case 'FILE_TOO_LARGE':
        return {
          title: 'File Too Large',
          description: `Your file is larger than ${maxSize}MB. Please reduce the file size.`,
          suggestions: [
            'Compress your PDF using online tools',
            'Reduce image quality when scanning',
            'Split large documents into smaller files'
          ]
        };
      case 'CORRUPTED_FILE':
        return {
          title: 'File Cannot Be Read',
          description: 'The file appears to be corrupted or damaged.',
          suggestions: [
            'Try uploading the file again',
            'Re-scan or re-photograph the document',
            'Check that the file opens correctly on your device'
          ]
        };
      default:
        return {
          title: 'Upload Failed',
          description: 'There was an error uploading your file. Please try again.',
          suggestions: [
            'Check your internet connection',
            'Try uploading a different file',
            'Contact support if the problem persists'
          ]
        };
    }
  };

  const showDetailedError = (errorType: string, details?: any) => {
    const errorInfo = getDetailedErrorMessage(errorType, details);
    
    toast({
      title: errorInfo.title,
      description: errorInfo.description,
      variant: 'destructive',
      duration: 8000,
    });
  };

  const handleFileSelect = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    
    const file = files[0];

    // Shared policy first: anything the backend would reject is rejected here.
    const policy = isAllowedFile(file);
    if (!policy.ok) {
      if (policy.reason === FILE_SIZE_ERROR) showDetailedError('FILE_TOO_LARGE');
      else if (policy.reason === FILE_EMPTY_ERROR) showDetailedError('CORRUPTED_FILE');
      else showDetailedError('INVALID_TYPE');
      return;
    }

    // Then this field's (possibly narrower) accept list and size ceiling.
    const matchesAccept = file.type
      ? acceptedMimeTypes.has(file.type.toLowerCase())
      : accept.toLowerCase().split(',').map(v => v.trim()).includes(getFileExtension(file.name));
    if (acceptedMimeTypes.size > 0 && !matchesAccept) {
      showDetailedError('INVALID_TYPE');
      return;
    }

    if (file.size > maxSize * 1024 * 1024) {
      showDetailedError('FILE_TOO_LARGE');
      return;
    }

    onFileSelect(file);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    handleFileSelect(e.dataTransfer.files);
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
  };

  const getFileName = () => {
    if (currentFile && typeof currentFile === 'object' && 'name' in currentFile) {
      return currentFile.name;
    }
    if (typeof currentFile === 'string') {
      return currentFile.split('/').pop() || 'file';
    }
    return null;
  };

  const fileName = getFileName();
  const fileSize = currentFile && typeof currentFile === 'object' && 'size' in currentFile
    ? formatFileSize(currentFile.size)
    : null;
  const formats = accept
    .split(',')
    .map(v => v.trim().replace(/^\./, '').toUpperCase())
    .filter(Boolean)
    .join(', ');

  const removeFile = () => {
    if (fileInputRef.current) fileInputRef.current.value = '';
    onFileRemove?.();
  };

  return (
    <div className="space-y-2">
      {label && (
        <label htmlFor={inputId} className="block text-sm font-medium text-foreground">
          {label} {required && <span className="required-asterisk" aria-hidden>*</span>}
          {required && <span className="sr-only"> (required)</span>}
        </label>
      )}

      {fileName ? (
        <div className={cn(
          "flex items-center gap-3 rounded-xl border bg-white px-3 py-2.5",
          error ? "border-destructive" : "border-input"
        )}>
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-muted" aria-hidden>
            <File className="h-4 w-4 text-muted-foreground" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[15px] font-medium text-foreground">{fileName}</p>
            <p className="flex items-center gap-1 text-[13px] text-muted-foreground">
              <Check className="h-3.5 w-3.5 text-success" aria-hidden />
              {fileSize ? `${fileSize} · ready to send` : 'Attached'}
            </p>
          </div>
          {onFileRemove && (
            <Button
              type="button"
              variant="ghost"
              onClick={removeFile}
              className="min-h-[44px] shrink-0 px-3 text-primary hover:bg-accent hover:text-primary"
            >
              <X aria-hidden />
              Remove<span className="sr-only"> {fileName}</span>
            </Button>
          )}
        </div>
      ) : (
        <div
          className={cn(
            "flex flex-col items-center gap-3 rounded-xl border-2 border-dashed bg-white px-4 py-5 text-center transition-colors sm:flex-row sm:text-left",
            dragOver ? "border-primary bg-accent" : "border-input",
            error ? "border-destructive bg-destructive-soft" : ""
          )}
          onDrop={handleDrop}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
        >
          <Upload className="h-6 w-6 shrink-0 text-muted-foreground" aria-hidden />
          <div className="min-w-0 flex-1">
            <p className="text-[15px] font-medium text-foreground">Take a photo or choose a file</p>
            <p className="mt-0.5 text-[13px] text-muted-foreground">
              {formats} · up to {maxSize} MB · or drag it here
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            onClick={() => fileInputRef.current?.click()}
            className="min-h-[44px] shrink-0"
          >
            Choose file
          </Button>
        </div>
      )}

      <input
        ref={fileInputRef}
        id={inputId}
        type="file"
        accept={accept}
        onChange={(e) => handleFileSelect(e.target.files)}
        className="hidden"
      />

      {error && (
        <p role="alert" className="flex items-center gap-1.5 text-sm font-medium text-destructive">
          <AlertCircle className="h-4 w-4 shrink-0" aria-hidden />
          {error}
        </p>
      )}
    </div>
  );
};

export default FileUpload;
