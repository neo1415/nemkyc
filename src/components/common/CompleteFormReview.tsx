import React from 'react';

interface CompleteFormReviewProps {
  // Any form's values object (typed interfaces such as FireSpecialPerilsClaimData included).
  formData: object | null | undefined;
}

const INTERNAL_FIELDS = new Set([
  'idempotencyKey',
  'requestId',
  'userUid',
  'submittedByUid',
  'collectionName',
]);

const humanize = (key: string) => key
  .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
  .replace(/[_-]+/g, ' ')
  .replace(/^./, (letter) => letter.toUpperCase());

const isEmpty = (value: unknown) => value === null || value === undefined || value === '' ||
  (Array.isArray(value) && value.length === 0);

const formatValue = (value: unknown): string => {
  if (typeof File !== 'undefined' && value instanceof File) return value.name;
  if (value instanceof Date) return value.toLocaleDateString('en-GB');
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (Array.isArray(value)) {
    return value.map((item, index) => {
      if (item && typeof item === 'object') {
        const details = Object.entries(item as Record<string, unknown>)
          .filter(([, nested]) => !isEmpty(nested))
          .map(([key, nested]) => `${humanize(key)}: ${formatValue(nested)}`)
          .join('; ');
        return `${index + 1}. ${details}`;
      }
      return String(item);
    }).join('\n');
  }
  if (value && typeof value === 'object') {
    return Object.entries(value as Record<string, unknown>)
      .filter(([, nested]) => !isEmpty(nested))
      .map(([key, nested]) => `${humanize(key)}: ${formatValue(nested)}`)
      .join('; ');
  }
  if (typeof value === 'string' && /^(?:gs:\/\/|https:\/\/firebasestorage\.googleapis\.com)/i.test(value)) {
    return 'Document uploaded';
  }
  return String(value);
};

/** Full, read-only review used by claim forms before the final confirmation. */
const CompleteFormReview: React.FC<CompleteFormReviewProps> = ({ formData }) => {
  const fields = Object.entries(formData || {})
    .filter(([key, value]) => !key.startsWith('_') && !INTERNAL_FIELDS.has(key) && !isEmpty(value));

  if (fields.length === 0) {
    return <p className="py-6 text-center text-[15px] text-muted-foreground">There are no answers to show yet.</p>;
  }

  return (
    <section className="my-4 rounded-2xl border border-border bg-white" aria-label="Complete submission summary">
      <h3 className="border-b border-border px-4 py-3 text-base font-semibold text-foreground">Everything you entered</h3>
      <dl className="divide-y divide-border px-4">
        {fields.map(([key, value]) => (
          <div key={key} className="grid min-w-0 grid-cols-1 gap-1 py-2.5 sm:grid-cols-[minmax(0,220px)_1fr] sm:gap-6">
            <dt className="text-sm text-muted-foreground">{humanize(key)}</dt>
            <dd className="whitespace-pre-wrap break-words text-[15px] text-foreground">{formatValue(value)}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
};

export default CompleteFormReview;
