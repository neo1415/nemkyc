import { describe, expect, it } from 'vitest';
import type { ListSummary } from '../../../types/remediation';
import { confirmedText, failedText, listsForTab, shouldAutoOpenUpload, tabSummary } from '../listSummary';

const list = (over: Partial<ListSummary>): ListSummary =>
  ({
    id: 'l1', name: 'List', originalFileName: 'f.xlsx', totalEntries: 0, verifiedCount: 0,
    pendingCount: 0, failedCount: 0, linkSentCount: 0, progress: 0, createdAt: new Date(),
    ...over,
  }) as ListSummary;

describe('customer lists page wording', () => {
  it('puts typed lists in their own tab and untyped or flexible lists in both', () => {
    const lists = [
      list({ id: 'p', listType: 'individual' }),
      list({ id: 'c', listType: 'corporate' }),
      list({ id: 'old' }),
      list({ id: 'f', listType: 'flexible' }),
    ] as ListSummary[];
    expect(listsForTab(lists, 'individual').map((l) => l.id)).toEqual(['p', 'old', 'f']);
    expect(listsForTab(lists, 'corporate').map((l) => l.id)).toEqual(['c', 'old', 'f']);
  });

  it('sums a tab in one line, with the right nouns and a rounded percentage', () => {
    const lists = [list({ totalEntries: 14, verifiedCount: 5 }), list({ totalEntries: 1, verifiedCount: 0 })];
    expect(tabSummary(lists, 'individual')).toBe('2 lists · 15 people · 5 confirmed (33%)');
    expect(tabSummary([list({ totalEntries: 1, verifiedCount: 1 })], 'corporate')).toBe('1 list · 1 company · 1 confirmed (100%)');
    expect(tabSummary([], 'individual')).toBeNull();
    expect(tabSummary([list({ totalEntries: 0 })], 'individual')).toBe('1 list · 0 people · 0 confirmed (0%)');
  });

  it('describes one list as "x of y confirmed" and names failures only when there are some', () => {
    expect(confirmedText(list({ totalEntries: 14, verifiedCount: 5 }))).toBe('5 of 14 confirmed');
    expect(failedText(list({ failedCount: 0 }))).toBeNull();
    expect(failedText(list({ failedCount: 2 }))).toBe("2 didn't match");
  });

  it('opens the upload window after sign-in only for a broker with no lists', () => {
    expect(shouldAutoOpenUpload(true, 0)).toBe(true);
    expect(shouldAutoOpenUpload(true, 3)).toBe(false);
    expect(shouldAutoOpenUpload(false, 0)).toBe(false);
  });
});

describe('list type on the list page', () => {
  it('uses the stored type, then the columns, then the name', async () => {
    const { resolveListType, identityColumnsFor } = await import('../listSummary');
    expect(resolveListType({ listType: 'corporate', columns: ['First Name'] })).toBe('corporate');
    expect(resolveListType({ columns: ['First Name', 'Last Name', 'Email', 'Date of Birth'] })).toBe('individual');
    expect(resolveListType({ columns: ['Company Name', 'Email', 'RC Number', 'Director Name'] })).toBe('corporate');
    expect(resolveListType({ columns: ['Email', 'Phone'], name: 'Individual renewals' })).toBe('individual');
    expect(resolveListType({ columns: ['Email', 'Phone'], name: 'Mixed' })).toBe('flexible');
    expect(resolveListType(null)).toBe('flexible');
    expect(identityColumnsFor('individual')).toEqual({ nin: true, cac: false });
    expect(identityColumnsFor('corporate')).toEqual({ nin: false, cac: true });
    expect(identityColumnsFor('flexible')).toEqual({ nin: true, cac: true });
  });
});
