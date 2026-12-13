import { toDateSafe } from './toDateSafe';

/**
 * How a stored answer is shown in an admin table cell and in the CSV export.
 * Empty answers show "N/A"; lists are joined with ", "; dates read "2 Dec 2026";
 * an object shows its name (or its plain values), never "[object Object]".
 * Text, numbers and true/false are shown exactly as stored, as before.
 */
export function cellText(value: unknown): string {
  const text = itemText(value);
  return text === '' ? 'N/A' : text;
}

function itemText(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (Array.isArray(value)) return value.map(itemText).filter(Boolean).join(', ');
  if (typeof value !== 'object') return String(value);
  if (value instanceof Date || typeof (value as { toDate?: unknown }).toDate === 'function') {
    const date = toDateSafe(value);
    return date ? date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
  }
  const record = value as Record<string, unknown>;
  for (const key of ['name', 'fullName', 'label', 'fileName', 'description']) {
    if (typeof record[key] === 'string' && record[key]) return record[key] as string;
  }
  return Object.values(record)
    .filter((part) => typeof part === 'string' || typeof part === 'number')
    .join(' · ');
}
