import { useEffect, useRef, useState } from 'react';
import type { FormSchema } from '@/formEngine';
import { formCmsApi } from '@/services/formCmsApi';

/** Accepted paper forms. The server checks the file's first bytes as well. */
export const IMPORT_ACCEPT = '.pdf,.docx,.jpg,.jpeg,.png,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,image/jpeg,image/png';
export const IMPORT_MAX_MB = 10;

const AREAS: { value: FormSchema['category']; label: string }[] = [
  { value: 'claims', label: 'Claims' },
  { value: 'kyc', label: 'KYC' },
  { value: 'cdd', label: 'CDD' },
  { value: 'nfiu', label: 'NFIU' },
  { value: 'other', label: 'Other' },
];

/** Why a picked file can't be sent, or null. */
export function importFileProblem(file: File | null): string | null {
  if (!file) return 'Choose a file.';
  if (!/\.(pdf|docx|jpe?g|png)$/i.test(file.name)) return 'Choose a PDF, Word (.docx), JPG or PNG file.';
  if (file.size > IMPORT_MAX_MB * 1024 * 1024) return `The file is larger than ${IMPORT_MAX_MB} MB.`;
  return null;
}

const btn = 'inline-flex min-h-[40px] items-center justify-center gap-2 rounded-lg px-4 text-sm font-semibold disabled:opacity-50';

/**
 * "Start from a document": staff upload a paper form and get a new draft to review. Nothing is
 * published; the draft opens in the editor with the questions the reader was unsure about marked.
 */
export default function ImportDocumentDialog({ onClose, onImported }: { onClose: () => void; onImported: (formId: string) => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [category, setCategory] = useState<FormSchema['category']>('claims');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const first = useRef<HTMLInputElement>(null);

  useEffect(() => {
    first.current?.focus();
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) onClose(); };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [busy, onClose]);

  const submit = async () => {
    const problem = importFileProblem(file);
    if (problem) { setError(problem); return; }
    setBusy(true); setError(null);
    try {
      const r = await formCmsApi.importDocument(file!, category);
      onImported(r.formId);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'We couldn\'t read the document.');
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-4 sm:p-10" role="dialog" aria-modal="true" aria-labelledby="import-title">
      <div className="flex w-full max-w-[520px] flex-col gap-5 rounded-2xl bg-white p-6 shadow-lg">
        <div>
          <h2 id="import-title" className="text-lg font-semibold">Start from a document</h2>
          <p className="mt-1 text-sm text-muted-foreground">Upload a paper form and we'll draft its questions for you. The draft is not published: you check every question, then publish it as a new form.</p>
        </div>
        <label className="flex flex-col gap-1.5 text-sm">
          <span className="font-semibold">Paper form</span>
          <input ref={first} type="file" accept={IMPORT_ACCEPT} disabled={busy} aria-describedby="import-file-hint"
            onChange={e => { setFile(e.target.files?.[0] ?? null); setError(null); }}
            className="rounded-lg border border-input p-2 text-sm file:mr-3 file:rounded-md file:border-0 file:bg-primary/10 file:px-3 file:py-1.5 file:font-semibold file:text-primary" />
          <span id="import-file-hint" className="text-muted-foreground">PDF, Word (.docx), JPG or PNG, up to {IMPORT_MAX_MB} MB. Scans and photos are read only where text recognition is switched on.</span>
        </label>
        <label className="flex flex-col gap-1.5 text-sm">
          <span className="font-semibold">Form area</span>
          <select value={category} disabled={busy} onChange={e => setCategory(e.target.value as FormSchema['category'])} className="h-10 rounded-lg border border-input bg-white px-3">
            {AREAS.map(a => <option key={a.value} value={a.value}>{a.label}</option>)}
          </select>
        </label>
        {error && <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{error}</p>}
        {busy && <p role="status" className="text-sm text-muted-foreground">Reading the document. This can take up to a minute…</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className={`${btn} border border-input bg-white hover:bg-muted`} onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" className={`${btn} bg-primary text-primary-foreground hover:bg-primary/90`} onClick={submit} disabled={busy || !file}>{busy ? 'Reading…' : 'Read document'}</button>
        </div>
      </div>
    </div>
  );
}
