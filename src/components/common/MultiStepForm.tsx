import React, { useEffect, useRef, useState } from 'react';
import { FormProvider } from 'react-hook-form';
import { Button } from '../ui/button';
import { ChevronLeft, ChevronRight, Loader2 } from 'lucide-react';
import { toast } from '@/hooks/use-toast';
import { useFormDraftView } from '@/hooks/useFormDraft';
import { DraftBanner, DraftSavedStatus } from './FormDraftNotice';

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
  onStepChange
}) => {
  const [currentStep, setCurrentStep] = useState(initialStep);
  const [isValidating, setIsValidating] = useState(false);
  const draft = useFormDraftView(formMethods);
  const headingRef = useRef<HTMLHeadingElement>(null);
  // Set when the customer presses Back or Continue, so the new step's title gets focus and the
  // page starts at its top. Not set when a failed submit sends them back to a field with an error:
  // then the field itself gets focus.
  const moveFocusToStep = useRef(false);

  useEffect(() => {
    if (!moveFocusToStep.current) return;
    moveFocusToStep.current = false;
    headingRef.current?.focus({ preventScroll: true });
    headingRef.current?.scrollIntoView?.({ block: 'start' });
  }, [currentStep]);

  const describeValidationErrors = (errors: Record<string, any>) => {
    const messages: string[] = [];

    const visit = (value: any) => {
      if (!value || messages.length >= 3) return;
      if (typeof value.message === 'string') {
        messages.push(value.message);
        return;
      }
      if (typeof value === 'object') Object.values(value).forEach(visit);
    };

    visit(errors);
    return messages.length > 0
      ? messages.join(' ')
      : 'Please complete the highlighted required fields before continuing.';
  };

  const showValidationErrors = (errors = formMethods.formState.errors) => {
    toast({
      title: 'Please review the form',
      description: describeValidationErrors(errors),
      variant: 'destructive'
    });

    window.setTimeout(() => {
      const firstInvalidField = document.querySelector<HTMLElement>(
        '[aria-invalid="true"], [data-invalid="true"], .text-destructive'
      );
      firstInvalidField?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      if ('focus' in (firstInvalidField || {})) firstInvalidField?.focus();
    }, 0);
  };

  /** The first step whose fields include one with an error, or -1 if the mappings do not say. */
  const firstStepWithError = (errors: Record<string, unknown>) => {
    if (!stepFieldMappings) return -1;
    const mappings = stepFieldMappings as Record<number, string[]>;
    return steps.findIndex((_, index) =>
      (mappings[index] || []).some(field => field.split('.')[0] in errors)
    );
  };

  const goToStep = (step: number) => {
    setCurrentStep(step);
    onStepChange?.(step);
  };

  const nextStep = async () => {
    // Use custom validation function if provided
    if (validateStep) {
      const currentStepId = steps[currentStep]?.id;
      if (currentStepId) {
        const isValid = await validateStep(currentStepId);
        if (!isValid) {
          showValidationErrors();
          return;
        }
      }
    } else if (stepFieldMappings) {
      // If step field mappings are provided, validate only current step fields
      const currentStepFields = (stepFieldMappings as Record<number, string[]>)[currentStep] || [];

      if (currentStepFields.length > 0) {
        const isValid = await formMethods.trigger(currentStepFields);

        if (!isValid) {
          showValidationErrors();
          return;
        }
      }
    } else {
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

  const stepNumber = currentStep + 1;
  const progress = (stepNumber / steps.length) * 100;
  const stepTitle = steps[currentStep]?.title;
  const isLastStep = currentStep === steps.length - 1;
  const isFirstStep = currentStep === 0;
  const canProceed = steps[currentStep]?.isValid !== false;

  // Files cannot be kept in a saved draft; remember that one was chosen so the draft can say so.
  const noteFileChosen = (event: React.SyntheticEvent) => {
    const target = event.target as HTMLInputElement;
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
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 text-[#1f1a1a]">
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

          {/* Back and Continue: pinned to the bottom of a phone screen, under the card on wider screens. */}
          <div className="sticky bottom-0 z-10 -mx-4 flex flex-col gap-2 border-t border-[#ece3df] bg-white px-4 py-3 sm:static sm:mx-0 sm:border-0 sm:bg-transparent sm:p-0">
            <div className="flex items-center gap-3">
              {!isFirstStep && (
                <Button
                  type="button"
                  variant="outline"
                  size="lg"
                  onClick={prevStep}
                >
                  <ChevronLeft aria-hidden />
                  Back
                </Button>
              )}

              {isLastStep ? (
                <Button
                  type="button"
                  size="lg"
                  onClick={async () => {
                    console.log('Submit button clicked');
                    console.log('Form errors:', formMethods.formState.errors);
                    console.log('Form values:', formMethods.getValues());

                    setIsValidating(true);

                    try {
                      await formMethods.handleSubmit(
                        async (data: Record<string, unknown>) => {
                          console.log('Form validation passed, calling onSubmit with data:', data);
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
                  }}
                  disabled={!canProceed || isSubmitting || isValidating}
                  aria-busy={isSubmitting || isValidating || undefined}
                  className="ml-auto sm:ml-0"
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
        </div>
      </form>
    </FormProvider>
  );
};

export default MultiStepForm;
