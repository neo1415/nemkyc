import React from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { SummarySection, generateFormSummary } from '@/utils/formSummaryGenerator';
import { Loader2 } from 'lucide-react';
import { requestFormNavigation, useFormSteps } from './formNavigation';
import { ChangeLink, fieldForLabel, stepForSection, withChangeLinks, type ChangeTarget } from './reviewChangeLinks';
import { GuestSenderLine } from './GuestSenderLine';

interface FormSummaryDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  formData: any;
  formType: string;
  onConfirm: () => void;
  isSubmitting: boolean;
  renderSummary?: (data: any) => React.ReactNode;
  sections?: SummarySection[];
}

/**
 * The last look before a form is sent: every answer, grouped as on the form, with "Change" links next to each answer and section,
 * to go back and "Submit" to send. The answers scroll; the title and buttons stay in view.
 *
 * ```tsx
 * <FormSummaryDialog
 *   open={showSummary}
 *   onOpenChange={setShowSummary}
 *   formData={formData}
 *   formType="Individual KYC"
 *   onConfirm={confirmSubmit}
 *   isSubmitting={isSubmitting}
 * />
 * ```
 */
const FormSummaryDialog: React.FC<FormSummaryDialogProps> = ({
  open,
  onOpenChange,
  formData,
  formType,
  onConfirm,
  isSubmitting,
  renderSummary,
  sections: customSections
}) => {
  const steps = useFormSteps();
  // A Change link closes this dialog without handing focus back to the button that opened it, so
  // the question it goes to keeps focus.
  const navigating = React.useRef(false);
  const change = (target: ChangeTarget) => {
    navigating.current = true;
    onOpenChange(false);
    // After the dialog has closed, so the question can take focus.
    window.setTimeout(() => {
      requestFormNavigation(target.kind === 'field'
        ? { kind: 'field', path: target.path, returnToReview: true }
        : { kind: 'step', index: target.index, returnToReview: true });
    }, 0);
  };

  // Generate summary sections only if formData exists
  const sections = customSections || (formData ? generateFormSummary({
    formData,
    formType,
    customSections
  }) : []);

  const nothingToShow = (
    <p className="py-8 text-center text-[15px] text-muted-foreground">
      There are no answers to show yet. Go back to the form and fill it in.
    </p>
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="flex max-h-[90vh] w-[calc(100%-1rem)] flex-col gap-0 overflow-hidden rounded-2xl border-border bg-white p-0 sm:max-w-2xl"
        onCloseAutoFocus={event => { if (navigating.current) { event.preventDefault(); navigating.current = false; } }}
      >
        <DialogHeader className="border-b border-border px-5 pb-4 pt-5 pr-12 text-left sm:px-6">
          <DialogTitle className="text-xl font-semibold leading-snug text-foreground">Check your answers</DialogTitle>
          <DialogDescription className="text-[15px] text-muted-foreground">
            This is your {formType}. To correct something, choose “Change” next to it.
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5 text-foreground sm:px-6">
          {renderSummary && formData ? (
            // Custom renderer
            <div className="space-y-4">
              {withChangeLinks(renderSummary(formData), steps, change)}
            </div>
          ) : !formData || sections.length === 0 ? (
            nothingToShow
          ) : (
            // Auto-generated summary
            <div className="space-y-4">
              {sections.map((section, sectionIndex) => {
                const stepIndex = stepForSection(section.title, section.fields.map(f => fieldForLabel(String(f.label), steps) ?? ''), steps);
                return (
                <section key={sectionIndex} className="rounded-2xl border border-border">
                  <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
                    <h3 className="text-base font-semibold">{section.title}</h3>
                    {stepIndex >= 0 ? <ChangeLink what={section.title} onClick={() => change({ kind: 'step', index: stepIndex })} /> : null}
                  </div>
                  <dl className="divide-y divide-border px-4">
                    {section.fields.map((field, fieldIndex) => {
                      const path = fieldForLabel(String(field.label), steps, stepIndex);
                      const target: ChangeTarget | null = path ? { kind: 'field', path } : stepIndex >= 0 ? { kind: 'step', index: stepIndex } : null;
                      return (
                      <div
                        key={fieldIndex}
                        className="grid grid-cols-1 gap-1 py-2.5 sm:grid-cols-[minmax(0,220px)_1fr] sm:gap-6"
                      >
                        <dt className="text-sm text-muted-foreground">{field.label}</dt>
                        <dd className="break-words text-[15px]">
                          {field.value}
                          {target ? <ChangeLink what={String(field.label)} onClick={() => change(target)} /> : null}
                        </dd>
                      </div>
                      );
                    })}
                  </dl>
                </section>
                );
              })}
            </div>
          )}
        </div>

        <GuestSenderLine disabled={isSubmitting} />

        <DialogFooter className="gap-2 border-t border-border px-5 py-4 sm:space-x-0 sm:px-6">
          <Button
            type="button"
            variant="outline"
            size="lg"
            onClick={() => onOpenChange(false)}
            disabled={isSubmitting}
            className="w-full sm:w-auto"
          >
            Back to the form
          </Button>
          <Button
            type="button"
            size="lg"
            onClick={onConfirm}
            disabled={isSubmitting}
            aria-busy={isSubmitting || undefined}
            className="w-full sm:w-auto"
          >
            {isSubmitting ? (
              <>
                <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />
                Sending…
              </>
            ) : (
              'Submit'
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default FormSummaryDialog;
