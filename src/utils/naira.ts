/**
 * A money answer for a review step (audit U-06): "₦1,250,000" for a number or numeric text, the
 * text as typed otherwise, and the empty label (never "₦Not provided") when there is no answer.
 */
export function formatNaira(value: unknown, empty = 'Not provided'): string {
  if (value === null || value === undefined || value === '') return empty;
  const text = String(value).trim();
  if (!text) return empty;
  const amount = typeof value === 'number' ? value : Number(text.replace(/,/g, ''));
  return Number.isFinite(amount) ? `₦${amount.toLocaleString('en-NG')}` : text;
}
