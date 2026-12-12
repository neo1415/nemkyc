'use strict';

/**
 * Fake answers for the emulator seed, written under the keys each real form writes.
 *
 * The keys and types come from the form engine schemas in src/formEngine/seed/*.json: each one is
 * the inventory of a real customer form page (with the source line of every field), so a seeded
 * document has the same shape as one the form would have sent. Staff tables and viewers then show
 * the same columns for seeded and real records (the old seed used src/config/formMappings.ts,
 * which for some collections described another form: Corporate CDD documents got KYC keys).
 *
 *   const { schemaForCollection, answersFor } = require('./seedFormValues.cjs');
 *   const data = answersFor(schemaForCollection('corporate-kyc'), ctx, helpers);
 *
 * Questions hidden by a condition are left out, as the forms leave them out.
 */

const fs = require('node:fs');
const path = require('node:path');

const repoRoot = path.resolve(__dirname, '..', '..');
const engine = require(path.join(repoRoot, 'apps/backend/src/lib/formEngine.generated.cjs'));
const SEED_DIR = path.join(repoRoot, 'src/formEngine/seed');

// Two forms write to some collections (corporate-kyc: Corporate CDD and NAICOM Corporate CDD;
// partnersCDD: Partners CDD and NAICOM Partners CDD). The seed uses the main form for those.
const PREFERRED = { 'corporate-kyc': 'corporate-cdd', partnersCDD: 'partners-cdd' };

let byCollection = null;
function loadSchemas() {
  if (byCollection) return byCollection;
  byCollection = {};
  for (const file of fs.readdirSync(SEED_DIR).filter((f) => f.endsWith('.json') && f !== 'index.json').sort()) {
    const rev = JSON.parse(fs.readFileSync(path.join(SEED_DIR, file), 'utf8'));
    const schema = rev.schema;
    if (!schema || !schema.collection) continue;
    const preferred = PREFERRED[schema.collection];
    if (byCollection[schema.collection] && preferred !== rev.formId) continue;
    byCollection[schema.collection] = schema;
  }
  return byCollection;
}

/** The engine schema of the real form that writes to this Firestore collection, or null. */
const schemaForCollection = (collection) => loadSchemas()[collection] || null;

const BUSINESSES = ['Haulage and logistics', 'Food processing and distribution', 'Building materials trading', 'Poultry and fish farming', 'Electrical engineering services', 'Retail pharmacy', 'Software and IT services'];
const OCCUPATIONS = ['Engineer', 'Trader', 'Accountant', 'Teacher', 'Farmer', 'Civil Servant', 'Pharmacist', 'Architect'];
const BANKS = ['Demo Bank Plc (TEST)', 'Sample Trust Bank (TEST)', 'Fixture Microfinance Bank (TEST)'];
const STATES = ['Lagos', 'FCT Abuja', 'Rivers', 'Oyo', 'Kano', 'Enugu'];
const CITY_NAMES = ['Ikeja', 'Wuse II', 'Port Harcourt', 'Ibadan', 'Enugu', 'Kano', 'Lekki'];
const NARRATIVES = [
  'TEST DATA: Vehicle was struck at a junction while stationary. Minor damage to rear bumper and tail light. Police informed.',
  'TEST DATA: Goods in transit were damaged by rainfall when the tarpaulin tore on the expressway.',
  'TEST DATA: Break-in through the rear window overnight; electronics and cash box reported missing.',
  'TEST DATA: The insured reported the loss shortly after it occurred; no real person or event is described.',
];

const digits = (int, n) => Array.from({ length: n }, () => String(int(0, 9))).join('');

/** One answer for a text-like field, judged by its key. */
function textValue(field, ctx, h, who) {
  const k = field.key.toLowerCase();
  const { pick, int } = h;
  if (/surname|lastname/.test(k)) return who.last;
  if (/firstname/.test(k)) return who.first;
  if (/middlename|othername$/.test(k)) return pick(h.FIRST);
  if (/maidenname/.test(k)) return pick(h.LAST);
  if (/policynumber|policyno/.test(k)) return /other/.test(k) ? `OTH/TEST/${int(10000, 99999)}` : ctx.policy;
  if (/vehicleregnumber|vehicleregistration|registrationnumber$/.test(k) && !/vat|incorporation|company/.test(k)) return `TST-${int(100, 999)}-${pick(['AA', 'KJ', 'LG', 'ABJ'])}`;
  if (/incorporationnumber|rcnumber|cacnumber/.test(k)) return h.fakeRc();
  if (/vatregistration|taxid|tin$/.test(k)) return digits(int, 10);
  if (/idnumber|identificationnumber|intpassno|naicomno|officernumber/.test(k)) return `A${digits(int, 8)}`;
  if (/accountnumber/.test(k)) return digits(int, 10);
  if (/bankbranch/.test(k)) return `${pick(CITY_NAMES)} branch`;
  if (/bankname|insurer(name)?$|insurancename|thirdpartyinsurer|goodsownerinsurer|hirepurchasecompany|solicitorcompany/.test(k)) return /bank/.test(k) ? pick(BANKS) : `${pick(['Sample', 'Demo', 'Fixture'])} Insurance Plc (TEST)`;
  if (/incorporationstate|^state/.test(k)) return pick(STATES);
  if (/country|nationality/.test(k)) return 'Nigeria';
  if (/^city$|placeofbirth/.test(k)) return pick(CITY_NAMES);
  if (/officelocation/.test(k)) return `${pick(CITY_NAMES)} office`;
  if (/occupation|position|title$|duties/.test(k) && !/^title$/.test(k)) return pick(OCCUPATIONS);
  if (/^title$/.test(k)) return pick(['Mr', 'Mrs', 'Ms', 'Dr']);
  if (/businesstype|natureofbusiness|businessnature/.test(k)) return pick(BUSINESSES);
  if (/website/.test(k)) return 'https://example.com';
  if (/^make$|vehiclemake/.test(k)) return pick(h.MAKES);
  if (/^insured$|companyname|consigneename|employersname|employername|claimantname|goodsownername/.test(k)) return /company|insured|consignee|employer|goodsowner/.test(k) ? ctx.company : who.full;
  if (/name/.test(k)) return /other|third|witness|doctor|solicitor|landlord|defaulter|discoverer|injured|beneficiary|driver|owner|person|suspicion|agent|reported|responsible|declaration/.test(k) ? h.person().full : who.full;
  if (/address|location|place|premises|situation|whereabouts|wheredid|wherecan/.test(k)) return h.fakeAddress();
  if (/phone|mobile|gsm|telephone|contact(details|person(no|number))?$/.test(k) && !/contactperson(name)?$/.test(k)) return h.fakePhone();
  if (/contactperson/.test(k)) return h.person().full;
  if (/other$/.test(k)) return 'Other (TEST)';
  if (field.type === 'textarea' || /description|details|circumstance|narrat|explain|remark|comment|cause|how|nature|particulars|statement/.test(k)) return pick(NARRATIVES);
  return `${field.label || field.key} (TEST)`;
}

