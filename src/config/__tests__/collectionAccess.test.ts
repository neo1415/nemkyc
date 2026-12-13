import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { canOpenCollection, COMPLIANCE_COLLECTIONS } from '../collectionAccess';

// The browser rule must match the API's (apps/backend/src/lib/formAccess.cjs), or a viewer would
// promise a record the server refuses, or hide one it would serve.
const require = createRequire(import.meta.url);
const { staffCanAccessCollection } = require('../../../apps/backend/src/lib/formAccess.cjs');

const COLLECTIONS = [
  ...COMPLIANCE_COLLECTIONS,
  'motor-claims',
  'burglary-claims',
  'smart-motorist-protection-claims',
  'livestock-claims',
  'formSubmissions',
  'cms-claim-submissions',
  'cms-compliance-submissions',
  'cms-other-submissions',
];

const USERS = [
  { role: 'super admin' },
  { role: 'admin' },
  { role: 'compliance' },
  { role: 'claims', email: 'officer@example.com' },
  { role: 'claims', email: 'officer@example.com', assignedClaimCollections: ['motor-claims'] },
  { role: 'claims', email: 'officer@example.com', assignedClaimCollections: ['motor-claims', 'cms-claim-submissions'] },
  { role: 'broker' },
  { role: 'default' },
];

describe('which staff role opens which submission collection', () => {
  it.each(USERS)('$role ($assignedClaimCollections) matches the API for every collection', (user) => {
    for (const collection of COLLECTIONS) {
      expect(canOpenCollection(user, collection), `${user.role} ${collection}`).toBe(staffCanAccessCollection(user, collection));
    }
  });

  it('claims staff never open KYC, CDD or NFIU; compliance never opens claims', () => {
    expect(canOpenCollection({ role: 'claims' }, 'Individual-kyc-form')).toBe(false);
    expect(canOpenCollection({ role: 'claims' }, 'corporate-nfiu-form')).toBe(false);
    expect(canOpenCollection({ role: 'compliance' }, 'motor-claims')).toBe(false);
    expect(canOpenCollection({ role: 'compliance' }, 'cms-claim-submissions')).toBe(false);
  });
});
