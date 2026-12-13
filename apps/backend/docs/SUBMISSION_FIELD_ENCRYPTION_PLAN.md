# Plan: encrypt identity and bank numbers on submitted forms

Status: **built and tested on the local Firebase emulators** (approved by the owner, with the
instruction to follow today's industry standard; §0 supersedes the earlier choices where they
differ). Not deployed, and the migration has not been run on the live project. See §8 for what was
built and how it was tested, and §5 for what the owner needs to do to deploy.

The owner asked: "Anything that is personal, please let it be encrypted." Today the two submit
routes store answers as sent, so NIN, BVN, CAC/RC, tax and bank account numbers sit in Firestore
in plain text, protected only by `firestore.rules` and Google's disk encryption. This plan adds
application-level AES-256-GCM encryption (the same `ENCRYPTION_KEY` and `encryption.cjs` already
used for identity lists, `verified-identities` and CAC documents) to those numbers on every
submission record, and decrypts them only for signed-in staff allowed to open that form type and
for the customer who owns the record.

Rules this plan keeps: no form field, key or required rule changes; no answer is lost (every
encrypted value is checked to decrypt back to exactly what was submitted before it is stored);
testing happens only on the local Firebase emulators.

## 0. Today's industry standard, and what it changes

Researched December 2026. Sources: [OWASP Cryptographic Storage Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Cryptographic_Storage_Cheat_Sheet.html),
[OWASP Key Management Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Key_Management_Cheat_Sheet.html),
[Google Cloud KMS: envelope encryption](https://docs.cloud.google.com/kms/docs/data-encryption-keys),
[Google Cloud KMS: client-side encryption with Tink](https://docs.cloud.google.com/kms/docs/client-side-encryption),
[NIST SP 800-38D and its 2025 revision notice](https://csrc.nist.gov/news/2024/nist-to-revise-sp-80038d-gcm-and-gmac-modes),
[C2SP XAES-256-GCM](https://github.com/C2SP/C2SP/blob/main/XAES-256-GCM.md),
Nigeria Data Protection Act 2023 s.39 and the NDPC GAID 2025 (via [KPMG's review](https://assets.kpmg.com/content/dam/kpmg/ng/pdf/2025/05/Review%20of%20the%20NDPA%20General%20Application%20and%20Implementation%20Directive%20(GAID)%202025.pdf);
the NDPC's own PDF refused automated download, so article numbers should be checked against it).

| Standard practice | Source | What we do |
|---|---|---|
| AES-256 in an authenticated mode (GCM) | OWASP | AES-256-GCM |
| **Envelope encryption**: data encrypted with a data key (DEK); the DEK wrapped by a key-encryption key (KEK) held in a KMS/HSM | OWASP, Google Cloud KMS | A fresh random DEK per record write, wrapped by a KEK. The wrapped DEK is stored with the record |
| "Generate a new DEK every time you write the data"; "do not use the same DEK to encrypt data from two different users" | Google Cloud KMS | One DEK per record, per write |
| **Keys not in environment variables**; keys kept apart from the data, in a KMS, HSM or secrets manager | OWASP | Production KEK lives in **Google Cloud KMS** and never leaves it. A local KEK (derived from `ENCRYPTION_KEY`) exists only for emulators, tests and development, and is refused in production unless explicitly allowed during the switch-over |
| One key, one purpose | OWASP Key Management | The local KEK is derived with HKDF-SHA256 under its own label, separate from the existing encryption and lookup-hash uses of `ENCRYPTION_KEY` |
| Bind ciphertext to its context with AEAD associated data | Google (Tink samples bind to object location) | Associated data = format version + collection + document id. A ciphertext copied to another record, or another collection, will not decrypt |
| GCM nonce limits (random 96-bit IV, at most 2^32 uses per key; NIST revising) | NIST SP 800-38D, OWASP | 96-bit random IVs, and each DEK encrypts exactly one message, so the limit cannot be approached. The new XAES-256-GCM/wGCM modes are not final at NIST and are not needed with per-record DEKs |
| Rotation: regular and after suspected compromise; keep old versions for decryption | OWASP, Google | Cloud KMS automatic KEK rotation (recommended every 90 days); each record stores the KEK version that wrapped it; a `--rewrap` mode in the migration script re-wraps DEKs without touching data |
| Data minimisation; least privilege; audit access | NDPA s.24 principles, s.39 (security measures include pseudonymisation and encryption), GAID 2025 | Lists and tables receive **masked** values only. Full numbers are decrypted only when a person opens one record (viewer, PDF, edit), each opening is audit-logged, and only staff allowed that form type, or the owning customer, get them |
| Log key use, not data | OWASP Key Management | Audit entries record who opened which record and how many protected fields were revealed, never values |

Changes from the earlier draft below:

- **§2 decision 2 is now "masked in lists".** In practice little changes for staff: today the tables
  already mask NIN, BVN, ID and account numbers *before* search and CSV. What changes is that CAC,
  incorporation, registration, tax and second-account numbers, which some tables showed in full,
  now appear masked in tables and CSVs too. Searching by their last four characters still works,
  and the full number is on the record page and PDF.
- **§3.1 format** becomes an envelope: each record holds `protectedAnswers = { v: 2, alg:
  "A256GCM", kek: "<KMS key version or local:v1>", wrappedDek, iv, ct, paths }`.
- **Production needs a Cloud KMS key** before encryption is switched on (owner action; see §5).
  Tink, Google's library for this pattern, has no official Node.js version, so the same pattern
  is built from Node's `crypto` and Google's official `@google-cloud/kms` client.
- **Cost:** Cloud KMS charges per operation (one wrap per submission, one unwrap per record opened);
  lists cost nothing because they are never decrypted.

---

## 1. What we found

### 1.1 The browser reads records straight from Firestore

This is the main thing the plan has to deal with. `firestore.rules` lets staff and owners read
submission documents directly, and most staff screens do:

| Screen | Reads today | What would happen with encrypted fields |
|---|---|---|
| Individual KYC, Individual NFIU tables | `getDocs` | Tax ID and second account number cells crash |
| Individual CDD table | `getDocs` | Identification number cell crashes |
| Corporate CDD, Brokers CDD tables | `getDocs` | CAC/incorporation/registration cells crash, search box throws |
| Corporate KYC, Corporate NFIU tables | `getDocs` | Shows "[object Object]" |
| Agents CDD, Partners CDD (shared `AdminUnifiedTable`) | `getDocs` | Shows "encrypted: … \| iv: …" |
| All record viewers (`FormViewer` and the nine specialised viewers) | `getDoc` | Specialised viewers crash; generic one shows "[object Object]" |
| Customer record view (`UserFormViewer`) | `getDoc` | Shows "[object Object]" |
| PDFs (drawn in the browser from the loaded record) | — | Print ciphertext or fail with the viewer |
| CSV exports (built from table rows) | — | "[object Object]" |

Not affected: the customer dashboard cards (`userSubmissionsService` reads only ticket, type,
date, status), the claims queue and the bespoke claims tables (claims carry no identity or bank
numbers), the admin dashboard, and the CMS submissions table and viewer, which already read
through the API.

Three screens also **write answers back from the browser** with `updateDoc` (FormViewer inline
edit, Agents CDD and Partners CDD viewer edit). Left alone, these would write plain text over
encrypted fields.

### 1.2 The server side is simple

- Backend read routes already exist and enforce role and claim-assignment scope:
  `GET /api/forms/:collection`, `GET /api/forms/:collection/:id` (staff, or the owning
  customer), `POST /api/forms/multiple`. They return the stored document unchanged.
- **No query filters on an identity or bank field.** Submissions are only looked up by `ticketId`
  and ordered by date. So no blind index is needed.
- **`checkSubmissionIdentity` is unaffected.** It runs on the submitted answers *before* the record
  is written; encryption happens after it.
- **Duplicate detection** (`duplicateDetector.cjs`) only reads `identity-entries`, never
  submissions. Unaffected.
- **Emails** never contain identity or bank values (`emailTemplates.cjs` enforces this). Unaffected.
- **`/api/pdf/download`** only logs; the PDF is drawn in the browser.
- No Cloud Functions or triggers read submissions. No server CSV export of submissions exists.
- One catch: every `encryptData`/`decryptData` call writes a document to
  `verification-audit-logs`. Encrypting ~10 fields per submission and decrypting every row of a
  staff table would add thousands of log documents a day. The new code uses a non-logging variant
  and relies on the one audit entry each read route already writes.

### 1.3 Which keys hold identity and bank numbers

From the 37 form-engine seed schemas (which mirror the legacy pages key for key), the admin
viewers' fallbacks for older records, and the CMS/import code. **No claims form has any.**

| Kind | Keys | Where |
|---|---|---|
| NIN | `NIN`, `NINNumber`, `nin`, older `NINNumber1`, `NINNumber2` | top level and `directors[]` |
| BVN | `BVN`, `BVNNumber`, `bvn`, older `BVNNumber2`, `bvn1`, `bvn2`, `directorBvn`, `directorBvn1`, `directorBvn2` | top level and `directors[]` |
| Tax ID | `taxIDNo`, `taxIdNo`, `taxIDNumber`, `taxIdNumber`, `taxIdentificationNumber`, `taxidentificationNumber`, `taxId`, older `taxIDNumber2`, `taxIdNumber1/2` | top level and `directors[]` |
| ID document number | `idNumber`, `identificationNumber`, `intPassNo`, older `idNumber2`, `identificationNumber1/2` | top level and `directors[]` |
| Bank account | `accountNumber`, `accountNumber2`, `currentAccountNumber`, `domAccountNumber2`, `localAccountNumber`, `foreignAccountNumber` | top level |
| Company registration | `cacNumber`, `incorporationNumber`, `rcNumber`; `registrationNumber` **only in Brokers CDD** (`brokers-kyc`) — in motor and plant claims it is a vehicle plate | top level |
| VAT registration | `vatRegistrationNumber` | Partners CDD |
| NAICOM licence | `naicomNo`, older `naicomLicenseNumber` | Agents CDD, older Partners records |

Collections: `Individual-kyc-form`, `corporate-kyc-form`, `individual-nfiu-form`,
`corporate-nfiu-form`, `individual-kyc` (Individual CDD), `corporate-kyc` (Corporate and NAICOM
Corporate CDD), `partnersCDD` (Partners and NAICOM Partners CDD), `agentsCDD`, `brokers-kyc`,
the fallback `formSubmissions`, older `agents-kyc` / `partners-kyc`, and the three
`cms-*-submissions`.

**CMS forms** store answers under `answers.{key}` and keys are generated from question labels, so
key names can't be relied on. Each record carries `formId` and `cmsRevision`, so the server looks
up the revision's schema and protects fields whose `type` is `nin`, `bvn`, `cac`, `tin` or
`accountNumber` (or whose `verification` is one of those). Imported forms can only produce `text`
or `number` fields, so for them the same key-name rules as the legacy forms apply as a fallback.

**Not protected** (not identity or bank numbers): policy numbers, vehicle plates, bank names and
branches, phone numbers, names, dates of birth, addresses, email.

---

## 2. Decisions for the owner

1. **Company and licence numbers.** CAC/RC numbers are public record (the identity-list redaction
   deliberately leaves them alone), but the server identity check uses them.
   *Recommendation:* encrypt CAC/RC/incorporation numbers, tax IDs and VAT numbers; leave NAICOM
   licence numbers (`naicomNo`) in plain text, since they identify a licensed business, not a
   person. Say if you want those encrypted too; it is a one-line change.
2. **Staff tables show the same as today.** List routes decrypt, and the tables keep their current
   masking (`sensitiveDataMasking.ts`), so what staff see, search and export does not change.
   *Alternative:* list routes send only masked values (full numbers only on the record page and
   PDF). Safer, but staff could no longer search a table by a full CAC or tax number.
   *Recommendation:* keep today's behaviour for this change; tighten later if wanted.
3. **Browser edits move to the server.** The three inline-edit screens will save through a new
   server route that re-encrypts, and the Firestore rules will stop browsers updating KYC/CDD/NFIU
   records directly. Staff can still edit exactly the fields they edit today.

---

## 3. Design

### 3.1 Storage format

Each protected value stays at its key, replaced by a mask that shows only the last 4 characters
(`*******8901`). All the real values on that record are encrypted together into one field:

```
{
  NIN: "*******8901",
  accountNumber: "******4321",
  directors: [{ firstName: "Ada", BVNNumber: "*******5566", ... }],
  ...every other answer unchanged...
  protectedAnswers: {
    v: 1,
    encrypted: "<base64 AES-256-GCM ciphertext + tag>",
    iv: "<base64>",
    paths: ["NIN", "accountNumber", "directors[0].BVNNumber"]
  }
}
```

The ciphertext holds a JSON map of path → original value, so numbers stay numbers and strings
stay strings when restored. Why this shape:

- **Keys and form shape never change.** Every answer stays at its key, so nothing that lists or
  counts fields breaks.
- **Fails safe.** Any screen or cached browser tab not yet switched over sees a mask, never a
  crash and never the real number.
- **One encryption per record**, so there is no per-field overhead.
- **`paths` holds key names only, never values**, so the dry run and support can see what is
  protected without decrypting.

Empty answers are left as they are and aren't protected.

### 3.2 Server pieces (new: `apps/backend/server-utils/submissionProtection.cjs`)

- `sensitivePaths(collection, record, cmsSchema?)`: the classification in §1.3. It walks top-level
  keys and arrays of objects (`directors[]`), with `registrationNumber` only for `brokers-kyc`.
  For CMS records it uses the schema field types, with key-name rules as the fallback.
- `protectSubmission(record, ...)` returns the masked record plus `protectedAnswers`. Before
  returning, it decrypts its own output and checks it matches the input exactly. If it doesn't,
  it throws, and nothing is written.
- `revealSubmission(record)` returns the record with the real values put back and
  `protectedAnswers` removed. Records without `protectedAnswers` (all existing ones until
  migration) pass through unchanged. If decryption fails, it never crashes: it leaves the masks in
  place, adds `protectedAnswersUnreadable: true`, and logs the record id (never values).
- `encryption.cjs` gets `encryptJson` / `decryptJson` that don't write a
  `verification-audit-logs` document per call.

### 3.3 Write paths

- `/api/submit-form`: after `checkSubmissionIdentity` and `withServerIdentityDecision`, run
  `protectSubmission` on the answers before the transaction. The idempotency, guest index, emails
  and audit log are unchanged.
- `/api/form-cms/public/:formId/submit`: the same, on `answers`, using the published schema it
  already loaded.
- New `PATCH /api/forms/:collection/:id/answers`. Only roles that can update these records today
  (compliance, admin, super admin, plus claims staff for their own assigned claim collections)
  can use it. It refuses server-owned fields (`status`, `decision`, `decisionHistory`,
  `protectedAnswers`, `identityCheck`, `verified`, `ticketId`, owner fields), reveals the record,
  applies the change, re-protects it in a transaction, and writes an audit entry naming the keys
  changed (never values).
- `ENCRYPTION_KEY` is already mandatory (`src/config/env.cjs`). If encryption still fails at
  submit time, the customer gets an error and the form page keeps their answers so they can resend.
  We never store plain text as a fallback, and we never drop an answer.

### 3.4 Read paths

`GET /api/forms/:collection`, `GET /api/forms/:collection/:id` and `POST /api/forms/multiple` run
`revealSubmission` on each record after the existing access checks. `agents-kyc` and
`partners-kyc` are added to the collection allow-list (the access rules already treat them as
compliance collections) so their viewers can move to the API.

### 3.5 Browser changes

These screens switch from Firestore to the API: the seven KYC/CDD/NFIU tables,
`AdminUnifiedTable`, `FormViewer`, `AgentsCDDViewer`, `PartnersCDDViewer`, `CorporateCDDViewer`,
`UserFormViewer`. Tables use `POST /api/forms/multiple`, which already loads the whole collection
with the same date ordering they use today. The three edit screens save through the new PATCH
route. Rendering, masking, search, filters, CSV columns and PDF code are untouched: they receive
the same plain record they receive today. Deletes and the customer dashboard cards stay as they
are.

`firestore.rules`: client `update` becomes `false` on the KYC/CDD/NFIU collections and
`cms-compliance-submissions`, since all edits now go through the server. Read rules stay (the
dashboard cards still read directly, and a direct read now only sees masks).

### 3.6 What keeps working, and how it is checked

| Must keep working | Why it does | Test |
|---|---|---|
| Staff record views and PDFs | API reveals before sending; viewer and PDF code unchanged | Viewer component tests with API-shaped data; emulator check of GET `/:collection/:id` |
| Server identity check | Runs before encryption | Existing `identityTrust` tests plus a submit test asserting order |
| Duplicate detection | Doesn't read submissions | No change needed |
| Search and filtering in staff tables | Rows arrive revealed; table code unchanged | Table tests: search by full CAC number still finds the row |
| CSV exports | Built from revealed rows; same masking as today | CSV snapshot test |
| Decision and status emails | Never use these fields | Existing email tests |
| Customer's own record view | GET `/:collection/:id` already allows owners; reveals | Emulator test: owner yes, other customer 403 |
| No answer lost | Round-trip check on every write and in the migration | Property test over all 37 seed schemas and random answers |

---

## 4. Migration of existing records

Script `apps/backend/scripts/encrypt-submission-fields.cjs`, built on the existing
`checkTarget()` guard (`identityCleanup.cjs`, as used by `strip-plaintext-identity.cjs`).

- **Emulator only.** It refuses to run unless `FIRESTORE_EMULATOR_HOST` is set and the project id
  starts with `demo-`. There is no live-project switch in this delivery. Running it on the live
  project is a separate, later decision for the owner, after a managed Firestore export.
- **Dry run by default.** It reports, per collection: records scanned, records already protected,
  records to protect, and counts per key (key names only, never values).
- **`--apply`** writes one document per transaction: re-read, skip if already protected, protect,
  check the round trip, write. It is idempotent and safe to stop and re-run. Writes are batched
  and rate-limited, with a progress line per collection.
- **`--verify`** re-reads every protected record and confirms it decrypts. Anything unreadable is
  listed by id.

## 5. Rollout order (when the owner later deploys)

0. Owner (or whoever runs Google Cloud): create a Cloud KMS key ring and a symmetric key (e.g.
   `nem-forms / submission-kek`, automatic rotation every 90 days) in the same project; grant the
   backend's service account `roles/cloudkms.cryptoKeyEncrypterDecrypter` on that key only; set
   `SUBMISSION_KEK_PROVIDER=gcp-kms` and `SUBMISSION_KMS_KEY=projects/…/cryptoKeys/submission-kek`
   on the backend.

1. Deploy the server reveal and the browser switch-over. These are no-ops on today's plain records.
2. Turn on encryption for new submissions (`PROTECT_SUBMISSIONS=true`; on by default once
   step 1 is confirmed live).
3. Tighten the rules (no browser updates).
4. Run the migration: dry run, then apply, then verify.

The order means no screen ever receives a record it can't show.

## 6. Testing (local only)

- Unit and property tests for `submissionProtection.cjs`: classification per form, round trip over
  every seed schema, CMS type-based detection, tampered ciphertext, missing key, empty answers.
- Route tests with the existing `loadApp` helper: submit stores masks and `protectedAnswers`;
  staff and owner reads reveal; other customers and out-of-scope staff are refused; PATCH
  re-encrypts and refuses server fields.
- Browser tests (vitest): tables, viewers, CSV and PDF input using API-shaped data.
- Firebase emulator run (`firebase-tools` installed in the scratch area, project `demo-nemforms`):
  seed plain records, run the dry run, apply, verify, start the backend against the emulator, and
  exercise the routes and rules. The live project is never touched.

## 7. Out of scope / noted

- **Cloud drafts (`form-drafts`)** are written by the browser and turned off. The
  `fix/drafts-encryption-retention` branch is not on the remote; that work stays separate.
- **Key rotation:** `protectedAnswers.v` leaves room for it; not built now.
- `AdminUnifiedTable` has a status-change function that wrote `status` from the browser (which the
  rules forbid). It turned out to be unused (nothing calls it); it now calls the server status route
  in case it is wired up later.
- `POST /api/forms/multiple` used `orderBy('timestamp')`, which silently leaves out records without
  that field. It now reads the whole collection and sorts newest first in memory, so no record is
  left out of a table.

## 8. What was built, and how it was tested

Built:

| Piece | Where |
|---|---|
| Classification, envelope encryption, masks, Cloud KMS and local key providers | `apps/backend/server-utils/submissionProtection.cjs` |
| Encryption on submit (legacy and CMS forms) | `src/routes/forms.cjs` (`/api/submit-form`), `src/routes/formCms.cjs` |
| Masked lists, decrypted single record (audit-logged with a count), answer edit route | `src/routes/forms.cjs` (`GET /api/forms/:collection`, `POST /api/forms/multiple`, `GET /api/forms/:collection/:id`, `PATCH /api/forms/:collection/:id/answers`) |
| Key service set up once at start-up (warns in production without Cloud KMS) | `server.js` |
| Browser client for records | `src/services/submissionRecordsApi.ts` |
| Screens switched to it | the 7 KYC/CDD/NFIU tables, `AdminUnifiedTable` (Agents and Partners CDD), `FormViewer`, `AgentsCDDViewer`, `PartnersCDDViewer`, `CorporateCDDViewer`, `UserFormViewer` |
| Rules | `firestore.rules`: no browser updates to KYC/CDD/NFIU records; `protectedAnswers` server-only on claims |
| Migration (emulator only, dry run, apply, verify, rewrap) | `apps/backend/scripts/encrypt-submission-fields.cjs` |
| End-to-end check | `redesign/tools/check-submission-encryption.cjs` |

Configuration (backend):

| Variable | Meaning |
|---|---|
| `SUBMISSION_KEK_PROVIDER` | `gcp-kms` (production) or `local` (default; emulators, tests, switch-over) |
| `SUBMISSION_KMS_KEY` | Cloud KMS CryptoKey resource name, e.g. `projects/<p>/locations/<l>/keyRings/nem-forms/cryptoKeys/submission-kek` |
| `PROTECT_SUBMISSIONS` | `off` stops encrypting new submissions (reading encrypted ones still works). Default on |
| `ENCRYPTION_KEY` | Unchanged. Also the source of the local key-encryption key, and needed to read records wrapped with it until they are re-wrapped |

Tested (all locally; the live project was never touched):

- Unit tests: 20 in `submissionProtection.test.cjs`, including a round trip over all 37 seed forms;
  a check that every seed field typed nin/bvn/cac/tin/accountNumber is caught by key name alone;
  tampering, wrong key, records copied to another id or collection, the Cloud KMS path (with a fake
  KMS client) including CRC32C checks, and Timestamps kept intact. The full backend suite passes
  (404 tests), as does the frontend critical suite (new `submissionRecordsApi.test.ts`; rules
  regression updated for the stricter rules).
- Firebase emulators (project `demo-nemforms`, seeded with 153 plain records across 35 collections):
  - dry run: 60 KYC/CDD/NFIU records to protect, 93 claims with nothing to protect, and the motor
    claims' vehicle `registrationNumber` correctly left alone;
  - `--apply` wrote 60 records, `--verify` found all 60 readable, and a second `--apply` wrote
    nothing;
  - all 153 records decrypt to exactly the data that was there before the migration, and none of the
    463 identity and bank values appears anywhere in the stored records;
  - API, 27 checks: lists masked with no ciphertext; record page decrypted for compliance and
    admin; refused for a motor claims officer and another customer; the owner sees their own record;
    edits re-encrypt and server-owned fields are refused; a new submission is stored masked, the
    server identity check still ran on the real NIN, and the customer sees their real numbers; a
    compliance browser's direct Firestore update is refused, and a direct read sees only masks;
  - audit log: views record `protectedFieldsRevealed` (a count) and edits record the field name;
    no values;
  - browser (Playwright, as compliance and as a customer): all 9 tables and 5 record pages render
    without errors. Each table's CSV export has masks only (none of 398 real values, no
    "[object Object]"), and the record pages show the real numbers.

Not tested end to end: a stand-alone CMS form submission (the seed has no published stand-alone
form; the CMS path is covered by unit tests), and real Google Cloud KMS (needs the owner's
project).
