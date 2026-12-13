import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';
import {
  CMS_SUBMISSION_AREAS,
  CMS_SUBMISSION_COLLECTIONS,
  canOpenCmsArea,
  cmsAreaByName,
  cmsAreaForCategory,
  isCmsSubmissionCollection,
} from '../cmsSubmissions';
import { STAFF_ACCESS } from '../staffAccess';
import { FORM_COLLECTIONS } from '../../services/userSubmissionsService';
import { isClaimCollection } from '../../lib/submissionFamilies';

const require = createRequire(import.meta.url);
const backend = require('../../../apps/backend/server-utils/cmsSubmissions.cjs');
const { staffCanAccessCollection } = require('../../../apps/backend/src/lib/formAccess.cjs');
const rules = readFileSync(resolve(__dirname, '../../../firestore.rules'), 'utf8');
const serverSrc = readFileSync(resolve(__dirname, '../../../apps/backend/server.js'), 'utf8');
const block = (collection: string) => new RegExp(`match /${collection}/\\{docId\\} \\{([^}]+)\\}`).exec(rules)?.[1] ?? '';

describe('answers to forms made in the Form CMS', () => {
  it('the browser and the server keep them in the same collections', () => {
    for (const { area, collection } of CMS_SUBMISSION_AREAS) expect(backend.CMS_COLLECTION_BY_AREA[area]).toBe(collection);
    expect([...CMS_SUBMISSION_COLLECTIONS].sort()).toEqual([...backend.CMS_SUBMISSION_COLLECTIONS].sort());
    for (const category of ['claims', 'kyc', 'cdd', 'nfiu', 'identity', 'other'] as const) {
      expect(cmsAreaForCategory(category)).toBe(backend.areaForCategory(category));
    }
  });

  it('the generic submission endpoints accept the collections', () => {
    for (const collection of CMS_SUBMISSION_COLLECTIONS) expect(serverSrc).toContain(`'${collection}'`);
  });

  it('Firestore lets only the server write them, and the owner and the right staff read them', () => {
    for (const collection of CMS_SUBMISSION_COLLECTIONS) {
      const rule = block(collection);
      expect(rule).toMatch(/allow create: if false;/);
      expect(rule).toMatch(/allow update: if false;/);
      expect(rule).toContain('(isAuthenticatedUser() && isOwner())');
    }
    expect(block('cms-claim-submissions')).toContain("isClaimStaffFor('cms-claim-submissions')");
    expect(block('cms-compliance-submissions')).toContain('isAdminOrCompliance()');
    expect(block('cms-other-submissions')).toMatch(/allow read: if isAdminOrSuperAdmin\(\) \|\|/);
  });

  it('each area opens for the same roles the API serves', () => {
    for (const area of CMS_SUBMISSION_AREAS) {
      for (const role of ['claims', 'compliance', 'admin', 'super admin', 'broker', 'default']) {
        const page = (STAFF_ACCESS[area.staffArea] as readonly string[]).includes(role);
        const api = staffCanAccessCollection({ role, email: 'unassigned.officer@example.com' }, area.collection);
        expect([area.area, role, page]).toEqual([area.area, role, api]);
      }
    }
  });

  it('claims officers limited to other claim types do not get the CMS claim list', () => {
    const claims = cmsAreaByName('claims')!;
    expect(canOpenCmsArea({ role: 'claims', email: 'x@example.com', assignedClaimCollections: ['motor-claims'] }, claims)).toBe(false);
    expect(canOpenCmsArea({ role: 'claims', email: 'x@example.com', assignedClaimCollections: ['cms-claim-submissions'] }, claims)).toBe(true);
    expect(canOpenCmsArea({ role: 'claims', email: 'x@example.com', assignedClaimCollections: null }, claims)).toBe(true);
    expect(canOpenCmsArea({ role: 'compliance' }, claims)).toBe(false);
    expect(canOpenCmsArea({ role: 'compliance' }, cmsAreaByName('compliance')!)).toBe(true);
    expect(canOpenCmsArea({ role: 'compliance' }, cmsAreaByName('other')!)).toBe(false);
    expect(canOpenCmsArea(null, claims)).toBe(false);
  });

  it('they show on the customer dashboard', () => {
    for (const collection of CMS_SUBMISSION_COLLECTIONS) expect(FORM_COLLECTIONS).toContain(collection);
    expect(isCmsSubmissionCollection('motor-claims')).toBe(false);
    expect(isCmsSubmissionCollection('cms-claim-submissions')).toBe(true);
    // They have a status word, not the claim steps, so the dashboard never shows them as claims.
    for (const collection of CMS_SUBMISSION_COLLECTIONS) expect(isClaimCollection(collection)).toBe(false);
  });
});
