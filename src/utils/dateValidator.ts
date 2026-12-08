/**
 * Date Validator Utility (Frontend)
 * 
 * Provides validation and normalization for date values from various sources.
 * Handles Date objects, ISO strings, Firestore Timestamps, numbers, null/undefined.
 */

import { toDateSafe } from './toDateSafe';

/**
 * Options for date validation
 */
export interface DateValidatorOptions {
  /** Whether to allow null as a valid result */
  allowNull?: boolean;
  /** Default value to return for invalid dates */
  defaultValue?: Date | string | null;
}

/**
 * Result of date validation
 */
export interface DateValidationResult {
  /** Whether the date is valid */
  isValid: boolean;
  /** Parsed Date object or null */
  date: Date | null;
  /** Error message if invalid */
  error?: string;
}

/**
 * Validates and normalizes a date value from various input types
 * 
 * @param value - The value to validate (Date, string, number, Firestore Timestamp, etc.)
 * @param options - Validation options
 * @returns Validation result with parsed date or null
 */
export function validateDate(
  value: unknown,
  options: DateValidatorOptions = {}
): DateValidationResult {
  const { allowNull = true, defaultValue = null } = options;

  // Handle null/undefined
  if (value === null || value === undefined) {
    return {
      isValid: allowNull,
      date: defaultValue instanceof Date ? defaultValue : null,
      error: allowNull ? undefined : 'Date value is null or undefined'
    };
  }

  // Try to normalize the date
  const normalizedDate = normalizeDate(value);

  if (normalizedDate === null) {
    return {
      isValid: false,
      date: defaultValue instanceof Date ? defaultValue : null,
      error: `Unable to parse date from value: ${typeof value}`
    };
  }

  return {
    isValid: true,
    date: normalizedDate
  };
}

/**
 * Checks if a value is a valid date
 * 
 * @param value - The value to check
 * @returns True if the value is a valid date
 */
export function isValidDate(value: unknown): boolean {
  const normalized = normalizeDate(value);
  return normalized !== null;
}

/**
 * Normalizes a date value to a JavaScript Date object, or null if it is not a real date.
 * Kept for existing callers; the implementation is the shared `toDateSafe`.
 */
export function normalizeDate(value: unknown): Date | null {
  return toDateSafe(value);
}
