import { describe, expect, it } from 'vitest';
import { Timestamp } from 'firebase/firestore';
import { cellText } from '../cellText';

describe('cellText', () => {
  it('shows N/A for empty answers', () => {
    for (const empty of [null, undefined, '', [], [''], {}]) expect(cellText(empty)).toBe('N/A');
  });

  it('keeps text, numbers and true/false exactly as before', () => {
    expect(cellText('Drought')).toBe('Drought');
    expect(cellText(0)).toBe('0');
    expect(cellText(1500000)).toBe('1500000');
    expect(cellText(false)).toBe('false');
  });

  it('joins a list of choices with a comma and a space', () => {
    expect(cellText(['Drought', 'Flood'])).toBe('Drought, Flood');
  });

  it('never shows [object Object]', () => {
    expect(cellText([{ name: 'Ifeoma Nwosu', phone: '0800' }, { name: 'Tunde' }])).toBe('Ifeoma Nwosu, Tunde');
    expect(cellText({ item: 'Generator', value: 250000 })).toBe('Generator · 250000');
    expect(cellText({ nested: { deep: true } })).toBe('N/A');
  });

  it('shows dates day first', () => {
    expect(cellText(new Date(2026, 11, 2))).toBe('2 Dec 2026');
    expect(cellText(Timestamp.fromDate(new Date(2026, 11, 2)))).toBe('2 Dec 2026');
  });
});
