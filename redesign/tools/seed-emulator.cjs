#!/usr/bin/env node
/* eslint-disable no-console */
'use strict';

/**
 * Seeds the Firebase Local Emulator Suite with FAKE data so every signed-in screen of NEM Forms
 * can be rendered and screenshotted without the live Firebase project.
 *
 * Safety: refuses to run unless the Firestore and Auth emulator hosts are set and the project id
 * starts with "demo-" (demo projects can never reach real Firebase resources).
 *
 * Usage (see redesign/tools/EMULATOR.md):
 *   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 \
 *   FIREBASE_STORAGE_EMULATOR_HOST=127.0.0.1:9199 GCLOUD_PROJECT=demo-nemforms \
 *   BACKEND_URL=http://localhost:3002 node redesign/tools/seed-emulator.cjs
 *
 * The backend must be running against the same emulators: identity lists and remediation batches
 * are created through its real API (so entries are encrypted and logged exactly as in production),
 * then their statuses and dates are spread out directly in Firestore.
 *
 * Writes redesign/tools/.seed-output.json with the ids the capture script needs.
 */

const path = require('node:path');
const fs = require('node:fs');
const { REMEDIATION_BATCH, refreshCounts } = require('../../apps/backend/server-utils/identityListCounts.cjs');
const crypto = require('node:crypto');

const PROJECT_ID = process.env.GCLOUD_PROJECT || process.env.PROJECT_ID || 'demo-nemforms';
const FS_HOST = process.env.FIRESTORE_EMULATOR_HOST;
const AUTH_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST;
const STORAGE_HOST = process.env.FIREBASE_STORAGE_EMULATOR_HOST;
const BACKEND_URL = process.env.BACKEND_URL || 'http://localhost:3002';
const PASSWORD = process.env.SEED_PASSWORD || 'Emulator-Only-Pass-1!';

if (!PROJECT_ID.startsWith('demo-') || !FS_HOST || !AUTH_HOST) {
  console.error('Refusing to seed: set FIRESTORE_EMULATOR_HOST, FIREBASE_AUTH_EMULATOR_HOST and a demo-* GCLOUD_PROJECT.');
  process.exit(1);
}
process.env.GCLOUD_PROJECT = PROJECT_ID;

const repoRoot = path.resolve(__dirname, '..', '..');
const { initializeApp } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
const { getFirestore, Timestamp, FieldValue } = require('firebase-admin/firestore');
const { getStorage } = require('firebase-admin/storage');
const claimLifecycle = require(path.join(repoRoot, 'apps/backend/src/lib/claimLifecycle.cjs'));
const { schemaForCollection, answersFor } = require('./seedFormValues.cjs');

const BUCKET = `${PROJECT_ID}.appspot.com`;
initializeApp({ projectId: PROJECT_ID, storageBucket: BUCKET });
const auth = getAuth();
const db = getFirestore();

// ---------- deterministic fake data ----------
let seed = 20261202;
const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const pick = (arr) => arr[Math.floor(rand() * arr.length)];
const int = (min, max) => Math.floor(min + rand() * (max - min + 1));
const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.now();
const daysAgo = (d, h = int(8, 17)) => { const t = new Date(NOW - d * DAY); t.setHours(h, int(0, 59), int(0, 59), int(1, 999)); return t; }; // non-zero ms: real serverTimestamps almost never have nanoseconds === 0

const FIRST = ['Adaeze', 'Chinedu', 'Oluwaseun', 'Fatima', 'Emeka', 'Ngozi', 'Tunde', 'Aisha', 'Ifeoma', 'Babatunde', 'Zainab', 'Obinna', 'Yetunde', 'Musa', 'Chiamaka', 'Kelechi', 'Funmilayo', 'Ibrahim', 'Amaka', 'Segun'];
const LAST = ['Okafor', 'Eze', 'Adeyemi', 'Bello', 'Nwosu', 'Okonkwo', 'Bakare', 'Abubakar', 'Chukwu', 'Adeleke', 'Usman', 'Obi', 'Ogunleye', 'Danjuma', 'Nnamdi', 'Afolabi', 'Lawal', 'Okeke', 'Balogun', 'Ojo'];
const CITIES = [['Ikeja', 'Lagos'], ['Wuse II', 'FCT Abuja'], ['GRA', 'Port Harcourt, Rivers'], ['Bodija', 'Ibadan, Oyo'], ['Independence Layout', 'Enugu'], ['Nassarawa', 'Kano'], ['Lekki Phase 1', 'Lagos'], ['Garki', 'FCT Abuja']];
const STREETS = ['Test Close', 'Sample Avenue', 'Demo Crescent', 'Placeholder Street', 'Fixture Road'];
const COMPANIES = ['Okafor Logistics Ltd (TEST)', 'Adeyemi Foods Plc (TEST)', 'Bello Agro Ventures (TEST)', 'Nwosu Engineering Ltd (TEST)', 'Eze & Sons Trading (TEST)', 'Lagoon Fixtures Ltd (TEST)', 'Sahel Demo Farms (TEST)', 'Delta Sample Haulage (TEST)'];
const MAKES = ['Toyota Corolla', 'Honda Accord', 'Lexus RX 350', 'Toyota Camry', 'Hyundai Elantra', 'Kia Rio', 'Ford Ranger'];

