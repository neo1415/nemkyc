import { normalizeRole } from '../utils/roleNormalization';
import { canAccessClaimCollection, isClaimCollection, resolveAssignedClaimCollections } from './claimAccessPolicy';

/**
 * Which staff role may open which submission collection: the browser copy of
 * apps/backend/src/lib/formAccess.cjs (`staffCanAccessCollection`), which the API and the Firestore
 * rules enforce. `collectionAccess.test.ts` keeps the two in step. Viewers use it to say "you do not
 * have access" instead of failing to load a record the server will refuse.
 *
 * - admin and super admin: every collection.
 * - compliance: KYC, CDD and NFIU collections, and Form CMS KYC/CDD answers.
 * - claims: claim collections within the officer's assignment, and Form CMS claim answers.
 */
export const COMPLIANCE_COLLECTIONS = [
  'Individual-kyc-form',
  'corporate-kyc-form',
  'individual-nfiu-form',
  'corporate-nfiu-form',
  'individual-kyc',
  'corporate-kyc',
  'agentsCDD',
  'brokers-kyc',
  'partnersCDD',
  // Older names some Agents and Partners CDD records still live under.
  'agents-kyc',
  'partners-kyc',
] as const;

export const isComplianceCollection = (collection: string): boolean => (COMPLIANCE_COLLECTIONS as readonly string[]).includes(collection);

export function canOpenCollection(
  user: { role?: string; email?: string; assignedClaimCollections?: string[] | null } | null | undefined,
  collection: string,
): boolean {
  const role = normalizeRole(user?.role);
  if (role === 'admin' || role === 'super admin') return true;
  if (role === 'compliance') return isComplianceCollection(collection) || collection === 'cms-compliance-submissions';
  if (role === 'claims') {
    if (collection === 'cms-claim-submissions') {
      const assigned = user?.assignedClaimCollections ?? resolveAssignedClaimCollections({ email: user?.email, role: user?.role, assignedClaimCollections: user?.assignedClaimCollections });
      return assigned === null || assigned.includes(collection);
    }
    if (!isClaimCollection(collection)) return false;
    return canAccessClaimCollection(user as Parameters<typeof canAccessClaimCollection>[0], collection);
  }
  return false;
}
