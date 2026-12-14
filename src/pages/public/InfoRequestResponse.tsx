/**
 * Where the person who sent a submission answers a "request more information" from NEM staff.
 *
 *   /respond/:token                 by the emailed link, no sign-in (outside the site layout)
 *   /dashboard/requests/:requestId  signed in as the owner, from the dashboard
 *
 * Only the asked-for questions are shown. Questions of the form are drawn with the form's own
 * field components and checked with its own rules (the server checks them again); their current
 * answer is filled in. Uploads go to the server, which checks each file's real type.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { CheckCircle2, Clock, Loader2, Lock, Paperclip, XCircle } from 'lucide-react';
import logoImage from '@/assets/nem-logo-small.webp';
import { FieldControl, FieldShell } from '@/formEngine/react';
import { validate, type Answers, type Field } from '@/formEngine';
import {
  infoRequestsApi,
  InfoRequestError,
  type InfoRequestFile,
  type PublicInfoRequest,
  type ResponseTarget,
} from '@/services/infoRequestsApi';
import { formatDisplayDate } from '@/utils/dateFormatter';

type Page =
  | { kind: 'loading' }
  | { kind: 'ready'; request: PublicInfoRequest }
  | { kind: 'done' }
  | { kind: 'closed'; reason: string; message: string };

type FileState = { current: string[]; uploaded: InfoRequestFile[] };
type Item = PublicInfoRequest['items'][number];

const isFile = (item: { type: string }) => item.type === 'file' || item.type === 'files';

/** The answers to send: form values, and for uploads the new files (or null to keep the current one). */
export function buildAnswers(items: Item[], values: Answers, files: Record<string, FileState>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const item of items) {
    if (isFile(item)) {
      const uploaded = files[item.key]?.uploaded ?? [];
      out[item.key] = uploaded.length ? { files: uploaded.map((f) => f.fileId) } : null;
    } else {
      out[item.key] = values[item.key] ?? null;
    }
  }
  return out;
}

/** The same checks the server makes: the form's rules for questions, and a file where one is required. */
export function checkAnswers(items: Item[], values: Answers, files: Record<string, FileState>): Record<string, string> {
  const fields = items.filter((i) => !isFile(i)).map((i) => i.field);
  const errors: Record<string, string> = {};
  if (fields.length) {
    for (const e of validate({ id: 'info-request', title: '', sections: [{ id: 'r', title: '', fields }] } as never, values)) {
      if (!errors[e.key]) errors[e.key] = e.message;
    }
  }
  for (const item of items.filter(isFile)) {
    const f = files[item.key];
    if (item.required && !(f?.uploaded.length) && !(f?.current.length)) errors[item.key] = `Add ${item.label.toLowerCase()}`;
  }
  return errors;
}