let ninCounter = 1;
const fakeNin = () => String(ninCounter++).padStart(11, '0'); // 00000000001, 00000000002, ...
let bvnCounter = 1;
const fakeBvn = () => '0000' + String(bvnCounter++).padStart(7, '0');
let rcCounter = 1;
const fakeRc = () => 'RC' + String(rcCounter++).padStart(7, '0');
const fakePhone = () => '+234 800 000 ' + String(int(0, 9999)).padStart(4, '0');
const fakePolicy = (prefix = 'P') => `${prefix}/TEST/${int(2025, 2026)}/${String(int(1, 99999)).padStart(5, '0')}`;
const fakeAddress = () => { const [a, c] = pick(CITIES); return `${int(1, 120)} ${pick(STREETS)}, ${a}, ${c} (TEST)`; };
const person = () => { const f = pick(FIRST); const l = pick(LAST); return { first: f, last: l, full: `${f} ${l} (TEST)`, email: `${f}.${l}.${int(10, 99)}@example.com`.toLowerCase() }; };
const iso = (d) => d.toISOString().slice(0, 10);

// ---------- users ----------
const USERS = [
  { key: 'customer', email: 'adaeze.okafor@example.com', name: 'Adaeze Okafor (TEST)', role: 'default' },
  { key: 'customer-empty', email: 'new.customer@example.com', name: 'Kelechi Obi (TEST)', role: 'default' },
  { key: 'broker', email: 'tunde.bakare.broker@example.com', name: 'Tunde Bakare (TEST)', role: 'broker' },
  { key: 'claims', email: 'ngozi.adeyemi.claims@example.com', name: 'Ngozi Adeyemi (TEST)', role: 'claims', claimAccessAll: true },
  { key: 'claims-motor', email: 'emeka.nwosu.motor@example.com', name: 'Emeka Nwosu (TEST)', role: 'claims', assignedClaimCollections: ['motor-claims', 'smart-motorist-protection-claims'] },
  { key: 'compliance', email: 'fatima.bello.compliance@example.com', name: 'Fatima Bello (TEST)', role: 'compliance' },
  { key: 'admin', email: 'ifeoma.chukwu.admin@example.com', name: 'Ifeoma Chukwu (TEST)', role: 'admin' },
  { key: 'super-admin', email: 'olumide.adeleke.super@example.com', name: 'Olumide Adeleke (TEST)', role: 'super admin' },
];

async function clearEmulators() {
  const fsRes = await fetch(`http://${FS_HOST}/emulator/v1/projects/${PROJECT_ID}/databases/(default)/documents`, { method: 'DELETE' });
  const authRes = await fetch(`http://${AUTH_HOST}/emulator/v1/projects/${PROJECT_ID}/accounts`, { method: 'DELETE' });
  console.log('cleared firestore', fsRes.status, 'auth', authRes.status);
}

async function seedUsers() {
  const out = {};
  for (const u of USERS) {
    const rec = await auth.createUser({ email: u.email, password: PASSWORD, displayName: u.name, emailVerified: true });
    const created = daysAgo(int(120, 200));
    await db.collection('userroles').doc(rec.uid).set({
      name: u.name,
      email: u.email,
      role: u.role,
      notificationPreference: 'email',
      phone: fakePhone(),
      dateCreated: Timestamp.fromDate(created),
      dateModified: Timestamp.fromDate(daysAgo(int(1, 30))),
      lastActivity: NOW,
      disabled: false,
      ...(u.claimAccessAll !== undefined ? { claimAccessAll: u.claimAccessAll } : {}),
      ...(u.assignedClaimCollections ? { assignedClaimCollections: u.assignedClaimCollections, claimAccessAll: false } : {}),
    });
    await db.collection('users').doc(rec.uid).set({
      uid: rec.uid,
      email: u.email,
      name: u.name,
      displayName: u.name,
      role: u.role,
      mustChangePassword: false,
      createdAt: Timestamp.fromDate(created),
      updatedAt: Timestamp.fromDate(daysAgo(int(1, 30))),
      // Skip the first-login product tours so screenshots show the screens themselves.
      onboardingTourCompleted: true,
      brokerTourCompleted: true,
    });
    out[u.key] = { uid: rec.uid, email: u.email, name: u.name, role: u.role };
  }
  // A few more staff/customers so the Users table has rows (cannot sign in: no password).
  for (let i = 0; i < 8; i++) {
    const p = person();
    const role = pick(['default', 'default', 'default', 'broker', 'claims', 'compliance']);
    const rec = await auth.createUser({ email: p.email, displayName: p.full, disabled: i === 5 });
    await db.collection('userroles').doc(rec.uid).set({
      name: p.full, email: p.email, role, phone: fakePhone(),
      dateCreated: Timestamp.fromDate(daysAgo(int(10, 180))), dateModified: Timestamp.fromDate(daysAgo(int(1, 10))),
      disabled: i === 5,
    });
    await db.collection('users').doc(rec.uid).set({ uid: rec.uid, email: p.email, name: p.full, role, mustChangePassword: i === 2, createdAt: Timestamp.fromDate(daysAgo(int(10, 180))) });
  }
  return out;
}

