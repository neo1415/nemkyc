/**
 * Number-only answers (NIN, BVN, account numbers). Letters cannot be typed: anything that is not
 * a digit is dropped as it is typed or pasted, and the box stops at its length. The phone keypad
 * opens on mobiles. Each field still shows its one error from the form's own rules.
 */

/** Field names that are always 11-digit, number-only identity numbers on every form. */
const IDENTITY_NUMBER = /^(NIN|NINNumber|nin|BVN|BVNNumber|bvn)$/;

/** The last part of a field path: "directors.0.NINNumber" -> "NINNumber". */
export const fieldKey = (name: string) => name.split('.').pop() ?? name;

/** Whether a field name is an identity number that is always 11 digits. */
export const isIdentityNumberField = (name: string) => IDENTITY_NUMBER.test(fieldKey(name));

/** Drops everything that is not a digit and cuts to the maximum length. */
export function keepDigits(value: string, maxLength?: number): string {
  const digits = value.replace(/\D+/g, '');
  return maxLength && maxLength > 0 ? digits.slice(0, maxLength) : digits;
}

/** Props for a number-only input. */
export const digitsInputProps = (maxLength?: number) => ({
  inputMode: 'numeric' as const,
  pattern: '[0-9]*',
  autoComplete: 'off',
  ...(maxLength ? { maxLength } : {}),
});

/**
 * Wraps an input's change handler so only digits reach the form. The event's value is cleaned in
 * place, which is what react-hook-form's register() reads.
 */
export function digitsOnlyChange<E extends { target: { value: string } }>(
  handler: ((event: E) => unknown) | undefined,
  maxLength?: number,
) {
  return (event: E) => {
    const cleaned = keepDigits(event.target.value, maxLength);
    if (cleaned !== event.target.value) event.target.value = cleaned;
    return handler?.(event);
  };
}