export default function InfoRequestResponse() {
  const { token, requestId } = useParams<{ token?: string; requestId?: string }>();
  const target: ResponseTarget | null = token ? { token } : requestId ? { requestId } : null;
  const signedIn = Boolean(requestId);
  const [page, setPage] = useState<Page>({ kind: 'loading' });

  useEffect(() => {
    let live = true;
    if (!target) {
      setPage({ kind: 'closed', reason: 'not-found', message: '' });
      return;
    }
    infoRequestsApi.open(target)
      .then((request) => { if (live) setPage({ kind: 'ready', request }); })
      .catch((e: unknown) => {
        if (!live) return;
        const err = e instanceof InfoRequestError ? e : null;
        setPage({ kind: 'closed', reason: err?.reason || (err?.status === 404 ? 'not-found' : 'error'), message: err?.message || '' });
      });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, requestId]);

  const shell = (content: React.ReactNode) => (
    <div className="min-h-screen bg-background text-foreground">
      <header className="border-b border-border bg-white">
        <div className="mx-auto flex max-w-2xl items-center gap-3 px-4 py-3">
          <img src={logoImage} alt="" className="h-9 w-9 rounded-md object-contain" />
          <span className="text-[17px] font-semibold">NEM Insurance</span>
          <span className="ml-auto inline-flex items-center gap-1.5 text-sm text-muted-foreground"><Lock className="h-4 w-4" aria-hidden />Secure link</span>
        </div>
      </header>
      <main className="mx-auto max-w-2xl px-4 py-8 sm:py-12">{content}</main>
    </div>
  );

  if (page.kind === 'loading') {
    return shell(<p role="status" className="flex items-center gap-3 text-[15px] text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin" aria-hidden />Opening the request…</p>);
  }
  if (page.kind === 'done') {
    return shell(
      <Outcome icon="good" title="Thank you. We have your answers.">
        NEM Insurance has been told and will carry on with your submission. You don't need to do anything else, and you can close this page.
        {signedIn && <p className="mt-4"><Link to="/dashboard" className="font-medium text-primary underline-offset-2 hover:underline">Back to your dashboard</Link></p>}
      </Outcome>,
    );
  }
  if (page.kind === 'closed') {
    const titles: Record<string, { icon: 'good' | 'bad' | 'wait'; title: string; text: string }> = {
      used: { icon: 'good', title: 'You have already sent this', text: 'Your answers reached NEM Insurance earlier. There is nothing more to do.' },
      cancelled: { icon: 'good', title: 'This request is no longer needed', text: 'NEM Insurance no longer needs this information. There is nothing more to do.' },
      expired: { icon: 'wait', title: 'This link has expired', text: 'Links last 14 days to keep your details safe. Contact NEM Insurance and ask them to send a new one.' },
      'not-found': { icon: 'bad', title: 'This link doesn’t work', text: 'Check that you opened the whole link from the latest email NEM Insurance sent you. A reminder email replaces the link sent before it.' },
      error: { icon: 'bad', title: 'This page could not be loaded', text: 'Check your connection and reload the page. If it keeps happening, contact NEM Insurance.' },
    };
    const t = titles[page.reason] || titles.error;
    return shell(
      <Outcome icon={t.icon} title={t.title}>
        {t.text}
        {t.icon !== 'good' && <Contacts />}
      </Outcome>,
    );
  }
  return shell(<ResponseForm target={target as ResponseTarget} request={page.request} onDone={() => setPage({ kind: 'done' })} onClosed={(reason, message) => setPage({ kind: 'closed', reason, message })} />);
}