// ---------- storage placeholder documents ----------
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 144]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj 4 0 obj<</Length 55>>stream\nBT /F1 18 Tf 20 70 Td (FAKE TEST DOCUMENT - NEM Forms) Tj ET\nendstream endobj 5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');
async function uploadPlaceholder(objectPath) {
  if (!STORAGE_HOST) return null;
  try {
    await getStorage().bucket().file(objectPath).save(PDF, { contentType: 'application/pdf', resumable: false });
  } catch (e) {
    console.warn('storage upload failed', objectPath, e.message);
    return null;
  }
  return `https://firebasestorage.googleapis.com/v0/b/${BUCKET}/o/${encodeURIComponent(objectPath)}?alt=media`;
}

// ---------- submissions ----------
// Only used for a collection with no form schema in src/formEngine/seed (none today).
const MAPPING_FOR = {
  'individual-kyc': 'individual-cdd',
  'corporate-kyc': 'corporate-cdd',
  agentsCDD: 'agents-kyc',
  partnersCDD: 'partners-kyc',
};
const FORM_TYPE_LABEL = {
  'Individual-kyc-form': 'Individual KYC', 'corporate-kyc-form': 'Corporate KYC',
  'individual-nfiu-form': 'Individual NFIU', 'corporate-nfiu-form': 'Corporate NFIU',
  'individual-kyc': 'Individual CDD', 'corporate-kyc': 'Corporate CDD', 'brokers-kyc': 'Brokers CDD',
  agentsCDD: 'Agents CDD', partnersCDD: 'Partners CDD',
};
const SEED_HELPERS = { pick, int, person, fakeAddress, fakePhone, fakeNin, fakeBvn, fakeRc, iso, DAY, FIRST, LAST, MAKES };
const titleFromCollection = (c) => c.replace(/-claims$/, '').split('-').map((w) => w[0].toUpperCase() + w.slice(1)).join(' ') + ' Claim';

function fakeValue(field, ctx) {
  const k = field.key.toLowerCase();
  const t = field.type;
  if (field.options && field.options.length) return pick(field.options).value;
  if (t === 'boolean') return true;
  if (t === 'date') {
    if (/birth|dob/.test(k)) return `${int(1965, 2000)}-${String(int(1, 12)).padStart(2, '0')}-${String(int(1, 28)).padStart(2, '0')}`;
    if (/to$|expir|end/.test(k)) return iso(new Date(ctx.date.getTime() + int(90, 300) * DAY));
    if (/from$|start|issue|incorporat|registration/.test(k)) return iso(new Date(ctx.date.getTime() - int(30, 700) * DAY));
    return iso(new Date(ctx.date.getTime() - int(1, 20) * DAY));
  }
  if (t === 'time') return `${String(int(6, 22)).padStart(2, '0')}:${pick(['00', '15', '30', '45'])}`;
  if (t === 'email' || /email/.test(k)) return /company|corporate|business/.test(k) ? 'info@' + ctx.company.split(' ')[0].toLowerCase() + '-test.example.com' : ctx.p.email;
  if (/nationality|country/.test(k)) return 'Nigeria';
  if (/phone|mobile|gsm|telephone|contactpersonno/.test(k)) return fakePhone();
  if (t === 'number' || t === 'currency' || /amount|value|sum|cost|premium|estimate|turnover|income|quantity|number of|\bcount\b/.test(k) && !/policy|reg|phone|account|rc|nin|bvn|id|source/.test(k)) {
    return t === 'currency' || /amount|value|sum|cost|premium|estimate|turnover|income/.test(k) ? int(5, 900) * 10000 : int(1, 40);
  }
  if (t === 'file') return ctx.fileUrl;
  // The crop claim forms store the ticked causes as a list of strings.
  if (t === 'array' && /causeofloss/.test(k)) {
    const causes = ['Fire', 'Lightning', 'Flood', 'Windstorm Damage', 'Outbreak of Pest and Disease', 'Drought'];
    return [...new Set([pick(causes), pick(causes)])];
  }
  if (t === 'array') {
    const n = int(1, 2);
    return Array.from({ length: n }, () => { const w = person(); return { name: w.full, address: fakeAddress(), phone: fakePhone(), description: 'Sample entry (TEST)' }; });
  }
  if (t === 'object') return { note: 'Sample nested value (TEST)' };
  if (/\bnin\b|^nin|ninnumber|identificationnumber|idnumber/.test(k)) return fakeNin();
  if (/bvn/.test(k)) return fakeBvn();
  if (/^rc|rcnumber|cacnumber|incorporationnumber/.test(k)) return fakeRc();
  if (/policy/.test(k)) return ctx.policy;
  if (/phone|mobile|gsm|telephone/.test(k)) return fakePhone();
  if (/surname|lastname/.test(k)) return ctx.p.last;
  if (/othername|middlename/.test(k)) return pick(FIRST);
  if (/firstname/.test(k)) return ctx.p.first;
  if (/company|insured$|business|entity|organi|employer|firm/.test(k) && /name|^insured$|^company$/.test(k)) return ctx.company;
  if (/signature/.test(k)) return ctx.p.full;
  if (/name/.test(k)) return ctx.p.full;
  if (/address|location|place|premises|situation/.test(k)) return fakeAddress();
  if (/registrationnumber|regnumber|vehiclereg|plate/.test(k)) return `TST-${int(100, 999)}-${pick(['AA', 'KJ', 'LG', 'ABJ'])}`;
  if (/make|model|vehicle/.test(k)) return pick(MAKES);
  if (/account/.test(k)) return '00000' + String(int(10000, 99999));
  if (/bank/.test(k)) return 'Demo Bank Plc (TEST)';
  if (/nationality|country/.test(k)) return 'Nigeria';
  if (/state/.test(k)) return pick(['Lagos', 'FCT Abuja', 'Rivers', 'Oyo', 'Kano', 'Enugu']);
  if (/gender|sex/.test(k)) return pick(['Male', 'Female']);
  if (/occupation|profession|job/.test(k)) return pick(['Engineer', 'Trader', 'Accountant', 'Teacher', 'Farmer', 'Civil Servant']);
  if (/title/.test(k)) return pick(['Mr', 'Mrs', 'Ms', 'Dr']);
  if (/website|url/.test(k) || t === 'url') return 'https://example.com';
  if (/reported|involved|attached|injur|yes|whether|is[A-Z]?/.test(k) && field.label && /\?|reported|involved|attached/i.test(field.label)) return pick(['yes', 'no']);
  if (t === 'textarea' || /description|details|circumstance|narrat|explain|remark|comment|cause|how|nature/.test(k)) {
    return pick([
      'Sample narrative for a FAKE test submission. The insured reported the loss shortly after it occurred; no real person or event is described.',
      'TEST DATA: Vehicle was struck at a junction while stationary. Minor damage to rear bumper and tail light. Police informed.',
      'TEST DATA: Goods in transit were damaged by rainfall when the tarpaulin tore on the expressway.',
      'TEST DATA: Break-in through the rear window overnight; electronics and cash box reported missing.',
    ]);
  }
  return `Sample ${field.label || field.key} (TEST)`;
}

