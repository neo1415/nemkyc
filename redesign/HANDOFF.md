# NEM Forms redesign: hand-off

This file is for anyone (person or Claude session) picking up the redesign on branch
`redesign/platform-audit-31kc1c`. It records what the owner asked for, what was decided, what is
built, how to run and check it, and what is left. Read it top to bottom before changing anything.

Last updated: 2026-12-13, after the sandbox proof run (live-path, analytics attribution, rejection
reasons, claim photos/videos, staff settings, cloud drafts, document-to-form import).

---

## Go-live checklist (2026-12-13; read this first)

### What the sandbox proves
Every path runs the production code; only the far end is swapped:
- **Firebase:** the official emulators, with the same `firestore.rules` and `storage.rules` you deploy.
- **NIN, CAC and Document AI:** the real provider clients call `redesign/tools/fake-providers/`, which speaks each provider's wire format (HTTPS for Datapro and VerifyData, real gRPC with TLS for Document AI) and rejects wrong keys the same way the providers do.
- **Email:** real SMTP through nodemailer, into a local sink.
- **Gemini:** the real adapter against a fake `generateContent` server.

E2E scripts, all green on the final branch: live-path 86, rules-matrix 1120, security-high 58, email-delivery 35, decision-email 29, support-tickets 39, identity-trust 30, registration-wall 33, smart-claims-engine 30, new-features (all sections), form-ai-import (Gemini path included), and the remaining PASS/FAIL scripts listed in `redesign/tools/e2e/README.md`.

Unit tests: `npm test` (`test:critical` plus backend) and `npm run test:all` (the full vitest suite).

**What only the first live call can confirm:**
- the keys are valid and funded;
- Datapro's "not found" and "no balance" bodies;
- which of Datapro's `birthdate` and `DateOfBirth` fields is correct;
- whether a provider bills a "not found" lookup.

See the 5-minute check below.

### Backend env (Render)
**Required:**
- `NODE_ENV=production`
- the Firebase service account vars
- `ENCRYPTION_KEY`, `CSRF_SECRET`, `EVENTS_IP_SALT`
- `FRONTEND_URL`
- `VITE_FIREBASE_API_KEY` or `FIREBASE_WEB_API_KEY` (needed for password change)
- `EMAIL_HOST`, `EMAIL_PORT`, `EMAIL_USER`, `EMAIL_PASS`
- Identity: `VERIFICATION_MODE=datapro`, `DATAPRO_SERVICE_ID`, `VERIFYDATA_SECRET_KEY`
- Document AI: `GOOGLE_APPLICATION_CREDENTIALS` or `GOOGLE_CREDENTIALS_JSON`, `GOOGLE_CLOUD_PROJECT_ID`, `DOCUMENT_AI_LOCATION` (us or eu), `DOCUMENT_AI_PROCESSOR_ID`

**Costs** (all prices are read from `server-utils/costCalculator.cjs`):
- `NIN_VERIFICATION_COST`, `CAC_VERIFICATION_COST` (default 100 each)
- `DOCUMENT_AI_COST_PER_PAGE` (cost shows empty without it)

**Form import (optional):**
- `FORM_AI_PROVIDER=gemini`, `GEMINI_API_KEY`, `GEMINI_MODEL` (default `gemini-2.5-flash`)
- Without these, a free rule-based reader drafts the form.

**Staff sign-in code by email (on by default):**
- `STAFF_EMAIL_2FA=on` (the default when unset). After their password, staff (claims, compliance, admin, super admin) get a 6-digit code by email from the normal sender (Resend or SMTP). Brokers and customers are never asked.
- **Before go-live, check staff can receive it:** sign in once as each staff role on staging and confirm the "Your NEM Forms sign-in code" email arrives (and is not in junk). The very first super admin gets the code at their own account email like everyone else.
- **Emergency kill switch:** if email sending breaks, set `STAFF_EMAIL_2FA=off` and redeploy/restart the backend; staff then sign in with their password only. Set it back to `on` once email works. Watch the logs for `STAFF SIGN-IN CODE EMAIL FAILED`.
- Codes and remembered devices are signed with a key derived from `CSRF_SECRET` (or `STAFF_2FA_SECRET` if set). Changing that secret forgets every remembered device.
- One person's code can be turned off by themselves (Settings > Two-step sign-in) or by a super admin (Admin > Users > "Turn off sign-in code"). Both are recorded in the audit log and the events log.
**Retention (optional; the defaults are the decided values):**
- `RETENTION_DRAFT_DAYS=30`: unfinished forms in a customer's account are deleted 30 days after the last save. The dashboard says "Unfinished forms are kept for 30 days."
- `RETENTION_UNATTACHED_UPLOAD_DAYS=7`: files uploaded (documents, claim photos and videos) but never sent with a form are deleted after 7 days. Attached files are never deleted; files uploaded before this release have no registry record and are never touched.
- `CLEANUP_JOB=on` (default). `dry-run` logs what it would delete and deletes nothing; `off` stops it. The job runs hourly inside the backend, one instance at a time (lease in `retention-locks`), and also deletes expired `rate-limit-counters`, `bulk-verification-jobs` and `verified-identities`, so it works with no TTL policy.
- `ENCRYPTION_KEY` now also encrypts the answers in unfinished forms. Never change it once live.

**Never set in production:**
- `MOCK_IDENTITY_PROVIDERS`, `SKIP_EMAIL_VERIFY`, `EMAIL_SUPPRESS_PATTERN`
- the `*_API_URL` / `*_API_BASE_URL` / `DOCUMENT_AI_API_ENDPOINT` overrides (they exist only to point at the fakes)
- any `*_EMULATOR_HOST`

**Hosting:** the host/proxy must allow request bodies up to about 55 MB, because claim videos are capped at 50 MB.

### Frontend env (build)
- The Firebase web config.
- `VITE_API_BASE_URL`.
- `VITE_FEATURE_FORM_CMS=true` if staff should use the Form CMS.
- `VITE_FORM_ENGINE_FORMS`: unset means all five Smart claims use the engine.
- Turnstile site key: the owner chose to add it later. Guest forms skip the human check until `TURNSTILE_SECRET_KEY` and the site key are both set.

### Deploy order
1. `firebase deploy --only firestore:rules,storage`.
2. Deploy the backend.
3. Deploy the frontend.

New rules cover `form-drafts` (now server only: the browser goes through `/api/drafts`), `upload-registry` and `retention-locks` (server only), `staff-settings`, the `cms-*-submissions` collections, the server-only decision fields, and `claim-evidence/` in Storage. Deploy the rules and the backend together: a frontend from this release saves drafts only through the backend.

### Console settings
- **Retention needs no console set-up.** The backend's hourly clean-up deletes expired drafts (30 days), unattached uploads (7 days) and expired temporary records (see "Retention" above).
- **Firestore TTL policies (optional, belt and braces):**
  - `verified-identities.expiresAt`
  - `rate-limit-counters.expireAt`
  - `bulk-verification-jobs.expireAt`
  - `form-drafts.expireAt`
  - Do **not** add one on `upload-registry`: it would drop the record and leave the file behind (the backend deletes both).
- **No Storage lifecycle rule:** unattached `claim-evidence/` and document uploads are deleted by the backend through `upload-registry`, which knows which files are attached. A bucket-wide age rule would delete attached files.
- **Authentication:** password policy 12+ characters, plus email enumeration protection.

### First live call (5 minutes, with real keys)
1. The startup log shows "Verification mode: datapro" and no "MOCK IDENTITY PROVIDERS ACTIVE" banner.
2. As admin, open the dashboard or `POST /api/health/check`; both providers show "up".
3. Verify your own NIN once through a test identity link. Expect "Your details are confirmed".
   - The newest `api-usage-logs` datapro row should show `mock:false`, `cost:100`, `success:true`, and a masked NIN.
   - If it is refused as a date-of-birth mismatch, compare Datapro's `birthdate` with `DateOfBirth`.
4. Verify one real RC number the same way (a `verifydata` row).
5. Upload one real CAC certificate. The name and RC number are read, and a `document-ai-usage` row shows its pages.
6. Type a made-up NIN. Expect "We couldn't find this NIN" and a ₦0 `NIN_NOT_FOUND` row.
7. The newest `verification-audit-logs` row has no names, date of birth or full NIN.
8. Submit one claim with a photo to an address you own, reject it with a reason as compliance or claims staff, and check the email shows the reason.

