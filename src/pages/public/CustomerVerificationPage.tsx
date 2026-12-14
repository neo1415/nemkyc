import { useEffect, useState, type FormEvent } from 'react';
import { useParams } from 'react-router-dom';
import { CheckCircle2, Clock, FileText, Loader2, Lock, XCircle } from 'lucide-react';
import { isAllowedFile } from '@/config/filePolicy';
import logoImage from '@/assets/nem-logo-small.webp';
import { CONTACTS } from '@/components/layout/siteLinks';
import {
  CAC_DOCUMENTS, cleanNumber, greeting, numberProblem, pageTitle, policyLine, triesLeftText,
  type CacDocumentKey, type CheckType,
} from './verify/verifyCopy';

/**
 * Customer page for an identity link sent by NEM or a broker (/verify/:token). The customer confirms
 * their NIN, or their company's RC number with three CAC documents. Two backends issue these links:
 * identity lists (/api/identity/verify) and the older remediation batches (/api/remediation/verify).
 */

const API = import.meta.env.VITE_API_BASE_URL || 'http://localhost:3001';
const ACCEPT = '.pdf,.jpg,.jpeg,.png';

type Link = {
  system: 'identity' | 'remediation';
  type: CheckType;
  name: string | null;
  policyEnding: string | null;
  brokerName: string | null;
  attemptsRemaining: number;
};

type Page =
  | { kind: 'loading' }
  | { kind: 'ready'; link: Link }
  | { kind: 'done' }
  | { kind: 'used' }
  | { kind: 'locked'; brokerName: string | null }
  | { kind: 'expired'; brokerName: string | null }
  | { kind: 'invalid' }
  | { kind: 'error' };

const getJson = async (url: string) => {
  const r = await fetch(url, { credentials: 'include' });
  return { ok: r.ok, body: await r.json().catch(() => ({})) };
};

/** Asks the identity system, then the older remediation system, what this link is for. */
async function loadLink(token: string): Promise<Page> {
  try {
    const { ok, body } = await getJson(`${API}/api/identity/verify/${encodeURIComponent(token)}`);
    if (ok && body.valid && body.entryInfo) {
      const e = body.entryInfo;
      return { kind: 'ready', link: {
        system: 'identity', type: e.verificationType === 'CAC' ? 'CAC' : 'NIN', name: e.name ?? null,
        policyEnding: e.policyEnding ?? null, brokerName: null, attemptsRemaining: e.attemptsRemaining ?? 3,
      } };
    }
    if (ok && body.expired) return { kind: 'expired', brokerName: null };
    if (ok && body.used) return /attempts/i.test(body.message || '') ? { kind: 'locked', brokerName: null } : { kind: 'used' };
  } catch {
    // Fall through to the older system.
  }
  try {
    const { body } = await getJson(`${API}/api/remediation/verify/${encodeURIComponent(token)}`);
    if (body.valid && body.record) {
      const r = body.record;
      // The server sends policyEnding; older servers sent the full policyNumber.
      const policyEnding = r.policyEnding ?? (r.policyNumber ? String(r.policyNumber).slice(-4) : null);
      return { kind: 'ready', link: {
        system: 'remediation', type: r.identityType === 'individual' ? 'NIN' : 'CAC',
        name: r.identityType === 'individual' ? (r.customerName || '').split(/\s+/)[0] || null : r.customerName || null,
        policyEnding, brokerName: r.brokerName || null, attemptsRemaining: r.attemptsRemaining ?? 3,
      } };
    }
    if (body.expired) return { kind: 'expired', brokerName: body.brokerName || null };
    if (body.used) return { kind: 'used' };
    return { kind: 'invalid' };
  } catch {
    return { kind: 'error' };
  }
}

