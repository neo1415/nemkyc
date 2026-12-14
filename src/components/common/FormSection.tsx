
import React from 'react';

interface FormSectionProps {
  title: string;
  description?: string;
  children: React.ReactNode;
  icon?: React.ReactNode;
}

/**
 * A titled group of questions inside a form step. The step already sits on a white card
 * (MultiStepForm), so groups are divided by a thin line rather than drawn as cards of their own.
 */
const FormSection: React.FC<FormSectionProps> = ({
  title,
  description,
  children,
  icon
}) => {
  return (
    <section className="mt-6 border-t border-border pt-6 first:mt-0 first:border-t-0 first:pt-0">
      <div className="mb-4">
        <h3 className="flex items-center gap-2 text-lg font-semibold text-foreground">
          {icon && (
            <span className="inline-flex shrink-0 text-muted-foreground [&_svg]:h-5 [&_svg]:w-5" aria-hidden>
              {icon}
            </span>
          )}
          <span>{title}</span>
        </h3>
        {description && (
          <p className="mt-1 text-sm text-muted-foreground">{description}</p>
        )}
      </div>
      <div className="space-y-4">
        {children}
      </div>
    </section>
  );
};

export default FormSection;
