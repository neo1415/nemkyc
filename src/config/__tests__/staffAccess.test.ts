import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';
import { STAFF_ACCESS, canOpen } from '../staffAccess';

// Audit L-13: a role must never be shown a page whose API or Firestore rule refuses it.
const require = createRequire(import.meta.url);
const { ROLE_SETS } = require('../../../apps/backend/src/middleware/roleSets.cjs');
const sorted = (roles: readonly string[]) => [...roles].sort();
const rules = readFileSync(resolve(__dirname, '../../../firestore.rules'), 'utf8');
const ruleFor = (collection: string) => {
  const match = new RegExp(`match /${collection}/\\{docId\\} \\{\\s*allow read: if ([^;]+);`).exec(rules);
  return match?.[1] ?? '';
};

describe('staff access table matches the backend', () => {
  it.each([
    ['staff', 'claims'],          // form editor (formCms STAFF)
    ['events', 'admin'],
    ['identity', 'brokerOrAdmin'],
    ['remediation', 'admin'],
    ['support', 'admin'],
    ['users', 'superAdmin'],
    ['settings', 'claims'],        // /api/staff/settings
    ['deleteRecords', 'admin'],    // DELETE /api/forms/:collection/:id and bulk-delete
    ['formCmsPublish', 'admin'],   // /api/form-cms/:formId/publish and /api/form-cms/import
    ['systemSettings', 'superAdmin'], // /api/staff/settings/system
  ] as const)('%s uses the same roles as the %s API guard', (area, guard) => {
    expect(sorted(STAFF_ACCESS[area])).toEqual(sorted(ROLE_SETS[guard]));
  });

  it('KYC, CDD and NFIU pages admit exactly the roles the Firestore rules let read them', () => {
    expect(sorted(STAFF_ACCESS.kycCdd)).toEqual(sorted(ROLE_SETS.compliance));
    for (const collection of ['individual-nfiu-form', 'corporate-nfiu-form']) {
      expect(ruleFor(collection)).toContain('isAdminOrCompliance()');
    }
  });

  it('older submissions are read only by the roles the formSubmissions rule allows', () => {
    expect(sorted(STAFF_ACCESS.legacySubmissions)).toEqual(sorted(ROLE_SETS.admin));
    expect(ruleFor('formSubmissions')).toBe('isAdminOrSuperAdmin()');
  });

  it('compliance is not sent to remediation pages the API refuses', () => {
    expect(canOpen('compliance', 'remediation')).toBe(false);
    expect(canOpen('Admin', 'remediation')).toBe(true);
  });

  it('claims staff are not sent to NFIU pages the rules refuse', () => {
    expect(canOpen('claims', 'kycCdd')).toBe(false);
    expect(canOpen('compliance', 'kycCdd')).toBe(true);
  });

  it('every admin route names the roles it admits (U-09)', () => {
    const app = readFileSync(resolve(__dirname, '../../App.tsx'), 'utf8');
    const bare = [...app.matchAll(/<Route path="(admin[^"]*)" element=\{\s*<ProtectedRoute>/g)].map((m) => m[1]);
    expect(bare).toEqual([]);
  });
});