export default function CustomerVerificationPage() {
  const { token = '' } = useParams<{ token: string }>();
  const [page, setPage] = useState<Page>({ kind: 'loading' });

  useEffect(() => {
    let live = true;
    if (!token) { setPage({ kind: 'invalid' }); return; }
    loadLink(token).then(p => { if (live) setPage(p); });
    return () => { live = false; };
  }, [token]);

  return (
    <div className="min-h-screen bg-accent text-foreground">
      <header className="border-b border-border bg-white">
        <div className="mx-auto flex max-w-xl items-center gap-3 px-4 py-3">
          <img src={logoImage} alt="" className="h-9 w-9 rounded-md object-contain" />
          <span className="text-[17px] font-semibold">NEM Insurance</span>
          <span className="ml-auto inline-flex items-center gap-1.5 text-sm text-muted-foreground"><Lock className="h-4 w-4" aria-hidden />Secure link</span>
        </div>
      </header>
      <main className="mx-auto max-w-xl px-4 py-8 sm:py-12">
        {page.kind === 'loading' && (
          <p role="status" className="flex items-center gap-3 text-[15px] text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin" aria-hidden />Opening your link…</p>
        )}
        {page.kind === 'ready' && <CheckForm token={token} link={page.link} onFinished={setPage} />}
        {page.kind === 'done' && (
          <Outcome icon="good" title="Thank you. Your details are confirmed.">
            We have updated your records. You don't need to do anything else, and you can close this page.
          </Outcome>
        )}
        {page.kind === 'used' && (
          <Outcome icon="good" title="You've already done this">
            Your details were confirmed earlier using this link. You don't need to do anything else.
          </Outcome>
        )}
        {page.kind === 'locked' && (
          <Outcome icon="bad" title="We couldn't confirm your details">
            The details didn't match after three tries, so this link is now closed. Please contact {page.brokerName ? <>your broker, <strong>{page.brokerName}</strong>, or </> : null}NEM Insurance and we'll help you finish.
            <Contacts />
          </Outcome>
        )}
        {page.kind === 'expired' && (
          <Outcome icon="wait" title="This link has expired">
            Links last for a limited time to keep your details safe. Please ask {page.brokerName ? <>your broker, <strong>{page.brokerName}</strong>, or </> : null}NEM Insurance for a new link.
            <Contacts />
          </Outcome>
        )}
        {page.kind === 'invalid' && (
          <Outcome icon="bad" title="This link doesn't work">
            Please check that you opened the whole link from your email or text message. If it still doesn't work, contact us for a new one.
            <Contacts />
          </Outcome>
        )}
        {page.kind === 'error' && (
          <Outcome icon="bad" title="We couldn't open your link">
            This is a problem on our side or with your connection. Please check your internet connection and reload the page.
            <Contacts />
          </Outcome>
        )}
      </main>
    </div>
  );
}

