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

const CLAIM_COLLECTIONS = new Set(getAllClaimCollections());

function staffCanAccessCollection(user, collection) {
  const role = user?.role;
  if (role === 'admin' || role === 'super admin') return true;
  if (role === 'compliance') return COMPLIANCE_COLLECTIONS.has(collection);
  if (role === 'claims') {
    if (!CLAIM_COLLECTIONS.has(collection)) return false;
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

module.exports = { staffCanAccessCollection, COMPLIANCE_COLLECTIONS, CLAIM_COLLECTIONS };
