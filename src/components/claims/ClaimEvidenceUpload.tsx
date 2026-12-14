import { useEffect, useId, useRef, useState } from 'react';
import { Film, ImageIcon, Plus } from 'lucide-react';
import {
  EVIDENCE_ACCEPT,
  EVIDENCE_LIMIT_TEXT,
  EVIDENCE_MAX_PER_SUBMISSION,
  checkEvidenceFile,
  formatFileSize,
  isVideo,
  type EvidenceUpload,
} from '@/config/evidencePolicy';
import { EvidenceUploadCancelled, uploadEvidence, type UploadHandle } from '@/services/evidenceService';

interface Pending {
  id: number;
  name: string;
  size: number;
  contentType: string;
  progress: number;
  error: string | null;
  handle: UploadHandle | null;
}

interface Props {
  /** Files already uploaded (kept in the form, or in a saved draft). */
  value: EvidenceUpload[];
  onChange: (next: EvidenceUpload[]) => void;
  /** How many may be added in all. */
  max?: number;
  /** True while a file is still uploading, so the page can hold back Submit. */
  onBusyChange?: (busy: boolean) => void;
  heading?: string;
  description?: string;
  disabled?: boolean;
}

/**
 * Optional photos and videos for a claim: each file is sent as soon as it is chosen, with its
 * progress shown, and can be removed (or the upload cancelled) before the claim is submitted.
 */
export default function ClaimEvidenceUpload({
  value,
  onChange,
  max = EVIDENCE_MAX_PER_SUBMISSION,
  onBusyChange,
  heading = 'Photos and videos (optional)',
  description = 'If you have photos of the damage or a short video, add them here. You can also add them later from your claim page.',
  disabled = false,
}: Props) {
  const inputId = useId();
  const headingId = useId();
  const input = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState<Pending[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const nextId = useRef(1);
  // The latest list, so uploads finishing together do not overwrite each other.
  const current = useRef(value);
  current.current = value;
  const handles = useRef(new Map<number, UploadHandle>());

  const uploading = pending.filter(p => !p.error).length;
  useEffect(() => { onBusyChange?.(uploading > 0); }, [onBusyChange, uploading]);
  // Leaving the page cancels uploads still running.
  useEffect(() => () => { handles.current.forEach(h => h.cancel()); }, []);

  const room = max - value.length - uploading;

  const update = (id: number, patch: Partial<Pending>) =>
    setPending(list => list.map(p => (p.id === id ? { ...p, ...patch } : p)));
  const drop = (id: number) => {
    handles.current.delete(id);
    setPending(list => list.filter(p => p.id !== id));
  };

  const start = (file: File) => {
    const id = nextId.current++;
    const handle = uploadEvidence(file, fraction => update(id, { progress: fraction }));
    handles.current.set(id, handle);
    setPending(list => [...list, { id, name: file.name, size: file.size, contentType: file.type || '', progress: 0, error: null, handle }]);
    handle.promise.then(
      uploaded => {
        const next = [...current.current, uploaded];
        current.current = next;
        onChange(next);
        drop(id);
      },
      error => {
        handles.current.delete(id);
        if (error instanceof EvidenceUploadCancelled) drop(id);
        else update(id, { error: error instanceof Error ? error.message : 'We could not add this file.', handle: null });
      },
    );
  };

  const choose = (files: FileList | null) => {
    if (!files?.length) return;
    const chosen = Array.from(files);
    const problems: string[] = [];
    let accepted = 0;
    for (const file of chosen) {
      const check = checkEvidenceFile(file);
      if (!check.ok) { problems.push(check.reason); continue; }
      if (accepted >= room) { problems.push(`You can add up to ${max} photos and videos.`); break; }
      accepted += 1;
      start(file);
    }
    setNotice(problems.length ? problems.join(' ') : null);
    if (input.current) input.current.value = '';
  };

  const remove = (url: string) => {
    const next = current.current.filter(f => f.url !== url);
    current.current = next;
    onChange(next);
  };

  const Icon = ({ type }: { type: string }) => (isVideo(type)
    ? <Film className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden />
    : <ImageIcon className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden />);

  return (
    <section aria-labelledby={headingId} className="rounded-2xl border border-border bg-white p-5" data-testid="claim-evidence">
      <h3 id={headingId} className="text-base font-semibold text-foreground">{heading}</h3>
      <p className="mt-1 text-[15px] text-muted-foreground">{description}</p>
      <p className="mt-1 text-sm text-muted-foreground">{EVIDENCE_LIMIT_TEXT} Up to {max}.</p>

      {(value.length > 0 || pending.length > 0) && (
        <ul className="mt-4 divide-y divide-border rounded-xl border border-border" aria-label="Added photos and videos">
          {value.map(file => (
            <li key={file.url} className="flex items-center gap-3 px-3 py-3" data-testid="evidence-item">
              <Icon type={file.contentType} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-foreground">{file.name}</p>
                <p className="text-xs text-muted-foreground">{formatFileSize(file.size)} · Added</p>
              </div>
              <button type="button" onClick={() => remove(file.url)} disabled={disabled}
                aria-label={`Remove ${file.name}`}
                className="min-h-[40px] rounded-lg px-3 text-sm font-semibold text-primary hover:bg-background disabled:opacity-50">
                Remove
              </button>
            </li>
          ))}
          {pending.map(item => (
            <li key={item.id} className="flex items-center gap-3 px-3 py-3" data-testid="evidence-pending">
              <Icon type={item.contentType} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-foreground">{item.name}</p>
                {item.error ? (
                  <p role="alert" className="text-xs text-destructive">{item.error}</p>
                ) : (
                  <>
                    <div role="progressbar" aria-label={`Uploading ${item.name}`} aria-valuemin={0} aria-valuemax={100}
                      aria-valuenow={Math.round(item.progress * 100)}
                      className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-border">
                      <div className="h-full rounded-full bg-primary transition-[width] motion-reduce:transition-none" style={{ width: `${Math.round(item.progress * 100)}%` }} />
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">{formatFileSize(item.size)} · Uploading {Math.round(item.progress * 100)}%</p>
                  </>
                )}
              </div>
              <button type="button"
                onClick={() => (item.error ? drop(item.id) : handles.current.get(item.id)?.cancel())}
                aria-label={item.error ? `Remove ${item.name}` : `Cancel uploading ${item.name}`}
                className="min-h-[40px] rounded-lg px-3 text-sm font-semibold text-primary hover:bg-background">
                {item.error ? 'Remove' : 'Cancel'}
              </button>
            </li>
          ))}
        </ul>
      )}

      {notice && <p role="alert" className="mt-3 text-sm text-destructive">{notice}</p>}

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <input ref={input} id={inputId} type="file" multiple accept={EVIDENCE_ACCEPT} className="peer sr-only"
          data-testid="evidence-input" aria-describedby={headingId}
          onChange={event => choose(event.target.files)} disabled={disabled || room <= 0} />
        <label htmlFor={inputId}
          className={`peer-focus-visible:ring-2 peer-focus-visible:ring-primary peer-focus-visible:ring-offset-2 inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl border border-input bg-white px-4 font-semibold text-foreground hover:border-primary hover:text-primary ${disabled || room <= 0 ? 'pointer-events-none opacity-50' : ''}`}>
          <Plus className="h-4 w-4" aria-hidden /> Add photos or videos
        </label>
        <span className="text-sm text-muted-foreground" aria-live="polite">{value.length} of {max} added</span>
      </div>
      {uploading > 0 && <p className="mt-2 text-sm text-muted-foreground">Wait for the uploads to finish before you submit.</p>}
    </section>
  );
}
