'use strict';

/**
 * Which staff role may see or change which submission collection (audit S-06).
 *
 * - admin and super admin: every collection.
 * - compliance: KYC, CDD and NFIU collections only.
 * - claims: claim collections only, and only the ones the officer is assigned to. Assignment is the
 *   existing policy in server-utils/customerFormPolicy.cjs (claimAccessAll, assignedClaimCollections
 *   on userroles, plus the claim-unit email routing); firestore.rules and storage.rules mirror it.
 * - everyone else: none (customers reach their own submissions through the ownership checks).
 *
 * `user` is req.user: `role` already normalized by requireAuth, plus the userroles profile fields.
 */
const { getAllClaimCollections, resolveAssignedClaimCollections } = require('../../server-utils/customerFormPolicy.cjs');
const { isUnclaimedGuestSubmission } = require('./guestSubmissions.cjs');
const { CMS_COLLECTION_BY_AREA } = require('../../server-utils/cmsSubmissions.cjs');

const COMPLIANCE_COLLECTIONS = new Set([
  'Individual-kyc-form',
  'corporate-kyc-form',
  'individual-nfiu-form',
  'corporate-nfiu-form',
  'individual-kyc',
  'corporate-kyc',
  'agentsCDD',
  'brokers-kyc',
  'partnersCDD',
]);

/**
 * Older names some Agents and Partners CDD submissions still live under. Compliance may review
 * them (firestore.rules allows it) but they are not counted on the dashboard, so they are kept
 * apart from COMPLIANCE_COLLECTIONS.
 */
const LEGACY_COMPLIANCE_COLLECTIONS = new Set(['agents-kyc', 'partners-kyc']);

/** Whether a collection holds KYC, CDD or NFIU forms (current or older name). */
function isComplianceCollection(collection) {
  return COMPLIANCE_COLLECTIONS.has(collection) || LEGACY_COMPLIANCE_COLLECTIONS.has(collection);
}

const CLAIM_COLLECTIONS = new Set(getAllClaimCollections());

/**
 * Answers to forms made in the Form CMS (server-utils/cmsSubmissions.cjs): claim-area forms go to
 * claims officers like any claim collection (within their assignment), KYC/CDD/NFIU-area forms to
 * compliance, the rest to admins only.
 */
function staffCanAccessCollection(user, collection) {
  const role = user?.role;
  if (role === 'admin' || role === 'super admin') return true;
  if (role === 'compliance') return isComplianceCollection(collection) || collection === CMS_COLLECTION_BY_AREA.compliance;
  if (role === 'claims') {
    if (!CLAIM_COLLECTIONS.has(collection) && collection !== CMS_COLLECTION_BY_AREA.claims) return false;
    const assigned = resolveAssignedClaimCollections({
      email: user.email,
      role,
      assignedClaimCollections: user.assignedClaimCollections,
      claimAccessAll: user.claimAccessAll,
    });
    return assigned === null || assigned.includes(collection);
  }
  return false;
}

/**
 * Whether a signed-in customer owns a submission (audit S-13). Only fields the server sets count:
 * the uid fields, and `submittedBy`, which the server sets to the account's (or proven guest's)
 * email. Emails typed into the form (`email`, `emailAddress`, `userEmail`) grant nothing: a broker
 * who types a client's address must not hand the client their file, nor the other way round. A
 * guest's submission has no owner until the guest proves the email (guestSubmissions.cjs).
 */
function customerOwnsSubmission(user, data) {
  if (!user || !data || isUnclaimedGuestSubmission(data)) return false;
  const uids = [data.submittedByUid, data.userUid, data.userId, data.uid].filter(Boolean);
  if (user.uid && uids.includes(user.uid)) return true;
  const email = String(user.email || '').trim().toLowerCase();
  return Boolean(email) && String(data.submittedBy || '').trim().toLowerCase() === email;
}

module.exports = { staffCanAccessCollection, customerOwnsSubmission, isComplianceCollection, COMPLIANCE_COLLECTIONS, CLAIM_COLLECTIONS };
