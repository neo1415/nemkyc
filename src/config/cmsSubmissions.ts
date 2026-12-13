import type { FormCategory } from '@/formEngine/types';
import { canOpen, type StaffArea } from './staffAccess';
import { resolveAssignedClaimCollections } from './claimAccessPolicy';

/**
 * Where answers to stand-alone Form CMS forms (made in the CMS, for example imported from a paper
 * form) are kept, by the form's area. Browser copy of apps/backend/server-utils/cmsSubmissions.cjs;
 * `cmsSubmissions.test.ts` keeps the two, and firestore.rules, in step.
 *
 * Each area is opened by the same roles as the matching staff area: claim forms by claims staff,
 * KYC/CDD/NFIU/identity forms by compliance, anything else by admins.
 */
export type CmsArea = 'claims' | 'compliance' | 'other';

export interface CmsSubmissionArea {
  area: CmsArea;
  collection: string;
  /** The staff area whose roles may open it (src/config/staffAccess.ts). */
  staffArea: StaffArea;
  /** Page title and sidebar label. */
  title: string;
}

export const CMS_SUBMISSION_AREAS: readonly CmsSubmissionArea[] = [
  { area: 'claims', collection: 'cms-claim-submissions', staffArea: 'claims', title: 'Claim forms made in the CMS' },
  { area: 'compliance', collection: 'cms-compliance-submissions', staffArea: 'kycCdd', title: 'KYC and CDD forms made in the CMS' },
  { area: 'other', collection: 'cms-other-submissions', staffArea: 'legacySubmissions', title: 'Other forms made in the CMS' },
];

export const CMS_SUBMISSION_COLLECTIONS = CMS_SUBMISSION_AREAS.map((a) => a.collection);

export const isCmsSubmissionCollection = (collection: string | undefined | null): boolean =>
  !!collection && CMS_SUBMISSION_COLLECTIONS.includes(collection);

export const cmsAreaByName = (area: string | undefined): CmsSubmissionArea | undefined =>
  CMS_SUBMISSION_AREAS.find((a) => a.area === area);

export const cmsAreaByCollection = (collection: string | undefined): CmsSubmissionArea | undefined =>
  CMS_SUBMISSION_AREAS.find((a) => a.collection === collection);

const COMPLIANCE: FormCategory[] = ['kyc', 'cdd', 'nfiu', 'identity'];

export function cmsAreaForCategory(category: FormCategory): CmsArea {
  if (category === 'claims') return 'claims';
  return COMPLIANCE.includes(category) ? 'compliance' : 'other';
}

/**
 * Whether a staff member may open a CMS area. Claims officers limited to some claim collections
 * see CMS claim forms only when `cms-claim-submissions` is among them, as the API decides
 * (apps/backend/src/lib/formAccess.cjs).
 */
export function canOpenCmsArea(
  user: { role?: string; email?: string; assignedClaimCollections?: string[] | null } | null | undefined,
  area: CmsSubmissionArea,
): boolean {
  if (!user || !canOpen(user.role, area.staffArea)) return false;
  if (area.area !== 'claims') return true;
  const assigned = user.assignedClaimCollections ?? resolveAssignedClaimCollections({ email: user.email, role: user.role, assignedClaimCollections: user.assignedClaimCollections });
  return assigned === null || assigned.includes(area.collection);
}

/** The staff list of a CMS area. */
export const cmsListPath = (area: CmsArea) => `/admin/cms-submissions/${area}`;

/** A Form CMS record as the API returns it (backend server-utils/cmsSubmissions.cjs). */
export interface CmsSubmissionRecord {
  id: string;
  formId: string;
  formTitle?: string;
  formType?: string;
  category?: string;
  cmsRevision: number;
  answers?: Record<string, unknown>;
  ticketId?: string;
  status?: string;
  submittedAt?: unknown;
  createdAt?: unknown;
  timestamp?: unknown;
  submittedBy?: string | null;
  email?: string | null;
  [key: string]: unknown;
}
