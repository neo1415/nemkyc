import { useId } from 'react';
import { normaliseOptions, type Condition, type Field, type FieldType, type FormSchema, type LeafCondition, type Section } from '@/formEngine';
import { FIELD_PALETTE, describeCondition, typeLabel } from './editorOps';

const inputCls = 'h-10 w-full rounded-lg border border-input bg-white px-3 text-sm outline-none focus:border-primary focus:ring-4 focus:ring-primary/15';
const labelCls = 'text-xs font-semibold uppercase tracking-wide text-muted-foreground';

function Row({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5" role="group" aria-labelledby={id}>
      <span id={id} className={labelCls}>{label}</span>
      {children}
      {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
    </div>
  );
}

function Seg<T extends string>({ value, options, onChange, label }: { value: T; options: [T, string][]; onChange: (v: T) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex w-fit gap-1 rounded-lg bg-muted p-1">
      {options.map(([v, l]) => (
        <button key={v} type="button" role="radio" aria-checked={value === v} onClick={() => onChange(v)}
          className={`rounded-md px-3 py-1.5 text-sm font-semibold ${value === v ? 'bg-white text-primary shadow-sm' : 'text-muted-foreground'}`}>{l}</button>
      ))}
    </div>
  );
}

type Choosable = { key: string; label: string; field: Field; rowScoped: boolean };

/** Questions a rule can point at: every answerable top-level question, plus same-row questions inside a repeater. */
export function choosableQuestions(schema: FormSchema, exclude?: string, rowSiblings?: Field[], parentKey?: string): Choosable[] {
  const top = schema.sections.flatMap(s => s.fields).filter(f => f.type !== 'static' && f.key !== exclude && f.type !== 'repeater');
  const row = (rowSiblings ?? []).filter(f => f.type !== 'static' && f.key !== exclude)
    .map(f => ({ key: `${parentKey}[].${f.key}`, label: `${f.label} (same entry)`, field: f, rowScoped: true }));
  return [...row, ...top.map(f => ({ key: f.key, label: f.label, field: f, rowScoped: false }))];
}

const OPS_FOR = (t: FieldType): [LeafCondition['op'], string][] =>
  t === 'multiselect' ? [['contains', 'includes'], ['truthy', 'is answered'], ['falsy', 'is not answered']]
  : ['number', 'currency', 'percent'].includes(t) ? [['gt', 'is more than'], ['lt', 'is less than'], ['eq', 'is'], ['truthy', 'is answered']]
  : [['eq', 'is'], ['neq', 'is not'], ['truthy', 'is answered'], ['falsy', 'is not answered']];

function LeafEditor({ leaf, choices, onChange, onRemove }: { leaf: LeafCondition; choices: Choosable[]; onChange: (c: LeafCondition) => void; onRemove?: () => void }) {
  const target = choices.find(c => c.key === leaf.field);
  const ops = target ? OPS_FOR(target.field.type) : OPS_FOR('text');
  const needsValue = !['truthy', 'falsy'].includes(leaf.op);
  const opts = target ? normaliseOptions(target.field) : [];
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-border bg-muted/30 p-2.5">
      <select aria-label="Question" className={inputCls} value={leaf.field} onChange={e => onChange({ field: e.target.value, op: 'eq', value: undefined })}>
        {!target && <option value={leaf.field}>{leaf.field} (missing)</option>}
        {choices.map(c => <option key={c.key} value={c.key}>{c.label}</option>)}
      </select>
      <div className="flex gap-2">
        <select aria-label="Comparison" className={inputCls} value={leaf.op === 'in' ? 'eq' : leaf.op} onChange={e => onChange({ ...leaf, op: e.target.value as LeafCondition['op'] })}>
          {ops.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        {needsValue && (opts.length
          ? <select aria-label="Answer" className={inputCls} value={String(leaf.value ?? '')} onChange={e => onChange({ ...leaf, value: target?.field.type === 'yesno' || target?.field.type === 'checkbox' ? e.target.value === 'true' : e.target.value })}>
              <option value="">Choose…</option>
              {opts.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          : target?.field.type === 'checkbox'
            ? <select aria-label="Answer" className={inputCls} value={String(leaf.value ?? '')} onChange={e => onChange({ ...leaf, value: e.target.value === 'true' })}><option value="true">Ticked</option><option value="false">Not ticked</option></select>
            : <input aria-label="Answer" className={inputCls} value={String(leaf.value ?? '')} onChange={e => onChange({ ...leaf, value: ['gt', 'lt'].includes(leaf.op) ? Number(e.target.value) : e.target.value })} />)}
      </div>
      {onRemove && <button type="button" onClick={onRemove} className="self-start text-xs font-semibold text-primary hover:underline">Remove this condition</button>}
    </div>
  );
}

/** Edits "show when" / "required when". Supports one rule or several joined by "and". */
export function ConditionEditor({ schema, value, onChange, choices, label }: { schema: FormSchema; value: Condition | undefined; onChange: (c: Condition | undefined) => void; choices: Choosable[]; label: string }) {
  const leaves: LeafCondition[] | null = !value ? [] : 'all' in value ? (value.all.every(x => 'field' in x) ? value.all as LeafCondition[] : null) : 'any' in value ? null : [value];
  if (leaves === null) {
    return (
      <div className="flex flex-col gap-2 rounded-lg border border-border p-3 text-sm">
        <span>{describeCondition(schema, value)}</span>
        <button type="button" className="self-start text-xs font-semibold text-primary hover:underline" onClick={() => onChange(undefined)}>Replace with a simpler rule</button>
      </div>
    );
  }
  const set = (ls: LeafCondition[]) => onChange(ls.length === 0 ? undefined : ls.length === 1 ? ls[0] : { all: ls });
  const add = () => choices[0] && set([...leaves, { field: choices[0].key, op: 'truthy' }]);
  return (
    <div className="flex flex-col gap-2" aria-label={label}>
      {leaves.map((l, i) => (
        <div key={i} className="flex flex-col gap-1">
          {i > 0 && <span className="text-xs font-semibold text-muted-foreground">and</span>}
          <LeafEditor leaf={l} choices={choices} onChange={c => set(leaves.map((x, j) => (j === i ? c : x)))} onRemove={() => set(leaves.filter((_, j) => j !== i))} />
        </div>
      ))}
      <button type="button" onClick={add} disabled={!choices.length} className="self-start text-sm font-semibold text-primary hover:underline disabled:opacity-50">
        {leaves.length ? '+ And another condition' : '+ Add a condition'}
      </button>
    </div>
  );
}

export function FieldInspector({ schema, field, onChange, publishedType, rowSiblings, parentKey }: {
  schema: FormSchema; field: Field; onChange: (patch: Partial<Field>) => void;
  /** Type this key was published with, if ever. Its type and key are then locked. */
  publishedType?: string; rowSiblings?: Field[]; parentKey?: string;
}) {
  const choices = choosableQuestions(schema, field.key, rowSiblings, parentKey);
  const required: 'always' | 'optional' | 'when' = field.required ? 'always' : field.requiredWhen ? 'when' : 'optional';
  const opts = normaliseOptions(field);
  const v = field.validation ?? {};
  const setV = (patch: Record<string, unknown>) => {
    const next = { ...v, ...patch };
    for (const k of Object.keys(next)) if (next[k as keyof typeof next] === undefined || next[k as keyof typeof next] === '') delete next[k as keyof typeof next];
    onChange({ validation: Object.keys(next).length ? next : undefined });
  };
  const num = (s: string) => (s === '' ? undefined : Number(s));
  const hasOptions = ['radio', 'select', 'multiselect', 'yesno', 'country', 'state', 'bank'].includes(field.type);
  const textual = ['text', 'textarea', 'address', 'signature', 'phone', 'nin', 'bvn', 'cac', 'tin', 'accountNumber', 'policyNumber', 'email'].includes(field.type);

  return (
    <div className="flex flex-col gap-5">
      <Row label="Question"><input className={inputCls} value={field.label} onChange={e => onChange({ label: e.target.value })} /></Row>
      {field.type !== 'static' && <Row label="Help text" hint="Shown under the question. Say why you ask, or where to find it.">
        <textarea className={inputCls + ' h-auto min-h-[64px] py-2'} value={field.helpText ?? ''} onChange={e => onChange({ helpText: e.target.value || undefined })} />
      </Row>}
      {field.type === 'static' && <Row label="Text"><textarea className={inputCls + ' h-auto min-h-[96px] py-2'} value={field.helpText ?? ''} onChange={e => onChange({ helpText: e.target.value || undefined })} /></Row>}
      <Row label="Type" hint={publishedType ? 'Locked: answers were already saved with this type. Add a new question instead.' : undefined}>
        <select className={inputCls} value={field.type} disabled={!!publishedType} onChange={e => onChange({ type: e.target.value as FieldType })}>
          {!FIELD_PALETTE.some(p => p.type === field.type) && <option value={field.type}>{typeLabel(field.type)}</option>}
          {FIELD_PALETTE.map(p => <option key={p.type} value={p.type}>{p.label}</option>)}
        </select>
      </Row>

      {field.type !== 'static' && (
        <Row label="Answer needed?">
          <Seg label="Answer needed?" value={required} options={[['always', 'Always'], ['optional', 'Optional'], ['when', 'When…']]}
            onChange={r => onChange(r === 'always' ? { required: true, requiredWhen: undefined } : r === 'optional' ? { required: false, requiredWhen: undefined } : { required: false, requiredWhen: field.requiredWhen ?? (choices[0] ? { field: choices[0].key, op: 'truthy' } : undefined) })} />
          {required === 'when' && <ConditionEditor label="Required when" schema={schema} value={field.requiredWhen} choices={choices} onChange={c => onChange({ requiredWhen: c, required: false })} />}
        </Row>
      )}

      <Row label="Show this question">
        <Seg label="Show this question" value={field.showWhen ? 'when' : 'always'} options={[['always', 'Always'], ['when', 'Only when…']]}
          onChange={x => onChange({ showWhen: x === 'always' ? undefined : field.showWhen ?? (choices[0] ? { field: choices[0].key, op: 'truthy' } : undefined) })} />
        {field.showWhen && <ConditionEditor label="Shown when" schema={schema} value={field.showWhen} choices={choices} onChange={c => onChange({ showWhen: c })} />}
      </Row>

      {hasOptions && (
        <Row label="Choices" hint="Changing a choice's saved value would break rules and old answers, so only the wording is editable for existing ones.">
          <div className="flex flex-col gap-2">
            {opts.map((o, i) => (
              <div key={i} className="flex gap-2">
                <input aria-label={`Choice ${i + 1}`} className={inputCls} value={o.label}
                  onChange={e => onChange({ options: opts.map((x, j) => (j === i ? { ...x, label: e.target.value, value: x.value || e.target.value } : x)) })} />
                <button type="button" aria-label={`Remove choice ${o.label}`} className="rounded-lg px-2 text-muted-foreground hover:bg-muted"
                  onClick={() => onChange({ options: opts.filter((_, j) => j !== i) })}>×</button>
              </div>
            ))}
            <button type="button" className="self-start text-sm font-semibold text-primary hover:underline"
              onClick={() => { const label = `Option ${opts.length + 1}`; onChange({ options: [...opts, { value: label, label }] }); }}>+ Add a choice</button>
          </div>
        </Row>
      )}

      {textual && (
        <Row label="Length">
          <div className="flex gap-2">
            <input aria-label="At least (characters)" placeholder="At least" type="number" className={inputCls} value={v.minLength ?? ''} onChange={e => setV({ minLength: num(e.target.value) })} />
            <input aria-label="At most (characters)" placeholder="At most" type="number" className={inputCls} value={v.maxLength ?? ''} onChange={e => setV({ maxLength: num(e.target.value) })} />
          </div>
        </Row>
      )}
      {['number', 'currency', 'percent'].includes(field.type) && (
        <Row label="Allowed range">
          <div className="flex gap-2">
            <input aria-label="Minimum" placeholder="Min" type="number" className={inputCls} value={v.min ?? ''} onChange={e => setV({ min: num(e.target.value) })} />
            <input aria-label="Maximum" placeholder="Max" type="number" className={inputCls} value={v.max ?? ''} onChange={e => setV({ max: num(e.target.value) })} />
          </div>
        </Row>
      )}
      {['date', 'datetime'].includes(field.type) && (
        <Row label="Allowed dates">
          <select className={inputCls} aria-label="Allowed dates" value={`${v.minDate ?? ''}|${v.maxDate ?? ''}`}
            onChange={e => { const [minDate, maxDate] = e.target.value.split('|'); setV({ minDate: minDate || undefined, maxDate: maxDate || undefined }); }}>
            <option value="|">Any date</option>
            <option value="|today">Today or earlier</option>
            <option value="tomorrow|">After today</option>
            <option value="today|">Today or later</option>
            <option value="|today-18y">At least 18 years ago (date of birth)</option>
            {![ '|', '|today', 'tomorrow|', 'today|', '|today-18y'].includes(`${v.minDate ?? ''}|${v.maxDate ?? ''}`) && <option value={`${v.minDate ?? ''}|${v.maxDate ?? ''}`}>Custom: {v.minDate ?? 'any'} to {v.maxDate ?? 'any'}</option>}
          </select>
        </Row>
      )}
      {['file', 'files'].includes(field.type) && (
        <Row label="Files">
          <div className="flex gap-2">
            <input aria-label="Largest file (MB)" placeholder="Max MB" type="number" className={inputCls} value={v.maxSizeMB ?? ''} onChange={e => setV({ maxSizeMB: num(e.target.value) })} />
            <input aria-label="File types" placeholder=".pdf,.jpg" className={inputCls} value={(v.accept ?? []).join(',')} onChange={e => setV({ accept: e.target.value ? e.target.value.split(',').map(s => s.trim()).filter(Boolean) : undefined })} />
          </div>
        </Row>
      )}
      {['nin', 'cac', 'bvn', 'tin', 'phone', 'email'].includes(field.type) && (
        <Row label="Check with provider" hint="Live checks cost money per call and are logged.">
          <select className={inputCls} value={field.verification ?? ''} onChange={e => onChange({ verification: (e.target.value || null) as Field['verification'] })}>
            <option value="">No live check</option>
            {field.type === 'nin' && <option value="nin">Check NIN with NIMC</option>}
            {field.type === 'cac' && <option value="cac">Check with CAC</option>}
            {field.type === 'bvn' && <option value="bvn">Check BVN</option>}
            {field.type === 'tin' && <option value="tin">Check TIN</option>}
            {field.type === 'phone' && <option value="phone-otp">Send a code by SMS</option>}
            {field.type === 'email' && <option value="email-otp">Send a code by email</option>}
          </select>
        </Row>
      )}
      {field.type !== 'static' && <Row label="Placeholder"><input className={inputCls} value={field.placeholder ?? ''} onChange={e => onChange({ placeholder: e.target.value || undefined })} /></Row>}

      <div className="flex flex-col gap-1 border-t border-border pt-4 text-xs text-muted-foreground">
        <span><b>Saved as</b> <code className="rounded bg-muted px-1">{field.key}</code>{publishedType ? ' · locked: already used by saved answers' : ''}</span>
        {field.sourceRef && <span><b>Old form:</b> {field.sourceRef}</span>}
        {field.validation?.message && <span><b>Old rule note:</b> {field.validation.message}</span>}
      </div>
    </div>
  );
}

export function SectionInspector({ schema, section, onChange }: { schema: FormSchema; section: Section; onChange: (p: Partial<Section>) => void }) {
  return (
    <div className="flex flex-col gap-5">
      <Row label="Step title"><input className={inputCls} value={section.title} onChange={e => onChange({ title: e.target.value })} /></Row>
      <Row label="Intro text"><textarea className={inputCls + ' h-auto min-h-[64px] py-2'} value={section.description ?? ''} onChange={e => onChange({ description: e.target.value || undefined })} /></Row>
      <Row label="Show this step">
        <Seg label="Show this step" value={section.showWhen ? 'when' : 'always'} options={[['always', 'Always'], ['when', 'Only when…']]}
          onChange={x => { const c = choosableQuestions(schema)[0]; onChange({ showWhen: x === 'always' ? undefined : section.showWhen ?? (c ? { field: c.key, op: 'truthy' } : undefined) }); }} />
        {section.showWhen && <ConditionEditor label="Step shown when" schema={schema} value={section.showWhen} choices={choosableQuestions(schema)} onChange={c => onChange({ showWhen: c })} />}
      </Row>
    </div>
  );
}
