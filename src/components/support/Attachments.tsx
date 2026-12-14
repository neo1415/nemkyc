import React, { useId, useRef, useState } from 'react';
import { FileText, ImageIcon, Paperclip, X } from 'lucide-react';
import { attachmentUrl } from '@/services/supportApi';
import {
  ATTACHMENT_ACCEPT, ATTACHMENT_HINT, ATTACHMENT_MAX_FILES, formatBytes, pickAttachments, type TicketAttachment,
} from '@/utils/supportTickets';

interface PickerProps {
  files: File[];
  onChange: (files: File[]) => void;
  /** An error from the server about the files, shown under the list. */
  error?: string;
  label?: string;
  disabled?: boolean;
}

/** "Add screenshots or PDFs": a button that opens the file chooser, and the picked files with Remove buttons. */
export const AttachmentPicker: React.FC<PickerProps> = ({ files, onChange, error, label = 'Screenshots or files', disabled }) => {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState('');
  const shown = problem || error || '';

  const add = (list: FileList | null) => {
    if (!list) return;
    const picked = pickAttachments(files, Array.from(list));
    setProblem(picked.error);
    onChange(picked.files);
    if (input.current) input.current.value = '';
  };

  return (
    <div data-testid="attachment-picker">
      <p id={`${id}-label`} className="font-semibold">{label} <span className="font-normal text-muted-foreground">(optional)</span></p>
      <p id={`${id}-hint`} className="mt-1 text-sm text-muted-foreground">{ATTACHMENT_HINT}</p>
      {files.length > 0 && (
        <ul className="mt-2 flex flex-col gap-1.5" aria-label="Files to send">
          {files.map((file, i) => (
            <li key={`${file.name}-${i}`} className="flex items-center gap-2 rounded-lg border border-border bg-white px-3 py-2 text-sm">
              {file.type === 'application/pdf' ? <FileText className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden /> : <ImageIcon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />}
              <span className="min-w-0 flex-1 truncate">{file.name}</span>
              <span className="shrink-0 text-muted-foreground">{formatBytes(file.size)}</span>
              <button
                type="button" disabled={disabled}
                onClick={() => { setProblem(''); onChange(files.filter((_, j) => j !== i)); }}
                aria-label={`Remove ${file.name}`}
                className="-mr-1 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                <X className="h-4 w-4" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
      <input
        ref={input} id={`${id}-input`} type="file" multiple accept={ATTACHMENT_ACCEPT} className="sr-only" tabIndex={-1}
        aria-hidden data-testid="attachment-input" onChange={(e) => add(e.target.files)}
      />
      {files.length < ATTACHMENT_MAX_FILES && (
        <button
          type="button" disabled={disabled} onClick={() => input.current?.click()}
          aria-describedby={`${id}-hint${shown ? ` ${id}-error` : ''}`}
          className="mt-2 inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-input bg-white px-4 text-[15px] font-semibold hover:border-primary hover:text-primary disabled:opacity-60"
        >
          <Paperclip className="h-4 w-4" aria-hidden />
          {files.length ? 'Add another file' : 'Add screenshots or PDFs'}
        </button>
      )}
      {shown && <p id={`${id}-error`} role="alert" className="mt-1 text-sm text-destructive-strong">{shown}</p>}
    </div>
  );
};

/** Files already on a ticket, each a link that opens it in a new tab. */
export const AttachmentLinks: React.FC<{ attachments?: TicketAttachment[] }> = ({ attachments }) => {
  if (!attachments || attachments.length === 0) return null;
  return (
    <ul className="mt-2 flex flex-wrap gap-2" aria-label="Attached files" data-testid="ticket-attachments">
      {attachments.map((file) => {
        const Icon = file.contentType === 'application/pdf' ? FileText : ImageIcon;
        const body = (
          <>
            <Icon className="h-4 w-4 shrink-0" aria-hidden />
            <span className="max-w-[16rem] truncate">{file.name}</span>
            <span className="text-muted-foreground">{formatBytes(file.size)}</span>
          </>
        );
        const cls = 'inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-border bg-white px-2.5 text-sm';
        return (
          <li key={file.id}>
            {file.token
              ? <a href={attachmentUrl(file.token)} target="_blank" rel="noopener noreferrer" className={`${cls} hover:border-primary hover:text-primary`}>{body}</a>
              : <span className={cls}>{body}</span>}
          </li>
        );
      })}
    </ul>
  );
};
