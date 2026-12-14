/**
 * The Smart Protection claim forms, drawn by the form engine from their schema instead of five
 * hand-written pages. Shown only for forms listed in VITE_FORM_ENGINE_FORMS (see App.tsx).
 * The schema is the one last published in the Form CMS, or the bundled one (publishedSchema.ts).
 *
 * Everything around the questions is the old pages' own: the same submit hook (guest details,
 * sign-in detour, ticket, error and success windows), the same draft storage under the same
 * name, and the same payload (legacyValues.ts).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { FileText } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ErrorModal } from '@/components/common/ErrorModal';
import { DraftBanner, DraftSavedStatus } from '@/components/common/FormDraftNotice';
import FormLoadingModal from '@/components/common/FormLoadingModal';
import SuccessModal from '@/components/common/SuccessModal';
import { LoadingState } from '@/components/common/States';
import type { Answers, FormSchema } from '@/formEngine';
import { FormRenderer } from '@/formEngine/react';
import { useEnhancedFormSubmit } from '@/hooks/useEnhancedFormSubmit';
import { useFormDraft, useFormDraftView } from '@/hooks/useFormDraft';
import { fromDraftValues, toDraftValues, toLegacyFormData } from './legacyValues';
import { SMART_CLAIM_FORMS, type SmartClaimFormId } from './smartClaimForms';
import { loadSmartClaimSchema } from './publishedSchema';
import ClaimEvidenceUpload from '@/components/claims/ClaimEvidenceUpload';
import { evidenceUploadsOf, type EvidenceUpload } from '@/config/evidencePolicy';

export default function SmartProtectionClaimEngine({ formId }: { formId: SmartClaimFormId }) {
  const [loaded, setLoaded] = useState<{ formId: SmartClaimFormId; schema: FormSchema } | null>(null);
  useEffect(() => {
    let cancelled = false;
    void loadSmartClaimSchema(formId).then(result => {
      if (!cancelled) setLoaded({ formId, schema: result.schema });
    });
    return () => { cancelled = true; };
  }, [formId]);

  if (!loaded || loaded.formId !== formId) {
    return (
      <div className="mx-auto max-w-6xl px-4 pb-16 pt-8 sm:px-6 lg:px-8">
        <LoadingState label="Loading the form…" />
      </div>
    );
  }
  return <SmartClaimForm key={formId} formId={formId} schema={loaded.schema} />;
}

function SmartClaimForm({ formId, schema }: { formId: SmartClaimFormId; schema: FormSchema }) {
  const { formType, draftKey } = SMART_CLAIM_FORMS[formId];
  // "Smart Students Protection Claim" -> "Smart Students Protection", as the old success text has it.
  const product = formType.replace(/ Claim$/, '');

  // The answers as the customer last left them. The form itself is not on screen while a saved
  // draft is being offered, so "Continue" fills these before the form first appears.
  const answers = useRef<Answers>({});
  // Optional photos and videos (uploaded references). Kept outside the schema's answers so the
  // claim is sent exactly as before when there are none.
  const [evidence, setEvidenceState] = useState<EvidenceUpload[]>([]);
  const evidenceRef = useRef<EvidenceUpload[]>([]);
  const [evidenceBusy, setEvidenceBusy] = useState(false);
  const withEvidence = (values: Record<string, unknown>) =>
    (evidenceRef.current.length ? { ...values, evidenceFiles: evidenceRef.current } : values);

  // useFormDraft was written for react-hook-form; it needs only these two methods.
  const draftTarget = useMemo(() => ({
    getValues: () => withEvidence(toDraftValues(schema, answers.current)),
    setValue: (key: string, value: unknown) => {
      if (key === 'evidenceFiles') {
        evidenceRef.current = evidenceUploadsOf(value);
        setEvidenceState(evidenceRef.current);
        return;
      }
      answers.current = { ...answers.current, ...fromDraftValues(schema, { [key]: value }) };
    },
  }), [schema]);
  const { saveDraft, clearDraft, phase, noteStep } = useFormDraft(draftKey, draftTarget);
  const draft = useFormDraftView(draftTarget);

  const {
    handleSubmit, showSummary, setShowSummary, confirmSubmit,
    showLoading, loadingMessage, showSuccess, closeSuccess, showError, errorMessage, closeError,
    ticketId: submissionTicketId,
  } = useEnhancedFormSubmit({ formType, onSuccess: clearDraft });

  // The old pages opened a summary window with its own Submit button. Here the customer has
  // just pressed Submit on the engine's "Check your answers" step, so the hook's summary state
  // is confirmed straight away rather than asking a second time.
  const confirm = useRef(confirmSubmit);
  confirm.current = confirmSubmit;
  useEffect(() => {
    if (!showSummary) return;
    void confirm.current().finally(() => setShowSummary(false));
  }, [showSummary, setShowSummary]);

  const submit = async () => {
    await handleSubmit({
      ...toLegacyFormData(schema, answers.current),
      ...(evidenceRef.current.length ? { evidenceFiles: evidenceRef.current } : {}),
      signatureDate: new Date(),
      status: 'processing',
      formType,
    });
  };

  return (
    <div className="mx-auto max-w-6xl px-4 pb-16 pt-8 sm:px-6 lg:px-8">
      <Card className="mx-auto max-w-[680px] border-0 bg-transparent shadow-none">
        <CardHeader className="mb-6 space-y-1 p-0 text-left">
          <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-[28px]">{schema.title}</h1>
          <p className="mt-1 max-w-2xl text-[15px] text-muted-foreground">
            Please fill out this form completely and accurately. All required fields must be completed before submission.
          </p>
        </CardHeader>

        <CardContent className="p-0">
          {phase !== 'ready' ? (
            draft && <DraftBanner draft={draft} />
          ) : (
            <>
              <FormRenderer
                schema={schema}
                initialAnswers={answers.current}
                onChange={(next, step) => {
                  answers.current = next;
                  // The engine's steps are its sections plus "Check your answers".
                  noteStep(step + 1, schema.sections.length + 1);
                  saveDraft(withEvidence(toDraftValues(schema, next)));
                }}
                reviewExtra={(
                  <ClaimEvidenceUpload
                    value={evidence}
                    onChange={next => {
                      evidenceRef.current = next;
                      setEvidenceState(next);
                      saveDraft(withEvidence(toDraftValues(schema, answers.current)));
                    }}
                    onBusyChange={setEvidenceBusy}
                  />
                )}
                submitDisabled={evidenceBusy}
                // The engine hands over only the answers still on screen. The old pages also kept a
                // choice whose question was later hidden, so the full answers are sent instead.
                onSubmit={submit}
                submitLabel="Submit Claim"
              />
              {draft && (
                <div className="mx-auto mt-3 w-full max-w-[680px] text-right">
                  <DraftSavedStatus draft={draft} />
                </div>
              )}
            </>
          )}
        </CardContent>
      </Card>

      <FormLoadingModal isOpen={showLoading} message={loadingMessage} />
      <ErrorModal isOpen={showError} onClose={closeError} title="Submission Error" message={errorMessage} />
      <SuccessModal
        ticketId={submissionTicketId}
        isOpen={showSuccess}
        onClose={closeSuccess}
        title="Claim Submitted Successfully!"
        message={`Your ${product} claim has been submitted and is being processed. You will receive a confirmation email shortly.`}
      />
    </div>
  );
}