function CheckForm({ token, link, onFinished }: { token: string; link: Link; onFinished: (p: Page) => void }) {
  const [number, setNumber] = useState('');
  const [files, setFiles] = useState<Partial<Record<CacDocumentKey, File>>>({});
  const [fileErrors, setFileErrors] = useState<Partial<Record<CacDocumentKey, string>>>({});
  const [showErrors, setShowErrors] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [triesLeft, setTriesLeft] = useState(link.attemptsRemaining);

  const isNin = link.type === 'NIN';
  const problem = numberProblem(link.type, number);
  const missingDocs = isNin ? [] : CAC_DOCUMENTS.filter(d => !files[d.key]);

  const pickFile = (key: CacDocumentKey, file: File | undefined) => {
    if (!file) return;
    const policy = isAllowedFile(file);
    setFileErrors(e => ({ ...e, [key]: policy.ok ? undefined : policy.reason ?? 'Please choose a PDF, JPG or PNG file.' }));
    setFiles(f => ({ ...f, [key]: policy.ok ? file : undefined }));
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setShowErrors(true);
    if (problem || missingDocs.length) return;
    setFailure(null);
    try {
      const documentIds: Record<string, string> = {};
      if (!isNin) {
        for (const doc of CAC_DOCUMENTS) {
          setBusy(`Uploading ${doc.label.toLowerCase()}…`);
          const body = new FormData();
          body.append('file', files[doc.key] as File);
          body.append('documentType', doc.key);
          body.append('token', token);
          const r = await fetch(`${API}/api/identity/verify/${encodeURIComponent(token)}/upload-document`, { method: 'POST', credentials: 'include', body });
          const j = await r.json().catch(() => ({}));
          if (!r.ok) throw new Error(j.error || `We couldn't upload your ${doc.label.toLowerCase()}. Please try again.`);
          documentIds[doc.key] = j.documentId;
        }
      }
      setBusy(isNin ? 'Checking your NIN…' : 'Checking your company details…');
      const r = await fetch(`${API}/api/${link.system}/verify/${encodeURIComponent(token)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ identityNumber: number, documentIds: isNin ? undefined : documentIds }),
      });
      const j = await r.json().catch(() => ({}));
      if (j.success || j.verified) { onFinished({ kind: 'done' }); return; }
      const left = typeof j.attemptsRemaining === 'number' ? j.attemptsRemaining : triesLeft;
      if (left <= 0) { onFinished({ kind: 'locked', brokerName: link.brokerName }); return; }
      setTriesLeft(left);
      setFailure(j.error || "Those details didn't match our records.");
    } catch (err) {
      // A TypeError from fetch is a network failure; other errors carry our own upload messages.
      const ours = err instanceof Error && !(err instanceof TypeError) && err.message;
      setFailure(ours || "We couldn't reach our system. Please check your connection and try again.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <form onSubmit={submit} noValidate className="rounded-3xl border border-border bg-white p-6 sm:p-8">
      <h1 className="text-2xl font-semibold leading-tight sm:text-[28px]">{pageTitle(link.type)}</h1>
      <p className="mt-3 text-[15px] leading-relaxed text-muted-foreground">
        {greeting(link.type, link.name)} {policyLine(link.policyEnding)} It takes about {isNin ? 'one minute' : 'five minutes'}.
      </p>
      <details className="mt-3 text-[15px] text-muted-foreground">
        <summary className="cursor-pointer font-medium text-primary">Why we ask</summary>
        <p className="mt-2 leading-relaxed">
          Nigerian law requires insurers to confirm who their customers are (Know Your Customer rules from NAICOM and the
          anti-money-laundering law). We check your answer with the official {isNin ? 'NIMC' : 'CAC'} record and keep it encrypted.
        </p>
      </details>

      {failure && (
        <div role="alert" className="mt-6 rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-[15px] text-destructive">
          <p className="font-medium">{failure}</p>
          <p className="mt-1">{triesLeftText(triesLeft)}</p>
        </div>
      )}

      <label className="mt-6 block text-[15px] font-medium" htmlFor="identity-number">
        {isNin ? 'Your NIN (National Identification Number)' : 'RC number'}
      </label>
      <p id="identity-number-hint" className="mt-1 text-sm text-muted-foreground">
        {isNin
          ? "11 digits. It's on your NIN slip, or dial *346# from the phone number linked to your NIN."
          : 'On your certificate of incorporation, for example RC1234567.'}
      </p>
      <input
        id="identity-number" value={number} onChange={e => setNumber(cleanNumber(link.type, e.target.value))}
        inputMode={isNin ? 'numeric' : 'text'} autoComplete="off" spellCheck={false}
        aria-invalid={showErrors && !!problem || undefined}
        aria-describedby={`identity-number-hint${showErrors && problem ? ' identity-number-error' : ''}`}
        className="mt-2 h-12 w-full rounded-xl border border-input bg-white px-4 text-lg tracking-wider outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 aria-[invalid=true]:border-destructive"
      />
      {showErrors && problem && <p id="identity-number-error" className="mt-1.5 text-sm text-destructive">{problem}</p>}

      {!isNin && (
        <fieldset className="mt-6">
          <legend className="text-[15px] font-medium">Company documents</legend>
          <p className="mt-1 text-sm text-muted-foreground">PDF, JPG or PNG, up to 10 MB each. A clear phone photo is fine.</p>
          <ul className="mt-3 flex flex-col gap-3">
            {CAC_DOCUMENTS.map(doc => {
              const file = files[doc.key];
              const err = fileErrors[doc.key] || (showErrors && !file ? `Add your ${doc.label.toLowerCase()}.` : null);
              return (
                <li key={doc.key} className={`rounded-xl border p-4 ${err ? 'border-destructive/40' : 'border-border'}`}>
                  <label className="flex cursor-pointer items-center gap-3">
                    <FileText className={`h-5 w-5 shrink-0 ${file ? 'text-emerald-700' : 'text-muted-foreground'}`} aria-hidden />
                    <span className="min-w-0 flex-1">
                      <span className="block text-[15px] font-medium">{doc.label}</span>
                      <span className="block truncate text-sm text-muted-foreground">{file ? file.name : 'No file chosen'}</span>
                    </span>
                    <span className="rounded-lg border border-input px-3 py-2 text-sm font-medium">{file ? 'Change' : 'Choose file'}</span>
                    <input type="file" accept={ACCEPT} className="sr-only" onChange={e => pickFile(doc.key, e.target.files?.[0])} />
                  </label>
                  {err && <p className="mt-2 text-sm text-destructive">{err}</p>}
                </li>
              );
            })}
          </ul>
        </fieldset>
      )}

      <button type="submit" disabled={!!busy}
        className="mt-8 inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-primary px-6 text-base font-semibold text-white transition-colors hover:bg-primary/90 disabled:opacity-60">
        {busy ? <><Loader2 className="h-5 w-5 animate-spin" aria-hidden />{busy}</> : isNin ? 'Confirm my NIN' : 'Confirm company details'}
      </button>
      <p className="mt-4 text-sm text-muted-foreground">What you send is encrypted and used only to keep your policy records correct.</p>
    </form>
  );
}

function Outcome({ icon, title, children }: { icon: 'good' | 'bad' | 'wait'; title: string; children: React.ReactNode }) {
  const Icon = icon === 'good' ? CheckCircle2 : icon === 'wait' ? Clock : XCircle;
  const tone = icon === 'good' ? 'text-emerald-700' : icon === 'wait' ? 'text-amber-700' : 'text-destructive';
  return (
    <section className="rounded-3xl border border-border bg-white p-6 sm:p-8">
      <Icon className={`h-10 w-10 ${tone}`} aria-hidden />
      <h1 className="mt-4 text-2xl font-semibold leading-tight">{title}</h1>
      <div className="mt-3 text-[15px] leading-relaxed text-muted-foreground">{children}</div>
    </section>
  );
}

function Contacts() {
  return (
    <ul className="mt-5 flex flex-col gap-2 text-[15px] text-foreground">
      <li>Call <a className="font-medium text-primary underline-offset-2 hover:underline" href={CONTACTS.frontDeskPhone.href}>{CONTACTS.frontDeskPhone.label}</a></li>
      <li>Email <a className="font-medium text-primary underline-offset-2 hover:underline" href={CONTACTS.email.href}>{CONTACTS.email.label}</a></li>
    </ul>
  );
}