function walkClaim(created, targetStep, staff) {
  const plans = {
    registered: [],
    docs_requested: [['docs_requested', { outstandingDocuments: [{ label: 'Police report' }, { label: 'Repair estimate' }] }]],
    docs_complete: [['docs_requested', { outstandingDocuments: [{ label: 'Photos of damage' }] }], ['docs_complete', {}]],
    coverage_confirmed: [['docs_complete', {}], ['coverage_confirmed', { note: 'Policy in force on date of loss.' }]],
    assessed: [['coverage_confirmed', { note: 'Covered peril.' }], ['assessed', { note: 'Loss adjuster report received.' }]],
    offer_issued: [['coverage_confirmed', {}], ['assessed', {}], ['offer_issued', { offer: { amount: int(20, 400) * 10000, basis: 'Repair cost less excess (TEST)', excess: 25000 } }]],
    offer_queried: [['coverage_confirmed', {}], ['assessed', {}], ['offer_issued', { offer: { amount: int(20, 400) * 10000, basis: 'Assessed loss (TEST)' } }], ['offer_queried', { queryReason: 'Amount does not cover full repair (TEST).' }, 'customer']],
    closed: [['coverage_confirmed', {}], ['assessed', {}], ['offer_issued', { offer: { amount: int(20, 400) * 10000, basis: 'Agreed settlement (TEST)' } }], ['offer_accepted', {}, 'customer'], ['discharged', {}], ['payment_processed', { payment: { reference: 'PAY-TEST-' + int(1000, 9999), amount: 500000 } }], ['payment_confirmed', {}], ['closed', {}]],
    declined: [['declined', { reason: 'Loss occurred outside the period of cover (TEST).' }]],
  };
  let block = claimLifecycle.initialClaimBlock(created.getTime());
  let status = 'pending';
  let t = created.getTime();
  const span = Math.max(DAY, (NOW - t) * 0.8);
  const steps = plans[targetStep] || [];
  steps.forEach(([step, payload, actorKind], i) => {
    t = created.getTime() + Math.round(span * (i + 1) / (steps.length + 1));
    const actor = actorKind === 'customer' ? { kind: 'customer', uid: null, name: 'Customer' } : { kind: 'staff', uid: staff.uid, name: staff.name };
    const res = claimLifecycle.applyTransition(block, { step, ...payload }, actor, t);
    block = res.claim; status = res.status;
  });
  return { claim: block, status };
}

