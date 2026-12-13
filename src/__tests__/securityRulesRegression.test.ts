import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const firestoreRules = readFileSync(resolve(process.cwd(), 'firestore.rules'), 'utf8');
const storageRules = readFileSync(resolve(process.cwd(), 'storage.rules'), 'utf8');
const backendPolicy = createRequire(import.meta.url)('../../apps/backend/server-utils/customerFormPolicy.cjs');

/** The `match /<name>/...` blocks between two markers, as [name, body] pairs. */
function blocks(rules: string, from: string, to: string): Array<[string, string]> {
  const section = rules.slice(rules.indexOf(from), rules.indexOf(to));
  return section.split(/\n\s*match \//).slice(1).map((block) => [block.slice(0, block.indexOf('/')), block]);
}

/** Email -> claim collections, as the rules' claimUnitOfEmail() and claimUnitCollections() define it. */
function unitMap(rules: string): Record<string, string[]> {
  const emailBody = rules.slice(rules.indexOf('function claimUnitOfEmail()'));
  const literal = emailBody.slice(emailBody.indexOf('{', emailBody.indexOf('return')), emailBody.indexOf('};') + 1);
  const unitOfEmail: Record<string, string> = JSON.parse(literal.replace(/'/g, '"'));
  const unitsBody = rules.slice(rules.indexOf('function claimUnitCollections(unit)'), rules.indexOf('function claimsOfficerMayAccess'));
  const units: Record<string, string[]> = {};
  for (const [, unit, list] of unitsBody.matchAll(/unit == '([a-z-]+)' \? \[([^\]]*)\]/g)) {
    units[unit] = list.split(',').map((item) => item.trim().replace(/'/g, ''));
  }
  return Object.fromEntries(Object.entries(unitOfEmail).map(([email, unit]) => [email, units[unit]]));
}

describe('deployed Firebase security rules', () => {
  it('does not let ordinary users list every KYC or CDD submission', () => {
    expect(firestoreRules).not.toContain(
      'allow read: if isAdminOrCompliance() || isClaims() || isDefault();',
    );
    expect(firestoreRules).toContain(
      'isAdminOrCompliance() || (isAuthenticatedUser() && isOwner())',
    );
  });

  it('keeps the claims role out of KYC, CDD and NFIU submissions (audit S-06)', () => {
    const kyc = blocks(firestoreRules, '// ========== KYC & CDD Collections', '// ========== Claims Collections');
    expect(kyc.length).toBeGreaterThanOrEqual(16);
    for (const [name, body] of kyc) {
      expect(body, name).toContain('allow read: if isAdminOrCompliance() || (isAuthenticatedUser() && isOwner());');
      expect(body, name).not.toMatch(/isClaims/);
    }
    const files = blocks(storageRules, '// ========== KYC Forms', '// ========== Claims Forms');
    expect(files.length).toBeGreaterThanOrEqual(16);
    for (const [name, body] of files) expect(body, name).toContain('allow read: if isAdminOrCompliance();');
  });

  it('KYC, CDD and NFIU decisions are written only by the backend, with their reason', () => {
    const compliance = blocks(firestoreRules, '// ========== KYC & CDD Collections', '// ========== Claims Collections');
    expect(compliance.length).toBeGreaterThanOrEqual(17);
    for (const [name, body] of compliance) {
      expect(body, name).toContain("allow update: if isAdminOrCompliance() && keepsServerFields(['status', 'decision', 'decisionHistory', 'infoRequest']);");
    }
  });

  it('scopes every claim collection to admins and the officers assigned to it (audit S-06)', () => {
    // Answers to forms made in the Form CMS follow, with server-only writes (no staff update).
    const claims = blocks(firestoreRules, '// ========== Claims Collections', '// ========== Forms made in the Form CMS');
    expect(claims.length).toBeGreaterThanOrEqual(31);
    for (const [name, body] of claims) {
      expect(body, name).toContain(`allow read: if isClaimStaffFor('${name}') || (isAuthenticatedUser() && isOwner());`);
      // The lifecycle block, decisions and photos/videos are written only by the backend.
      expect(body, name).toContain(`allow update: if isClaimStaffFor('${name}') && keepsServerFields(['claim', 'decision', 'decisionHistory', 'evidenceFiles', 'infoRequest']);`);
      expect(body, name).toContain('allow delete: if isAdminOrSuperAdmin();');
    }
    const files = blocks(storageRules, '// ========== Claims Forms', '// ========== Admin Uploads');
    expect(files.length).toBe(20);
    for (const [name, body] of files) expect(body, name).toContain(`allow read: if isClaimStaffFor('${name}');`);
    expect(firestoreRules).not.toContain('isClaimsOrAdminOrCompliance');
    expect(storageRules).not.toContain('isClaimsOrAdminOrCompliance');
  });

  it('routes claim units in the rules exactly as the backend does', () => {
    for (const rules of [firestoreRules, storageRules]) {
      const map = unitMap(rules);
      const emails = new Set<string>(backendPolicy.CLAIM_FORM_CONFIGS.flatMap(
        (c: { unitRecipientEmail: string; unitAdminEmail: string }) => [c.unitRecipientEmail, c.unitAdminEmail].map((e) => e.toLowerCase()),
      ));
      expect(Object.keys(map).sort()).toEqual([...emails].sort());
      for (const email of emails) {
        expect([...map[email]].sort(), email).toEqual([...backendPolicy.getAssignedClaimCollectionsForEmail(email)].sort());
      }
      expect(rules).toContain('profile.get(\'claimAccessAll\', false) == true');
      expect(rules).toContain('|| claimCollection in assigned');
      expect(rules).toContain('return claimCollection in byEmail || (assigned.size() == 0 && byEmail.size() == 0);');
    }
  });

  it('gives a disabled profile no role (audit S-05)', () => {
    expect(firestoreRules).toContain("let role = profile.get('disabled', false) == true ? 'disabled'");
    expect(firestoreRules).toContain(": profile.get('role', 'default');");
    expect(storageRules).toContain(": profile.get('disabled', false) == true ? 'disabled'");
    expect(firestoreRules).not.toMatch(/data\.role in \['super admin'/);
  });

  it('gives staff still on a temporary password no role until they choose their own', () => {
    expect(firestoreRules).toContain(": profile.get('mustChangePassword', false) == true ? 'password-change'");
    expect(storageRules).toContain(": profile.get('mustChangePassword', false) == true ? 'password-change'");
    // Only the server sets or clears the flag.
    const userroles = firestoreRules.slice(firestoreRules.indexOf('match /userroles/{userId}'));
    expect(userroles.slice(0, userroles.indexOf('allow delete'))).toContain("'mustChangePassword'");
    // The invite record (password hash, expiry) has no rule, so the browser can never read it.
    expect(firestoreRules).not.toContain('match /staffInvites');
  });

  it('lets only the backend write audit logs (audit S-11)', () => {
    for (const name of ['audit-logs', 'cacDocumentAuditLogs', 'cac-document-audit-logs', 'identity-logs', 'identity-activity-logs', 'remediation-audit-logs']) {
      const body = firestoreRules.slice(firestoreRules.indexOf(`match /${name}/{docId}`));
      const block = body.slice(0, body.indexOf('\n    }'));
      expect(block, name).toContain('allow create: if false;');
      expect(block, name).toContain('allow update: if false;');
      expect(block, name).toContain('allow delete: if false;');
    }
  });

  it('has no catch-all rule that opens backend-only collections to admins (audit S-12)', () => {
    expect(firestoreRules).not.toMatch(/match \/\{document=\*\*\}/);
    for (const name of ['eventLogs', 'loginMetadata', 'verified-identities', 'api-usage', 'api-usage-logs']) {
      expect(firestoreRules, name).not.toContain(`match /${name}/`);
    }
    // Collections the admin UI reads that the catch-all used to cover:
    expect(firestoreRules).toMatch(/match \/formSubmissions\/\{docId\} \{\s*allow read: if isAdminOrSuperAdmin\(\);\s*allow write: if false;/);
    expect(firestoreRules).toMatch(/match \/cac-document-version-history\/\{docId\} \{\s*allow read: if isAdminOrSuperAdmin\(\);\s*allow write: if false;/);
  });

  it('leaves submission writes to the backend and status changes to staff', () => {
    const submissionRules = firestoreRules.slice(
      firestoreRules.indexOf('// ========== KYC & CDD Collections =========='),
      firestoreRules.indexOf('match /identity-lists/'),
    );
    const blocks = submissionRules.split(/\n\s*match \//).slice(1);
    expect(blocks.length).toBeGreaterThan(40);
    for (const block of blocks) {
      const name = block.slice(0, block.indexOf('/'));
      // A customer could otherwise forge a claim for someone else, or set their own status/offer.
      expect(block, name).toMatch(/allow create: if false;/);
      expect(block.match(/allow update:[^;]*;/)?.[0] ?? '', name).not.toContain('isOwner');
    }
  });

  it('prevents users from promoting their own userroles document or widening claim scope (or changing their department)', () => {
    expect(firestoreRules).toContain(
      "affectedKeys().hasAny(['role', 'email', 'uid', 'createdBy', 'createdAt', 'claimAccessAll', 'assignedClaimCollections', 'disabled', 'mustChangePassword', 'department', 'lastActivity', 'roleRequest', 'brokerRequest'])",
    );
  });

  it('keeps CAC document bytes off-limits to plain customers', () => {
    const cacBlock = storageRules.slice(storageRules.indexOf('match /cac-documents/'));
    expect(cacBlock).toMatch(/allow read: if brokerOwnsEntry\(\) \|\| isAdminOrCompliance\(\);/);
  });

  it('limits a broker to CAC documents of entries in their own lists (audit S-03)', () => {
    const cacBlock = storageRules.slice(storageRules.indexOf('match /cac-documents/'));
    expect(cacBlock).toMatch(/identity-lists\/\$\(\s*firestore\.get\(\/databases\/\(default\)\/documents\/identity-entries\/\$\(identityId\)\)\.data\.listId\s*\)\)\.data\.createdBy == request\.auth\.uid/);
    expect(cacBlock).not.toMatch(/allow (read|create|update): if \(?isBroker\(\)/);
    expect(cacBlock).not.toMatch(/allow (read|delete): if request\.auth != null;/);
  });

  it('refuses direct browser uploads into form folders (the server stores them)', () => {
    const formFolders = [...storageRules.matchAll(/match \/([^/{]+)\/\{folder\}\/\{fileName\} \{([^}]*)\}/g)];
    expect(formFolders.length).toBeGreaterThan(30);
    for (const [, folder, body] of formFolders) {
      expect(body, folder).toMatch(/allow create: if false;/);
    }
    expect(storageRules).not.toMatch(/isValidFileType/);
  });

  it('only leaves the explicit public assets folder anonymously readable', () => {
    const anonymousReads = storageRules.match(/allow read: if true;/g) ?? [];
    expect(anonymousReads).toHaveLength(1);
    expect(storageRules).toMatch(
      /match \/public\/\{fileName\}[\s\S]*?allow read: if true;/,
    );
  });
});

describe('hosting security headers (firebase.json)', () => {
  const hosting = JSON.parse(readFileSync(resolve(process.cwd(), 'firebase.json'), 'utf8')).hosting;
  const headers: Record<string, string> = Object.fromEntries(
    hosting.headers
      .find((h: { source: string }) => h.source === '**')
      .headers.map((h: { key: string; value: string }) => [h.key, h.value]),
  );

  it('no other site can frame the app (clickjacking), and HSTS/nosniff stay on', () => {
    expect(headers['Content-Security-Policy']).toContain("frame-ancestors 'self'");
    expect(headers['X-Frame-Options']).toBe('SAMEORIGIN');
    expect(headers['Strict-Transport-Security']).toMatch(/max-age=\d+/);
    expect(headers['X-Content-Type-Options']).toBe('nosniff');
  });
});

describe('userroles: role requests are server-written only (audit S-01)', () => {
  const block = firestoreRules.slice(firestoreRules.indexOf('match /userroles/{userId}'), firestoreRules.indexOf('// ========== KYC & CDD'));
  const create = block.slice(block.indexOf('allow create'), block.indexOf('allow read'));
  const update = block.slice(block.indexOf('allow update'), block.indexOf('allow delete'));

  it.each(['roleRequest', 'brokerRequest'])('a user cannot write %s on their own profile', (field) => {
    expect(create).toContain(`'${field}'`);
    expect(update).toContain(`'${field}'`);
  });
});
