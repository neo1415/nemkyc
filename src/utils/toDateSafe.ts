/**
 * The one way to read a stored date. Never throws; returns null for anything that is not a real date.
 *
 * Dates in Firestore and in API responses come in several shapes (audit L-07):
 * - Firestore Timestamp (has `toDate()`), or one that went through JSON: `{seconds, nanoseconds}`
 *   or `{_seconds, _nanoseconds}`;
 * - JS Date, or epoch milliseconds (number);
 * - ISO strings ("2026-12-02T09:15:00.000Z"), and date-only "2026-12-02" (read as local midnight,
 *   so the calendar day never shifts);
 * - day-first strings written by the old server code: "02/12/2026" is 2 December, never
 *   12 February. "02-12-2026", "2.12.2026" and a trailing time ("02/12/2026, 14:05") work too.
 *   If the first number cannot be a month day but the second can (e.g. "12/25/2026"), it is read
 *   as month-first;
 * - anything else `Date.parse` understands, such as `Date.toString()` text.
 */
export function toDateSafe(value: unknown): Date | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return valid(value);
  if (typeof value === 'number') return Number.isFinite(value) ? valid(new Date(value)) : null;
  if (typeof value === 'string') return fromString(value.trim());
  if (typeof value === 'object') return fromObject(value as Record<string, unknown>);
  return null;
}

/** Epoch milliseconds, or 0 when there is no date (handy for sorting). */
export function toMillisSafe(value: unknown): number {
  return toDateSafe(value)?.getTime() ?? 0;
}

function valid(d: Date): Date | null {
  return Number.isNaN(d.getTime()) ? null : d;
}

function fromObject(obj: Record<string, unknown>): Date | null {
  if (typeof obj.toDate === 'function') {
    try {
      const d = (obj.toDate as () => unknown)();
      return d instanceof Date ? valid(d) : null;
    } catch {
      return null;
    }
  }
  const seconds = obj.seconds ?? obj._seconds;
  if (typeof seconds !== 'number' || !Number.isFinite(seconds)) return null;
  const nanos = obj.nanoseconds ?? obj._nanoseconds;
  const ms = typeof nanos === 'number' && Number.isFinite(nanos) ? Math.floor(nanos / 1e6) : 0;
  return valid(new Date(seconds * 1000 + ms));
}

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_FIRST = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})(?:[,\sT]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/;

function fromString(s: string): Date | null {
  if (!s) return null;

  const iso = DATE_ONLY.exec(s);
  if (iso) return calendarDate(+iso[1], +iso[2], +iso[3]);

  const dm = DAY_FIRST.exec(s);
  if (dm) {
    let [day, month] = [+dm[1], +dm[2]];
    // Day-first (Nigeria, en-GB). Swap only when the string cannot be day-first.
    if (month > 12 && day <= 12) [day, month] = [month, day];
    const d = calendarDate(+dm[3], month, day);
    if (d && dm[4] !== undefined) d.setHours(+dm[4], +dm[5], dm[6] ? +dm[6] : 0, 0);
    return d;
  }

  const parsed = Date.parse(s);
  return Number.isNaN(parsed) ? null : new Date(parsed);
}

/** Local midnight on a calendar day; null for impossible days such as 31/02. */
function calendarDate(year: number, month: number, day: number): Date | null {
  const d = new Date(year, month - 1, day);
  return d.getFullYear() === year && d.getMonth() === month - 1 && d.getDate() === day ? d : null;
}
