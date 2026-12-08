/**
 * Plain-words summaries for the staff and broker "Customer lists" page. Kept apart from the page so
 * the wording and the arithmetic can be tested without rendering MUI.
 */
import type { ListSummary } from '../../types/remediation';

export type ListTab = 'individual' | 'corporate';

/** Lists without a type (older uploads) or of the flexible type belong to both tabs. */
export function listsForTab(lists: ListSummary[], tab: ListTab): ListSummary[] {
  return lists.filter((list) => !list.listType || list.listType === 'flexible' || list.listType === tab);
}

const plural = (n: number, one: string, many: string) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

/** "3 lists · 14 people · 5 confirmed (36%)", or null when there is nothing to sum up. */
export function tabSummary(lists: ListSummary[], tab: ListTab): string | null {
  if (lists.length === 0) return null;
  const entries = lists.reduce((sum, list) => sum + (list.totalEntries || 0), 0);
  const confirmed = lists.reduce((sum, list) => sum + (list.verifiedCount || 0), 0);
  const percent = entries > 0 ? Math.round((confirmed / entries) * 100) : 0;
  const who = tab === 'individual' ? plural(entries, 'person', 'people') : plural(entries, 'company', 'companies');
  return `${plural(lists.length, 'list', 'lists')} · ${who} · ${confirmed.toLocaleString()} confirmed (${percent}%)`;
}

/** "5 of 14 confirmed" */
export function confirmedText(list: ListSummary): string {
  return `${(list.verifiedCount || 0).toLocaleString()} of ${(list.totalEntries || 0).toLocaleString()} confirmed`;
}

/**
 * "1 didn't match", or null. Only the confirmed and didn't-match counts are shown on this page:
 * the stored "link sent" and "pending" counters drift (see HANDOFF), so the list page itself is
 * where staff see who is still waiting.
 */
export function failedText(list: ListSummary): string | null {
  return list.failedCount > 0 ? `${list.failedCount.toLocaleString()} didn't match` : null;
}

/**
 * Brokers land on this page right after signing in. Open the upload dialog for them only when they
 * have no lists yet; a broker who already has lists wants to see them, not a dialog.
 */
export function shouldAutoOpenUpload(askedToOpen: boolean, listCount: number): boolean {
  return askedToOpen && listCount === 0;
}
