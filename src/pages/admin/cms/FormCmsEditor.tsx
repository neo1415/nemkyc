import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { normalizeRole } from '@/utils/roleNormalization';
import { answerKeyChanges, diffSchemas, formatDate, lintSchema, type Field, type FieldType, type FormSchema, type LintIssue, type SchemaChange } from '@/formEngine';
import { FieldControl, FormRenderer } from '@/formEngine/react';
import { formCmsApi, FormCmsError, type FormDetail } from '@/services/formCmsApi';
import { hasEnginePage, publishReach } from '@/config/formEngineForms';
import { REACH_COPY } from './publishReachCopy';
import { smartClaimSchema, type SmartClaimFormId } from '@/pages/claims/smartEngine/smartClaimForms';
import {
  FIELD_PALETTE, addSection, deleteField, deleteSection, describeCondition, duplicateField, getField, insertField,
  moveField, moveSection, newField, topLevelKeys, typeLabel, updateField, updateSection, type FieldAddr,
} from './editorOps';
import { FieldInspector, SectionInspector } from './Inspector';

// React 18 only renders `inert` as a string attribute.
const INERT = { inert: '' } as unknown as Record<string, never>;

type Selection = { kind: 'field'; addr: FieldAddr } | { kind: 'section'; s: number } | null;
type SaveState = 'saved' | 'dirty' | 'saving' | 'error' | 'conflict';
type Tab = 'build' | 'logic' | 'publish';

const COMPLIANCE = ['kyc', 'cdd', 'nfiu', 'identity'];
const btn = 'inline-flex min-h-[40px] items-center justify-center gap-2 rounded-lg px-4 text-sm font-semibold disabled:opacity-50';
const btnPrimary = `${btn} bg-primary text-primary-foreground hover:bg-primary/90`;
const btnSecondary = `${btn} border border-input bg-white hover:bg-muted`;

function publishedTypes(detail: FormDetail | null): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (fs: Field[], p: string) => fs.forEach(f => { out[p + f.key] = f.type; if (f.children) walk(f.children, `${p}${f.key}[].`); });
  detail?.published?.schema.sections.forEach(s => walk(s.fields, ''));
  return out;
}

function AddFieldMenu({ onPick, onClose }: { onPick: (t: FieldType, label: string) => void; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector<HTMLButtonElement>('button')?.focus();
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onClose]);
  return (
    <div ref={ref} role="menu" aria-label="Add a question" className="grid grid-cols-2 gap-1.5 rounded-xl border border-border bg-white p-2 shadow-lg sm:grid-cols-3">
      {FIELD_PALETTE.map(p => (
        <button key={p.type} role="menuitem" type="button" onClick={() => onPick(p.type, p.type === 'static' ? 'Information' : `New ${p.label.toLowerCase()} question`)}
          className="rounded-lg px-3 py-2 text-left text-sm hover:bg-primary/5 focus:bg-primary/5 focus:outline-none">{p.label}</button>
      ))}
    </div>
  );
}

function AddHere({ onAdd }: { onAdd: (t: FieldType, label: string) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-col gap-2">
      <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open}
        className="flex w-full items-center justify-center gap-2 rounded-lg border border-dashed border-black/15 py-2 text-sm text-muted-foreground hover:border-primary hover:text-primary">
        + Add a question here
      </button>
      {open && <AddFieldMenu onClose={() => setOpen(false)} onPick={(t, l) => { setOpen(false); onAdd(t, l); }} />}
    </div>
  );
}

