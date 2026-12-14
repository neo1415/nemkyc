import { useEffect, useState } from 'react';
import { Download, Film, Play } from 'lucide-react';
import { formatFileSize, isVideo, EVIDENCE_MAX_PER_CLAIM, EVIDENCE_MAX_PER_SUBMISSION, type ClaimEvidenceFile, type EvidenceUpload } from '@/config/evidencePolicy';
import { addClaimEvidence, fetchEvidenceBlob } from '@/services/evidenceService';
import { formatDate } from '@/utils/dateFormatter';
import ClaimEvidenceUpload from './ClaimEvidenceUpload';

interface Props {
  collection: string;
  id: string;
  files: ClaimEvidenceFile[];
  /** The customer's claim page: offer to add more. */
  allowAdd?: boolean;
  onAdded?: (files: ClaimEvidenceFile[]) => void;
}

function useBlobUrl(load: boolean, collection: string, id: string, key: string) {
  const [state, setState] = useState<{ url: string | null; error: string | null; loading: boolean }>({ url: null, error: null, loading: false });
  useEffect(() => {
    if (!load) return;
    let live = true;
    let url: string | null = null;
    setState({ url: null, error: null, loading: true });
    fetchEvidenceBlob(collection, id, key)
      .then(blob => {
        url = URL.createObjectURL(blob);
        if (live) setState({ url, error: null, loading: false });
        else URL.revokeObjectURL(url);
      })
      .catch(error => { if (live) setState({ url: null, error: error instanceof Error ? error.message : 'The file could not be opened.', loading: false }); });
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [collection, id, key, load]);
  return state;
}

function EvidenceTile({ collection, id, file, customerView }: { collection: string; id: string; file: ClaimEvidenceFile; customerView: boolean }) {
  const video = isVideo(file.contentType);
  // Photos load at once; a video (up to 50 MB) only when asked for.
  const [wanted, setWanted] = useState(!video);
  const { url, error, loading } = useBlobUrl(wanted, collection, id, file.key);
  // HEIC photos only show in Safari; elsewhere the tile offers the download instead.
  const [cannotShow, setCannotShow] = useState(false);

  const download = async () => {
    const blob = url ? null : await fetchEvidenceBlob(collection, id, file.key).catch(() => null);
    const href = url ?? (blob ? URL.createObjectURL(blob) : null);
    if (!href) return;
    const a = document.createElement('a');
    a.href = href;
    a.download = file.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    if (!url) URL.revokeObjectURL(href);
  };

  return (
    <li className="flex flex-col overflow-hidden rounded-xl border border-border bg-white" data-testid="evidence-tile">
      <div className="flex aspect-[4/3] items-center justify-center bg-muted">
        {video ? (
          url ? (
            /* Customer footage: no captions exist for it. */
            <video src={url} controls className="h-full w-full bg-black object-contain" data-testid="evidence-video" />
          ) : (
            <button type="button" onClick={() => setWanted(true)} disabled={loading}
              className="flex flex-col items-center gap-2 text-sm font-semibold text-foreground" aria-label={`Play ${file.name}`}>
              {loading ? <Film className="h-8 w-8 animate-pulse text-muted-foreground" aria-hidden /> : <Play className="h-8 w-8 text-primary" aria-hidden />}
              {loading ? 'Loading video…' : 'Play video'}
            </button>
          )
        ) : url && !cannotShow ? (
          <img src={url} alt={file.name} className="h-full w-full object-cover" onError={() => setCannotShow(true)} data-testid="evidence-image" />
        ) : (
          <span className="px-3 text-center text-sm text-muted-foreground">{error || (cannotShow ? 'No preview in this browser. Download to view.' : 'Loading…')}</span>
        )}
      </div>
      <div className="flex items-start gap-2 p-3">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-foreground" title={file.name}>{file.name}</p>
          <p className="text-xs text-muted-foreground">
            {formatFileSize(file.size)} · {file.addedBy === 'staff' ? 'added by NEM' : customerView ? 'added by you' : 'from the customer'}{file.addedAt ? ` · ${formatDate(file.addedAt)}` : ''}
          </p>
        </div>
        <button type="button" onClick={download} aria-label={`Download ${file.name}`}
          className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg text-primary hover:bg-background">
          <Download className="h-4 w-4" aria-hidden />
        </button>
      </div>
    </li>
  );
}

/** A claim's photos and videos, with previews; on the customer's page also a way to add more. */
export default function ClaimEvidenceGallery({ collection, id, files, allowAdd = false, onAdded }: Props) {
  const [pending, setPending] = useState<EvidenceUpload[]>([]);
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState<{ tone: 'good' | 'bad'; text: string } | null>(null);
  const room = Math.min(EVIDENCE_MAX_PER_SUBMISSION, EVIDENCE_MAX_PER_CLAIM - files.length);

  if (!allowAdd && files.length === 0) return null;

  const send = async () => {
    setSending(true);
    setMessage(null);
    try {
      const list = await addClaimEvidence(collection, id, pending);
      onAdded?.(list);
      setMessage({ tone: 'good', text: `${pending.length === 1 ? 'The file was' : `${pending.length} files were`} added to your claim.` });
      setPending([]);
    } catch (error) {
      setMessage({ tone: 'bad', text: error instanceof Error ? error.message : 'We could not add these files. Please try again.' });
    } finally {
      setSending(false);
    }
  };

  return (
    <section aria-labelledby="evidence-heading" className="flex flex-col gap-4" data-testid="claim-evidence-gallery">
      <div>
        <h2 id="evidence-heading" className="text-lg font-semibold text-foreground">Photos and videos</h2>
        <p className="text-sm text-muted-foreground">
          {files.length === 0 ? 'None added yet.' : `${files.length} added.`}
        </p>
      </div>
      {files.length > 0 && (
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {files.map(file => <EvidenceTile key={file.key} collection={collection} id={id} file={file} customerView={allowAdd} />)}
        </ul>
      )}
      {allowAdd && room > 0 && (
        <div className="flex flex-col gap-3">
          <ClaimEvidenceUpload
            value={pending}
            onChange={setPending}
            onBusyChange={setBusy}
            max={room}
            heading="Add photos or videos"
            description="Send photos of the damage or a short video to help us with your claim."
            disabled={sending}
          />
          {pending.length > 0 && (
            <button type="button" onClick={send} disabled={busy || sending} data-testid="evidence-send"
              className="inline-flex min-h-[48px] items-center justify-center self-start rounded-xl bg-primary px-5 font-semibold text-white hover:bg-primary/90 disabled:opacity-60">
              {sending ? 'Sending…' : `Send ${pending.length === 1 ? '1 file' : `${pending.length} files`} to NEM`}
            </button>
          )}
        </div>
      )}
      {allowAdd && room <= 0 && <p className="text-sm text-muted-foreground">This claim holds the most photos and videos it can ({EVIDENCE_MAX_PER_CLAIM}).</p>}
      {message && (
        <p role={message.tone === 'bad' ? 'alert' : 'status'} className={`text-sm ${message.tone === 'bad' ? 'text-destructive' : 'text-emerald-700'}`}>{message.text}</p>
      )}
    </section>
  );
}