async function seedSubmissions(users) {
  const { SUBMISSION_COLLECTIONS } = await import(path.join(repoRoot, 'src/config/submissionCatalog.ts'));
  const { FORM_MAPPINGS } = await import(path.join(repoRoot, 'src/config/formMappings.ts'));
  const HEAVY = new Set(['motor-claims', 'fire-special-perils-claims', 'burglary-claims', 'goods-in-transit-claims', 'smart-motorist-protection-claims', 'nem-home-protection-claims', 'livestock-claims', 'Individual-kyc-form', 'corporate-kyc-form', 'individual-kyc', 'corporate-kyc', 'individual-nfiu-form', 'corporate-nfiu-form', 'brokers-kyc', 'agentsCDD', 'partnersCDD']);
  const CLAIM_STEPS = ['registered', 'registered', 'docs_requested', 'docs_complete', 'coverage_confirmed', 'assessed', 'offer_issued', 'offer_queried', 'closed', 'declined'];
  const COMPLIANCE_STATUS = ['pending', 'pending', 'processing', 'approved', 'approved', 'rejected'];
  const customer = users.customer;
  const staff = users.claims;
  const created = {};
  const customerOwned = new Set(['motor-claims', 'Individual-kyc-form', 'individual-nfiu-form', 'burglary-claims', 'smart-motorist-protection-claims', 'nem-home-protection-claims', 'individual-kyc']);

  for (const { collection, category } of SUBMISSION_COLLECTIONS) {
    const schema = schemaForCollection(collection);
    const mapping = FORM_MAPPINGS[MAPPING_FOR[collection] || collection];
    const fields = !schema && mapping ? mapping.sections.flatMap((s) => s.fields) : [];
    const count = HEAVY.has(collection) ? int(5, 8) : int(2, 3);
    created[collection] = [];
    for (let i = 0; i < count; i++) {
      const date = daysAgo(i === 0 ? int(0, 3) : int(1, 180));
      const ownedByCustomer = customerOwned.has(collection) && i < 2;
      const p = ownedByCustomer ? { first: 'Adaeze', last: 'Okafor', full: customer.name, email: customer.email } : person();
      const docRef = db.collection(collection).doc();
      const fileUrl = await uploadPlaceholder(`test-documents/${collection}/${docRef.id}/supporting-document.pdf`);
      const ctx = { date, p, company: pick(COMPANIES), policy: fakePolicy(collection.startsWith('motor') || collection.includes('motorist') ? 'MTR' : 'P'), fileUrl };
      // The keys the real form writes (its engine schema); the old mapping only as a fallback.
      const data = schema ? answersFor(schema, ctx, SEED_HELPERS) : {};
      for (const f of fields) {
        if (['status', 'submittedAt', 'submittedBy', 'createdAt', 'formType', 'timestamp', 'ticketId'].includes(f.key)) continue;
        data[f.key] = fakeValue(f, ctx);
      }
      if (!schema && !fields.length) Object.assign(data, { name: p.full, email: p.email, phone: fakePhone(), address: fakeAddress(), policyNumber: ctx.policy });
      const formType = FORM_TYPE_LABEL[collection] || (mapping && mapping.title) || titleFromCollection(collection);
      const prefix = (formType.match(/[A-Z]/g) || ['G', 'E', 'N']).join('').padEnd(3, 'X').slice(0, 3);
      const base = {
        ...data,
        ticketId: `${prefix}-${String(int(10000000, 99999999))}`,
        formType,
        timestamp: Timestamp.fromDate(date),
        submittedAt: Timestamp.fromDate(date),
        createdAt: date.toLocaleDateString('en-GB'),
        updatedAt: Timestamp.fromDate(new Date(Math.min(NOW, date.getTime() + int(0, 20) * DAY))),
        submittedBy: p.email.toLowerCase(),
        userUid: ownedByCustomer ? customer.uid : null,
        submittedByUid: ownedByCustomer ? customer.uid : null,
        seededTestData: true,
      };
      if (category === 'claim') {
        const target = i === 0 ? 'registered' : ownedByCustomer && i === 1 ? 'offer_issued' : pick(CLAIM_STEPS);
        const { claim, status } = walkClaim(date, target, staff);
        Object.assign(base, { claim, status });
      } else {
        base.status = i === 0 ? 'pending' : pick(COMPLIANCE_STATUS);
      }
      await docRef.set(base);
      created[collection].push({ id: docRef.id, status: base.status, step: base.claim ? base.claim.step : null, owner: ownedByCustomer ? 'customer' : 'other' });
    }
  }
  return created;
}

// ---------- events / audit / usage ----------
const ACTIONS = [
  ['login', 'user'], ['login', 'user'], ['submit', 'kyc-form'], ['submit', 'claim'], ['view', 'claim'], ['approve', 'claim'], ['reject', 'cdd-form'],
  ['status-update', 'claim'], ['logout', 'user'], ['register', 'user'], ['role-change', 'user'], ['download-pdf', 'claim'], ['failed-login', 'user'], ['delete', 'kyc-form'],
];
async function seedEvents(users) {
  const staff = Object.values(users);
  const batch = db.batch();
  for (let i = 0; i < 90; i++) {
    const [action, targetType] = pick(ACTIONS);
    const actor = pick(staff);
    const when = daysAgo(int(0, 180), int(0, 23));
    const [area, city] = pick(CITIES);
    const severity = action === 'failed-login' || action === 'delete' ? 'warning' : action === 'role-change' ? 'critical' : 'info';
    batch.set(db.collection('eventLogs').doc(), {
      ts: Timestamp.fromDate(when), createdAt: when.toISOString(),
      action, severity, riskScore: severity === 'info' ? int(0, 20) : int(40, 90),
      actorUid: actor.uid, actorDisplayName: actor.name, actorEmail: actor.email, actorPhone: null, actorRole: actor.role,
      targetType, targetId: `${targetType}-${int(1000, 9999)}`, targetName: null,
      details: action === 'status-update' || action === 'approve' ? { from: { status: 'pending' }, to: { status: action === 'approve' ? 'approved' : 'processing' }, comment: 'Seeded test event (TEST)' } : { note: 'Seeded test event (TEST)' },
      requestMethod: pick(['GET', 'POST', 'PUT']), requestPath: '/api/test', responseStatus: action === 'failed-login' ? 401 : 200, responseTime: int(40, 900),
      ipMasked: `192.0.2.***`, ipHash: crypto.createHash('sha256').update('ip' + i).digest('hex').slice(0, 16),
      location: `${area}, ${city}`, userAgent: 'Mozilla/5.0 (Test Seed)', deviceType: pick(['Desktop', 'Mobile']), browser: pick(['Chrome', 'Safari', 'Edge']), os: pick(['Windows', 'macOS', 'Android', 'iOS']),
      meta: { seededTestData: true },
    });
  }
  await batch.commit();
}