### Known limits (decided or waiting for the owner)
- **Cloud drafts** (signed-in customers) are encrypted at rest by the backend (AES-256-GCM with `ENCRYPTION_KEY`) and only the owner can read them, through `/api/drafts`. The device copy (guests, and signed-in customers' local copy) stays AES-GCM encrypted in the browser and is never written readable. Cloud drafts were never on `main`, so there is nothing to migrate.
- **Submission answers** (legacy forms and Form CMS forms) are stored as answered, including NIN, BVN and bank account numbers, protected by the rules and Firestore's storage encryption. Encrypting those fields at the application level touches staff views, PDFs, search and duplicate checks: an owner decision, not done in this release.
- **Remediation** calls Paystack directly and has no fake. A Paystack outage still uses up a customer's try (see section 5).
- **Imported (Form CMS) forms** use Processing / Approved / Rejected, not the claim lifecycle. Guests get no confirmation email; the success screen shows the reference.
- **HEIC photos** preview only in Safari; other browsers offer a download.

---

## 1. Ground rules (from the owner; do not relax them)

1. **The live Firebase project is off limits.** `.env.local` points at production. Never submit
   test data, never seed it, never run scripts against it. All work is tested on the local
   emulators (`demo-nemforms`, see `tools/EMULATOR.md`). The owner plans to create a separate
   staging Firebase project; until then, emulators only.
2. **Branches.** Work and push only on `redesign/platform-audit-31kc1c`. Never push to `main`.
   No pull request unless the owner asks.
3. **Deliverables live in `redesign/`.** `/docs` is gitignored.
4. **Forms: keep required/optional behaviour exactly as it is today.** The owner said "you cannot
   afford to make a mistake". Any change to which fields are required is a bug unless the owner
   approved it. **No answer may be lost or hidden**: `redesign/FORM-DATA-COVERAGE.md` explains the
   checks (`redesign/tools/form-field-audit.mjs`, the migration test, `formDataCoverage.test.ts`).
   Any new staff record screen must show every saved answer, including ones it has no layout for.
5. **Ask the owner first** before: AI features, the proposal intake layer, using production data,
   sending email to real customers, paid APIs (NIN/CAC providers, SMS, WhatsApp, Document AI),
   seeding with `--allow-production`, and a Supabase migration.
6. **Never type the owner's password** anywhere, and do not ask for it.
7. **Code quality bar:** "Google level code reviewer". Simple, small, readable, tested. Plain
   words in the UI (many customers are on phones over slow Nigerian networks).
8. **Design bar:** the owner rejected work that looked like generic AI "slop". Use real photos
   (stock is approved: "you can use stock photos"), real content (real claim types, real phone
   numbers), no decorative filler, no fake stats.
9. **Autonomy:** the owner said "just keep doing everything, keep building, make decisions and you
   can run them by me later". Record every decision you make in section 6 below so the owner can
   review them.

## 2. Decisions already made

| Decision | Why | Status |
| --- | --- | --- |
| Stay on Vite + React + Express + Firebase. No Next.js now. | The app is a signed-in tool plus forms; SSR buys little, and a framework move would stall every fix. Revisit after the Form CMS owns the forms. | Owner did not object; proceeded. |
| No Supabase migration now. | Data access is spread across client SDK calls and rules. Move only once all reads go through the backend. See `SUPABASE-FEASIBILITY.md`. | Owner: "If not, then that's also cool." |
| Build in the same codebase, behind flags where risky. | Owner wants to test the real thing on localhost. | Done. |
| Stock photos from Unsplash (Unsplash License). | Owner approved stock photos. Credits in `public/images/landing/CREDITS.md`. | Done. |
| S-01: the exchange-token fallback never grants a role; a claimed role becomes `roleRequest` for an admin. | Closes self-made brokers without locking out real brokers. | Done. Side effect: old staff accounts that exist only in `users` become `default` until an admin sets their role. Tell the owner. |
| S-02: untrusted callers send their details (`match`) and get a match verdict only; trusted roles (broker, compliance, admin, super admin) get records minus phone, birthplace, photo, signature. | Stops the NIN lookup oracle. | Done. Side effect: signed-in ordinary customers no longer get autofill from their NIN; the form says "We'll check this number against your details when you submit." |
| S-03: kept `/api/cac-documents/decrypt`, but it now takes a storage path only, checks the caller may access that entry, reads the file itself, and audit-logs. Storage rules limit brokers to their own lists. `/encrypt` left in place. | The CAC viewer depends on decrypt; a path-and-ownership check removes the "decrypt anything" oracle without a rewrite. | Done. `/encrypt` is still an oracle for encrypting arbitrary data (low impact); remove when the CAC upload path is moved server-side. |
| L-03: empty optional dates/emails/phones are valid in `src/utils/validation.ts`; the two claim forms with broken conditions were fixed. | About 10 claim forms could not be submitted. | Done, with tests. |
| S-05/S-06/S-07/S-11/S-12/S-19 (branch `wip/security-high`): revoked-token checks, `userroles.disabled`, sessions ended on disable/role change/delete; staff scope in `apps/backend/src/lib/formAccess.cjs` mirrored in both rules files; hard delete admin-only; `/api/update-claim-status` removed; audit logs server-write-only, `/api/audit/*` signed-in only; no rules catch-all; advanced events log super admin only. | Audit "Now" items 4-6 and S-19. | Done, tests and `e2e/security-high.cjs` (56 checks). Side effects: compliance loses claim access (UI never showed it); claims officers lose KYC/CDD/NFIU; client-side CAC audit writes now fail silently (backend logs remain); guest form-view audit events are no longer recorded; a claims officer with no assignment still sees every claim type **(decide later: owner)**. |
| Form CMS routes are visible in development, or when `VITE_FEATURE_FORM_CMS=true`. | Not ready for production staff yet. | Done. |
| Customer password change requires the current password (re-authentication). | Audit S-16; Firebase also requires a recent sign-in. | Done. |
| S-04: staff two-step sign-in uses Firebase TOTP (authenticator app), not SMS. Backend env `MFA_REQUIRED_ROLES` (comma list of staff roles; empty = nobody) is the only switch; the browser asks the backend, so there is no second front-end flag to keep in step. | TOTP is free, works offline, and avoids SMS costs and SIM-swap risk. One flag cannot drift. | Done on branch `wip/staff-mfa`, off by default. **(decide later: owner)** which roles and when. |
| S-04: with a role listed, `/api/exchange-token` gives no session without `firebase.sign_in_second_factor`, sessions record the factor, and `requireAuth` answers 403 `MFA_REQUIRED` on **every** authenticated route for that role (not only `requireRole` routes), because several `requireAuth`-only handlers grant staff access by role inside. | Closes the gap without auditing every handler. Side effect: an un-enrolled staff user cannot even change their password until they set up the app. | Done. |
| S-04: a super admin can turn off another user's two-step sign-in (users table, "Turn off two-step"), audit-logged as `MFA_RESET_BY_ADMIN`. Not their own: another super admin, or the Firebase console, must. | A stolen session cannot remove the factor that protects it. | Done. **(decide later: owner)** if there is only one super admin, recovery is the Firebase console. |
| S-04: deleted the dead phone-MFA pages (`/auth/mfa/*`, `MFAEnrollment`, `MFAVerification`, `MFAModal`, `MFAHelper`), `POST /api/login` (custom tokens; nothing called it) and the `/api/auth/verify-mfa` limiter for a route that never existed. | Audit S-04/U-07. | Done. Accounts with an old **phone** factor now see "ask a super admin to turn off two-step sign-in" at the code step, instead of being refused outright. |
| QR codes are drawn in the browser with `uqr` (0.1.2, MIT, no dependencies). | The TOTP secret must never go to a third-party QR image service. | Done. New dependency: run `npm install` after pulling. |
| S-08: the server decides and saves "verified" at submit, from the registry result it already holds; the browser's flag is discarded; the matcher fails closed. Forms that do not pass are saved and flagged for a manual check, never rejected. | A customer could mark their own form verified. | Done on branch `wip/identity-trust` (not merged). Ten owner decisions in `IDENTITY-DATA.md` section 4. |
| S-10: uploaded NIN/BVN/CAC columns are stored masked (last 4) with one encrypted copy; cached registry results keep only the used fields and expire after 30 days. | Plain numbers sat beside the encrypted ones. | Done on `wip/identity-trust`. Owner must (a) approve the clean-up script for old data and (b) switch on Firestore TTL. See `IDENTITY-DATA.md`. |

## 3. What is built (commits on this branch, oldest first)

| Commit | What |
| --- | --- |
| `71141ca`, `a8c90f4`, `e2bff86` | Audits A and B, research, field inventories for every form, screenshots of every screen and role, design canvas source. |
| `8334a6f`, `00d91a1` | `src/formEngine`: one form schema, rules, validation, legacy converter and a parity check against the old forms; customer form renderer and field components; dev preview. |
| `e0068c2` | Form CMS backend (`apps/backend/src/routes/formCms.cjs`): revisions, drafts, approval, publish, server-side validation. |
| `6d8b573` | Form CMS staff editor (`src/pages/admin/cms/FormCmsEditor.tsx`): Build / Logic & checks / Publish, autosave, undo, phone preview, "Try it", version history and restore, conflict detection (`draftSeq`, 409 on clash). |
| `38fd35c` | `AUDIT.md` (60 findings: 4 critical, 19 high, 28 medium, 9 low), `ANALYTICS-BUGS.md`, `REGISTRATION-WALL.md`, `SUPABASE-FEASIBILITY.md`. |
| `caa1ed0` | The four critical fixes: S-01, S-02, S-03, L-03 (details in section 2 and in the commit message). |
| `9bb0231`, `0e4a3ca` | Landing page (`src/pages/Index.tsx`, `src/pages/landing/photos.ts`, `public/images/landing/`): claims grouped by type with real links, "How a claim works", compliance forms, "Talk to a person" with real contacts. |
| `77c77f1` | Customer dashboard (`src/pages/dashboard/UserDashboard.tsx`, `src/components/dashboard/customer/`): "Needs your attention" first, claims with a 5-step progress bar, KYC/CDD/NFIU forms, finished claims folded away, Account tab with password change, Identity tab for brokers. |

Where things live:

- **Design canvas** (all proposed screens): private artifact
  https://claude.ai/artifact/BGcjadZ3BYh8M9TxpBrrjo. Source: `redesign/design-canvas/`
  (`gen-*.cjs` generate `project/*.dc.html`). The owner called some of it "slop", so treat it as a
  reference for structure, not for look. The staff screens were judged "not that bad"; the
  customer ones were not.
- **Screenshots of the current app**, every role and route: `redesign/screens/auth/<role>/`,
  `redesign/screens/public/`.
- **Audit**: `redesign/AUDIT.md` is the reconciled list; its section 6 is the remediation plan.
  Raw inputs: `redesign/audit/`.
- **Form inventories**: `redesign/inventory/*.json` (every field of every form, required or not).
- **Form schema spec**: `redesign/form-schema-spec.md`.

## 4. How to run and check things

Everything is in `redesign/tools/EMULATOR.md`. In short:

1. One-time setup outside the repo: firebase-tools in a scratch folder, symlinked rules, and
   `bash redesign/tools/make-emulator-env.sh <dir>` to make a fake backend env.
2. Start the emulators (Auth 9099, Firestore 8080, Storage 9199).
3. Start the backend: `node --env-file=<dir>/backend.env apps/backend/server.js` (port 3002).
4. Seed: `node --env-file=<dir>/backend.env redesign/tools/seed-emulator.cjs`. Password for every
   seeded user: `Emulator-Only-Pass-1!`. Customer with claims: `adaeze.okafor@example.com`; empty
   customer: `new.customer@example.com`; staff accounts are listed in EMULATOR.md.
   The seed wipes the emulator, so seed the Form CMS forms after it:
   `cd apps/backend && FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 GCLOUD_PROJECT=demo-nemforms node scripts/seed-form-cms.cjs`.
5. Start Vite with the env block in EMULATOR.md step 4 (port 5173). Open
   **http://localhost:5173** (not 127.0.0.1: the backend's CORS allows `localhost` only).

Notes for cloud sessions: background jobs stop after about 2 hours and the emulators keep data
in memory, so re-seed after a restart. Playwright needs `NODE_PATH=$(npm root -g)`.

Checks to run before every commit:

| Command | Expected today |
| --- | --- |
| `npm run -s test:critical` | 61 files, 934 tests pass (with `wip/form-engine-smart-claims`; 58 files, 799 without). |
| `cd apps/backend && npm test` | 234 pass. |
| `npx tsc --noEmit -p tsconfig.app.json` and `npm run -s typecheck:test` | 0 errors each, both under `strict` (P-05). |
| The CAC test files (full `npx vitest run`) | 18–19 CAC test files were already failing before this work, `encryptionService.test.ts` has 4 old failures and `kyc-nfiu-separation` 70. To tell old failures from new ones, run the same files in a temporary `git worktree` of the previous commit (symlink `node_modules`); do not `git stash`. |
| End-to-end and screenshot scripts | See `redesign/tools/e2e/README.md`. `critical-fixes.cjs` must stay 16/16. |

## 5. What the owner needs to do to ship the fixes

The critical fixes are on this branch only. To put them live (staging first):

1. Create the staging Firebase project and point a copy of the app at it.
2. Deploy rules: `firebase deploy --only firestore:rules,storage` (staging, then production).
3. Deploy the backend (`apps/backend`) and the frontend together: the CAC viewer and the NIN
   autofill changed on both sides.
4. After deploying, check in the admin users screen for staff whose role became `default` (S-01
   side effect) and any pending `roleRequest`s, and set their roles.
5. Identity data (`IDENTITY-DATA.md`, once `wip/identity-trust` is merged and deployed): switch on
   the Firestore TTL policy for `verified-identities.expiresAt`, and approve (or not) a run of
   `apps/backend/scripts/strip-plaintext-identity.cjs` on old data. It has only ever been run on
   the emulator.

6. **Identity list and remediation batch counters** were wrong (customers who confirmed stayed counted
   as "link sent"; approved or rejected records were counted nowhere). After deploying the backend, run once (dry run first, then `--write`; it only
   rewrites the counters on each list and batch):
   `node apps/backend/scripts/recount-list-counters.cjs --allow-production [--write]`

7. **Questions from S-26.** (a) Is `public/salvage-presentation.html` (an internal "Salvage
   Management System" deck, public at the site root) meant to be public? If not, delete it.
   (b) Does any other site show these forms inside an iframe? If not, add
   `Content-Security-Policy: frame-ancestors 'self'` to `firebase.json` hosting headers. A full CSP
   needs a test against Turnstile, Firebase and the fonts first.

8. **Unattached uploads (S-22).** Files uploaded by a guest who then never submits stay in Storage.
   A bucket lifecycle rule (Cloud Console, Storage, the bucket, Lifecycle) can delete them, but
   uploads currently go straight to each form's folder, so a rule cannot tell them apart. Decide
   whether to move guest uploads to an `incoming/` folder that is moved on submission (code work)
   and then add "delete after 7 days" on `incoming/`.

9. **Sign-in abuse (S-21).** (a) Firebase Console, Authentication, Settings: turn on a password
   policy (12+ characters) and email enumeration protection; password guessing goes straight to
   Firebase, so the backend cannot limit it. (b) Set `TURNSTILE_SECRET_KEY` (backend) and the site
   key (frontend) so guest forms need the human check; without them it is off. (c) The rate-limit
   and guest counters are now kept in Firestore in production (P-08), so a deploy no longer resets
   them and every instance shares them; no Redis is needed. Turn on a TTL policy on `expireAt` for
   the `rate-limit-counters` and `bulk-verification-jobs` collections (Firebase Console,
   Firestore, Time-to-live) so old documents are deleted on their own.

10. **Passwords (S-16).** (a) The backend needs the public web API key to check a current
    password: `VITE_FIREBASE_API_KEY` (already in `apps/backend/.env.example`) or
    `FIREBASE_WEB_API_KEY`. Without it, password change answers "unavailable". (b) Staff whose
    temporary password has already expired and who never changed it can no longer sign in; send
    them a new one from the users screen. (c) Temporary passwords are still sent by email. Firebase
    can send a set-your-password link instead (`generatePasswordResetLink`); it changes the welcome
    email staff receive, so it waits for your go-ahead.

11. **Encryption keys (S-27, Low, not started on purpose).** One `ENCRYPTION_KEY` both encrypts
    NIN/BVN/CAC numbers and keys the cache hashes, and ciphertexts carry no key id, so the key
    cannot be rotated. The fix touches every stored number, so it needs a planned window:
    (1) derive two keys from `ENCRYPTION_KEY` with HKDF (one to encrypt, one to hash) and write a
    `keyId` on new ciphertexts, reading old ones without it; (2) a script, dry run first, that
    re-encrypts old values and re-hashes `verified-identities`; (3) store a keyed hash on each
    verified identity entry so the duplicate check queries it instead of decrypting every verified
    entry on each check (`server-utils/duplicateDetector.cjs`), with a back-fill. Say when you want
    it; it is about a day with the migration rehearsed on the emulator.

12. **Claim statuses (L-10).** The admin tables for Livestock, Fishery, Farm Property, Poultry,
    Yield Index and Multi-Peril Crop write `status` straight to Firestore, outside the claim
    lifecycle, and "approved" there means "offer issued" in the lifecycle. Decide what each table's
    buttons should mean in lifecycle terms (approve = issue offer? settle?); then they can go through
    `POST /api/claims/:collection/:id/transition` and the rules can stop direct status writes.
13. **Remediation for compliance staff (L-13).** Compliance staff were routed to the identity
    remediation pages, but every remediation API admits only admins, so the pages failed. They are
    now routed to "unauthorized" like the API. If compliance should run remediation, change
    `remediation` in `src/config/staffAccess.ts` and the remediation routes' guard to
    `requireCompliance` together (the test `staffAccess.test.ts` checks they match).
14. **Pre-selected answers and unchecked uploads (U-05).** Most claim forms start their Yes/No
    questions on "No", so a "required" question counts as answered when the customer never
    touched it, and Fire & Special Perils marks document uploads as required without checking
    them. Removing the defaults (or checking the uploads) changes which answers a customer must
    give, which ground rule 4 reserves for you. Recommended: no default on factual Yes/No
    questions, and the Fire uploads checked as their labels say; both best done as the forms
    move to the form engine.
15. **Declaration wording (U-05).** The KYC, CDD and NFIU declarations end "the policy shall be
    cancelled and the claim shall be forfeited", although these forms are not claims. It is legal
    text, so it was left as it is; please have it checked.
16. **Verification email on sign-up (U-07).** New accounts are never asked to prove their email
    (`emailVerified` stays false). The pages to handle the link already exist (`/resetpassword`
    shows "Email verified"); sending it is a new email to customers, so it waits for you. The
    password rule (12 characters with required symbol types) is item 9.
17. **IP geolocation (P-02).** With `ENABLE_IP_GEOLOCATION=true` the events log sends visitors'
    IP addresses to ip-api.com over plain HTTP (the free tier has no HTTPS). It is now looked up
    once a day per address and never for private addresses, but it is still a third party
    receiving customer IPs. Choose: turn it off, or use an offline database (MaxMind GeoLite2,
    which needs a free licence key) or a paid HTTPS service.
18. **Owning a submission by email (S-13).** Typed emails no longer grant access (done, see
    section 6). What is left: a customer whose account email matches `submittedBy` still owns the
    submission even if they never proved that email, in the backend and in `firestore.rules`
    (`isOwner`). Anyone can create a password account for any address, so whoever signs up first
    with a customer's address can read that customer's older submissions (new ones also carry the
    uid). Requiring a verified email would lock out today's unverified customers from their
    older submissions until they verify, so it goes with item 16: send the verification email
    first, then require `email_verified` for the email path.

### Staff sign-in code by email (default second step, `STAFF_EMAIL_2FA`)

On unless `STAFF_EMAIL_2FA=off`. How it works (`apps/backend/src/lib/staffEmailTwoStep.cjs`,
`src/routes/secondStep.cjs`, screen `src/components/auth/EmailCodeStep.tsx`):

- After the Firebase password sign-in, `/api/exchange-token` mints the session as `secondStep:
  'pending'` and emails a 6-digit code. Until it is entered, `requireAuth` answers 403
  `SECOND_STEP_REQUIRED` on **every** authenticated route, for the session cookie and for Bearer ID
  tokens alike (the same enforcement point as S-04). Only `GET /api/auth/second-step` and `POST
  /api/auth/second-step/{start,resend,verify}` let a pending sign-in through; logout needs no sign-in.
- A sign-in is identified by uid plus the ID token's `auth_time`; a verified one gets a "pass" in
  `staff-second-step-passes` for 12 hours (after that the code screen comes back, or a remembered
  device lets it through). A new password sign-in always needs its own code.
- Codes: only an HMAC is stored (`staff-second-step-codes`), 10 minutes, once, 5 tries. Sends: 1 per
  30 seconds and 5 per 15 minutes per user. Every send, failed send, wrong code and success is in the
  audit log (`STAFF_2FA_*`). Outside production the code is also printed to the backend console.
- "Remember this device" (ticked by default): a signed httpOnly cookie `nem_trusted_device` (path
  `/api`, SameSite None+Secure in production, Lax on localhost) bound to the uid, with a record in
  `staff-remembered-devices`. Forgotten by "Forget remembered devices" in Settings, by any password
  change (server routes delete the records; a reset done in the browser is caught because the device
  must be newer than Firebase's `tokensValidAfterTime`) and by turning the code off.
- Off for one person: their own switch in Settings, or a super admin in Admin > Users (not for their
  own row; they use Settings). Stored server-side in `staff-settings/{uid}.twoStep`; logged as
  `STAFF_2FA_TURNED_{OFF,ON}_BY_{USER,ADMIN}` and in the events log as `staff-two-step-off/on`.
- A TOTP factor (below) counts as the second step: such sign-ins are not sent a code.
- The new collections have no `match` block in `firestore.rules`, so the browser cannot read them.
- Not covered (same as TOTP): Firestore and Storage rules do not check the second step, so a pending
  staff account can still read what the rules allow directly with the client SDK. **(decide later: owner)**
- Testing: the emulator env from `make-emulator-env.sh` sets `STAFF_EMAIL_2FA=off` so the seed and the
  older e2e scripts (which sign in as staff with a bare ID token) keep working; `e2e/staff-email-2fa.cjs`
  runs its own backend with it on and reads the code from a local SMTP sink.

### Turning on two-step sign-in with an authenticator app (optional, S-04, branch `wip/staff-mfa`)

The emailed code above is the default. An authenticator app (TOTP) can be required in addition for
chosen roles:

Nothing changes until step 4; with `MFA_REQUIRED_ROLES` empty nobody is asked. Do it on staging
first, then production.

1. **Upgrade the project to Identity Platform** (needed for TOTP): Firebase console >
   Authentication > Settings > "Upgrade to Firebase Authentication with Identity Platform". It needs
   the Blaze plan; the free tier covers 50,000 monthly active users.
2. **Turn on TOTP.** There is no console switch for TOTP; use the API (owner's own `gcloud` login):
   ```bash
   PROJECT_ID=your-project-id
   # Look first: this call replaces the whole "mfa" block, so keep any SMS setting you rely on.
   curl -s "https://identitytoolkit.googleapis.com/admin/v2/projects/$PROJECT_ID/config" \
     -H "Authorization: Bearer $(gcloud auth print-access-token)" -H "X-Goog-User-Project: $PROJECT_ID" | grep -A12 '"mfa"'
   curl -X PATCH "https://identitytoolkit.googleapis.com/admin/v2/projects/$PROJECT_ID/config?updateMask=mfa" \
     -H "Authorization: Bearer $(gcloud auth print-access-token)" -H "X-Goog-User-Project: $PROJECT_ID" \
     -H "Content-Type: application/json" \
     -d '{"mfa":{"providerConfigs":[{"state":"ENABLED","totpProviderConfig":{"adjacentIntervals":5}}]}}'
   ```
   (`adjacentIntervals: 5` accepts codes up to 2.5 minutes early or late, for phones with a wrong
   clock.) The same can be done with the Admin SDK: `projectConfigManager().updateProjectConfig(...)`.
3. **Email check.** Firebase only adds a factor to an account with a **verified email**. Accounts
   made in the admin users screen start unverified; the set-up screen sends the verification email
   itself and waits, so staff need to be able to receive Firebase's email (Authentication >
   Templates; check the sender is not blocked).
4. **Tell staff**, then deploy the backend with `MFA_REQUIRED_ROLES=super admin,admin`. At their next
   sign-in (or their next page load) they see "Set up two-step sign-in": a QR code, the key as text,
   and a 6-digit code box. Later add `compliance,claims`. Brokers and customers cannot be listed.
5. **Lost phone:** another super admin opens Admin > Users and presses "Turn off two-step" on that
   person (or Firebase console > Authentication > Users > the user > remove the factor).
6. **Not covered yet:** Firestore and Storage rules do not check the second factor, so an
   un-enrolled staff account can still read what the rules allow directly with the client SDK. The
   rules could require `request.auth.token.firebase.sign_in_second_factor != null` for staff once
   every staff role is enrolled. **(decide later: owner)**

Testing note: the Auth emulator (firebase-tools 13.35 and 15.38) does **not** support TOTP
(`generateSecret` fails with "Missing phoneEnrollmentInfo"), so the TOTP screens are covered by unit
tests with Firebase mocked (`src/__tests__/staffTwoStep*.test.tsx`) and the backend by
`apps/backend/server-utils/__tests__/staffMfa.test.cjs`. On the emulator (phone factor) the ID token
returned by enrolment already carries `sign_in_second_factor`, so after set-up the user carries on
without signing in again; if production differs, the app signs them out and asks them to sign in
with a code.

## 6. To do, in order

Decisions made without the owner are marked **(decide later: owner)**. Add to this list as you go.

Status on 2026-12-08: everything below marked **Done** is merged into this branch and passes
`test:critical`, the backend tests and every script in `tools/e2e/` (run on the merged code).

1. **Done: identity/CAC customer link and staff list.** `/verify/<token>` rebuilt (L-05, S-09, S-18,
   outages refund the try); staff list `IdentityListDetail` shows one plain status per person.
   Decisions **(decide later: owner)**: the public link shows only first name, policy ending and
   tries left; staff resending a link gives the customer 3 fresh tries; a registry outage does not
   use up a try. `IdentityListsDashboard` is now "Customer lists" (tabs People / Companies, one
   line per list: "x of y confirmed"); the upload dialog opens by itself only for a broker with no
   lists. List counters are now recounted from the entries after every change
   (`server-utils/identityListCounts.cjs`; they used to drift). Remediation: see "Remediation batches" below.
2. **Done: MFA for staff** (S-04). Default: a sign-in code by email for every staff role
   (`STAFF_EMAIL_2FA`, on; section 5). Authenticator apps stay optional via `MFA_REQUIRED_ROLES`.
   Left: the rules check for the second factor.
3. **Done: High audit items** S-05, S-06, S-07, S-08, S-10, S-11, S-12, S-19, L-01, L-02, L-04,
   L-06, L-07, U-01, U-02, U-03, U-04, P-01, and Medium S-17 (identity lists/entries and remediation
   batches/records are written only by the backend; `firestore.rules`, e2e `identity-rules.cjs`). S-20: staff
   emails go only to the address stored on the submission, with escaped text and no attachments; the
   four routes that mailed client-chosen addresses with client HTML are removed
   (`server-utils/decisionEmail.cjs`, `POST /send-claim-approval-email`, e2e `decision-email.cjs`).
   The approval/rejection email now names the right form (it always said "claim") and is sent only
   for approved or rejected. `xss-clean` stays: it still cleans query strings. Note: the unused
   `PUT /api/forms/:collection/:id/status` validator rejects collection names with capitals
   (all KYC/CDD forms) and wants an `updaterUid` it then ignores; harmless while nothing calls it. S-25: no 500 response sends the internal
   error text any more (64 places; the browser gets the route's own message, and `X-Request-ID`
   ties it to the server log); a 403 no longer reveals the caller's role. The backend test
   `errorLeaks.test.cjs` fails if a 5xx body echoes `err.message` again. S-26: role checks that compared
   with `super_admin` now match super admins; a queued verification's status is visible only to
   whoever queued it (or admin/compliance); the `/demo/*` pages (which kept a Paystack secret key in
   the browser and called a route that no longer exists) and `/api/test-endpoint` are deleted;
   hosting sends HSTS, `nosniff` and a referrer policy. The test NIN text was already gone.
   Two S-26 points wait for the owner (section 5, item 7). S-22 (part): the anonymous upload checks each file's
   first bytes and refuses one that is not the PDF, Word file or image it claims to be; the stored
   type is the checked one (`server-utils/fileSignature.cjs`, e2e `public-upload.cjs`). A wrong type
   or a file over 10 MB now gets a 400/413 with a plain message (it used to be a 500). Left for S-22:
   upload slots tied to a draft, and cleaning up files never attached to a submission (owner:
   section 5, item 8). S-21 (part): failed sign-in exchanges and registrations
   are capped at 50 per network per 15 minutes, whatever email the request names (e2e
   `auth-rate-limit.cjs`); form submissions already had a per-network cap. Left for the owner
   (section 5, item 9): a shared rate-limit store, Turnstile keys and a Firebase password policy. S-24 (part): production builds drop
   `console.log/info/debug` (many printed form answers; `vite.config.ts`), and the audit trail no
   longer receives form answers (Individual NFIU sent the whole form). Decided not to change: the
   form kept in `sessionStorage` across the sign-in detour. It is tab-scoped and cleared on submit,
   anything able to read it can read the form on screen, and encrypting it would make about 40
   synchronous reads async, with a real risk of losing answers. S-15: the session id is no longer
   returned in JSON or kept in `localStorage`; it lives only in the httpOnly cookie. Where the
   cookie is blocked (Safari cross-site), analytics, the events log and logout send a fresh Firebase
   ID token, which the backend checks for revocation and the second factor. Old stored copies are
   cleared at the next sign-in or logout (e2e `security-high.cjs` S-15 check). S-16: the server checks the
   current password before changing it (Firebase REST sign-in, `server-utils/currentPassword.cjs`),
   ends the user's other sessions afterwards, refuses a sign-in with an expired temporary password,
   and users can no longer clear their own `mustChangePassword` (e2e `password-change.cjs`).
   Left: temporary passwords are still emailed (owner, section 5, item 10). L-09: NIN/CAC autofill fills only
   fields the form has (read from react-hook-form), so `dob`, `birthstate`, `birthlga` and
   `companyStatus` are no longer saved as stray keys and the real `dateOfBirth` / `placeOfBirth`
   are filled; forms that name the field `dob` (Corporate KYC directors) still get it. The
   submit-time check already runs for everyone (S-08). In `src/__tests__/autoFill` 15 old failing
   tests now pass (40 to 25 failing; the rest failed before). Test files are now type-checked:
   `npm run typecheck:test` (`tsconfig.test.json`) reports 0 errors (was 366). Stale tests found on
   the way, left failing as they were: `cac-documents/performance.test.ts` calls `preloadDocuments`
   without `visibleIndices`; `bugConditionExploration.property.test.ts` passes an async predicate to
   `fc.property`, so its assertions never run; some identity and tour tests use the role
   `super_admin` where the app says `super admin`. `BrokerUsage.lastActivity` is typed `Date` but
   arrives as a string. A full `npx vitest run` does not finish in 30 minutes; use `test:critical`. L-11: every form type now gets its
   own ticket prefix (the Smart, NEM Home, agricultural, NFIU and Contractors forms got `GEN`);
   older claim names keep the prefix staff know (Motor stays `MOT`). The number comes from
   `crypto`, and the uniqueness check looks in the collections that exist (it looked in names
   that do not, so it never found a clash). The `ABC-12345678` format is unchanged (e2e
   `ticket-ids.cjs`). L-10 (claim statuses through the lifecycle) waits for the owner: section 5,
   item 12. L-12: user management lists everyone in `userroles` (people who signed up themselves
   were missing from `/api/users/list`) and shows pending broker or role requests first, with an
   "Asked for X" badge and Grant or Decline. A role change marks the request `granted` or
   `declined` with who decided and when. After a broker sign-up the person sees "Broker request
   received" instead of being sent to a page they may not open (e2e `user-requests.cjs`). L-13: `src/config/staffAccess.ts` says which roles open each staff area;
   the routes, the admin sidebar and the NFIU pages read it, and `staffAccess.test.ts` checks it
   against the backend guards (now in `apps/backend/src/middleware/roleSets.cjs`) and the NFIU and
   `formSubmissions` rules. Corporate NFIU works for compliance (the older-records query runs only
   for admins, whom its rule allows), claims staff no longer reach NFIU pages the rules refuse, and
   older records stored as "Corporate NFIU" are no longer dropped by the filter. The dashboard's
   health calls were already admin-only. Remediation for compliance: section 5, item 13. L-14: the confirmation email greets the account or
   guest it is sent to (it greeted the client named on the form, or "Valued Customer" for forms
   that use `nameOfInsured`); staff mail and the audit log get the name on the form
   (`server-utils/submissionNames.cjs`). Success messages no longer promise SMS updates (none are
   sent). A signed form now saves `signatureDate` (the submission time) unless the form sent one;
   the admin "Signature Date" column was always empty (e2e `submission-effects.cjs`). Decided, not
   changed: the confirmation still goes to the account or guest email, not an email typed in the
   form, so a submission cannot send NEM mail to an address nobody proved; the browser's
   `status:'processing'` is harmless (the server saves `pending`) and goes when the forms move to
   the form engine; clearing hidden conditional answers waits for the form engine too, because
   doing it form by form risks dropping answers; orphaned uploads are section 5, item 8. U-08: the
   events log and remediation audit headers are readable (MUI X 8 paints header cells itself, so
   the white text sat on white); Individual KYC, both NFIU tables, the claims queue and two unrouted
   tables now show their search box (MUI X 8 needs `showToolbar`); a broker opening someone else's
   identity list is told it is not theirs instead of "Failed to fetch data"; a verification link
   whose entry has no `verificationType` takes it from the list, then the stored number, and is
   refused plainly when nothing says (it showed the CAC page to people, and submitting matched
   neither type; e2e `verify-link-type.cjs`). The events total was already a real count. U-06: the KYC and NFIU review steps said "No document
   uploaded" for every attached file (they looked for an `http` link, but the answer is still the
   chosen file until submit) and "uploaded and verified" when nothing had checked it; they now
   show "Attached: <file name>" or "Not attached" (`AttachedDocumentRow`). Money answers on the
   agricultural, NEM Home and Fidelity review steps no longer show "₦Not provided" or a bare "₦"
   (`src/utils/naira.ts`). U-05: file-size notes now match the 10 MB limit the upload field
   enforces (some said 3 MB or 5 MB); the KYC and CDD choosers list what each form really asks for
   (they listed proof of address, financial statements and other documents no form collects);
   "Contact Support" on the claims page opens the support page and the dead "Download Forms
   (PDF)" button is gone; the age error no longer says "to submit a claim" on KYC and NFIU forms;
   All Risk and Burglary no longer promise uploads they do not have. There was no "Test NIN" left.
   Pre-selected "No" answers and the declaration wording wait for the owner (section 5, items 14
   and 15). U-07: sign-up no longer asks for a phone number and an "Email / SMS"
   preference that were thrown away (no SMS exists; asking for data that is not used also goes
   against the NDPA's data-minimisation rule); new accounts land on `/dashboard` like sign-in; the
   forgot-password page is titled "Forgot your password?". The three password routes do different
   jobs and keep their paths, because emailed links point at `/resetpassword`. The verification
   email waits for the owner (section 5, item 16). U-09: the 40 admin routes that only checked "signed in"
   now name their roles from `src/config/staffAccess.ts` (claim tables: claims staff and admins;
   KYC, CDD and NFIU tables and viewers: compliance and admins; the shared record viewer: all
   staff), matching the Firestore rules, so a customer or broker gets "unauthorized" instead of
   a broken page; a test fails if a bare admin route comes back. The duplicate
   `admin/kyc/individual|corporate` routes (never reached; the first definition wins) and their
   `AdminKYCTable` are deleted. Remediation has a sidebar link for admins. The claims queue stays
   hidden on purpose; `/signin` and `/auth/signin` both stay because links use both. U-10: the draft-expiry sweep tried
   to decrypt every localStorage key, logged "Decryption error" for each key it had not written
   and then deleted it (Firebase, tour and other keys); it now touches only its own encrypted
   entries (`secureStorageSweep.test.ts`). Three dialogs put an `<h6>` inside the dialog's `<h2>`;
   they render as spans. A console crawl of the staff and customer pages (desktop and phone)
   showed no MUI "empty width" warning any more. P-02: `/api/forms/:collection` counts with a
   `count()` aggregate (it downloaded the whole collection for the total); identity list entries
   are paged and counted by Firestore unless there is a search, and only the page shown is
   decrypted (e2e `identity-entries-paging.cjs`); the analytics connection check (HEAD every 30
   seconds) stops after the auth checks instead of running the whole overview and an audit write;
   the request logger no longer writes a document for every successful GET that has no named
   action (status checks such as the two-step status); IP lookups are cached per address. The
   admin dashboard no longer reads submissions in the browser: `GET /api/dashboard/submission-records`
   (`apps/backend/src/routes/dashboard.cjs`) returns only the nine fields the summary needs
   (`select()`), for the collections the role may see, cached 60 seconds per role scope (an answer
   with a failed read is not cached); the browser still counts them with `summariseSubmissions`, so
   the older mixed date and status fields are counted exactly as before. Checked against the
   emulator: 243 records, same as a direct count, about 79 KB, no other fields.
   `/api/forms/multiple` is only used by `formsService` and keeps its 25-collection limit.
   P-07 dead code removed: four unused pages and components (an empty `CorporateNFIU_fixed`,
   `CorporateKYC.tsx.bak`, `EnhancedEventsLogPage`, `AuthGate`), the never-routed
   `AdminCDDTable`, the browser-side `migrationService` (only its own test used it; it stays in
   git history if a KYC/NFIU split ever needs re-running), the never-required
   `userManagementEndpoints.cjs`, `ipBasedRateLimit` (exported, never mounted), three uncalled
   endpoints that only wrote events (`/api/register-user`, `/api/download/:fileType/:documentId`,
   `/api/generate-sample-events`), the unreachable second error handler and catch-all 404 at the
   end of `server.js`, and `handleFormSubmission`. The 11 retired `/submit-*` paths still answer
   410 "please refresh" for old open tabs, now from one list. `scripts/route-table.baseline.jsonl`
   regenerated (it was already stale from earlier work).
   P-05: the app now compiles with `strict` (it was off). The 95 strict errors were type-only
   fixes; the few with runtime effect were checked to behave the same: jsPDF's
   `setFont(undefined, style)` became `setFont(pdf.getFont().fontName, style)` (checked
   identical in node), and the NIN/CAC auto-fill client keeps its own `AbortController` per
   request instead of reading `this.abortController`, which a cancel sets to null. The test
   typecheck is strict too. Explicit `any` (1,248 today, most in `pages/admin` and
   `pages/claims`) is held by a ratchet, `src/__tests__/typing/anyBudget.test.ts`: per folder it
   may only go down, and the budget must be lowered when some are removed. Not changed: the
   KYC/NFIU pages put a `<form>` inside the step `<form>` (auto-fill finds its fields through
   it), so React warns about nested forms; pressing Enter in a field does not submit or reload
   (checked), so it waits for the form engine.
   P-06: `redesign/tools/e2e/rules-matrix.cjs` tries every Firestore collection and Storage
   folder in the rules as ten actors and compares with a reviewed baseline (1,070 cells). Reading
   it found two things, now closed in the rules: a broker could create or edit CAC document
   metadata pointing at another broker's identity entry (no page writes that metadata; the
   backend does, so browser create/update is now refused for everyone), and any signed-in
   account could upload straight into any KYC, CDD, NFIU or claim folder in Storage, skipping the
   server's type, size and human checks (every form uploads through `/api/public/upload`, so
   browser uploads there are now refused). Also, `users/{uid}` no longer lets its owner set
   `claimAccessAll`, `assignedClaimCollections` or `disabled` (nothing reads them from `users`;
   defence in depth). Both rules files need deploying (step 2 of "To put them live" above). Left
   as it was: compliance can read remediation in the rules while the pages are admin-only (owner
   item 13). Dead code found on the way, kept with its six tests until the CAC upload is decided:
   `src/components/identity/CACDocumentUpload.tsx` and `src/services/cacReplacementService.ts`
   (nothing renders or imports them; their writes are now refused by the rules anyway).
   P-08: state that lived in one server's memory now survives deploys and is shared by every
   instance. The request limits (all but the general API limiter, which counts every request and
   would cost two writes each) and the guest per-number and daily identity-lookup caps count in
   Firestore `rate-limit-counters` (hashed keys, no IP stored; `server-utils/sharedCounters.cjs`,
   used through the drop-in `server-utils/sharedRateLimit.cjs`). On by default in production,
   `SHARED_RATE_LIMITS=memory` turns it off; elsewhere it is off unless set to `firestore`. If
   Firestore errors or takes more than 1.5 s, that hit is counted in memory instead, so a request
   is never blocked by it. Bulk verification jobs are saved in `bulk-verification-jobs`
   (`server-utils/bulkJobStore.cjs`): status, pause and resume work from any instance, and a job
   whose server stopped reads as paused ("interrupted") after 5 minutes and can be resumed, without
   checking already-processed entries again. Fixed on the way: pausing a job marked it as an error,
   so resume always refused it. Removed: the replay-protection nonce map (nonce checks were already
   off). The session cache is still per instance, but it now keeps a profile for 60 seconds instead
   of 5 minutes, so a disable or role change reaches every instance within a minute (about two
   Firestore reads per active user per minute). Left in memory on purpose: caches (IP location,
   analysis previews, duplicate checks). e2e `shared-state.cjs` runs two backends against the emulators (15
   checks); with shared counters on, counts carry over between e2e suites, so clear
   `rate-limit-counters` between suites in that mode.
   P-09: 23 unused packages removed from the web app (61 with what they pulled in; the lockfile
   otherwise unchanged): 12 Radix primitives, `cmdk`, `vaul`, `embla-carousel-react`, `input-otp`,
   `react-resizable-panels`, `chart.js` with `react-chartjs-2`, `react-joyride`, `ts-node`, `zod`,
   `@tailwindcss/typography`. Their only users were 23 unused shadcn components in
   `src/components/ui`, the unused `AnalyticsCharts` and four unused hooks, also deleted. The
   `@types/*` packages moved to devDependencies. Kept on purpose: `@emotion/*` (MUI's styling
   engine), `@vitest/coverage-v8` (`npm run test:coverage`). Every backend package is used.
   `apps/backend/package-lock.json` stays: Render installs the backend from `apps/backend` with
   `npm ci`, and it matches `apps/backend/package.json`. Left: the backend still uses `xss-clean`
   (unmaintained) and `express-mongo-sanitize` (written for MongoDB, little use with Firestore);
   replacing them needs its own change and tests.
   Email templates (BRIEF line 53): every email the platform sends (19, listed with subjects in
   `redesign/screens/new/emails/README.md`, with desktop and phone screenshots and the text version)
   is built from one layout, `apps/backend/server-utils/emailLayout.cjs`, to the design in
   `design-canvas/project/Emails.dc.html`: single column, one button, the button's address also
   written out, dates in WAT. Builders live in `server-utils/emailTemplates.cjs` and return
   `{ subject, html, text }`; `sendEmail`/`sendEmailWithRetry` take that object, so every email now
   has a plain-text part. The layout escapes every value and only links http(s)/mailto addresses.
   Fixed on the way: the identity-failure staff alert and the customer notice put the customer's
   name, policy number, broker email, error text and a raw JSON dump into HTML unescaped; the
   birthday email did the same with the display name; the dead `sendEmailToAdmins` (pasted the
   first four form answers, which can be a NIN, into an email) is removed. Subjects staff may filter
   on keep their wording; emoji left the subjects. Remediation emails now say NIN or CAC by the
   record's `identityType`. Tests: `emailTemplates.test.cjs` (26); e2e `email-delivery.cjs` starts
   its own backend that sends real SMTP to a local sink (STARTTLS with a throwaway certificate,
   allow-list of the run's own addresses) and checks 32 things. `redesign/tools/email-previews.cjs`
   regenerates the previews. Not done (needs owner input): a real reply-to address per team, and
   the scheduled emails in the design that do not exist yet (draft about to expire, information
   reminder, staff daily summary).
   S-13: one ownership rule for customers, `customerOwnsSubmission` in `src/lib/formAccess.cjs`,
   used by the submission viewer, its documents and the claim offer actions: the uid fields or the
   server-set `submittedBy`. Emails typed into a form (`email`, `emailAddress`, `userEmail`) no
   longer give their owner the file, so a broker filing for a client and the client cannot read each
   other's. e2e `ownership.cjs` (5). Left: verified email (section 5, item 18).
   L-08 was already fixed in `server-services/dataproClient.cjs`: Excel serial and ISO dates parse,
   and a list without a gender column no longer fails the customer.
   S-23: document reading (a paid Google call) now has one shared daily count for guests and
   ordinary accounts, `GUEST_DAILY_DOCUMENT_CAP` (default 300, staff and brokers not counted), on top
   of the hourly per-connection limit; cost logging was already in place (AN-30). Over the cap the
   backend answers 429 and the customer keeps the file and continues. Fixed with it: the upload
   section treated any non-retryable error as "your document was rejected", so an hourly limit, an
   outage or this cap marked the upload failed; service errors (`UNKNOWN_ERROR`, `API_*`,
   timeouts, network) now keep the file as "inconclusive" for a manual check
   (`serviceLimitNotRejection.test.tsx`). The count runs before the request is validated, so junk
   requests use it up; the worst case is that automatic reading pauses for the day, which never
   blocks a customer. Left for the owner: the processor is in the US region (cross-border transfer
   under the NDPA; say so in the privacy notice or move to an EU processor).
   Flaky: `similarityCalculations.property.test.ts` (random inputs) failed once and passed on three
   reruns; it is not in `test:critical`.
   S-14: the account-status endpoint, the login answer that told "no such email" from "wrong
   password" and account creation at submit were already gone (registration wall). Left was
   forgot-password, which had no limit at all: it used the guest-submission limiter, which skips
   any request without a `guest` field. It now has its own per-network limit (10 an hour) and a
   per-address cap (`FORGOT_PASSWORD_PER_EMAIL_HOURLY`, default 3, in the shared counters); over the
   cap the answer is the usual "if an account exists" and nothing is sent. e2e `email-delivery.cjs`
   (35 checks, 3 for this).
   P-03 (usage counters) was already fixed with `FieldValue.increment`. The 12 admin tables share one cell formatter
   (`src/utils/cellText.ts`): ticked choices read "Flood, Drought", dates "2 Dec 2026", an
   object its name, never `[object Object]`. Left: what `IDENTITY-DATA.md` section 5
   leaves open (typed NIN/BVN/CAC answers are still stored as typed), the analytics follow-ups
   listed under "Dates and analytics" below, and the Medium/Low items in `AUDIT.md`.
4. **Done: navigation.** New navbar and footer.
5. **Done: registration wall** (L-01), guest-first; see `REGISTRATION-WALL.md` section 6.
6. **Done: P-01 landing weight.** A phone's first visit went from about 5 MB to 1.5 MB: an unused
   3.8 MB preload removed, Firestore/Storage and the sign-in and dashboard pages load on demand,
   a 2.5 kB on-screen logo (PDFs keep the original), WebP photos with JPEG fallback.
   `src/firebase/app.ts` has the app and Auth only; import `src/firebase/config.ts` for `db`/`storage`.
7. **Done: saved drafts for the 37 customer forms.** See "Saved drafts" below.
   **Open:** moving forms onto the Form CMS one at a time (with the parity check).
8. **Done: support tickets** (BRIEF line 52). See "Support tickets" below.
   **Open, in this order:** type the test files (agent on `wip/test-types`);
   forms onto the Form CMS; the analytics follow-ups (owner decisions under "Dates and analytics"); Medium/Low.
9. **Ask the owner first:** AI claim features, proposal intake, Supabase, paid SMS/WhatsApp.
10. **Done, off by default (2026-12-08): the five Smart claim forms on the form engine (P-04 pilot,
    branch `wip/form-engine-smart-claims`).** See "Smart claims on the form engine" below.

### Smart claims on the form engine (P-04 pilot; branch `wip/form-engine-smart-claims`, 2026-12-08)

**2026-12-08, owner: switched on for this branch.** `src/config/formEngineForms.ts` now defaults to the five Smart forms when `VITE_FORM_ENGINE_FORMS` is unset. Set it to an empty value to get the old pages. Merging this branch to main switches them on for customers, so decide before merging. The e2e's legacy server must be started with `VITE_FORM_ENGINE_FORMS=` (set but empty).


**What moved.** The Motorist, Students, Traveller, Artisan and Generation Z claim forms (five
pages of about 760 lines, 97% the same) can now be drawn by one page,
`src/pages/claims/smartEngine/SmartProtectionClaimEngine.tsx`, from the schemas in
`src/formEngine/seed/smart-*-protection-claim.json` with the existing engine renderer
(`src/formEngine/react`). The old pages are untouched and still the default. The older
`src/components/forms/FormRenderer.tsx` is not used by any page (only re-exported); no third
renderer was added.

**The flag.** `VITE_FORM_ENGINE_FORMS` (read when Vite builds or starts) is a comma list of form
ids, e.g. `smart-students-protection-claim,smart-artisan-protection-claim`. A route in `App.tsx`
shows the engine page only for an id in the list; unset means the old pages. Turn forms on one at
a time; to go back, remove the id and redeploy. **2026-12-12:** the engine page now draws the
latest schema published in the Form CMS (`GET /api/form-cms/public/:formId`, `smartEngine/publishedSchema.ts`)
and falls back to the bundled seed when nothing is published, the request fails or takes over 4 s,
or the published schema fails lint or would change the stored answer keys. Publishing one of these
five forms can change wording, order, required/optional and choices, never the answer keys
(`liveForm.ts` `answerKeyChanges`, enforced on save and publish in `formCmsPolicy.cjs` against the
bundled seed, copied to `apps/backend/src/lib/liveEngineForms.generated.json` by
`scripts/build-form-engine-cjs.mjs`). `/api/submit-form` refuses a submission to these forms that
leaves a question required by the published schema (or the seed) unanswered (presence only). The
editor says plainly that publishing any other form does not change its customer page.

**What stays the old pages' own.** The engine page uses the same submit hook
(`useEnhancedFormSubmit`: guest "your details" window, sign-in detour, retry key, ticket), the
same loading, error and success windows with the same words, and the same draft storage under
the same names (`smartStudentsProtectionClaim`, ...). A draft started on either page opens on the
other, so the flag can be switched both ways without losing anyone's unfinished form. The old
summary window is replaced by the engine's "Check your answers" step: one review, one Submit.

**How parity was proven.**
- `src/__tests__/smartClaims/engineParity.test.tsx` (in `test:critical`) types the same answers
  into the old page and the engine page of each of the five forms and compares the bodies of
  `POST /api/submit-form` key by key, value by value and type by type: every question answered
  (two witnesses, the "usual doctor" choice that appears once a doctor is named), required
  questions only, a choice made and then hidden again, and signed out. Zero differences. It also
  checks that both pages refuse to submit without each of the 14 required answers, need none of
  the 11 optional ones, and accept and refuse the same phone numbers, emails and dates.
- `enginePage.test.tsx` covers drafts both ways through the real encrypted storage, "Start
  again", the draft removed after sending, the success and error windows, and the signed-out paths.
- `redesign/tools/e2e/smart-claims-engine.cjs` does the same in a real browser against the
  backend and emulators and compares the two stored Firestore documents: 30/30, the same 39
  fields (37 signed in) with the same types and values for all five forms.
- The forms have no file uploads and no money amounts, so those are not exercised here. The next
  form moved must add them to its own parity test.

**Payload notes (nothing changed, but worth knowing).** The old pages send dates as
`Date.prototype.toString()` text ("Thu Mar 05 2026 00:00:00 GMT+0100 (West Africa Time)") because
yup casts the date picker's Date to a string; untouched text boxes go as `""`; untouched optional
dates and the unseen "usual doctor" choice are left out; a "usual doctor" choice is still sent
after the doctor's name is removed. The engine page reproduces all of this
(`smartEngine/legacyValues.ts`). **(decide later: owner)** whether to move dates to `YYYY-MM-DD`
for every form at once; that needs the readers changed and tested first.

**Schemas brought up to date.** The five inventories and seeds were written before L-03: they
marked the four incapacity dates required (the pages now submit without them, proven by the test
above), and inventory notes stored as help text would have been shown to customers. Fixed in
`redesign/inventory/smart-*.json`, seeds regenerated. The incapacity dates are labelled "Total
Incapacity Period: From" etc. instead of "From" under a heading, so the review step can tell
them apart; keys unchanged. Engine fix found on the way: a picked day is now read as the
customer's calendar day (it was read as UTC midnight, so west of Greenwich "tomorrow" passed a
"not in the future" rule); backend bundle rebuilt.

**Known differences, none in what is stored for an answer both pages take** (pinned in the
"known differences" block of the parity test) **(decide later: owner)**:
1. An answer of only spaces: the old page accepted it for a required text box; the engine asks
   for an answer.
2. A phone number typed after a leading space: the old page refused it; the engine accepts it
   and stores it as typed.
3. What customers see differs in the engine's existing style: native date and time inputs
   instead of the DD/MM/YYYY text box with a calendar, "(optional)" beside optional questions
   instead of an asterisk on required ones, the engine's own error wording, one list of problems
   above the step, witness rows headed "Name and Address of Witnesses 1" with an "Add name and
   address of witnesses" button (old: "Witness 1", "Add Witness"), and the old page only checked
   witness rows and incapacity dates at the final Submit where the engine checks them on the step.

**Left to do.** Turn the flag on in a staging project and let the owner try the five forms on a
phone; then delete the five old pages and their yup schemas (about 3,800 lines) and lower the
`any` budget; give the engine repeater a row name ("Witness") so the button reads "Add witness";
move the next family (the agricultural claims share a page shape too), which will need file
uploads and currency in the payload adapter.

### Dates and analytics (L-06, L-07, U-02; branch `wip/dates-analytics`)

Done: one date reader `src/utils/toDateSafe.ts` (`02/12/2026` is 2 December); new submissions store
`createdAt` as a server Timestamp; API responses send dates as ISO strings; analytics numbers come
from one module (`apps/backend/server-utils/usageMetrics.cjs`) and the dashboard numbers from
`src/utils/submissionStats.ts`, both tested with hand-checked fixtures. Decisions
**(decide later: owner)**:

- Old `/admin/claims/<type>` links now open the working `/admin/<type>-claims` table;
  `AdminClaimsTable` (which crashed and let staff "approve" outside the claim lifecycle) is deleted.
- "Pending claims" = open claims before the customer accepts an offer (an offer waiting for an
  answer is pending); "Approved claims" = offer accepted, discharged, paid or closed. Declined in neither.
- Error rate (health card) counts every verification attempt whose result is not `success`, so a
  "no match" counts as failed, as before. Splitting provider errors from mismatches needs AN-06.
- Cost = the `cost` stored on each call row; rows without one fall back to ₦100 per success.
- The analytics date range, provider and status now filter every card and chart; cost tracking
  stays monthly (the month the range ends in), because the budget is monthly.
- Days and months are Lagos time for new rows. Existing `api-usage-logs` keep their UTC `date`
  keys (no back-fill, no data rewrite).
- **Analytics bug list closed out (branch `wip/analytics-an`).** All 31 items are in the status
  table at the top of `ANALYTICS-BUGS.md`: 17 Done, 13 Fixed now, 1 Needs owner (AN-21). Decisions
  **(decide later: owner)**:
  - A call row stores `success` (the details matched), `providerStatus` (ok/error), `billable`,
    `cost`, `mock`, `source`. A lookup that reached the provider but did not match is **billed**
    (cost = tariff); an outage or "not found" is free. "Success rate" stays the match rate; the card
    adds "Provider answered x%". Rows written before this keep the old rule.
  - Tariff = `NIN_VERIFICATION_COST` / `CAC_VERIFICATION_COST` (default 100 each), stored on every
    new row. Confirm them against the Datapro and VerifyData invoices.
  - Answers served from our own cache are written as free rows and shown as "served from cache";
    they are **not** counted in total calls or success rate.
  - Mock lookups (`MOCK_IDENTITY_PROVIDERS`) cost ₦0 and are tagged `mock:true`.
  - Error rate ignores the `pending` row that is written before a lookup (it inflated the rate);
    the separate "mismatch" row from the submission check still counts as a failure.
  - Per-user attribution uses the user stored on each row: the list owner, else the signed-in
    caller, else a "Not signed in" bucket. Autofill ignores `userId`/`userEmail` in the request body.
  - The audit-log list scans up to 20,000 rows to fill its limit and says `truncated` when it stops
    early. It reads pages and filters in memory; there is no Firestore index on provider/status.
  - The analytics page no longer polls; Refresh clears the 2-minute cache; "Last updated" is the
    real fetch time. Each fetch still writes one "viewed analytics" audit event.
  - Google Document AI calls are logged to `document-ai-usage` (pages, success, user). The overview
    shows pages. Cost stays empty until the owner sets `DOCUMENT_AI_COST_PER_PAGE` (Naira).
  - **Left for the owner:** (1) AN-21: the budget still defaults to ₦100,000 when none is saved
    (decide the real budget, or "no budget set"); (2) old `api-usage-logs` rows (no cost, UTC day
    keys, billed mismatches saved as free): run the dry run
    `apps/backend/scripts/report-usage-rows.cjs` and decide on a back-fill; (3) the admin dashboard
    still reads whole collections to count them: fine at today's size, move to a server `count()`
    endpoint when production volume needs it (ask the owner for the real numbers).
- Existing `createdAt` strings are not migrated. `apps/backend/scripts/report-date-formats.cjs`
  is a dry run that reports them (emulator only unless `--allow-production`).

### Remediation batches (`/admin/remediation`)

Redesigned like Customer lists: one line per batch ("3 of 9 confirmed · 1 needs review"); a batch
page with filter chips by plain status, one status line and one action per customer, and a review
dialog that compares the two names. Screenshots: `redesign/screens/new/remediation/`. Bugs fixed:

- Counters are recounted from the records (approved/rejected used to drop out of every counter).
- A review note was never saved (the dialog read the comment before it was set). Now saved.
- "Resend" made a new link but never emailed it, while the page said "Link resent". Send new link
  now makes the link and emails it; it also gives 3 fresh tries (a customer who used all three got
  a link that was refused at once).
- "Delete" left the batch in the list and its emailed links working. Deleted batches are hidden
  (kept as `cancelled` for the audit trail) and their open links expire.
- The public link sent the full name and policy number; now first name and last four (S-18).
- Emailing customers (one batch, or "not sent yet") asks first; a 4th email to one person asks again.

Not changed, **ask the owner**: remediation checks people with Paystack's BVN lookup
(`/bank/resolve_bvn`) and companies with Paystack's CAC lookup, not the NIN/CAC provider the rest
of the app uses; it ignores `MOCK_IDENTITY_PROVIDERS`, a provider outage uses up a try (fixed for
identity lists, not here), and the whole registry answer is stored on the record. Moving it onto
the identity-list provider (or retiring remediation in favour of identity lists) is a product call.
The pages are not in the sidebar (open `/admin/remediation` directly).

### Saved drafts (branch `wip/drafts`)

Built once in `src/hooks/useFormDraft.ts`, `src/utils/formDraft.ts` and
`src/components/common/FormDraftNotice.tsx`; `MultiStepForm` shows them, so no form page changed.
Screenshots: `redesign/screens/new/drafts/` (script `redesign/tools/e2e/drafts-screens.cjs`).

- A quiet line under the form buttons: "Saved on this device · 2 min ago". Saves are written at
  most once a second while typing, and straight away when the phone switches app or the page closes.
  If the browser will not store it: "Could not save on this device. Keep this page open until you submit."
- A saved draft is never restored silently: the form is replaced by "You have an unfinished form
  from 5 December 2026 at 15:45" with **Continue** and **Start again**.
- Files cannot be kept; if a file was chosen, the banner adds "Files are not saved. You will need
  to add them again."
- Dates come back as dates (tagged in the draft); every field type is round-tripped by
  `src/__tests__/formDraftRoundTrip.test.tsx` through the real encrypted storage. A test checks that
  all 37 pages clear their draft after a successful submit (including a submit resumed after sign-in).
- Opening a form and leaving without typing saves nothing.

Decisions **(decide later: owner)**:

- Drafts are deleted **30 days after the last change** (was 7). `FORM_CONFIG.DRAFT_EXPIRY_DAYS`.
- Drafts stay on the device only (encrypted browser storage, as before), not in the account, so a
  customer cannot continue on another phone. They are also per browser, not per signed-in person:
  on a shared computer the next person sees the banner (they can press Start again). Clearing
  drafts at sign-out was not added.
- **Continue** goes back to step 1 with the answers filled in, not to the step the customer left.
- The encryption key now ignores phone orientation (some Android phones swap screen width and
  height when turned, which made drafts unreadable and deleted them). Drafts saved before this
  change are still read. A browser update still changes the key; such drafts are lost, as before.
- Not changed, noted: `secureStorage.ts` falls back to plain base64 if Web Crypto fails, and its key
  is derived from public browser details, so the encryption protects against casual reading, not
  against code running on the page.

### Support tickets (branch `wip/support-tickets`)

BRIEF line 52 ("users report an issue → ticket → emailed to all super admins; admins can respond
and resolve") is built. Screenshots: `redesign/screens/new/support/` (script
`redesign/tools/e2e/support-screens.cjs`). Checks: `redesign/tools/e2e/support-tickets.cjs` (39).

- **Report a problem** (`/support`, no account needed): what went wrong, which page (filled in
  when the link carries `?from=`), email (a signed-in person's comes from their account and cannot
  be changed), name (optional). The confirmation shows a reference such as `NEM-T-1001` and what
  happens next. Linked from the footer, the landing page's Help section, the customer dashboard,
  and the shared "Submission Failed" dialog (`ErrorModal`, opens in a new tab so the form is kept).
- **Email to every super admin** on each new ticket and on each customer answer: every `userroles`
  account whose role is super admin (any old spelling) and not disabled. Sent one by one through
  the shared `transporter`, after the response, and the attempt is recorded on the ticket
  (`staffNotice`: recipients, sent, suppressed, failed). The customer is emailed each staff reply
  and when the ticket is resolved (`customerNotice`). Everything the customer typed is escaped.
- **Staff** (`/admin/support`, "Support" in the sidebar): one line per ticket, newest first, chips
  All / Open / In progress / Resolved, "Needs a reply" when the customer wrote last. The ticket
  page has the conversation, a reply box, and Mark in progress / Mark resolved / Move back to open /
  Reopen.
- **Signed-in customers**: "Your support requests" at the bottom of the dashboard overview, and a
  page per request (`/support/requests/<ref>`) with the conversation and a reply box.
- **Backend**: `apps/backend/src/routes/support.cjs` (routes), `server-utils/supportTickets.cjs`
  (validation, references, status rules, recipients, emails, what each audience sees; tested in
  `__tests__/supportTickets.test.cjs`). Collection `support-tickets` (document id = reference,
  replies in a `messages` array, at most 100) and `support-ticket-counters/tickets`. Both are
  closed to browsers in `firestore.rules`; customers and staff go through the API.
  The report route is public, skips the CSRF cookie check like the other `/api/public/*` routes,
  and for that reason signs a person in only from an `Authorization` header, never the cookie.

Decisions **(decide later: owner)**:

- **Who sees tickets:** admin and super admin can read, reply and change status. **Who is emailed:**
  super admins only, as the brief says. Claims and compliance staff see nothing.
- If there is **no super admin account**, nobody is emailed (a warning is logged); the ticket still
  shows on the Support screen. No fallback address was added.
- **References count up** from `NEM-T-1001`, so a customer can tell roughly how many tickets exist.
  Change `nextNumber`/`formatRef` for random references if that matters.
- **Customers see replies as "NEM Insurance support"**, never the staff member's name. Staff see
  who wrote each reply.
- **A staff reply to an open ticket marks it in progress.** A customer answer to a resolved ticket
  reopens it. Resolving emails the customer; marking in progress or reopening does not.
- **Guests have no ticket page.** They get replies by email and are told to send a new report
  quoting the reference to answer. A ticket sent as a guest is not attached to an account made
  later with the same email (attaching by email would need the proven-email check that guest
  forms use).
- **Limits:** 5 reports an hour per email address, 20 per connection (shared mobile addresses are
  common), 30 customer answers an hour per account; all kept in the backend's memory, so they
  reset on restart and are per server instance. 4,000 characters per message. Env:
  `SUPPORT_TICKETS_PER_IP_PER_HOUR`, `SUPPORT_TICKETS_PER_EMAIL_PER_HOUR`.
  The brief pointed at `server-utils/rateLimiter.cjs`; that one queues outgoing registry calls, so
  `express-rate-limit` was used, like the other public routes.
- **No screenshot or file upload.** The public upload route is built for form documents (fixed
  folders, document checks); adding a ticket folder safely is its own piece of work.
- **No delete and no assignment** ("who is handling this"). Status changes and replies are kept in
  the conversation with the staff member's name, which is the audit trail; nothing is written to
  the events log.
- The staff list loads the newest 500 tickets and filters in the browser (no Firestore index
  needed). Add paging if volume grows.
- The page field shows the path the customer came from (for example `/claims/motor`), not the
  form's name.
- The emails reuse the existing template look with a plain burgundy header; the email redesign is
  a separate task. Sender is `kyc@nem-insurance.com`, like the other emails.
- Ticket links in emails go through `/signin?redirect=...`, like the other staff emails, so the
  reader lands on the ticket after signing in.

To ship, the owner must: merge `wip/support-tickets`; **deploy `firestore.rules`** (two new
backend-only collections); deploy the backend and frontend together; make sure at least one
`userroles` account has the role `super admin` with a real mailbox; and check
`EMAIL_SUPPRESS_PATTERN` / `EMAIL_ALLOWLIST` are off in production, or no ticket email is delivered.
No new dependency, no index, no new required env.