function ResponseForm({ target, request, onDone, onClosed }: {
  target: ResponseTarget;
  request: PublicInfoRequest;
  onDone: () => void;
  onClosed: (reason: string, message: string) => void;
}) {
  const initialValues = useMemo(() => {
    const v: Answers = {};
    for (const item of request.items) if (!isFile(item) && item.current !== null && item.current !== undefined) v[item.key] = item.current;
    return v;
  }, [request]);
  const initialFiles = useMemo(() => {
    const f: Record<string, FileState> = {};
    for (const item of request.items) {
      if (!isFile(item)) continue;
      const current = Array.isArray(item.current) ? (item.current as { name: string }[]).map((c) => c.name) : [];
      f[item.key] = { current, uploaded: [] };
    }
    return f;
  }, [request]);
  const [values, setValues] = useState<Answers>(initialValues);
  const [files, setFiles] = useState<Record<string, FileState>>(initialFiles);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  // Whether the banner is about answers marked below; it goes once every marked answer is fixed.
  const [aboutAnswers, setAboutAnswers] = useState(false);
  useEffect(() => {
    if (aboutAnswers && formError && Object.values(errors).every((e) => !e)) {
      setFormError(null);
      setAboutAnswers(false);
    }
  }, [aboutAnswers, formError, errors]);
  const [sending, setSending] = useState(false);
  const [uploading, setUploading] = useState<string | null>(null);
  const errorRef = useRef<HTMLDivElement>(null);

  const formItems = request.items.filter((i) => i.kind === 'field');
  const newItems = request.items.filter((i) => i.kind === 'custom');

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (sending) return;
    const found = checkAnswers(request.items, values, files);
    setErrors(found);
    if (Object.keys(found).length) {
      setAboutAnswers(true);
      setFormError(`Check ${Object.keys(found).length === 1 ? 'the answer' : `${Object.keys(found).length} answers`} marked below.`);
      requestAnimationFrame(() => errorRef.current?.focus());
      return;
    }
    setFormError(null);
    setSending(true);
    try {
      await infoRequestsApi.answer(target, buildAnswers(request.items, values, files));
      onDone();
    } catch (err) {
      if (err instanceof InfoRequestError && err.status === 410) {
        onClosed(err.reason || 'used', err.message);
        return;
      }
      if (err instanceof InfoRequestError && err.errors.length) {
        const map: Record<string, string> = {};
        for (const x of err.errors) if (x.key) map[x.key] = x.message;
        setErrors(map);
        setAboutAnswers(Object.keys(map).length > 0);
      }
      setFormError(err instanceof Error ? err.message : 'Your answers were not sent. Try again.');
      requestAnimationFrame(() => errorRef.current?.focus());
    } finally {
      setSending(false);
    }
  };

  const upload = async (item: Item, picked: File) => {
    setUploading(item.key);
    setErrors((prev) => ({ ...prev, [item.key]: '' }));
    try {
      const file = await infoRequestsApi.upload(target, item.key, picked);
      setFiles((prev) => {
        const state = prev[item.key] ?? { current: [], uploaded: [] };
        return { ...prev, [item.key]: { ...state, uploaded: item.type === 'files' ? [...state.uploaded, file] : [file] } };
      });
    } catch (err) {
      setErrors((prev) => ({ ...prev, [item.key]: err instanceof Error ? err.message : 'The file was not uploaded.' }));
    } finally {
      setUploading(null);
    }
  };

  const renderItem = (item: Item) => (
    <div key={item.key} className="rounded-2xl border border-border bg-white p-5" data-item={item.key}>
      {isFile(item) ? (
        <FileAnswer item={item} state={files[item.key]} error={errors[item.key]} busy={uploading === item.key} onPick={(f) => void upload(item, f)}
          onRemove={(fileId) => setFiles((prev) => ({ ...prev, [item.key]: { ...prev[item.key], uploaded: prev[item.key].uploaded.filter((u) => u.fileId !== fileId) } }))} />
      ) : (
        <FieldControl
          field={item.field}
          value={values[item.key]}
          onChange={(v) => {
            setValues((prev) => ({ ...prev, [item.key]: v }));
            if (errors[item.key]) setErrors((prev) => ({ ...prev, [item.key]: '' }));
          }}
          error={errors[item.key] || undefined}
          answers={values}
          disabled={sending}
          // City, state and country asked together fill each other in, as on the form itself.
          peers={request.items.filter((i) => !isFile(i)).map((i) => i.field as Field)}
          setPeers={(updates) => setValues((prev) => ({ ...prev, ...updates }))}
        />
      )}
      {item.kind === 'field' && !isFile(item) && initialValues[item.key] !== undefined && (
        <p className="mt-2 text-[13px] text-muted-foreground">Your current answer is filled in. Change it if it is wrong.</p>
      )}
    </div>
  );

  return (
    <form onSubmit={submit} noValidate className="space-y-6" aria-describedby="request-message">
      <div>
        <p className="text-sm text-muted-foreground">{request.formTitle}{request.reference ? ` · Reference ${request.reference}` : ''}</p>
        <h1 className="mt-1 text-2xl font-semibold leading-tight sm:text-[28px]">We need some more information</h1>
      </div>
      <section id="request-message" className="rounded-2xl border border-border bg-white p-5">
        <p className="text-[13px] font-semibold text-muted-foreground">Message from NEM Insurance</p>
        <p className="mt-2 whitespace-pre-wrap break-words text-[15px] leading-relaxed">{request.message}</p>
        <p className="mt-4 flex items-center gap-1.5 text-[13px] text-muted-foreground"><Clock className="h-4 w-4" aria-hidden />This link works once and expires on {formatDisplayDate(request.expiresAt)}.</p>
      </section>

      {formError && (
        <div ref={errorRef} tabIndex={-1} role="alert" className="rounded-xl border border-destructive-line bg-destructive-soft px-4 py-3 text-[15px] font-medium text-destructive outline-none">
          {formError}
        </div>
      )}

      {formItems.length > 0 && (
        <section className="space-y-3" aria-labelledby="form-questions">
          <h2 id="form-questions" className="text-lg font-semibold">Answers to check</h2>
          {formItems.map(renderItem)}
        </section>
      )}
      {newItems.length > 0 && (
        <section className="space-y-3" aria-labelledby="new-questions">
          <h2 id="new-questions" className="text-lg font-semibold">{formItems.length ? 'Something new' : 'What we need'}</h2>
          {newItems.map(renderItem)}
        </section>
      )}

      <div className="flex flex-col gap-3 border-t border-border pt-6 sm:flex-row sm:items-center">
        <button type="submit" disabled={sending || uploading !== null}
          className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-primary px-6 text-base font-semibold text-primary-foreground hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/30 disabled:opacity-60">
          {sending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
          {sending ? 'Sending…' : 'Send to NEM Insurance'}
        </button>
        <p className="text-sm text-muted-foreground">You can send this once. Check your answers first.</p>
      </div>
    </form>
  );
}

