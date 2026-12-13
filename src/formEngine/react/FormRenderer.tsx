import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { isFieldVisible, isSectionVisible, pruneHidden } from '../conditions';
import { answerSummary } from '../format';
import type { Answers, FormSchema } from '../types';
import { validate, type FieldError } from '../validate';
import { FieldControl, type FileUploader } from './FieldControl';
import HelpButton from '@/components/support/HelpButton';
import { FormHelpStrip } from '@/components/common/ContactHelp';

export type SaveStatus = 'idle' | 'saving' | 'saved' | 'offline' | 'error';

type Props = {
  schema: FormSchema;
  initialAnswers?: Answers;
  initialStep?: number;
  /** Page state that conditions may read (e.g. "selectedForm"). */
  context?: Answers;
  /** Called on every change; use it to save a draft. */
  onChange?: (answers: Answers, step: number) => void;
  /** Receives only the answers to visible questions. Throw to show an error. */
  onSubmit: (answers: Answers) => Promise<void>;
  uploadFile?: FileUploader;
  saveStatus?: SaveStatus;
  /** Shown above the first step, e.g. "Track with an account" or broker selection. */
  intro?: ReactNode;
  submitLabel?: string;
  /** Shown on "Check your answers" above the buttons, e.g. a claim's optional photos and videos. */
  reviewExtra?: ReactNode;
  /** Holds back Submit, e.g. while a photo is still uploading. */
  submitDisabled?: boolean;
  /** "Problem with this form? Get help" under the form. Off in the form editor's test run. */
  showHelp?: boolean;
};

const SAVE_TEXT: Record<SaveStatus, string> = { idle: '', saving: 'Saving…', saved: 'Saved', offline: "Offline: we'll save when you're back", error: "Couldn't save. Keep this page open." };

