import React from 'react';
import { CheckCircle, FileText } from 'lucide-react';

/**
 * The file name to show for a document answer, or null when nothing is attached. At the review
 * step the answer is still the chosen File (it is uploaded on submit); a saved draft or a resumed
 * submission may hold the stored path (`gs://…` or `https://…`) instead.
 */
export function attachedDocumentName(value: unknown): string | null {
  if (typeof File !== 'undefined' && value instanceof File) return value.name;
  if (typeof value === 'string' && value.trim()) {
    const last = value.split('?')[0].split('/').pop() || '';
    try {
      return decodeURIComponent(last) || 'Attached';
    } catch {
      return last || 'Attached';
    }
  }
  return null;
}

/**
 * One document line on a review step (audit U-06). It says whether a file is attached and which
 * one; it never claims the document was checked, because nothing has checked it yet.
 */
export const AttachedDocumentRow: React.FC<{ label: string; value: unknown }> = ({ label, value }) => {
  const name = attachedDocumentName(value);
  return (
    <div className="flex min-w-0 items-center gap-3 rounded-xl border border-border bg-white px-3 py-2.5">
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-muted" aria-hidden>
        <FileText className="h-4 w-4 text-muted-foreground" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-[15px] font-medium text-foreground">{label}</p>
        {name ? (
          <p className="truncate text-[13px] text-muted-foreground">Attached: {name}</p>
        ) : (
          <p className="text-[13px] text-muted-foreground">Not attached</p>
        )}
      </div>
      {name && <CheckCircle className="h-5 w-5 shrink-0 text-success" aria-hidden="true" />}
    </div>
  );
};
