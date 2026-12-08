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
  return name ? (
    <div className="flex items-center justify-between p-3 bg-green-50 border border-green-200 rounded-lg">
      <div className="flex items-center space-x-3 min-w-0">
        <FileText className="w-5 h-5 text-green-600 shrink-0" />
        <div className="min-w-0">
          <p className="font-medium text-green-800">{label}</p>
          <p className="text-green-700 text-xs truncate">Attached: {name}</p>
        </div>
      </div>
      <CheckCircle className="w-5 h-5 text-green-600 shrink-0" aria-hidden="true" />
    </div>
  ) : (
    <div className="flex items-center space-x-3 p-3 bg-gray-50 border border-gray-200 rounded-lg">
      <FileText className="w-5 h-5 text-gray-400" />
      <div>
        <p className="font-medium text-gray-600">{label}</p>
        <p className="text-gray-500 text-xs">Not attached</p>
      </div>
    </div>
  );
};