export function FormRenderer({ schema, initialAnswers = {}, initialStep = 0, context, onChange, onSubmit, uploadFile, saveStatus = 'idle', intro, submitLabel = 'Submit', reviewExtra, submitDisabled = false, showHelp = true }: Props) {
  const [answers, setAnswers] = useState<Answers>(initialAnswers);
  const [step, setStep] = useState(initialStep);
  const [errors, setErrors] = useState<FieldError[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const summaryRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const firstRender = useRef(true);

  const sections = useMemo(() => schema.sections.filter(s => isSectionVisible(s, answers, context)), [schema, answers, context]);
  const isReview = step >= sections.length;
  const section = sections[Math.min(step, sections.length - 1)];
  const totalSteps = sections.length + 1;
  const errorMap = useMemo(() => Object.fromEntries(errors.map(e => [e.path, e.message])), [errors]);

  useEffect(() => {
    if (firstRender.current) { firstRender.current = false; return; }
    headingRef.current?.focus();
  }, [step]);

  const update = (key: string, value: unknown) => {
    const next = { ...answers, [key]: value };
    setAnswers(next);
    if (errors.length) setErrors(errors.filter(e => e.key !== key && !e.path.startsWith(`${key}[`)));
    onChange?.(next, step);
  };

  const goTo = (n: number) => {
    setErrors([]);
    setSubmitError(null);
    setStep(n);
    onChange?.(answers, n);
    if (typeof window !== 'undefined') window.scrollTo?.({ top: 0 });
  };

  const showErrors = (errs: FieldError[]) => {
    setErrors(errs);
    requestAnimationFrame(() => summaryRef.current?.focus());
  };

  const next = () => {
    const errs = validate(schema, answers, { section, context });
    if (errs.length) return showErrors(errs);
    goTo(step + 1);
  };

  const submit = async () => {
    const errs = validate(schema, answers, { context });
    if (errs.length) {
      const bad = sections.findIndex(s => errs.some(e => s.fields.some(f => f.key === e.key)));
      setStep(bad === -1 ? 0 : bad);
      return showErrors(errs);
    }
    setSubmitting(true);
    setSubmitError(null);
    try {
      await onSubmit(pruneHidden(schema, answers, context));
    } catch (e) {
      setSubmitError(e instanceof Error && e.message ? e.message : "We couldn't send your form. Your answers are saved; please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  const focusField = (path: string) => {
    const key = path.split(/[[.]/)[0];
    const el = document.querySelector<HTMLElement>(`[data-field="${CSS.escape(key)}"] input, [data-field="${CSS.escape(key)}"] select, [data-field="${CSS.escape(key)}"] textarea`);
    el?.focus();
    el?.scrollIntoView?.({ block: 'center' });
  };

  return (
    <div className="mx-auto flex w-full max-w-[680px] flex-col gap-6">
      {step === 0 && intro}
      <div className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-4 text-sm">
          <span className="font-semibold text-primary">Step {Math.min(step + 1, totalSteps)} of {totalSteps}</span>
          <span aria-live="polite" className={`font-medium ${saveStatus === 'error' ? 'text-destructive' : 'text-emerald-700'}`}>{SAVE_TEXT[saveStatus]}</span>
        </div>
        <div className="flex gap-1" aria-hidden="true">
          {Array.from({ length: totalSteps }, (_, i) => (
            <span key={i} className={`h-1.5 flex-1 rounded-full ${i < step ? 'bg-emerald-600' : i === step ? 'bg-primary' : 'bg-black/10'}`} />
          ))}
        </div>
      </div>

      <h2 ref={headingRef} tabIndex={-1} className="text-2xl font-semibold outline-none sm:text-[28px]">
        {isReview ? 'Check your answers' : section?.title}
      </h2>
      {!isReview && section?.description && <p className="-mt-3 text-muted-foreground">{section.description}</p>}

      {errors.length > 0 && (
        <div ref={summaryRef} tabIndex={-1} role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 outline-none">
          <p className="font-semibold text-destructive">{errors.length === 1 ? 'There is 1 thing to fix' : `There are ${errors.length} things to fix`}</p>
          <ul className="mt-2 flex flex-col gap-1">
            {errors.map(e => (
              <li key={e.path}><button type="button" onClick={() => focusField(e.path)} className="text-left text-sm font-medium text-destructive underline underline-offset-2">{e.message.includes(e.label) ? e.message : `${e.label}: ${e.message}`}</button></li>
            ))}
          </ul>
        </div>
      )}

      {!isReview && section && (
        <form className="flex flex-col gap-6" noValidate onSubmit={e => { e.preventDefault(); next(); }}>
          {section.id === 'declaration' && schema.declaration?.text && (
            <div className="rounded-xl bg-muted/50 p-4 text-sm leading-relaxed whitespace-pre-line">{schema.declaration.text}</div>
          )}
          {section.fields.filter(f => isFieldVisible(f, answers, undefined, context)).map(f => (
            <FieldControl key={f.key + (f.showWhen ? JSON.stringify(f.showWhen) : '')} field={f} value={answers[f.key]}
              onChange={v => update(f.key, v)} error={errorMap[f.key]} errors={errorMap}
              answers={answers} context={context} path={f.key} uploadFile={uploadFile} disabled={submitting} />
          ))}
          <div className="sticky bottom-0 -mx-4 flex items-center gap-3 border-t border-border bg-white/95 px-4 py-3 backdrop-blur sm:static sm:mx-0 sm:border-0 sm:bg-transparent sm:p-0">
            {step > 0 && <button type="button" onClick={() => goTo(step - 1)} className="min-h-[48px] rounded-lg px-4 font-semibold text-foreground hover:bg-muted">Back</button>}
            <button type="submit" className="ml-auto min-h-[48px] rounded-lg bg-primary px-6 font-semibold text-primary-foreground hover:bg-primary/90 sm:ml-0">Continue</button>
          </div>
        </form>
      )}

      {isReview && (
        <div className="flex flex-col gap-5">
          {answerSummary(schema, answers, { context }).map((s, i) => (
            <section key={s.id} className="rounded-2xl border border-border bg-white">
              <div className="flex items-center justify-between border-b border-border px-5 py-3">
                <h3 className="font-semibold">{s.title}</h3>
                <button type="button" onClick={() => goTo(i)} className="text-sm font-semibold text-primary hover:underline">Change<span className="sr-only"> {s.title}</span></button>
              </div>
              <dl className="grid gap-x-6 gap-y-2 px-5 py-4 text-[15px] sm:grid-cols-[minmax(0,220px)_1fr]">
                {s.rows.map(r => (
                  <div key={r.key} className="contents">
                    <dt className="text-muted-foreground">{r.label}</dt>
                    <dd className="mb-2 break-words sm:mb-0">{r.value ?? <span className="text-muted-foreground">Not answered</span>}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
          {reviewExtra}
          {submitError && <div role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm font-medium text-destructive">{submitError}</div>}
          <div className="flex items-center gap-3">
            <button type="button" onClick={() => goTo(step - 1)} disabled={submitting} className="min-h-[48px] rounded-lg px-4 font-semibold hover:bg-muted">Back</button>
            <button type="button" onClick={submit} disabled={submitting || submitDisabled} aria-busy={submitting}
              className="min-h-[48px] rounded-lg bg-primary px-6 font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-70">
              {submitting ? 'Sending…' : submitLabel}
            </button>
          </div>
        </div>
      )}
      {showHelp && <HelpButton variant="inline" category="technical" />}

      <FormHelpStrip />
    </div>
  );
}