async function seedUsage(users, listIds) {
  const months = new Set();
  const daily = {};
  const monthly = {};
  const logs = [];
  const audits = [];
  for (let i = 0; i < 260; i++) {
    const when = daysAgo(int(0, 180), int(7, 20));
    const provider = rand() < 0.65 ? 'datapro' : 'verifydata';
    const success = rand() < 0.86;
    const dateKey = iso(when); const monthKey = dateKey.slice(0, 7); months.add(monthKey);
    for (const [store, key, extra] of [[daily, `${provider}-${dateKey}`, { period: 'daily', date: dateKey }], [monthly, `${provider}-${monthKey}`, { period: 'monthly', month: monthKey }]]) {
      store[key] = store[key] || { apiProvider: provider, apiType: provider === 'datapro' ? 'nin_verification' : 'cac_verification', ...extra, totalCalls: 0, successCalls: 0, failedCalls: 0, createdAt: when, lastCallAt: when, updatedAt: when };
      const d = store[key]; d.totalCalls++; d[success ? 'successCalls' : 'failedCalls']++; if (when > d.lastCallAt) { d.lastCallAt = when; d.updatedAt = when; }
    }
    const broker = rand() < 0.7 ? users.broker : users.admin;
    const listId = listIds.length ? pick(listIds) : null;
    const cust = person();
    logs.push({ apiProvider: provider, apiType: provider === 'datapro' ? 'nin_verification' : 'cac_verification', ...(provider === 'datapro' ? { ninMasked: '0000*******' } : { rcNumberMasked: 'RC00*******' }), success, errorCode: success ? null : pick(['NOT_FOUND', 'NAME_MISMATCH', 'PROVIDER_TIMEOUT']), userId: broker.uid, userName: broker.name, userEmail: broker.email, listId, entryId: null, cost: success ? 100 : 0, timestamp: when, date: dateKey, month: monthKey });
    audits.push({ eventType: 'verification_attempt', verificationType: provider === 'datapro' ? 'NIN' : 'CAC', identityNumberMasked: provider === 'datapro' ? '0000*******' : 'RC00*****', userId: cust.full, userEmail: cust.email, userName: cust.full, userType: 'customer', ipAddress: '192.0.2.***', result: success ? 'success' : 'failure', errorCode: success ? null : 'NAME_MISMATCH', errorMessage: success ? null : 'Name on record does not match (TEST)', apiProvider: provider, cost: success ? 100 : 0, metadata: { listId, brokerUserId: broker.uid, brokerEmail: broker.email, userAgent: 'Mozilla/5.0 (Test Seed)', timestamp: Timestamp.fromDate(when) }, createdAt: Timestamp.fromDate(when) });
  }
  const writes = [];
  for (const [id, d] of Object.entries({ ...daily, ...monthly })) writes.push(['api-usage', id, d]);
  logs.forEach((d) => writes.push(['api-usage-logs', null, d]));
  audits.forEach((d) => writes.push(['verification-audit-logs', null, d]));
  writes.push(['budget-config', 'default', { monthlyBudget: 150000, warningThreshold: 0.8, criticalThreshold: 0.95, updatedAt: new Date(), updatedBy: users['super-admin'].uid }]);
  for (let i = 0; i < writes.length; i += 400) {
    const b = db.batch();
    writes.slice(i, i + 400).forEach(([c, id, d]) => b.set(id ? db.collection(c).doc(id) : db.collection(c).doc(), d));
    await b.commit();
  }
  return [...months].sort();
}

// ---------- backend API helpers (identity lists, remediation batches) ----------
async function idToken(email) {
  const r = await fetch(`http://${AUTH_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake-api-key`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: PASSWORD, returnSecureToken: true }),
  });
  const j = await r.json();
  if (!j.idToken) throw new Error('emulator sign-in failed for ' + email + ': ' + JSON.stringify(j));
  return j.idToken;
}
async function api(email, method, url, body) {
  const token = await idToken(email);
  const r = await fetch(BACKEND_URL + url, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, Origin: 'http://localhost:5173' }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let j; try { j = JSON.parse(text); } catch { j = { raw: text.slice(0, 300) }; }
  if (!r.ok) throw new Error(`${method} ${url} -> ${r.status} ${JSON.stringify(j).slice(0, 400)}`);
  return j;
}

