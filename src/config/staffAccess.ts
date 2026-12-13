import { hasAnyRole } from '../utils/roleNormalization';

/**
 * Which roles may open each staff area (audit L-13). Routes, the admin sidebar and page checks read
 * this table, so a role is never shown a page whose API or Firestore rule refuses it.
 * `staffAccess.test.ts` compares each entry with the backend guard that serves the area
 * (`apps/backend/src/middleware/roleSets.cjs`).
 */
export const STAFF_ACCESS = {
  /** Dashboard, profile and the form editor: every staff role. */
  staff: ['claims', 'compliance', 'admin', 'super admin'],
  /** Claim tables and the claims queue. */
  claims: ['claims', 'admin', 'super admin'],
  /** KYC, CDD and NFIU tables (Firestore rule `isAdminOrCompliance`). */
  kycCdd: ['compliance', 'admin', 'super admin'],
  /** Identity lists (API `requireBrokerOrAdmin`). */
  identity: ['broker', 'compliance', 'admin', 'super admin'],
  /** Identity remediation batches (API `requireAdmin`). */
  remediation: ['admin', 'super admin'],
  /** Support tickets (API `requireSupportStaff`). */
  support: ['admin', 'super admin'],
  /** Older submissions in `formSubmissions` (Firestore rule `isAdminOrSuperAdmin`). */
  legacySubmissions: ['admin', 'super admin'],
  /** Events log: who signed in, from where, and what they changed (API `requireAdmin`). */
  events: ['admin', 'super admin'],
  /** Users and staff (API `requireAdmin`): admins add and look after claims and compliance staff;
   *  role changes, deletion and everyone else stay with the super admin. */
  users: ['admin', 'super admin'],
  /** Deleting user accounts, one or many (API `requireSuperAdmin`). */
  deleteUsers: ['super admin'],
  /** Deleting submissions, one or many (API `requireAdmin`, Firestore `isAdminOrSuperAdmin`). */
  deleteRecords: ['admin', 'super admin'],
  /** Publishing and importing forms in the Form CMS (API `requireRole('admin', 'super admin')`). */
  formCmsPublish: ['admin', 'super admin'],
  /** Staff settings: your details, password and emails (API `requireClaims`). */
  settings: ['claims', 'compliance', 'admin', 'super admin'],
  /** The read-only system card on the settings page (API `requireSuperAdmin`). */
  systemSettings: ['super admin'],
} as const satisfies Record<string, readonly string[]>;

export type StaffArea = keyof typeof STAFF_ACCESS;

/** The roles for an area, as the mutable array `RoleProtectedRoute` takes. */
export const rolesFor = (area: StaffArea): string[] => [...STAFF_ACCESS[area]];

export const canOpen = (role: string | undefined, area: StaffArea): boolean =>
  hasAnyRole(role, rolesFor(area));