/** One answer for any field. Rows of a list get their own person. */
function valueFor(field, ctx, h, who) {
  const { pick, int } = h;
  const k = field.key.toLowerCase();
  const options = Array.isArray(field.options) ? field.options.map((o) => (typeof o === 'string' ? o : o.value)).filter((v) => v !== '') : [];
  switch (field.type) {
    case 'static': return undefined;
    case 'select': case 'radio': case 'yesno':
      if (options.length) return pick(options);
      return field.type === 'yesno' ? pick(['yes', 'no']) : textValue(field, ctx, h, who);
    case 'multiselect': return options.length ? [...new Set([pick(options), pick(options)])] : [];
    case 'checkbox': return true;
    case 'date': {
      if (/birth|dob/.test(k)) return `${int(1965, 2000)}-${String(int(1, 12)).padStart(2, '0')}-${String(int(1, 28)).padStart(2, '0')}`;
      if (/to$|expir|end|until/.test(k)) return h.iso(new Date(ctx.date.getTime() + int(90, 300) * h.DAY));
      if (/issue|incorporat|registration|opening/.test(k)) return h.iso(new Date(ctx.date.getTime() - int(60, 2000) * h.DAY));
      if (/from$|start/.test(k)) return h.iso(new Date(ctx.date.getTime() - int(30, 300) * h.DAY));
      return h.iso(new Date(ctx.date.getTime() - int(1, 20) * h.DAY));
    }
    case 'datetime': return new Date(ctx.date.getTime() - int(1, 20) * h.DAY).toISOString();
    case 'time': return `${String(int(6, 22)).padStart(2, '0')}:${pick(['00', '15', '30', '45'])}`;
    case 'email': return /company|corporate|business|employer|office/.test(k) ? `info@${ctx.company.split(' ')[0].toLowerCase()}-test.example.com` : who.email;
    case 'phone': return h.fakePhone();
    case 'currency': return int(5, 900) * 10000;
    case 'number': return /year/.test(k) ? int(2015, 2026) : int(1, 40);
    case 'percent': return int(5, 100);
    case 'country': return 'Nigeria';
    case 'state': return pick(STATES);
    case 'lga': return pick(['Ikeja', 'Eti-Osa', 'Municipal Area Council', 'Obio/Akpor']);
    case 'city': return pick(CITY_NAMES);
    case 'address': return h.fakeAddress();
    case 'nin': return h.fakeNin();
    case 'bvn': return h.fakeBvn();
    case 'cac': return h.fakeRc();
    case 'tin': return digits(int, 10);
    case 'policyNumber': return /other/.test(k) ? `OTH/TEST/${int(10000, 99999)}` : ctx.policy;
    case 'accountNumber': return digits(int, 10);
    case 'bank': return pick(BANKS);
    case 'file': case 'files': return ctx.fileUrl || undefined;
    case 'signature': return who.full;
    case 'password': return undefined;
    case 'repeater': case 'table': {
      const rows = Math.max(field.minItems || 0, int(1, 2));
      return Array.from({ length: rows }, () => {
        const rowWho = h.person();
        const row = {};
        for (const child of field.children || []) {
          const v = valueFor(child, ctx, h, rowWho);
          if (v !== undefined) row[child.key] = v;
        }
        return row;
      });
    }
    default: return textValue(field, ctx, h, who);
  }
}

/**
 * A full set of answers for `schema`, keyed as the real form keys them. A numbered file key
 * (pictureOfLoss{n}) is written as pictureOfLoss1, as the form does for its first file.
 */
function answersFor(schema, ctx, h) {
  const all = {};
  for (const section of schema.sections) {
    for (const field of section.fields) {
      const value = valueFor(field, ctx, h, ctx.p);
      if (value !== undefined) all[field.key] = value;
    }
  }
  // Leave out what the form would hide (an "Other, please say" box when "Other" wasn't chosen).
  const visible = engine.pruneHidden(schema, all);
  return Object.fromEntries(Object.entries(visible).map(([key, value]) => [key.replace('{n}', '1'), value]));
}

module.exports = { schemaForCollection, answersFor, valueFor };