async function seedIdentity(users) {
  const lists = [];
  const specs = [
    { owner: users.broker, name: 'Q3 Motor Renewals — Lagos (TEST)', listType: 'individual', n: 14, age: 75 },
    { owner: users.broker, name: 'Corporate Fleet Clients (TEST)', listType: 'corporate', n: 8, age: 40 },
    { owner: users.admin, name: 'Legacy Policyholders Missing NIN (TEST)', listType: 'individual', n: 18, age: 120 },
    { owner: users.compliance, name: 'November Onboarding Batch (TEST)', listType: 'individual', n: 6, age: 3 },
  ];
  for (const s of specs) {
    let columns; let entries; let nameColumns; let policyColumn = 'Policy Number';
    if (s.listType === 'corporate') {
      columns = ['Company Name', 'Email', 'Phone', 'Policy Number', 'RC Number', 'Director Name'];
      entries = Array.from({ length: s.n }, (_, i) => ({ 'Company Name': COMPANIES[i % COMPANIES.length], Email: `corp${i + 1}.test@example.com`, Phone: fakePhone(), 'Policy Number': fakePolicy('CORP'), 'RC Number': fakeRc(), 'Director Name': person().full }));
      nameColumns = { companyName: 'Company Name' };
    } else {
      columns = ['First Name', 'Last Name', 'Email', 'Phone', 'Policy Number', 'Date of Birth'];
      entries = Array.from({ length: s.n }, () => { const p = person(); return { 'First Name': p.first, 'Last Name': `${p.last} (TEST)`, Email: p.email, Phone: fakePhone(), 'Policy Number': fakePolicy('MTR'), 'Date of Birth': `${int(1965, 2000)}-0${int(1, 9)}-1${int(0, 9)}` }; });
      nameColumns = { firstName: 'First Name', lastName: 'Last Name' };
    }
    const res = await api(s.owner.email, 'POST', '/api/identity/lists', {
      name: s.name, columns, emailColumn: 'Email', nameColumns, policyColumn, entries, listType: s.listType, uploadMode: 'flexible', fileType: 'xlsx', originalFileName: s.name.replace(/\W+/g, '_') + '.xlsx',
    });
    lists.push({ id: res.listId, ...s });
  }
  // Spread statuses/dates.
  let verifyToken = null;
  for (const l of lists) {
    const created = daysAgo(l.age);
    const snap = await db.collection('identity-entries').where('listId', '==', l.id).get();
    const counts = { verified: 0, pending: 0, failed: 0, link_sent: 0 };
    let k = 0;
    for (const d of snap.docs) {
      const st = l.age < 5 ? 'pending' : ['verified', 'verified', 'link_sent', 'link_sent', 'pending', 'verification_failed', 'failed', 'verified'][k++ % 8];
      const upd = { createdAt: Timestamp.fromDate(created), updatedAt: Timestamp.fromDate(daysAgo(Math.max(0, l.age - int(1, 10)))), status: st };
      if (st !== 'pending') {
        upd.token = crypto.randomBytes(32).toString('base64url');
        upd.tokenExpiresAt = Timestamp.fromDate(new Date(NOW + (st === 'link_sent' ? 6 : -1) * DAY));
        upd.linkSentAt = Timestamp.fromDate(daysAgo(Math.max(0, l.age - 2)));
        upd.sentAt = upd.linkSentAt;
        upd.verificationType = l.listType === 'corporate' ? 'CAC' : 'NIN'; // set by the real send-links endpoint
      }
      if (st === 'verified') Object.assign(upd, { verifiedAt: Timestamp.fromDate(daysAgo(Math.max(0, l.age - int(3, 9)))), verificationType: l.listType === 'corporate' ? 'CAC' : 'NIN' });
      if (st === 'verification_failed' || st === 'failed') Object.assign(upd, { verificationAttempts: st === 'failed' ? 3 : 1, lastAttemptError: 'Name on record does not match the policy record (TEST)', verificationError: 'NAME_MISMATCH' });
      if (st === 'link_sent' && !verifyToken && l.listType === 'individual') verifyToken = upd.token;
      await d.ref.update(upd);
      if (st === 'verified') counts.verified++; else if (st === 'link_sent') counts.link_sent++; else if (st === 'pending') counts.pending++; else counts.failed++;
    }
    await db.collection('identity-lists').doc(l.id).update({
      createdAt: Timestamp.fromDate(created), updatedAt: Timestamp.fromDate(daysAgo(Math.max(0, l.age - 2))),
      verifiedCount: counts.verified, pendingCount: counts.pending, failedCount: counts.failed, linkSentCount: counts.link_sent,
    });
  }
  return { lists: lists.map((l) => ({ id: l.id, name: l.name, owner: l.owner.email, listType: l.listType })), verifyToken };
}

