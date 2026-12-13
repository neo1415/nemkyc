import React, { useEffect, useRef, useState } from 'react';
import HelpButton from '@/components/support/HelpButton';
import { FormProvider } from 'react-hook-form';
import { Button } from '../ui/button';
import { ChevronLeft, ChevronRight, Loader2 } from 'lucide-react';
import { toast } from '@/hooks/use-toast';
import { useFormDraftView } from '@/hooks/useFormDraft';
import { DraftBanner, DraftSavedStatus } from './FormDraftNotice';
import { plainErrorMessage, stepRendersField } from './multiStepFormHelpers';
import ClaimEvidenceUpload from '../claims/ClaimEvidenceUpload';
import { evidenceUploadsOf, type EvidenceUpload } from '@/config/evidencePolicy';
import {
  collectStepFields,
  publishFormSteps,
  useFormNavigationListener,
  type FormNavigationRequest,
} from './formNavigation';
import { FormHelpStrip } from './ContactHelp';

interface Step {
  id: string;
  title: string;
  component: React.ReactNode;
  isValid?: boolean;
}

interface MultiStepFormProps {
  steps: Step[];
  onSubmit: (data: any) => void;
  isSubmitting?: boolean;
  submitButtonText?: string;
  formMethods: any; // react-hook-form methods
  stepFieldMappings?: Record<number, string[]> | Record<string, string[]>; // Optional field mappings for step validation
  validateStep?: (stepId: string) => Promise<boolean>; // Custom validation function
  initialStep?: number; // Initial step to start from
  onStepChange?: (step: number) => void; // Callback when step changes
  /**
   * Claim forms: offer optional photos and videos on the last step. They are kept in the form as
   * `evidenceFiles` (references to uploaded files, so a saved draft keeps them) and sent with it.
   */
  claimEvidence?: boolean;
}

/** Scrolls so the top of the step frame sits just below the site header. */
export function scrollFrameToTop(frame: HTMLElement | null) {
  if (typeof window === 'undefined') return;
  if (!frame) { window.scrollTo?.({ top: 0 }); return; }
  const header = document.querySelector<HTMLElement>('header');
  const headerHeight = header && getComputedStyle(header).position.match(/sticky|fixed/) ? header.offsetHeight : 0;
  const top = frame.getBoundingClientRect().top + window.scrollY - headerHeight - 16;
  window.scrollTo?.({ top: Math.max(0, top) });
}

