/**
 * The admin dashboard's submission numbers, from one list of collections (the submission
 * catalog) and one set of rules. Pure, so every number is unit-tested (submissionStats.test.ts).
 * See redesign/ANALYTICS-BUGS.md, AN-25..AN-28.
 */
import { SUBMISSION_COLLECTIONS } from '../config/submissionCatalog';
import { isValidStep, type ClaimStep } from '../lib/claimLifecycle';
import { toDateSafe } from './toDateSafe';

export type SubmissionFamily = 'kyc' | 'cdd' | 'nfiu' | 'claim';

const KYC = new Set(['Individual-kyc-form', 'corporate-kyc-form']);
const NFIU = new Set(['individual-nfiu-form', 'corporate-nfiu-form']);

/** KYC, CDD, NFIU or claim, for every collection in the submission catalog. */
export function submissionFamily(collection: string): SubmissionFamily {
  if (KYC.has(collection)) return 'kyc';
  if (NFIU.has(collection)) return 'nfiu';
  const entry = SUBMISSION_COLLECTIONS.find(item => item.collection === collection);
  return entry?.category === 'claim' ? 'claim' : 'cdd';
}

/**
 * The collections a staff role may count on the dashboard. `assignedClaims` narrows claim
 * collections for claims staff limited to some claim types (null or undefined = all).
 */
export function dashboardCollectionsForRole(role: string, assignedClaims?: string[] | null): string[] {
  const claims = ['claims', 'admin', 'super admin'].includes(role);
  const compliance = ['compliance', 'admin', 'super admin'].includes(role);
  return SUBMISSION_COLLECTIONS
    .filter(item => (item.category === 'claim'
      ? claims && (!Array.isArray(assignedClaims) || assignedClaims.includes(item.collection))
      : compliance))
    .map(item => item.collection);
}

/**
 * A claim is "approved" once the customer has accepted an offer (then discharge, payment,
 * closed). It is "pending" while still open before that, including while an offer waits for the
 * customer's answer. Declined claims are in neither. Claims without a lifecycle block fall back to
 * the old status: 'approved' or 'completed' counts as approved, 'rejected' or 'cancelled' as
 * neither, anything else as pending.
 */
const APPROVED_STEPS = new Set<ClaimStep>(['offer_accepted', 'discharged', 'payment_processed', 'payment_confirmed', 'closed']);

export function claimBucket(data: Record<string, any>): 'pending' | 'approved' | 'declined' {
  const step = data.claim?.step;
  if (isValidStep(step)) {
    if (step === 'declined') return 'declined';
    return APPROVED_STEPS.has(step) ? 'approved' : 'pending';
  }
  const status = String(data.status || '').toLowerCase();
  if (status === 'approved' || status === 'completed') return 'approved';
  if (status === 'rejected' || status === 'cancelled') return 'declined';
  return 'pending';
}

/** When a submission was made: submittedAt, else timestamp, else createdAt, in any stored format. */
export function submittedDate(data: Record<string, any>): Date | null {
  return toDateSafe(data.submittedAt) || toDateSafe(data.timestamp) || toDateSafe(data.createdAt);
}

/** 'YYYY-MM' of the Lagos calendar month (WAT, UTC+1, no daylight saving). */
export function lagosMonthKey(date: Date): string {
  return new Date(date.getTime() + 60 * 60 * 1000).toISOString().slice(0, 7);
}

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export interface SubmissionRecord {
  id: string;
  collection: string;
  data: Record<string, any>;
}

export interface RecentSubmission {
  id: string;
  collection: string;
  formType: string;
  timestamp: Date;
  submittedBy: string;
  status: string | null;
}

export interface SubmissionStats {
  totalSubmissions: number;
  kycForms: number;
  cddForms: number;
  nfiuForms: number;
  claimsForms: number;
  pendingClaims: number;
  approvedClaims: number;
  recentSubmissions: RecentSubmission[];
  /** The last six Lagos months, oldest first, e.g. { month: 'Dec', submissions: 4 }. */
  monthlyData: Array<{ month: string; submissions: number }>;
}

export function summariseSubmissions(records: SubmissionRecord[], now = new Date()): SubmissionStats {
  const counts = { kyc: 0, cdd: 0, nfiu: 0, claim: 0 };
  let pendingClaims = 0;
  let approvedClaims = 0;

  const currentMonth = lagosMonthKey(now);
  const [year, month] = currentMonth.split('-').map(Number);
  const months = Array.from({ length: 6 }, (_, i) => {
    const d = new Date(Date.UTC(year, month - 6 + i, 1));
    return { key: d.toISOString().slice(0, 7), month: MONTH_NAMES[d.getUTCMonth()], submissions: 0 };
  });

  const dated: RecentSubmission[] = [];
  for (const { id, collection, data } of records) {
    const family = submissionFamily(collection);
    counts[family]++;
    if (family === 'claim') {
      const bucket = claimBucket(data);
      if (bucket === 'pending') pendingClaims++;
      if (bucket === 'approved') approvedClaims++;
    }
    const date = submittedDate(data);
    if (!date) continue;
    const slot = months.find(m => m.key === lagosMonthKey(date));
    if (slot) slot.submissions++;
    dated.push({
      id,
      collection,
      formType: data.formType || collection,
      timestamp: date,
      submittedBy: data.submittedBy || data.guestEmail || data.email || 'Unknown',
      status: data.status || null,
    });
  }

  return {
    totalSubmissions: counts.kyc + counts.cdd + counts.nfiu + counts.claim,
    kycForms: counts.kyc,
    cddForms: counts.cdd,
    nfiuForms: counts.nfiu,
    claimsForms: counts.claim,
    pendingClaims,
    approvedClaims,
    recentSubmissions: dated.sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime()).slice(0, 5),
    monthlyData: months.map(({ month: label, submissions }) => ({ month: label, submissions })),
  };
}