function ChangeList({ changes }: { changes: SchemaChange[] }) {
  if (!changes.length) return <p className="text-sm text-muted-foreground">No changes from the published version.</p>;
  const tone = { added: 'bg-success-soft text-success', removed: 'bg-destructive-soft text-destructive-strong', changed: 'bg-warning-soft text-warning-strong', moved: 'bg-info-soft text-info', form: 'bg-muted text-foreground' } as const;
  const word = { added: 'Added', removed: 'Removed', changed: 'Changed', moved: 'Moved', form: 'Form' } as const;
  return (
    <ul className="flex flex-col divide-y divide-border rounded-xl border border-border bg-white">
      {changes.map((c, i) => (
        <li key={i} className="flex items-start gap-3 px-4 py-3 text-sm">
          <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${tone[c.kind]}`}>{word[c.kind]}</span>
          <span className="min-w-0 flex-1">
            {c.kind === 'form' ? <>Form {c.property}</> : <b>{c.label}</b>}
            {c.kind === 'changed' && <span className="text-muted-foreground"> · {c.property === 'required' ? (c.after ? 'now required' : 'now optional') : `${c.property} changed`}</span>}
            {c.kind === 'removed' && <span className="text-muted-foreground"> · old answers are kept and still shown</span>}
          </span>
        </li>
      ))}
    </ul>
  );
}

export default function FormCmsEditor() {
  const { formId = '' } = useParams();
  const { user } = useAuth();
  const role = normalizeRole(user?.role);
  const [detail, setDetail] = useState<FormDetail | null>(null);
  const [schema, setSchema] = useState<FormSchema | null>(null);
  const [baseRevision, setBaseRevision] = useState<number | null>(null);
  const [baseSeq, setBaseSeq] = useState(0);
  const [save, setSave] = useState<SaveState>('saved');
  const [serverIssues, setServerIssues] = useState<LintIssue[]>([]);
  const [sel, setSel] = useState<Selection>(null);
  const [step, setStep] = useState(0);
  const [tab, setTab] = useState<Tab>('build');
  const [phone, setPhone] = useState(false);
  const [trying, setTrying] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'ok' | 'bad'; text: string; problems?: string[] } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [changeNote, setChangeNote] = useState('');
  const [busy, setBusy] = useState(false);
  const undo = useRef<FormSchema[]>([]);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const d = await formCmsApi.get(formId);
      setDetail(d);
      setSchema((d.draft ?? d.published)?.schema ?? null);
      setBaseRevision(d.def.draftRevision);
      setBaseSeq(d.def.draftSeq ?? 0);
      setServerIssues(d.issues);
      setSave('saved');
      undo.current = [];
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : 'Could not load the form');
    }
  }, [formId]);
  useEffect(() => { void load(); }, [load]);

  // Autosave 1.2 s after the last change.
  useEffect(() => {
    if (save !== 'dirty' || !schema) return;
    const t = setTimeout(async () => {
      setSave('saving');
      try {
        const r = await formCmsApi.saveDraft(formId, schema, { revision: baseRevision, seq: baseSeq });
        setBaseRevision(r.revision);
        setBaseSeq(r.seq);
        setServerIssues(r.issues);
        setSave(s => (s === 'saving' ? 'saved' : s));
      } catch (e) {
        setSave(e instanceof FormCmsError && e.status === 409 ? 'conflict' : 'error');
        if (!(e instanceof FormCmsError && e.status === 409)) setNotice({ tone: 'bad', text: e instanceof Error ? e.message : 'Could not save' });
      }
    }, 1200);
    return () => clearTimeout(t);
  }, [save, schema, formId, baseRevision, baseSeq]);

  // Warn before leaving with unsaved changes.
  useEffect(() => {
    const h = (e: BeforeUnloadEvent) => { if (save === 'dirty' || save === 'saving') { e.preventDefault(); e.returnValue = ''; } };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [save]);

  const edit = (next: FormSchema) => {
    if (!schema || save === 'conflict') return;
    undo.current = [...undo.current.slice(-49), schema];
    setSchema(next);
    setSave('dirty');
  };
  const doUndo = () => {
    const prev = undo.current.pop();
    if (prev) { setSchema(prev); setSave('dirty'); }
  };

  const locked = useMemo(() => publishedTypes(detail), [detail]);
  const reach = publishReach(formId, undefined, detail?.def.standalone === true);
  const importInfo = detail?.def.importInfo;
  // Questions the form reader was unsure about, shown until the imported form is first published.
  const unsure = useMemo(() => new Map((importInfo && !detail?.def.publishedRevision ? importInfo.uncertain : []).map(u => [u.key, u.reason])), [importInfo, detail]);
  const issues = useMemo(() => {
    if (!schema) return [];
    const local = lintSchema(schema);
    const server = serverIssues.filter(i => /was published as/.test(i.message));
    // Forms with an engine page keep their stored answer keys (the server refuses the publish too).
    const keys: LintIssue[] = hasEnginePage(formId)
      ? answerKeyChanges(smartClaimSchema(formId as SmartClaimFormId), schema).map(p => ({ level: 'error', path: p.path, message: p.message }))
      : [];
    return [...local, ...server, ...keys];
  }, [schema, serverIssues, formId]);
  const errors = issues.filter(i => i.level === 'error');
  const changes = useMemo(() => (detail?.published && schema ? diffSchemas(detail.published.schema, schema) : []), [detail, schema]);

  if (loadError) return (
    <div className="p-7"><div role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 p-4"><b>We couldn't open this form.</b> {loadError} <button className="ml-2 font-semibold text-primary underline" onClick={() => void load()}>Try again</button></div></div>
  );
  if (!detail || !schema) return <div className="p-7 text-muted-foreground" aria-busy="true">Loading the form…</div>;

  const canEdit = role === 'admin' || role === 'super admin' || (role === 'claims' && schema.category === 'claims') || (role === 'compliance' && COMPLIANCE.includes(schema.category));
  const needsApproval = COMPLIANCE.includes(schema.category);
  const canPublish = role === 'admin' || role === 'super admin';
  const canApprove = needsApproval && (role === 'compliance' || canPublish) && detail.draft?.updatedBy !== user?.uid;
  const approved = !!detail.draft?.approvedBy && save === 'saved' && baseRevision === detail.def.draftRevision && undo.current.length === 0;
  const section = schema.sections[Math.min(step, schema.sections.length - 1)];
  const selected = sel?.kind === 'field' ? getField(schema, sel.addr) : undefined;
  const parent = sel?.kind === 'field' && sel.addr.f.length > 1 ? getField(schema, { s: sel.addr.s, f: [sel.addr.f[0]] }) : undefined;

  const add = (s: number, index: number, type: FieldType, label: string, parentIndex?: number) => {
    const taken = parentIndex === undefined ? topLevelKeys(schema) : new Set((schema.sections[s].fields[parentIndex].children ?? []).map(f => f.key));
    const f = newField(type, label, taken);
    edit(insertField(schema, s, index, f, parentIndex));
    setSel({ kind: 'field', addr: { s, f: parentIndex === undefined ? [index] : [parentIndex, index] } });
  };

  const fieldAction = (a: FieldAddr, act: 'up' | 'down' | 'dup' | 'del' | 'req') => {
    if (act === 'up' || act === 'down') { const r = moveField(schema, a, act === 'up' ? -1 : 1); edit(r.schema); setSel({ kind: 'field', addr: r.addr }); }
    if (act === 'dup') { const r = duplicateField(schema, a); edit(r.schema); setSel({ kind: 'field', addr: r.addr }); }
    if (act === 'req') { const f = getField(schema, a)!; edit(updateField(schema, a, { required: !f.required, requiredWhen: undefined })); }
    if (act === 'del') {
      const r = deleteField(schema, a);
      if (r.blockedBy.length) setNotice({ tone: 'bad', text: `Can't delete: other questions depend on it.`, problems: r.blockedBy });
      else { edit(r.schema); setSel(null); }
    }
  };

  const approve = async () => {
    setBusy(true); setNotice(null);
    try { await formCmsApi.approve(formId); await load(); setNotice({ tone: 'ok', text: 'Approved. An admin can now publish these exact changes.' }); }
    catch (e) { setNotice({ tone: 'bad', text: e instanceof Error ? e.message : 'Could not approve' }); }
    finally { setBusy(false); }
  };
  const publish = async () => {
    setBusy(true); setNotice(null);
    try { const r = await formCmsApi.publish(formId, changeNote); await load(); setNotice({ tone: 'ok', text: REACH_COPY[reach].published(r.published) }); setChangeNote(''); }
    catch (e) { setNotice({ tone: 'bad', text: e instanceof Error ? e.message : 'Could not publish', problems: e instanceof FormCmsError ? e.problems : [] }); }
    finally { setBusy(false); }
  };
  const restore = async (rev: number) => {
    setBusy(true); setNotice(null);
    try { await formCmsApi.restore(formId, rev); await load(); setTab('build'); setNotice({ tone: 'ok', text: `v${rev} copied into a new draft. Review it, then publish.` }); }
    catch (e) { setNotice({ tone: 'bad', text: e instanceof Error ? e.message : 'Could not restore' }); }
    finally { setBusy(false); }
  };

  const goToField = (key: string) => {
    for (let si = 0; si < schema.sections.length; si++) {
      const fi = schema.sections[si].fields.findIndex(f => f.key === key);
      if (fi >= 0) { setTab('build'); setStep(si); setSel({ kind: 'field', addr: { s: si, f: [fi] } }); return; }
    }
  };

  const saveText = { saved: 'Draft saved', dirty: 'Unsaved changes', saving: 'Saving…', error: "Couldn't save", conflict: 'Someone else changed this form' }[save];

  return (
    <div className="flex min-h-full flex-col bg-background">
      <header className="flex flex-wrap items-center gap-3 border-b border-border bg-white px-4 py-3 sm:px-6">
        <Link to="/admin/forms" className="rounded-lg p-2 hover:bg-muted" aria-label="Back to forms">←</Link>
        <div className="min-w-0">
          <h1 className="truncate text-base font-semibold">{schema.title}</h1>
          <p className="text-xs text-muted-foreground">
            {schema.category} · {detail.def.publishedRevision ? `published v${detail.def.publishedRevision}` : 'not published yet'}{baseRevision ? ` · draft v${baseRevision}` : ''} · {REACH_COPY[reach].short}
          </p>
        </div>
        <span aria-live="polite" className={`text-sm font-medium ${save === 'saved' ? 'text-success' : save === 'error' || save === 'conflict' ? 'text-destructive' : 'text-muted-foreground'}`}>{saveText}</span>
        {save === 'conflict' && <button className="text-sm font-semibold text-primary underline" onClick={() => void load()}>Reload their version</button>}
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <button className={btnSecondary} onClick={doUndo} disabled={!undo.current.length || !canEdit}>Undo</button>
          <div role="radiogroup" aria-label="Preview width" className="inline-flex gap-1 rounded-lg bg-muted p-1">
            {[['Desktop', false], ['Phone', true]].map(([l, v]) => (
              <button key={String(l)} role="radio" aria-checked={phone === v} onClick={() => setPhone(v as boolean)}
                className={`rounded-md px-3 py-1.5 text-sm font-semibold ${phone === v ? 'bg-white text-primary shadow-sm' : 'text-muted-foreground'}`}>{l}</button>
            ))}
          </div>
          {detail.def.standalone && detail.def.publishedRevision && <a className={btnSecondary} href={`/forms/${formId}`} target="_blank" rel="noreferrer">Open the form's page</a>}
          <button className={btnSecondary} onClick={() => setTrying(true)}>Try it</button>
          <button className={btnPrimary} onClick={() => setTab('publish')}>Review &amp; publish</button>
        </div>
      </header>

      <nav role="tablist" aria-label="Editor" className="flex gap-1 border-b border-border bg-white px-4 sm:px-6">
        {([['build', 'Build'], ['logic', `Logic & checks${errors.length ? ` (${errors.length})` : ''}`], ['publish', 'Publish']] as [Tab, string][]).map(([t, l]) => (
          <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}
            className={`-mb-px border-b-2 px-3.5 py-3 text-sm font-semibold ${tab === t ? 'border-primary text-primary' : 'border-transparent text-muted-foreground hover:text-foreground'}`}>{l}</button>
        ))}
      </nav>

      {!canEdit && <div className="border-b border-warning-line bg-warning-soft px-6 py-2 text-sm text-warning-strong">You can view this form but not change it. {schema.category === 'claims' ? 'Claims staff' : 'Compliance staff'} and admins can edit it.</div>}
      {notice && (
        <div role={notice.tone === 'bad' ? 'alert' : 'status'} className={`mx-4 mt-4 rounded-xl border p-4 text-sm sm:mx-6 ${notice.tone === 'ok' ? 'border-success-line bg-success-soft text-success' : 'border-destructive/30 bg-destructive/5 text-destructive'}`}>
          <div className="flex items-start justify-between gap-4"><b>{notice.text}</b><button aria-label="Dismiss" onClick={() => setNotice(null)}>×</button></div>
          {!!notice.problems?.length && <ul className="mt-2 list-disc pl-5">{notice.problems.map((p, i) => <li key={i}>{p}</li>)}</ul>}
        </div>
      )}

      {importInfo && !detail.def.publishedRevision && (
        <section aria-labelledby="import-review" className="mx-4 mt-4 rounded-xl border border-warning-line bg-warning-soft p-4 text-sm text-warning-strong sm:mx-6">
          <h2 id="import-review" className="font-semibold">Drafted from {importInfo.fileName}. Check every question before publishing.</h2>
          <p className="mt-1">
            Read by {importInfo.provider === 'gemini' ? `Gemini (${importInfo.model})` : 'the built-in form reader'}
            {importInfo.method === 'ocr' ? ' from a scan' : ''}. Wording, answer types, required questions and “show only if” rules are guesses until someone checks them.
          </p>
          {importInfo.uncertain.length > 0 ? (
            <>
              <p className="mt-2 font-semibold">{importInfo.uncertain.length} question{importInfo.uncertain.length > 1 ? 's' : ''} the reader wasn't sure about:</p>
              <ul className="mt-1 flex flex-col gap-1">
                {importInfo.uncertain.map((u, i) => (
                  <li key={`${u.key}-${i}`}><button type="button" className="text-left font-semibold underline" onClick={() => goToField(u.key)}>{u.label}</button> <span>· {u.reason}</span></li>
                ))}
              </ul>
            </>
          ) : <p className="mt-2">The reader didn't flag any question as unsure.</p>}
          {importInfo.notes.length > 0 && <ul className="mt-2 list-disc pl-5">{importInfo.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>}
        </section>
      )}

      {tab === 'build' && (
        <div className="grid flex-1 grid-cols-1 lg:grid-cols-[250px_minmax(0,1fr)_340px]">
          <aside className="flex flex-col gap-1 border-b border-border bg-white p-3 lg:border-b-0 lg:border-r" aria-label="Steps">
            <span className="px-2 pb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Steps</span>
            {schema.sections.map((s, i) => (
              <div key={s.id} className={`group flex items-center gap-1 rounded-lg ${i === step ? 'bg-primary/10' : 'hover:bg-muted'}`}>
                <button className={`min-w-0 flex-1 truncate px-3 py-2 text-left text-sm ${i === step ? 'font-semibold text-primary' : ''}`}
                  onClick={() => { setStep(i); setSel({ kind: 'section', s: i }); }}>
                  {i + 1}. {s.title} <span className="text-xs text-muted-foreground">({s.fields.length})</span>
                </button>
                {canEdit && <>
                  <button aria-label={`Move ${s.title} up`} className="px-1 text-muted-foreground opacity-0 group-hover:opacity-100 focus:opacity-100" onClick={() => { edit(moveSection(schema, i, -1)); setStep(Math.max(0, i - 1)); }}>↑</button>
                  <button aria-label={`Move ${s.title} down`} className="px-1 text-muted-foreground opacity-0 group-hover:opacity-100 focus:opacity-100" onClick={() => { edit(moveSection(schema, i, 1)); setStep(Math.min(schema.sections.length - 1, i + 1)); }}>↓</button>
                </>}
              </div>
            ))}
            {canEdit && <button className="mt-1 px-3 py-2 text-left text-sm font-semibold text-primary hover:underline" onClick={() => { edit(addSection(schema, 'New step')); setStep(schema.sections.length); setSel({ kind: 'section', s: schema.sections.length }); }}>+ Add a step</button>}
            {canEdit && section && section.fields.length === 0 && schema.sections.length > 1 && (
              <button className="px-3 py-2 text-left text-sm text-destructive hover:underline" onClick={() => { const r = deleteSection(schema, step); if (!r.blockedBy.length) { edit(r.schema); setStep(Math.max(0, step - 1)); setSel(null); } }}>Delete this empty step</button>
            )}
          </aside>

          <main className="flex justify-center overflow-x-auto px-3 py-8 sm:px-8" aria-label="Form preview">
            <div className={`flex w-full flex-col gap-5 rounded-2xl border border-border bg-white p-5 shadow-sm sm:p-8 ${phone ? 'max-w-[390px]' : 'max-w-[680px]'}`}>
              <div>
                <p className="text-sm font-semibold text-primary">Step {step + 1} of {schema.sections.length + 1}</p>
                <h2 className="mt-1 text-2xl font-semibold">{section?.title}</h2>
                {section?.description && <p className="mt-1 text-muted-foreground">{section.description}</p>}
                {section?.showWhen && <p className="mt-2 inline-block rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-semibold text-primary">Step shown when {describeCondition(schema, section.showWhen)}</p>}
              </div>
              {canEdit && <AddHere onAdd={(t, l) => add(step, 0, t, l)} />}
              {section?.fields.map((f, i) => {
                const addr: FieldAddr = { s: step, f: [i] };
                const isSel = sel?.kind === 'field' && sel.addr.s === step && sel.addr.f[0] === i;
                return (
                  <div key={`${f.key}-${i}`} className="flex flex-col gap-3">
                    <div className={`relative rounded-xl p-3 transition-shadow ${isSel ? 'ring-2 ring-primary' : 'hover:ring-1 hover:ring-black/10'} ${f.showWhen ? 'bg-primary/[0.04]' : ''}`}
                      onClickCapture={e => { if (!isSel) { e.preventDefault(); e.stopPropagation(); setSel({ kind: 'field', addr }); } }}>
                      {unsure.has(f.key) && <p className="mb-2 mr-2 inline-block rounded-full bg-warning-soft px-2.5 py-0.5 text-xs font-semibold text-warning-strong" title={unsure.get(f.key)}>Check this: {unsure.get(f.key)}</p>}
                      {f.showWhen && <p className="mb-2 inline-block rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-semibold text-primary">Shown when {describeCondition(schema, f.showWhen)}</p>}
                      {isSel && canEdit ? (
                        <input aria-label="Question text" value={f.label} onChange={e => edit(updateField(schema, addr, { label: e.target.value }))}
                          className="mb-2 w-full rounded-md border border-dashed border-primary/50 bg-primary/5 px-2 py-1 text-[15px] font-semibold outline-none focus:border-primary" />
                      ) : null}
                      <div className={isSel && canEdit ? '[&_label:first-of-type]:sr-only [&_legend]:sr-only' : ''} {...(!isSel ? INERT : {})}>
                        <FieldControl field={f} value={f.type === 'repeater' ? [{}] : undefined} onChange={() => {}} answers={{}} />
                      </div>
                      {isSel && canEdit && (
                        <div className="mt-3 flex flex-wrap gap-1 border-t border-border pt-3" role="toolbar" aria-label="Question actions">
                          <button className={btnSecondary} onClick={() => fieldAction(addr, 'req')}>{f.required ? 'Make optional' : 'Make required'}</button>
                          <button className={btnSecondary} onClick={() => fieldAction(addr, 'up')} disabled={i === 0} aria-label="Move up">↑</button>
                          <button className={btnSecondary} onClick={() => fieldAction(addr, 'down')} disabled={i === section.fields.length - 1} aria-label="Move down">↓</button>
                          <button className={btnSecondary} onClick={() => fieldAction(addr, 'dup')}>Duplicate</button>
                          <button className={`${btnSecondary} text-destructive`} onClick={() => fieldAction(addr, 'del')}>Delete</button>
                          {f.type === 'repeater' && <button className={btnSecondary} onClick={() => add(step, (f.children ?? []).length, 'text', 'New question', i)}>+ Question in each entry</button>}
                        </div>
                      )}
                      {isSel && f.type === 'repeater' && !!f.children?.length && (
                        <div className="mt-3 flex flex-col gap-1">
                          <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Questions in each entry</span>
                          {f.children.map((c, j) => (
                            <button key={c.key} className="rounded-md px-2 py-1 text-left text-sm hover:bg-muted" onClick={e => { e.stopPropagation(); setSel({ kind: 'field', addr: { s: step, f: [i, j] } }); }}>
                              {c.label} <span className="text-xs text-muted-foreground">({typeLabel(c.type)}{c.required ? ', required' : ''})</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                    {canEdit && isSel && <AddHere onAdd={(t, l) => add(step, i + 1, t, l)} />}
                  </div>
                );
              })}
              {section && section.fields.length === 0 && <p className="rounded-xl bg-muted/50 p-6 text-center text-sm text-muted-foreground">This step has no questions yet.</p>}
            </div>
          </main>

          <aside className="border-t border-border bg-white p-5 lg:border-l lg:border-t-0" aria-label="Settings">
            {sel?.kind === 'field' && selected ? (
              <>
                <div className="mb-4 flex items-center justify-between"><h2 className="font-semibold">{parent ? `In each "${parent.label}"` : 'Question'}</h2><button className="text-sm text-muted-foreground" onClick={() => setSel(null)}>Close</button></div>
                <fieldset disabled={!canEdit} className="min-w-0">
                  <FieldInspector schema={schema} field={selected}
                    publishedType={locked[(parent ? `${parent.key}[].` : '') + selected.key]}
                    rowSiblings={parent?.children} parentKey={parent?.key}
                    onChange={p => edit(updateField(schema, sel.addr, p))} />
                </fieldset>
              </>
            ) : sel?.kind === 'section' && schema.sections[sel.s] ? (
              <>
                <h2 className="mb-4 font-semibold">Step</h2>
                <fieldset disabled={!canEdit} className="min-w-0"><SectionInspector schema={schema} section={schema.sections[sel.s]} onChange={p => edit(updateSection(schema, sel.s, p))} /></fieldset>
              </>
            ) : (
              <div className="flex flex-col gap-3 text-sm text-muted-foreground">
                <h2 className="font-semibold text-foreground">Editing</h2>
                <p>Click a question to change its wording, whether it's needed, and when it shows. Click a step on the left to rename it.</p>
                <p>Everything saves as a draft automatically. {reach === 'live' ? 'Customers see changes only after an admin publishes.' : REACH_COPY[reach].banner}</p>
                {errors.length > 0 && <button className="self-start font-semibold text-destructive underline" onClick={() => setTab('logic')}>{errors.length} problem{errors.length > 1 ? 's' : ''} to fix before publishing</button>}
              </div>
            )}
          </aside>
        </div>
      )}

      {tab === 'logic' && (
        <div className="mx-auto grid w-full max-w-6xl gap-6 p-4 sm:p-8 lg:grid-cols-[minmax(0,1fr)_380px]">
          <section className="flex flex-col gap-3">
            <h2 className="text-lg font-semibold">Rules in this form</h2>
            <ul className="flex flex-col divide-y divide-border rounded-xl border border-border bg-white">
              {schema.sections.flatMap((s, si) => [
                ...(s.showWhen ? [{ key: `sec-${s.id}`, si, fi: -1, label: `Step "${s.title}"`, show: s.showWhen, req: undefined }] : []),
                ...s.fields.map((f, fi) => ({ key: f.key, si, fi, label: f.label, show: f.showWhen, req: f.requiredWhen })).filter(x => x.show || x.req),
              ]).map(r => (
                <li key={r.key} className="flex flex-col gap-1 px-4 py-3 text-sm">
                  <button className="self-start text-left font-semibold hover:underline" onClick={() => { setTab('build'); setStep(r.si); setSel(r.fi < 0 ? { kind: 'section', s: r.si } : { kind: 'field', addr: { s: r.si, f: [r.fi] } }); }}>{r.label}</button>
                  {r.show && <span className="text-muted-foreground">Shown when {describeCondition(schema, r.show)}</span>}
                  {r.req && <span className="text-muted-foreground">Required when {describeCondition(schema, r.req)}</span>}
                </li>
              ))}
            </ul>
            <h2 className="mt-4 text-lg font-semibold">Live checks</h2>
            <ul className="flex flex-col divide-y divide-border rounded-xl border border-border bg-white">
              {schema.sections.flatMap(s => s.fields).filter(f => f.verification).map(f => (
                <li key={f.key} className="px-4 py-3 text-sm"><b>{f.label}</b> <span className="text-muted-foreground">· {f.verification}</span></li>
              ))}
              {!schema.sections.some(s => s.fields.some(f => f.verification)) && <li className="px-4 py-3 text-sm text-muted-foreground">No live checks in this form.</li>}
            </ul>
          </section>
          <aside className="flex flex-col gap-3">
            <h2 className="text-lg font-semibold">Checks</h2>
            {issues.length === 0 && <div className="rounded-xl border border-success-line bg-success-soft p-4 text-sm text-success"><b>All clear.</b> No rule loops, every rule points at a real question, every question has a unique saved name.</div>}
            {issues.map((i, n) => (
              <div key={n} role={i.level === 'error' ? 'alert' : undefined} className={`rounded-xl border p-4 text-sm ${i.level === 'error' ? 'border-destructive/30 bg-destructive/5 text-destructive' : 'border-warning-line bg-warning-soft text-warning-strong'}`}>
                <b>{i.level === 'error' ? 'Must fix' : 'Check'}:</b> {i.message}
              </div>
            ))}
            <p className="text-xs text-muted-foreground">{REACH_COPY[reach].logic}</p>
          </aside>
        </div>
      )}

      {tab === 'publish' && (
        <div className="mx-auto grid w-full max-w-6xl gap-6 p-4 sm:p-8 lg:grid-cols-[minmax(0,1fr)_380px]">
          <section className="flex flex-col gap-4">
            <p role="note" className={`rounded-xl border p-4 text-sm ${reach === 'live' ? 'border-success-line bg-success-soft text-success' : 'border-warning-line bg-warning-soft text-warning-strong'}`}>{REACH_COPY[reach].banner}</p>
            <h2 className="text-lg font-semibold">{detail.published ? `What changes from published v${detail.published.revision}` : 'First publish'}</h2>
            {detail.published ? <ChangeList changes={changes} /> : <p className="text-sm text-muted-foreground">{REACH_COPY[reach].firstPublish}</p>}
            <div className="flex flex-col gap-3 rounded-2xl border border-border bg-white p-5">
              <h3 className="font-semibold">Before you publish</h3>
              <p className={`text-sm ${errors.length ? 'text-destructive' : 'text-success'}`}>{errors.length ? `${errors.length} problem${errors.length > 1 ? 's' : ''} to fix (see Logic & checks)` : 'All checks pass'}</p>
              {save !== 'saved' && <p className="text-sm text-warning-strong">Wait for the draft to save.</p>}
              {needsApproval && <p className="text-sm">{approved ? <span className="text-success">Approved by a second person</span> : <span className="text-warning-strong">KYC, CDD and NFIU forms need a second person (compliance) to approve these exact changes. Any edit clears the approval.</span>}</p>}
              <label className="flex flex-col gap-1.5 text-sm"><span className="font-semibold">Note for the change log</span>
                <input className="h-10 rounded-lg border border-input px-3" value={changeNote} onChange={e => setChangeNote(e.target.value)} placeholder="What changed and why" /></label>
              <div className="flex flex-wrap gap-2">
                {canPublish && <button className={btnPrimary} disabled={busy || !!errors.length || save !== 'saved' || !detail.def.draftRevision || (needsApproval && !approved)} onClick={publish}>{REACH_COPY[reach].publishLabel}</button>}
                {canApprove && <button className={btnSecondary} disabled={busy || save !== 'saved' || !detail.def.draftRevision || approved} onClick={approve}>Approve these changes</button>}
                {!canPublish && <p className="text-sm text-muted-foreground">An admin publishes. They'll see your draft here.</p>}
              </div>
              {!detail.def.draftRevision && <p className="text-sm text-muted-foreground">No draft: make a change in Build to start one.</p>}
            </div>
          </section>
          <aside className="flex flex-col gap-3">
            <h2 className="text-lg font-semibold">Versions</h2>
            <ul className="flex flex-col divide-y divide-border rounded-xl border border-border bg-white">
              {detail.history.map(h => (
                <li key={h.revision} className="flex items-center gap-3 px-4 py-3 text-sm">
                  <b className="font-mono">v{h.revision}</b>
                  <span className="min-w-0 flex-1">{h.changeNote || '—'}<br /><span className="text-xs text-muted-foreground">{formatDate(h.publishedAt ?? h.createdAt, true)}</span></span>
                  {h.status === 'published' ? <span className="rounded-full bg-success-soft px-2 py-0.5 text-xs font-semibold text-success">Published</span>
                    : h.status === 'draft' ? <span className="rounded-full bg-warning-soft px-2 py-0.5 text-xs font-semibold text-warning-strong">Draft</span>
                    : canEdit && !detail.def.draftRevision ? <button className="text-sm font-semibold text-primary hover:underline" disabled={busy} onClick={() => restore(h.revision)}>Restore</button> : null}
                </li>
              ))}
            </ul>
            <p className="text-xs text-muted-foreground">Restoring copies an old version into a new draft; nothing is overwritten.</p>
          </aside>
        </div>
      )}

      {trying && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-4 sm:p-10" role="dialog" aria-modal="true" aria-label={`Try ${schema.title}`}
          onKeyDown={e => e.key === 'Escape' && setTrying(false)}>
          <div className={`w-full rounded-2xl bg-background p-5 sm:p-8 ${phone ? 'max-w-[420px]' : 'max-w-[760px]'}`}>
            <div className="mb-6 flex items-center justify-between"><b>Trying the draft. Nothing is sent.</b><button className={btnSecondary} onClick={() => setTrying(false)} autoFocus>Close</button></div>
            <FormRenderer schema={schema} onSubmit={async a => { setTrying(false); setNotice({ tone: 'ok', text: `Test finished: ${Object.keys(a).length} answers would be saved.` }); }} submitLabel="Finish test" showHelp={false} />
          </div>
        </div>
      )}
    </div>
  );
}
