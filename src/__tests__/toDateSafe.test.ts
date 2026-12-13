import { describe, expect, it } from 'vitest';
import { Timestamp } from 'firebase/firestore';
import { toDateSafe, toMillisSafe } from '../utils/toDateSafe';
import { formatDate } from '../utils/dateFormatter';

// Local calendar parts, so the test passes in any time zone.
const ymd = (d: Date | null) => (d ? [d.getFullYear(), d.getMonth() + 1, d.getDate()] : null);

describe('toDateSafe reads every stored date format', () => {
  const instant = Date.UTC(2026, 11, 2, 9, 15, 30, 250); // 2 Dec 2026 09:15:30.250 UTC

  it('Firestore Timestamp', () => {
    expect(toDateSafe(Timestamp.fromMillis(instant))?.getTime()).toBe(instant);
  });

  it('{seconds, nanoseconds} and the JSON form {_seconds, _nanoseconds}, including 0 ns', () => {
    expect(toDateSafe({ seconds: instant / 1000 - 0.25, nanoseconds: 250_000_000 })?.getTime()).toBe(instant);
    expect(toDateSafe({ _seconds: 1764666930, _nanoseconds: 0 })?.getTime()).toBe(1764666930000);
    expect(toDateSafe({ seconds: 1764666930, nanoseconds: 0 })?.getTime()).toBe(1764666930000);
  });

  it('ISO strings, epoch milliseconds and Date', () => {
    expect(toDateSafe('2026-12-02T09:15:30.250Z')?.getTime()).toBe(instant);
    expect(toDateSafe(instant)?.getTime()).toBe(instant);
    expect(toDateSafe(new Date(instant))?.getTime()).toBe(instant);
  });

  it('a date-only ISO string is that calendar day (no UTC shift)', () => {
    expect(ymd(toDateSafe('2026-12-02'))).toEqual([2026, 12, 2]);
  });

  it('dd/mm/yyyy is day-first: "02/12/2026" is 2 December, not 12 February', () => {
    expect(ymd(toDateSafe('02/12/2026'))).toEqual([2026, 12, 2]);
    expect(ymd(toDateSafe('25/12/2026'))).toEqual([2026, 12, 25]);
    expect(ymd(toDateSafe('2.12.2026'))).toEqual([2026, 12, 2]);
    expect(ymd(toDateSafe('02-12-2026'))).toEqual([2026, 12, 2]);
    const withTime = toDateSafe('02/12/2026, 14:05');
    expect(ymd(withTime)).toEqual([2026, 12, 2]);
    expect([withTime?.getHours(), withTime?.getMinutes()]).toEqual([14, 5]);
  });

  it('reads a month-first string only when it cannot be day-first', () => {
    expect(ymd(toDateSafe('12/25/2026'))).toEqual([2026, 12, 25]);
  });

  it('Date.toString() text (what yup string dates became)', () => {
    const d = new Date(2026, 11, 2, 10, 0, 0);
    expect(toDateSafe(d.toString())?.getTime()).toBe(d.getTime());
  });

  it.each([
    ['null', null], ['undefined', undefined], ['empty string', ''], ['spaces', '   '],
    ['{} (a Date after the old JSON sanitiser)', {}], ['garbage', 'not a date'],
    ['impossible day', '31/02/2026'], ['NaN', NaN], ['Infinity', Infinity],
    ['Invalid Date', new Date('x')], ['bad seconds', { seconds: 'soon' }],
    ['throwing toDate', { toDate: () => { throw new Error('boom'); } }], ['boolean', true],
  ])('returns null for %s', (_label, value) => {
    expect(toDateSafe(value)).toBeNull();
  });

  it('toMillisSafe gives 0 when there is no date', () => {
    expect(toMillisSafe(undefined)).toBe(0);
    expect(toMillisSafe(instant)).toBe(instant);
  });

  it('formatDate (used by many screens) now reads the day-first string correctly', () => {
    expect(formatDate('02/12/2026', { locale: 'en-GB', style: 'medium' })).toBe('2 Dec 2026');
    expect(formatDate({}, { fallback: 'N/A' })).toBe('N/A');
  });
});