/** Focuses a question by its field path (its input has that id or name) and brings it into view. */
export function focusField(path: string): boolean {
  if (typeof document === 'undefined') return false;
  const escaped = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(path) : path.replace(/(["\\.\[\]])/g, '\\$1');
  const target = document.getElementById(path)
    ?? document.querySelector<HTMLElement>(`[name="${escaped}"]`)
    ?? document.querySelector<HTMLElement>(`[data-field="${escaped}"] input, [data-field="${escaped}"] textarea, [data-field="${escaped}"] button`);
  if (!target) return false;
  target.scrollIntoView?.({ behavior: 'auto', block: 'center' });
  target.focus?.({ preventScroll: true });
  return true;
}

/**
 * The frame around the older, hand-written forms: where the customer is ("Step 2 of 5" and a thin
 * bar), the step's questions on one white card, and Back / Continue in reach at the bottom of a
 * phone screen. It looks like the form engine's frame (src/formEngine/react/FormRenderer.tsx).
 */
const MultiStepForm: React.FC<MultiStepFormProps> = ({
  steps,
  onSubmit,
  isSubmitting = false,
  submitButtonText = "Submit",
  formMethods,
  stepFieldMappings,
  validateStep,
  initialStep = 0,
  onStepChange,
  claimEvidence = false,
}) => {
  const [currentStep, setCurrentStep] = useState(initialStep);
  const [isValidating, setIsValidating] = useState(false);
  const [evidenceBusy, setEvidenceBusy] = useState(false);
  const evidence = claimEvidence ? evidenceUploadsOf(formMethods.watch?.('evidenceFiles')) : [];
  // Only set when there is something, so a claim without photos is sent exactly as before.
  const setEvidence = (next: EvidenceUpload[]) =>
    formMethods.setValue('evidenceFiles', next.length ? next : undefined, { shouldDirty: true });
  const draft = useFormDraftView(formMethods);
  const headingRef = useRef<HTMLHeadingElement>(null);
  // Set when the customer presses Back or Continue, so the new step's title gets focus and the
  // page starts at its top. Not set when a failed submit sends them back to a field with an error:
  // then the field itself gets focus.
  const moveFocusToStep = useRef(false);

  const frameRef = useRef<HTMLDivElement>(null);
  // Set when the customer came from "Check your answers" to change something: they can go
  // straight back to it instead of pressing Continue through every step.
  const [returnToReview, setReturnToReview] = useState(false);
  // A question to focus once its step is on screen (from a "Change" link or a mismatch).
  const fieldToFocus = useRef<string | null>(null);

  // Every step change starts at the top of the new step: the frame scrolls into view (below the
  // site header) and the step's title gets focus, unless a question is to be focused instead.
  useEffect(() => {
    const path = fieldToFocus.current;
    if (path) {
      fieldToFocus.current = null;
      moveFocusToStep.current = false;
      // Wait a frame so the step's questions are drawn.
      window.setTimeout(() => focusField(path), 50);
      return;
    }
    if (!moveFocusToStep.current) return;
    moveFocusToStep.current = false;
    headingRef.current?.focus({ preventScroll: true });
    scrollFrameToTop(frameRef.current);
  }, [currentStep]);

  // Tell the draft which step the customer is on, for the dashboard's "Step 2 of 5".
  const noteStep = draft?.noteStep;
  // Continuing a saved draft opens the step the customer was on (useFormDraft.resumeStep).
  const resumeStep = draft?.resumeStep ?? null;
  const clearResumeStep = draft?.clearResumeStep;
  useEffect(() => {
    if (!resumeStep) return;
    const target = Math.min(Math.max(resumeStep - 1, 0), steps.length - 1);
    setCurrentStep(target);
    onStepChange?.(target);
    clearResumeStep?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resumeStep]);
  useEffect(() => {
    noteStep?.(currentStep + 1, steps.length);
  }, [currentStep, noteStep, steps.length]);

  /**
   * Every error with its field path, e.g. ['directors.0.firstName', {message, type}].
   */
  const flattenErrors = (errors: Record<string, any>, prefix = ''): Array<[string, any]> => {
    const out: Array<[string, any]> = [];
    Object.entries(errors || {}).forEach(([key, value]) => {
      if (!value || typeof value !== 'object' || key === 'ref') return;
      const path = prefix ? `${prefix}.${key}` : key;
      if (typeof value.message === 'string') out.push([path, value]);
      else out.push(...flattenErrors(value, path));
    });
    return out;
  };

  /**
   * Some schema rules have no message of their own, so yup writes one with the field's code name
   * ("policeEscort must be one of the following values: yes, no"). Swap those for plain English,
   * both in the toast and next to the field.
   */
  const tidyErrorMessages = (errors: Record<string, any>) => {
    flattenErrors(errors).forEach(([path, error]) => {
      const plain = plainErrorMessage(error.message, path);
      if (plain !== error.message) {
        formMethods.setError(path, { type: error.type || 'validate', message: plain });
      }
    });
  };

  const describeValidationErrors = (errors: Record<string, any>) => {
    const messages = flattenErrors(errors)
      .map(([path, error]) => plainErrorMessage(error.message, path))
      .filter((message, index, all) => message && all.indexOf(message) === index)
      .slice(0, 3);
    return messages.length > 0
      ? messages.join(' ')
      : 'Please complete the highlighted required fields before continuing.';
  };

  const showValidationErrors = (errors = formMethods.formState.errors) => {
    tidyErrorMessages(errors);
    toast({
      title: 'Please review the form',
      description: describeValidationErrors(errors),
      variant: 'destructive'
    });

    // Wait a frame so a step we just moved to has rendered its fields and their messages.
    window.setTimeout(() => {
      const firstInvalidField = document.querySelector<HTMLElement>(
        '[aria-invalid="true"], [data-invalid="true"], .text-destructive'
      );
      firstInvalidField?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
      if ('focus' in (firstInvalidField || {})) firstInvalidField?.focus();
    }, 50);
  };

  /** The fields a step checks: mappings may be keyed by step number or by step id. */
  const fieldsForStep = (index: number): string[] => {
    if (!stepFieldMappings) return [];
    const mappings = stepFieldMappings as Record<string, string[]>;
    return mappings[String(index)] || mappings[steps[index]?.id ?? ''] || [];
  };

  /**
   * The first step with an error: from the step field lists, or else the step whose questions
   * render the field. -1 if neither says.
   */
  const firstStepWithError = (errors: Record<string, unknown>) => {
    const paths = flattenErrors(errors as Record<string, any>).map(([path]) => path);
    const mapped = steps.findIndex((_, index) =>
      fieldsForStep(index).some(field => paths.some(path =>
        path === field || path.startsWith(`${field}.`) || field.startsWith(`${path}.`)
      ))
    );
    if (mapped >= 0) return mapped;
    return steps.findIndex(step => paths.some(path => stepRendersField(step.component, path)));
  };

  const goToStep = (step: number) => {
    setCurrentStep(step);
    onStepChange?.(step);
  };

  /** The step that asks a field: from the step field lists, or from the step's questions. */
  const stepOfField = (path: string) => {
    const mapped = steps.findIndex((_, index) =>
      fieldsForStep(index).some(field => path === field || path.startsWith(`${field}.`) || field.startsWith(`${path}.`)));
    if (mapped >= 0) return mapped;
    return steps.findIndex(step => stepRendersField(step.component, path));
  };

  // Tell "Check your answers" which steps there are and what each asks, for its Change links.
  const stepInfoKey = steps.map(step => `${step.id}:${step.title}`).join('|');
  useEffect(() => {
    publishFormSteps(steps.map((step, index) => {
      const seen = collectStepFields(step.component);
      return {
        index,
        title: step.title,
        fields: [...new Set([...fieldsForStep(index), ...seen.fields])],
        labels: seen.labels,
      };
    }));
    return () => publishFormSteps([]);
    // Recomputed when the steps themselves change, not on every keystroke.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stepInfoKey]);

  /** Moves to a step (or a question's step), from outside the frame. */
  const navigate = (request: FormNavigationRequest) => {
    const target = request.kind === 'step' ? request.index : stepOfField(request.path);
    const step = target >= 0 && target < steps.length ? target : currentStep;
    if (request.returnToReview) setReturnToReview(true);
    if (request.kind === 'field') fieldToFocus.current = request.path;
    else moveFocusToStep.current = true;
    if (step === currentStep) {
      // Same step: no re-render to wait for.
      if (request.kind === 'field') { fieldToFocus.current = null; window.setTimeout(() => focusField(request.path), 50); }
      else { headingRef.current?.focus({ preventScroll: true }); scrollFrameToTop(frameRef.current); moveFocusToStep.current = false; }
      return;
    }
    goToStep(step);
  };
  useFormNavigationListener(navigate);

  const nextStep = async () => {
    const currentStepFields = fieldsForStep(currentStep);

    // The step's own fields first, against the form's schema, so a wrong answer is stopped on the
    // step where it was given and not only at the final Submit.
    if (currentStepFields.length > 0) {
      const isValid = await formMethods.trigger(currentStepFields);
      if (!isValid) {
        showValidationErrors();
        return;
      }
    }

    if (validateStep) {
      // Then any extra check the form adds (uploads, live identity checks, and so on).
      const currentStepId = steps[currentStep]?.id;
      if (currentStepId) {
        const isValid = await validateStep(currentStepId);
        if (!isValid) {
          showValidationErrors();
          return;
        }
      }
    } else if (!stepFieldMappings) {
      // Fallback: validate all fields if no step mappings provided
      const isValid = await formMethods.trigger();

      if (!isValid) {
        showValidationErrors();
        return;
      }
    }

    if (currentStep < steps.length - 1) {
      const newStep = currentStep + 1;
      moveFocusToStep.current = true;
      setCurrentStep(newStep);
      onStepChange?.(newStep);
    }
  };


  const prevStep = () => {
    if (currentStep > 0) {
      const newStep = currentStep - 1;
      moveFocusToStep.current = true;
      setCurrentStep(newStep);
      onStepChange?.(newStep);
    }
  };

  /**
   * Checks every answer and, if all is well, hands them to the page (which shows "Check your
   * answers"). If something is wrong the customer is taken to the step with the problem.
   */
  const submitAll = async () => {

    setIsValidating(true);

    try {
      await formMethods.handleSubmit(
        async (data: Record<string, unknown>) => {
          setReturnToReview(false);
          await onSubmit(data);
          setIsValidating(false);
        },
        (errors: Record<string, unknown>) => {
          console.error('Form validation failed with errors:', errors);
          setIsValidating(false);
          // Take the customer back to the step with the problem, so the message sits
          // next to the field instead of only in a toast (audit U-04).
          const step = firstStepWithError(errors);
          if (step >= 0 && step !== currentStep) goToStep(step);
          showValidationErrors(errors);
        }
      )();
    } catch (error) {
      console.error('Error during form submission:', error);
      setIsValidating(false);
      toast({
        title: 'We could not continue your submission',
        description: error instanceof Error
          ? error.message
          : 'Your entries are still saved. Please check your connection and try again.',
        variant: 'destructive'
      });
    }
  };

  const stepNumber = currentStep + 1;
  const progress = (stepNumber / steps.length) * 100;
  const stepTitle = steps[currentStep]?.title;
  const isLastStep = currentStep === steps.length - 1;
  const isFirstStep = currentStep === 0;
  const canProceed = steps[currentStep]?.isValid !== false;

  // Files cannot be kept in a saved draft; remember that one was chosen so the draft can say so.
  const noteFileChosen = (event: React.SyntheticEvent) => {
    const target = event.target as HTMLInputElement;
    // Photos and videos are uploaded at once and kept in the draft, unlike other files.
    if (target?.closest?.('[data-testid="claim-evidence"]')) return;
    const chosen = event.type === 'drop'
      ? (event as React.DragEvent).dataTransfer?.files?.length
      : target?.type === 'file' && target.files?.length;
    if (chosen) draft?.noteFileChosen();
  };

  if (draft && draft.phase !== 'ready') {
    return <DraftBanner draft={draft} />;
  }

  return (
    <FormProvider {...formMethods}>
      <form onSubmit={(e) => e.preventDefault()} onChangeCapture={noteFileChosen} onDropCapture={noteFileChosen}>
        <div ref={frameRef} className="mx-auto flex w-full max-w-3xl flex-col gap-6 text-[#1f1a1a]">
          {/* Where the customer is: the step number, the step's name and a thin bar. */}
          <div className="flex flex-col gap-3">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-primary">Step {stepNumber} of {steps.length}</p>
              <h2
                ref={headingRef}
                tabIndex={-1}
                className="mt-1 text-xl font-semibold tracking-tight outline-none sm:text-2xl"
              >
                {stepTitle}
              </h2>
            </div>
            <div
              role="progressbar"
              aria-label="Form progress"
              aria-valuemin={1}
              aria-valuemax={steps.length}
              aria-valuenow={stepNumber}
              aria-valuetext={`Step ${stepNumber} of ${steps.length}${stepTitle ? `: ${stepTitle}` : ''}`}
              className="h-1.5 w-full overflow-hidden rounded-full bg-[#ece3df]"
            >
              <div
                className="h-full rounded-full bg-primary transition-[width] duration-300 motion-reduce:transition-none"
                style={{ width: `${progress}%` }}
              />
            </div>
          </div>

          {/* The step's questions, on one white card. */}
          <div
            key={steps[currentStep]?.id}
            className="min-w-0 rounded-2xl border border-[#ece3df] bg-white p-4 sm:p-6"
          >
            {steps[currentStep]?.component}
          </div>

          {claimEvidence && isLastStep && (
            <ClaimEvidenceUpload value={evidence} onChange={setEvidence} onBusyChange={setEvidenceBusy} />
          )}

          {/* Back and Continue: pinned to the bottom of a phone screen, under the card on wider screens. */}
          <div className="sticky bottom-0 z-10 -mx-4 flex flex-col gap-2 border-t border-[#ece3df] bg-white px-4 py-3 sm:static sm:mx-0 sm:border-0 sm:bg-transparent sm:p-0">
            {returnToReview && !isLastStep && (
              <div className="flex flex-col gap-2 rounded-xl border border-[#ece3df] bg-[#fbf8f6] p-3 sm:flex-row sm:items-center sm:justify-between" data-testid="return-to-review">
                <p className="text-sm text-[#5b5150]">Changed what you needed? Your other answers are kept.</p>
                <Button
                  type="button"
                  variant="outline"
                  size="lg"
                  onClick={submitAll}
                  disabled={isSubmitting || isValidating || evidenceBusy}
                  className="w-full sm:w-auto"
                >
                  Back to check your answers
                </Button>
              </div>
            )}
            <div className="flex items-center gap-3">
              {!isFirstStep && (
                <Button
                  type="button"
                  variant="outline"
                  size="lg"
                  onClick={prevStep}
                  className="shrink-0"
                >
                  <ChevronLeft aria-hidden />
                  Back
                </Button>
              )}

              {isLastStep ? (
                <Button
                  type="button"
                  size="lg"
                  onClick={submitAll}
                  disabled={!canProceed || isSubmitting || isValidating || evidenceBusy}
                  aria-busy={isSubmitting || isValidating || undefined}
                  // Long names ("Submit Rent Assurance Claim") wrap on a phone instead of pushing the page wider.
                  className="ml-auto h-auto min-h-12 min-w-0 whitespace-normal py-2 text-center leading-tight sm:ml-0"
                >
                  {(isValidating || isSubmitting) && (
                    <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />
                  )}
                  {isValidating ? 'Checking your answers…' : isSubmitting ? 'Sending…' : submitButtonText}
                </Button>
              ) : (
                <Button
                  type="button"
                  size="lg"
                  onClick={nextStep}
                  disabled={!canProceed}
                  className="ml-auto sm:ml-0"
                >
                  Continue
                  <ChevronRight aria-hidden />
                </Button>
              )}
            </div>
            {draft && <DraftSavedStatus draft={draft} />}
          </div>

          <FormHelpStrip />
        </div>
      </form>
      {/* Outside the <form>, so the Help dialog's own form and file input never reach this one. */}
      <HelpButton variant="inline" category="technical" className="mx-auto mt-6 w-full max-w-3xl" />
    </FormProvider>
  );
};

export default MultiStepForm;