function FileAnswer({ item, state, error, busy, onPick, onRemove }: {
  item: Item;
  state?: FileState;
  error?: string;
  busy: boolean;
  onPick: (file: File) => void;
  onRemove: (fileId: string) => void;
}) {
  const inputId = `file-${item.key}`;
  const accept = (item.field as Field).validation?.accept?.join(',') || '.pdf,.jpg,.jpeg,.png';
  const current = state?.current ?? [];
  const uploaded = state?.uploaded ?? [];
  const field: Field = { ...(item.field as Field), required: item.required };
  return (
    <FieldShell field={field} id={inputId} required={item.required} error={error || undefined}>
      {current.length > 0 && (
        <p className="text-sm text-muted-foreground">
          {uploaded.length ? 'Will replace: ' : 'Current file: '}<span className="text-foreground">{current.join(', ')}</span>
          {!uploaded.length && ' (kept unless you upload a new one)'}
        </p>
      )}
      <div className={`flex flex-wrap items-center gap-4 rounded-xl border-2 border-dashed p-4 ${error ? 'border-destructive bg-destructive/5' : 'border-input bg-white'}`}>
        <div className="min-w-0 flex-1">
          <p className="text-[15px] font-semibold">{uploaded.length ? `${uploaded.length} file${uploaded.length > 1 ? 's' : ''} added` : 'Take a photo or choose a file'}</p>
          <p className="text-sm text-muted-foreground">{accept.replace(/[.]/g, '').toUpperCase().split(',').join(', ')} · up to 10 MB</p>
        </div>
        <label htmlFor={inputId} className={`inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-lg bg-primary px-4 font-semibold text-primary-foreground hover:bg-primary/90 ${busy ? 'pointer-events-none opacity-60' : ''}`}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Paperclip className="h-4 w-4" aria-hidden />}
          {busy ? 'Uploading…' : uploaded.length && item.type !== 'files' ? 'Replace' : 'Choose file'}
        </label>
        <input id={inputId} type="file" className="sr-only" accept={accept} disabled={busy}
          onChange={(e) => {
            const picked = e.target.files?.[0];
            e.target.value = '';
            if (picked) onPick(picked);
          }} />
      </div>
      {uploaded.length > 0 && (
        <ul className="flex flex-col gap-2">
          {uploaded.map((f) => (
            <li key={f.fileId} className="flex items-center gap-3 rounded-lg border border-input bg-white px-3 py-2 text-sm">
              <span className="min-w-0 flex-1 truncate">{f.name}</span>
              <span className="text-muted-foreground">{f.size < 1024 * 1024 ? `${Math.max(1, Math.round(f.size / 1024))} KB` : `${(f.size / 1024 / 1024).toFixed(1)} MB`}</span>
              <button type="button" className="font-semibold text-primary hover:underline" onClick={() => onRemove(f.fileId)}>Remove<span className="sr-only"> {f.name}</span></button>
            </li>
          ))}
        </ul>
      )}
    </FieldShell>
  );
}

function Outcome({ icon, title, children }: { icon: 'good' | 'bad' | 'wait'; title: string; children: React.ReactNode }) {
  const Icon = icon === 'good' ? CheckCircle2 : icon === 'wait' ? Clock : XCircle;
  const tone = icon === 'good' ? 'text-success' : icon === 'wait' ? 'text-warning-strong' : 'text-destructive';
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
      <li>Call <a className="font-medium text-primary underline-offset-2 hover:underline" href="tel:+2342014489560">0201 448 9560</a></li>
      <li>Email <a className="font-medium text-primary underline-offset-2 hover:underline" href="mailto:nemsupport@nem-insurance.com">nemsupport@nem-insurance.com</a></li>
    </ul>
  );
}