async function seedRemediation(users) {
  const specs = [
    { name: 'NAICOM Remediation Wave 1 (TEST)', n: 12, age: 60, mode: 'completed' },
    { name: 'Broker Portfolio — Ikeja (TEST)', n: 9, age: 20, mode: 'in_progress' },
    { name: 'Fresh upload, not yet emailed (TEST)', n: 5, age: 1, mode: 'pending' },
  ];
  const out = [];
  let remediationToken = null;
  for (const s of specs) {
    const records = Array.from({ length: s.n }, () => { const p = person(); return { customerName: p.full, email: p.email, phone: fakePhone(), policyNumber: fakePolicy('MTR'), brokerName: pick(['Bakare Brokers Ltd (TEST)', 'Delta Sample Brokers (TEST)', 'Direct']), identityType: rand() < 0.75 ? 'individual' : 'corporate', existingName: p.full, existingDob: `${int(1965, 2000)}-0${int(1, 9)}-1${int(0, 9)}` }; });
    const res = await api(users.admin.email, 'POST', '/api/remediation/batches', { name: s.name, description: 'Seeded remediation batch for UI screenshots (FAKE data).', expirationDays: 7, records, originalFileName: s.name.replace(/\W+/g, '_') + '.csv' });
    const created = daysAgo(s.age);
    const snap = await db.collection('remediation-records').where('batchId', '==', res.batchId).get();
    let k = 0;
    for (const d of snap.docs) {
      const st = s.mode === 'pending' ? 'pending' : ['verified', 'verified', 'email_sent', 'review_required', 'verification_failed', 'approved', 'rejected', 'link_expired', 'email_sent'][k++ % 9];
      const upd = { status: st, createdAt: Timestamp.fromDate(created), updatedAt: Timestamp.fromDate(daysAgo(Math.max(0, s.age - int(1, 5)))) };
      if (st !== 'pending') { upd.emailSentAt = Timestamp.fromDate(daysAgo(Math.max(0, s.age - 1))); upd.tokenExpiresAt = Timestamp.fromDate(new Date(NOW + (st === 'link_expired' ? -2 : 5) * DAY)); }
      if (['verified', 'approved', 'review_required', 'rejected'].includes(st)) Object.assign(upd, { submittedIdentityNumber: '0000*******', verifiedAt: Timestamp.fromDate(daysAgo(Math.max(0, s.age - 3))), nameMatchScore: st === 'review_required' ? 62 : st === 'rejected' ? 41 : int(88, 100), verificationResponse: registryName(d.data().customerName, st) });
      if (['approved', 'rejected'].includes(st)) Object.assign(upd, { reviewedBy: users.compliance.uid, reviewedAt: Timestamp.fromDate(daysAgo(Math.max(0, s.age - 4))), reviewComment: st === 'approved' ? 'Minor spelling difference, approved (TEST).' : 'Different person on NIN record (TEST).' });
      if (st === 'verification_failed') Object.assign(upd, { verificationAttempts: 2, lastAttemptError: 'NIN not found (TEST)' });
      if (st === 'email_sent' && !remediationToken && d.data().identityType === 'individual') remediationToken = d.data().token;
      await d.ref.update(upd);
    }
    await db.collection('remediation-batches').doc(res.batchId).update({
      status: s.mode, createdAt: Timestamp.fromDate(created), updatedAt: Timestamp.fromDate(daysAgo(Math.max(0, s.age - 1))),
    });
    // Same counting as the server (approved = confirmed, rejected = didn't match, expired = email sent).
    await refreshCounts(db, REMEDIATION_BATCH, res.batchId, () => Timestamp.fromDate(daysAgo(Math.max(0, s.age - 1))));
    out.push({ id: res.batchId, name: s.name, status: s.mode });
  }
  return { batches: out, remediationToken };
}

/** A fake registry answer in the shape the server stores (first/middle/last name). A review or a
 *  rejection gets a name that differs from the policy, as in real life. */
function registryName(customerName, status) {
  const [first = 'Test', ...rest] = String(customerName || '').replace(/ \(TEST\)$/, '').split(' ');
  const last = rest.join(' ') || 'Customer';
  if (status === 'review_required') return { first_name: first, middle_name: 'Adewale', last_name: `${last}-Bello`, source: 'mock', note: 'FAKE provider response' };
  if (status === 'rejected') return { first_name: 'Chinedu', last_name: 'Eze', source: 'mock', note: 'FAKE provider response' };
  return { first_name: first, last_name: last, source: 'mock', note: 'FAKE provider response' };
}

async function main() {
  await clearEmulators();
  const users = await seedUsers();
  console.log('users', Object.keys(users).join(', '));
  const submissions = await seedSubmissions(users);
  console.log('submissions', Object.values(submissions).reduce((a, b) => a + b.length, 0));
  await seedEvents(users);
  let identity = { lists: [], verifyToken: null };
  let remediation = { batches: [], remediationToken: null };
  try {
    identity = await seedIdentity(users);
    remediation = await seedRemediation(users);
  } catch (e) {
    console.error('API-backed seeding failed (is the backend running on ' + BACKEND_URL + '?):', e.message);
    process.exitCode = 1;
  }
  const months = await seedUsage(users, identity.lists.map((l) => l.id));
  const out = {
    projectId: PROJECT_ID, password: PASSWORD, users, months,
    sample: {
      claim: { collection: 'motor-claims', id: submissions['motor-claims'].find((s) => s.owner === 'customer').id },
      claimOffer: { collection: 'motor-claims', id: (submissions['motor-claims'].find((s) => s.step === 'offer_issued') || submissions['motor-claims'][1]).id },
      kyc: { collection: 'Individual-kyc-form', id: submissions['Individual-kyc-form'][0].id },
      corporateKyc: { collection: 'corporate-kyc-form', id: submissions['corporate-kyc-form'][0].id },
      nfiu: { collection: 'individual-nfiu-form', id: submissions['individual-nfiu-form'][0].id },
      cdd: { collection: 'individual-kyc', id: submissions['individual-kyc'][0].id },
      customerClaim: { collection: 'motor-claims', id: submissions['motor-claims'].find((s) => s.owner === 'customer').id },
      customerKyc: { collection: 'Individual-kyc-form', id: submissions['Individual-kyc-form'].find((s) => s.owner === 'customer').id },
    },
    submissions,
    identityLists: identity.lists,
    identityVerifyToken: identity.verifyToken,
    remediationBatches: remediation.batches,
    remediationVerifyToken: remediation.remediationToken,
  };
  fs.writeFileSync(path.join(__dirname, '.seed-output.json'), JSON.stringify(out, null, 2));
  console.log('wrote', path.join(__dirname, '.seed-output.json'));
  process.exit(process.exitCode || 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
