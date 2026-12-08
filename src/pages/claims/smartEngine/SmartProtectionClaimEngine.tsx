/**
 * The Smart Protection claim forms, drawn by the form engine from their schema instead of five
 * hand-written pages. Shown only for forms listed in VITE_FORM_ENGINE_FORMS (see App.tsx).
 *
 * Everything around the questions is the old pages' own: the same submit hook (guest details,
 * sign-in detour, ticket, error and success windows), the same draft storage under the same
 * name, and the same payload (legacyValues.ts).
 */
import { useEffect, useMemo, useRef } from 'react';
import { FileText } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ErrorModal } from '@/components/common/ErrorModal';
import { DraftBanner, DraftSavedStatus } from '@/components/common/FormDraftNotice';
import FormLoadingModal from '@/components/common/FormLoadingModal';
import SuccessModal from '@/components/common/SuccessModal';
import type { Answers } from '@/formEngine';
import { FormRenderer } from '@/formEngine/react';
import { useEnhancedFormSubmit } from '@/hooks/useEnhancedFormSubmit';
import { useFormDraft, useFormDraftView } from '@/hooks/useFormDraft';
import { fromDraftValues, toDraftValues, toLegacyFormData } from './legacyValues';
import { SMART_CLAIM_FORMS, smartClaimSchema, type SmartClaimFormId } from './smartClaimForms';

export default function SmartProtectionClaimEngine({ formId }: { formId: SmartClaimFormId }) {
  const { formType, draftKey } = SMART_CLAIM_FORMS[formId];
  const schema = useMemo(() => smartClaimSchema(formId), [formId]);
  // "Smart Students Protection Claim" -> "Smart Students Protection", as the old success text has it.
  const product = formType.replace(/ Claim$/, '');

  // The answers as the customer last left them. The form itself is not on screen while a saved
  // draft is being offered, so "Continue" fills these before the form first appears.
  const answers = useRef<Answers>({});

  // useFormDraft was written for react-hook-form; it needs only these two methods.
  const draftTarget = useMemo(() => ({
    getValues: () => toDraftValues(schema, answers.current),
    setValue: (key: string, value: unknown) => {
      answers.current = { ...answers.current, ...fromDraftValues(schema, { [key]: value }) };
    },
  }), [schema]);
  const { saveDraft, clearDraft, phase } = useFormDraft(draftKey, draftTarget);
  const draft = useFormDraftView(draftTarget);

  const {
    handleSubmit, showSummary, setShowSummary, confirmSubmit,
    showLoading, loadingMessage, showSuccess, closeSuccess, showError, errorMessage, closeError,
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
      signatureDate: new Date(),
      status: 'processing',
      formType,
    });
  };

  return (
    <div className="container mx-auto px-4 py-8 max-w-4xl">
      <Card>
        <CardHeader className="text-center">
          <div className="flex items-center justify-center gap-3 mb-4">
            <div className="p-3 bg-primary/10 rounded-full">
              <FileText className="h-8 w-8 text-primary" />
            </div>
          </div>
          <CardTitle className="text-2xl font-bold text-gray-900">{schema.title}</CardTitle>
          <CardDescription className="text-gray-600 max-w-2xl mx-auto">
            Please fill out this form completely and accurately. All required fields must be completed before submission.
          </CardDescription>
        </CardHeader>

        <CardContent>
          {phase !== 'ready' ? (
            draft && <DraftBanner draft={draft} />
          ) : (
            <>
              <FormRenderer
                schema={schema}
                initialAnswers={answers.current}
                onChange={next => {
                  answers.current = next;
                  saveDraft(toDraftValues(schema, next));
                }}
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
        isOpen={showSuccess}
        onClose={closeSuccess}
        title="Claim Submitted Successfully!"
        message={`Your ${product} claim has been submitted and is being processed. You will receive a confirmation email shortly.`}
      />
    </div>
  );
}
