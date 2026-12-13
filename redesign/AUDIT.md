# NEM Forms: reconciled platform audit

Branch `redesign/platform-audit-31kc1c`, written 2 December 2026.

This report merges the following sources into one deduplicated list:
- two independent code audits: `redesign/audit/audit-A.md` (33 findings) and `redesign/audit/audit-B.md` (34 findings);
- the emulator run in `redesign/audit/runtime-findings.md` (F1–F14);
- the per-form inventories in `redesign/inventory/*.json`.

Every finding kept here was re-checked against the source code. Line numbers refer to the working tree on this branch. Findings that did not hold up, or where the auditors disagreed, are listed in [Disputed / not reproduced](#disputed--not-reproduced).

Companion documents:
- `redesign/ANALYTICS-BUGS.md`: every analytics defect, with the wrong number it produces.
- `redesign/REGISTRATION-WALL.md`: the guest-submission trace and the recommended fix.
- `redesign/SUPABASE-FEASIBILITY.md`: the migration verdict.

Research references: **[RF-n]** is source *n* in `redesign/research-forms.md`, and **[RC-n]** is source *n* in `redesign/research-claims-ai.md`.

---

## 1. Executive summary (for the owner)

In short: the app works for many people on many days, but it has some serious problems:
- a few doors are open that let outsiders reach personal data or run up NEM's verification bill;
- several claim forms cannot actually be submitted;
- returning customers can get stuck at sign-in;
- some admin screens hide or garble what customers sent;
- the analytics numbers are not trustworthy.

Most of these fixes are small and safe. A few need a decision from you.

**Top 10 risks, in plain language**

1. **Anyone can make themselves a "broker".**
   - Someone who creates a free account and makes two technical requests is given broker powers.
   - Broker approval is supposed to be an admin decision; this skips it.
   - Brokers can run paid NIN/CAC checks, send NEM-branded emails and reach company documents. (S-01)
2. **Any signed-in account can pull a citizen's full NIN record at NEM's expense.**
   - The record includes name, date of birth, phone number and place of birth.
   - Accounts are free, so one person can harvest thousands of records per day.
   - That is a reportable data-protection exposure under the NDPA [RC-7][RC-8], and each lookup costs about ₦100. (S-02)
3. **Company registration documents (CAC) are not locked to the broker who owns them.**
   - Any broker can read or replace another company's files.
   - A server endpoint will decrypt them on request. (S-03)
4. **Staff accounts are protected by a password alone.**
   - Two-step sign-in (MFA) is switched off for everyone, including super admins.
   - Disabling a user or changing their role does not end their open sessions. (S-04, S-05)
5. **Claims staff can see far more than claims, and can erase records.**
   - A claims officer can read every KYC/CDD/NFIU record, including NIN, BVN and ID documents.
   - They can permanently delete any customer submission.
   - An old endpoint lets them mark almost any record "approved" in another staff member's name. (S-06, S-07)
6. **The "verified" badge on identity data can be faked.**
   - The browser tells the server "this was verified" and the server believes it.
   - The name/date-of-birth check accepts one-letter names, and in practice never compares the date of birth.
   - In remediation, the number that gets stored can differ from the number that was checked. (S-08, S-09)
7. **About 10 of the 26 claim forms cannot be submitted, or only after the customer happens to fill a field they cannot see.**
   - Employers Liability cannot be completed at all.
   - The five Smart-protection claims reject "optional" dates.
   - Burglary, Public Liability and Fire block the default "No" answer. (L-03, L-04)
8. **Returning customers hit a sign-in wall they may not get past.**
   - A customer's first form quietly creates an account with a password they never chose.
   - Their second form says "this email already has an account, sign in".
   - The password-setting page in the app cannot save a password. (L-01, L-02; see `REGISTRATION-WALL.md`)
9. **Admins cannot always see what customers submitted, and some admin pages crash.**
   - Some viewers hide the customer's email, phone number or follow-up answers.
   - The claims tables at `/admin/claims/*` never load.
   - The remediation page crashes.
   - Dates are stored in four formats, which swaps day and month on screen. (U-02, U-03, L-07)
10. **The numbers on the dashboards are wrong, and the audit trail can be faked.**
    - Analytics ignores its own filters and hard-codes prices.
    - The health cards always show zero.
    - Counts leave out whole form families.
    - Any signed-in user can write fake audit-log entries. (L-06, S-11; see `ANALYTICS-BUGS.md`)

**What we recommend**
- **Now (days):** close items 1–6, unblock the claim forms (7) and fix the password page (8).
- **Next (weeks):** replace the registration wall with guest-first submission and a verified email.
- **Later:** rebuild on one form registry (the Form CMS), which removes most of the duplication that caused these bugs.
- **Supabase:** not now. Revisit after the CMS is live, when doing so is cheap (see `SUPABASE-FEASIBILITY.md`).

**Counts by severity:** Critical 4 · High 19 · Medium 28 · Low 9 (60 findings).

---

## 2. Severity scale and the brief's "agreed critical" list

| Severity | Meaning in this report |
|---|---|
| Critical | Exploitable today by anyone who can sign up (or by any guest), with serious PII, cost or integrity impact; **or** a core customer journey is impossible. |
| High | Needs a staff account or a stolen credential first, or breaks a major function for a large group of users. |
| Medium | Real defect with limited reach, or one that makes a High worse. |
| Low | Hygiene, misleading copy, dead code. |

**Verification of the brief's agreed-critical items**

| Brief item | Holds against code? | Our severity | Finding |
|---|---|---|---|
| Self-assignable broker role (`firestore.rules` ~80-84, `auth.cjs` ~257-280) | **Yes**, exactly as described | Critical | S-01 |
| Any signed-in account gets the full NIMC record via `/api/autofill/verify-nin` | **Yes** | Critical | S-02 |
| CAC decrypt endpoint plus Storage rules expose CAC files to brokers | **Yes**. The IV sits in the Storage object metadata, so a reader of the file can decrypt it through the API. One caveat: the attacker needs the identity-entry id (see S-03). | Critical | S-03 |
| MFA disabled; sessions survive disabling | **Yes**, both | **High**. Exploitation needs a stolen password or session first. Fix it in "Now" anyway. | S-04, S-05 |
| Claims role reads KYC data and deletes submissions | **Yes**: API, Firestore rules and Storage rules all allow it; seen at runtime (F6) | **High**. Needs a staff account (an insider risk). Fix it in "Now". | S-06 |
| Forgeable audit logs | **Yes** | **High**. We raise this from the auditors' Medium, because the audit trail is compliance evidence and any free account can poison it. | S-11 |

---

## 3. Findings

Each finding lists: severity · evidence (file:line) · sources (A-nn, B-nn, runtime Fnn, inventory file) · fix.

### 3.1 Security (S)

#### S-01 · Critical · Anyone can become a `broker` (role escalation via `users` → `userroles` copy)
- **Evidence**
  - `firestore.rules:80-84`: a user may create their own `users/{uid}` with `role in ['default','broker']`.
  - `apps/backend/src/routes/auth.cjs:255-280`: in `/api/exchange-token`, when `userroles/{uid}` is missing, the handler reads `users/{uid}.role` (`:260`) and writes it into `userroles` with the Admin SDK (`:279`).
  - Every role check reads `userroles`: `firestore.rules:7-9` and `apps/backend/src/middleware/auth.cjs:38,151`.
  - `/api/register` deliberately refuses broker and records a request instead (`auth.cjs:480-508`). The fallback undoes that control.
- **Exploit**
  1. Create a Firebase Auth user with the public web key (`accounts:signUp`); this creates no `userroles` doc.
  2. Write `users/{uid} = {role:'broker'}`.
  3. POST the ID token to `/api/exchange-token`. The session is now a broker session.
- **Sources:** A-01, B-01.
- **Fix**
  - Delete the fallback; create `userroles` with `role:'default'` only, or return 401.
  - In rules, forbid the `role` key on self-create (`!('role' in request.resource.data)`).
  - Longer term, hold roles only in server-set custom claims.
  - Add an emulator rules test for this path.

#### S-02 · Critical · NIN (and CAC) lookup oracle for any signed-in account, billed to NEM
- **Evidence**
  - `apps/backend/src/routes/verification.cjs:236-243`: `/api/autofill/verify-nin` uses `optionalAuth`, so any role, including `default`, is enough.
  - `verification.cjs:396`: returns `data: dataproResult.data`.
  - That data is firstName, middleName, lastName, gender, dateOfBirth, **phoneNumber**, birthlga and birthstate (`apps/backend/server-services/dataproClient.cjs:285-296`).
  - `apps/backend/src/middleware/guestProtection.cjs:216` hands the raw record to any `req.user`.
  - The per-NIN limit and daily cap skip signed-in users (`:134`, `:156`); the hourly limit is 60 per uid (`:107`).
  - Cache hits return the same record for free (`verification.cjs:283-301`).
  - `/api/autofill/verify-cac` follows the same pattern (`:467`).
  - Accounts are free: open sign-up, plus every guest submission creates one (L-01).
- **Sources:** A-07, B-05.
- **Fix**
  - Return match-only verdicts (`{matches, fields}`) to every non-staff caller.
  - Never send phone number or birthplace to a browser.
  - Bind a lookup to a server-issued form/draft nonce.
  - Add a per-user, per-NIN limit and a global daily spend cap in a shared store.
  - Require a verified email.

#### S-03 · Critical · Any broker can read or overwrite any company's CAC documents, and a server endpoint decrypts them
- **Evidence**
  - `storage.rules:391-409`: `cac-documents/{identityId}/...` allows `read` (`:401`) and `update` (`:403-408`) for **any** broker. There is no link between `identityId` and the broker's own list. Firestore does check list ownership for the metadata (`firestore.rules:594-601`).
  - The customer upload stores the AES IV **in the Storage object's custom metadata** (`apps/backend/src/routes/identity.cjs:2403-2425`). Whoever can read the object can read its IV.
  - `apps/backend/src/routes/cacDocuments.cjs:616-655`: `POST /api/cac-documents/decrypt` (`requireBrokerOrAdmin`) decrypts any `{encryptedData, iv}` with the global key. `:534` is the matching encrypt endpoint.
  - The same key protects NIN/BVN/CAC numbers in `identity-entries`.
  - Separately, the view/download routes pass an *entry* id to `canAccessIdentityList` (`cacDocuments.cjs:151`, `middleware/auth.cjs:432-454`). Brokers are therefore always denied the legitimate path.
- **Caveat:** Storage `list` is only allowed under a known `identityId` prefix, so the attacker needs entry ids. Those are random Firestore ids, but they appear in admin and broker UIs, and a broker can learn them by creating entries in other lists (S-17). Combined with S-01, any free account qualifies.
- **Sources:** A-22, A-23, B-10, B-13.
- **Fix**
  - Delete `/encrypt` and `/decrypt`.
  - Serve CAC files only through a backend download route that resolves entry → list → `createdBy`.
  - Set Storage `read/update` to `false` for clients, or check ownership with `firestore.get()`.
  - Fix the entry-vs-list id bug.

#### S-04 · High · MFA is off for every role, including super admin
- **Evidence**
  - `src/contexts/AuthContext.tsx:88-90`: `mfaRequired`, `mfaEnrollmentRequired` and `emailVerificationRequired` are "Always false".
  - `AuthContext.tsx:395`: accounts that *do* have a factor enrolled are refused sign-in.
  - `apps/backend/src/routes/auth.cjs:289-291`: "MFA DISABLED".
  - `server.js:1773`: rate-limits `/api/auth/verify-mfa`, a route that does not exist.
  - The MFA enrol/verify pages are dead and harmful (inventory `auth-mfa-enroll.json`, `auth-mfa-verify.json`):
    - enrolling locks the user out;
    - the verify page "succeeds" on any 6 digits when signed out.
- **Sources:** A-02, B-02, inventory.
- **Fix**
  - Staff roles: require a second factor at `/api/exchange-token` (`decodedToken.firebase.sign_in_second_factor`) and refuse a session otherwise.
  - Prefer TOTP or passkeys over SMS: NIST requires a phishing-resistant option at AAL2 [RC-4][RC-31].
  - Customers: no MFA gate.
  - Delete or fix the dead MFA pages.

#### S-05 · High · Disabled, demoted or logged-out users keep access
- **Evidence**
  - `apps/backend/src/middleware/auth.cjs:147` calls `verifyIdToken(token)` without `checkRevoked`. Neither auth path checks `disabled` (`:132-305`).
  - Sessions are cached for 5 minutes per instance (`:14-15`). They live 2 h (`src/lib/sessions.cjs:8`).
  - `PUT /api/users/:userId/status` only calls `admin.auth().updateUser({disabled})` (`users.cjs:768-801`). It does not delete `sessions` docs or revoke tokens.
  - Role changes (`users.cjs:131,249`) do not clear the cache.
  - Logout clears `localStorage` (`AuthContext.tsx:779`) *before* reading `__session` (`:821`), so the Bearer session is never destroyed server-side.
  - `userroles.lastActivity`, which drives the inactivity timeout, is user-writable (`firestore.rules:132-134` does not list it). The impact of that is low.
- **Sources:** A-05, A-06, A-20, B-02, B-21.
- **Fix**
  - Call `verifyIdToken(token, true)`.
  - Check `userroles.disabled` in `requireAuth`.
  - On disable or role change: delete all `sessions` where `uid==`, call `revokeRefreshTokens`, clear the cache.
  - Fix the logout ordering.

#### S-06 · High · The claims role reads all KYC/CDD/NFIU, ignores claim-type assignment, and can hard-delete any submission
- **Evidence (API)**
  - `apps/backend/src/routes/forms.cjs:1172` lists any whitelisted collection with `requireClaims`, which allows claims, compliance, admin and super admin (`middleware/auth.cjs:420`).
  - The detail route skips the ownership check for every staff role (`forms.cjs:1399`).
  - `POST /api/forms/multiple` reads up to 25 collections (`:1608`).
  - `DELETE /api/forms/:collectionName/:formId` is `requireClaims` (`:1714`). The Admin SDK bypasses the rules' admin-only delete.
  - Only the document route checks assignments (`:1304-1312`). Even there, cookie sessions build `req.user` without `assignedClaimCollections` (`middleware/auth.cjs:293-299`).
- **Evidence (rules)**
  - KYC/CDD/NFIU `allow read: if isClaimsOrAdminOrCompliance()` (`firestore.rules:148,155,162,169…`).
  - Claim collections let claims, compliance and admin update **any field** client-side (`:266`).
  - Storage KYC folders do the same (`storage.rules:100,111`).
- **Runtime:** F6. A claims user opened Individual KYC with Delete and Export CSV, and compliance could open claims with "Move claim".
- **Sources:** A-10, B-03, F6.
- **Fix**
  - Scope by role domain: claims → claim collections ∩ assignment; compliance → KYC/CDD/NFIU.
  - Make delete an admin-only soft delete.
  - Remove client `update` on claim collections and route every change through `claimLifecycle`.
  - Take the actor from `req.user`.

#### S-07 · High · `/api/update-claim-status` writes to any lowercase collection under a forged approver
- **Evidence**
  - `apps/backend/src/routes/email.cjs:53-62` validates `collectionName` only with `/^[a-z0-9\-]+$/` (no whitelist).
  - `:84-111` `update({status, approvedBy: approverUid…})`, where `approverUid` comes from the body and becomes the logged actor (`:117`).
  - The email recipient `userEmail` also comes from the body.
  - CSRF is skipped for this path (`server.js:1725`).
- **Sources:** A-17, B-19.
- **Fix:** retire the endpoint, since the claim lifecycle API replaces it. Until then: whitelist claim collections within the user's assignment, `approverUid = req.user.uid`, and resolve the recipient from the document.

#### S-08 · High · "Verified" identity is client-asserted, and the matcher fails open
- **Evidence**
  - `src/hooks/useEnhancedFormSubmit.ts:379` puts `verified: true` and `verificationData` into `formData`.
  - `/api/submit-form` stores `...formData` verbatim (`forms.cjs:724-736`) and never re-verifies.
  - `apps/backend/src/lib/identityMatch.cjs`:
    - `datesMatch` returns `true` when either date is missing or unparseable (`:96-101`);
    - substring name matching (`:44`) lets `"a"` match `"Adebayo"`;
    - DOB is only compared if the customer typed one (`:159-163`).
  - The KYC/NFIU forms submit DOB as `Date.toString()` text, because `createDOBValidation` is `yup.string()` (`src/utils/validation.ts:1101-1111`). `toCalendarDay` cannot parse that, so **the DOB is never actually compared** (inventory `individual-kyc.json`, `individual-nfiu.json`).
  - Signed-in users whose autofill succeeded skip the submit-time check entirely.
- **Sources:** A-08, A-09, B-08, inventory.
- **Fix**
  - Verify server-side inside the submit handler, or require a server-signed receipt bound to NIN + submitter.
  - Strip `verified`, `verificationData`, `reviewRequired`, `status` and `claim` from client data.
  - Treat an unparseable DOB as "not verified".
  - Require DOB; use whole-token name matching with a minimum length of 2.
  - Submit dates as ISO `YYYY-MM-DD`.

#### S-09 · High · Remediation verifies the broker's NIN but stores the customer's
- **Evidence:** `apps/backend/src/routes/identity.cjs:2853-2865` decrypts and verifies `entry.nin` when present. On success, `:3250-3254` stores `encryptData(identityNumber)`, which is what the customer typed.
- **Impact:** the customer can type any 11 digits and the record is marked verified.
- **Sources:** B-07.
- **Fix:** verify exactly the submitted value, or reject it when it differs from the pre-loaded value. Store only the verified value.

#### S-10 · High · Plaintext national identifiers next to the "encrypted" copies; full NIMC records stored without TTL
- **Evidence**
  - `identity.cjs:757-808`: NIN/BVN/CAC are encrypted into top-level fields, but the entry also stores `data: entryData` ("all original columns", `:798`), raw NIN/BVN/RC included.
  - `GET /api/identity/lists/:listId/entries` returns `data` and the **live** `token` (`:1029-1040`).
  - On an encryption error the code stores plaintext (`:3256-3269`).
  - `verified-identities` stores the full provider record (name, DOB, phone, birthplace) in plaintext, with no expiry (`verification.cjs:343-357`).
- **Sources:** A-11, B-09, B-11.
- **Fix**
  - Strip identity columns from `data`; fail closed on encryption errors.
  - Never return tokens; mask numbers in responses.
  - Encrypt or minimise `verificationData`, and add a Firestore TTL.
  - Run a one-off clean-up of existing entries.

#### S-11 · High · Audit logs can be forged by any signed-in user (and some by anyone)
- **Evidence**
  - `firestore.rules:691`: `audit-logs` `allow create: if isAuthenticatedUser()`, with no schema or actor check. CAC audit logs are creatable by brokers (`:655,:673`).
  - `apps/backend/src/routes/auditReports.cjs:27,75,127`: `/api/audit/form_view|form_submission|document_upload` have **no auth** and are CSRF-exempt (`server.js:1694-1699`).
  - `/api/audit/admin_action` accepts any signed-in user (`:182`).
  - Actors are taken from request bodies:
    - `email.cjs:117` (`approverUid`);
    - `verification.cjs:245,278-280,312,351-353` (`userId/userEmail/userName`);
    - `/api/download` uses `downloaderUid` from the query (A-13).
  - Logged IPs use the first `X-Forwarded-For` value (`server.js:973-976`), which the client controls.
- **Sources:** A-13, A-16, B-26 (audit part).
- **Fix**
  - Make audit collections `create: if false` (Admin SDK only); require auth on `/api/audit/*`.
  - Derive the actor from `req.user` and the IP from `req.ip` (with `trust proxy` already 1).
  - Consider a hash-chained append-only log for compliance evidence.

#### S-12 · Medium · Firestore catch-all gives every `admin` read access to "backend-only" collections
- **Evidence:** `firestore.rules:745-748` `match /{document=**} { allow read: if isAdminOrSuperAdmin(); }`. Rules are OR-ed, so the denies at `:703-714` (`sessions`, `rateLimits`) are overridden. The catch-all also exposes `verified-identities`, `loginMetadata`, `eventLogs`, `api-usage*` and `formSubmissions`.
- **Sources:** A-12, B-26.
- **Fix:** delete the catch-all and write explicit per-collection rules.

#### S-13 · Medium · Ownership is decided by unverified or customer-typed email
- **Evidence**
  - `firestore.rules:66-68`: `isOwner()` compares `submittedBy` with `token.email` without `email_verified`.
  - The backend treats `data.email/emailAddress/userEmail` (fields the customer typed) as proof of ownership (`forms.cjs:1323,1401-1404`; `claims.cjs:64-70`).
  - `/api/exchange-token` never checks `email_verified` (`auth.cjs:247`).
- **Impact:** a person named as "email" inside someone else's submission (for example, a broker filing for a client) can read it, accept or query its offer, and download its documents.
- **Sources:** A-03, B-26, B-31.
- **Fix:** base ownership on server-set `submittedByUid` and a verified email only; require `email_verified` in rules.

#### S-14 · Medium · Guest flow creates accounts for any email, enables enumeration and sends NEM mail to anyone
- **Evidence**
  - `forms.cjs:470-529` (`provisionGuestAccount`) creates a Firebase user for any `guest.email` without proving ownership.
  - `/api/public/account-status` returns `{exists}` (`:550-563`).
  - `/api/public/forgot-password` sends NEM-branded mail to any address at 20/h/IP (`:569-613`).
  - `/api/login` distinguishes `EMAIL_NOT_FOUND` from `INVALID_PASSWORD` (`auth.cjs:105-108`).
- **Impact:** an attacker can "squat" a customer's email so the real customer later gets "account exists".
- **Sources:** B-24, A-03, A-28.
- **Fix:** see `REGISTRATION-WALL.md`: no account at submit, email OTP or link, uniform responses, per-recipient limits.

#### S-15 · Medium · Session id kept in `localStorage` as a Bearer token (CSRF-exempt)
- **Evidence:** `src/services/authService.ts:145`; returned in JSON by `auth.cjs:378`; sent by `src/services/analytics/AnalyticsAPI.ts:33` and `EventsLogPage.tsx:149`; Bearer requests skip CSRF (`server.js:1703`).
- **Impact:** any XSS or malicious extension can lift a 2-hour super-admin session.
- **Sources:** A-25, B-21.
- **Fix:** keep the session only in the httpOnly cookie, or use short-lived in-memory Firebase ID tokens as the fallback.

#### S-16 · Medium · Password management gaps
- **Evidence**
  - `apps/backend/src/routes/users.cjs:986-993`: change-password "cannot verify the current password ... trust that the client has verified".
  - Temporary passwords are emailed in clear (`:492,:895`). `temporaryPasswordExpiresAt` is written (`:458,:884`) but never read anywhere.
  - Users can clear `mustChangePassword` on their own `users` doc (`firestore.rules:96-100` blocks only email/role/createdBy/createdAt), and the client reads it from there (`AuthContext.tsx:116-119`).
- **Sources:** A-19, A-20, A-24, B-21.
- **Fix**
  - Re-authenticate via REST `signInWithPassword` before changing a password, then revoke sessions.
  - Replace temporary passwords with `generatePasswordResetLink`.
  - Whitelist self-editable `users` fields with `hasOnly([...])`.

#### S-17 · Medium · Brokers can create identity entries in anyone's list and change status fields client-side
- **Evidence:**
  - `firestore.rules:539`: `allow create: if isBroker() || isAdminOrSuperAdmin()`, with no `listId` ownership check.
  - `:544-551`: broker updates are allowed on every field except `nin/bvn/cac`, which includes `status`, `verifiedAt` and `token`.
- **Sources:** A-24, B-12.
- **Fix:** make `identity-entries` server-write-only.

#### S-18 · Medium · Verification links: tokens leak via logs and APIs; the link page reveals PII
- **Evidence**
  - `morgan('combined')` writes full URLs, including `/api/identity/verify/<token>`, to `access.log` (`server.js:707`).
  - Tokens are stored in plaintext and queried by equality (`identity.cjs:2064-2066`), and returned by the entries API (`:1035`).
  - `GET /api/identity/verify/:token` returns name, email, DOB and policy number (`:2234-2268`).
- **Sources:** A-27, B-25.
- **Fix:** redact `:token` path segments in logs; store `sha256(token)`; never return tokens; show only first name and a masked policy number.

#### S-19 · Medium · Claims role reads the whole events log, including raw IPs, via `?advanced=true`
- **Evidence:** `apps/backend/src/routes/events.cjs:22` (`requireClaims`); `:168-179` strips `rawIP/ipHash/userAgent/location` only when `advanced !== 'true'`, which is a query parameter.
- **Sources:** A-27, B-27.
- **Fix:** limit events to super admin, and gate advanced fields by role.

#### S-20 · Medium · Staff email endpoints send arbitrary HTML and attachments to arbitrary recipients; `xss-clean` is a no-op
- **Evidence**
  - `email.cjs:156-164,253-280,352,385-519`: `formType`, `userName` and `comment` are interpolated raw; `pdfAttachment` comes verbatim from the client; `userEmail` comes from the body.
  - `PUT /api/forms/:collection/:id/status` emails `userEmail` from the body (`forms.cjs:1453,1513-1549`).
  - `app.use(xss())` runs at `server.js:745`, **before** `express.json` at `:753`. `xss-clean` only cleans `req.body` if it already exists (`node_modules/xss-clean/lib/index.js:7`), so JSON bodies are never sanitised.
- **Sources:** A-29 (partly disputed), B-04, B-20, A-18.
- **Fix:** escape at every HTML sink; resolve the recipient and content server-side from the record; drop free-form attachments; remove `xss-clean`.

#### S-21 · Medium · Rate limits are bypassable; no account lockout; caps are in memory
- **Evidence**
  - `apps/backend/src/config/rateLimits.cjs:21-26`: `authLimiter` is keyed on `ip + body.email` with `skipSuccessfulRequests`.
  - `:48-53`: `submissionLimiter` is keyed on the body's `userUid/userEmail`.
  - `:74`: `apiLimiter` skips successful requests.
  - `guestProtection.cjs:125-172`: per-identity and daily caps live in process memory.
  - Turnstile is off unless `TURNSTILE_SECRET_KEY` is set (`:29`).
  - Password guessing goes straight to Firebase from the client, so the backend never sees it.
- **Sources:** A-04, A-28, B-22.
- **Fix:** key on `req.ip` plus the authenticated uid; count successes on read APIs; use a shared store; make Turnstile or App Check mandatory on guest endpoints [RC-44]; enable a Firebase password policy.

#### S-22 · Medium · Anonymous upload endpoint
- **Evidence:** `forms.cjs:618-654` `/api/public/upload`:
  - no auth;
  - trusts the client-declared MIME type (`server.js:883-909`);
  - 240 files/h/IP at 10 MB each (`rateLimits.cjs:141-152`);
  - orphaned objects are never cleaned up.
- **Sources:** B-23.
- **Fix:** issue signed, short-lived upload slots bound to a draft; sniff magic bytes; add a lifecycle rule on an `incoming/` prefix.

#### S-23 · Medium · Guests can trigger paid Google Document AI calls (US region), which are not tracked
- **Evidence:**
  - `apps/backend/src/routes/documentAi.cjs:13-16`: `optionalAuth` plus a 40/h/IP guest limit, with no daily cap.
  - `:55-57`: processor in `location 'us'`.
  - No usage or cost record is written, so it is invisible in analytics.
  - Uploaded ID documents are sent abroad: a cross-border transfer under the NDPA [RC-8].
- **Sources:** new (B listed it as UNSURE).
- **Fix:** add a shared daily cap and cost logging; require a draft nonce; record the transfer basis in the privacy notice; consider an EU or local processor.

#### S-24 · Medium · PII persisted in the browser and in logs
- **Evidence**
  - The full form payload (NIN, BVN, DOB, registry data) is stored unencrypted in `sessionStorage` across the sign-in detour (`useEnhancedFormSubmit.ts:268`; `useAuthRequiredSubmit.ts:39`).
  - There are about 620 `console.log` calls outside tests, some logging email, role or uid (`AuthContext.tsx:99,109,126`); there is no `esbuild.drop` in `vite.config.ts`.
  - Individual NFIU sends the full payload to the audit endpoint (inventory `individual-nfiu.json`).
- **Sources:** A-26, inventory.
- **Fix:** do not persist identity fields (or encrypt them as drafts are); add `esbuild: { drop: ['console','debugger'] }`; send ids, not payloads, to audit.

#### S-25 · Low · Internal error messages returned to clients
- **Evidence:**
  - `details: error.message`, e.g. `auth.cjs:197,564` and `forms.cjs:1255,1439,1591`;
  - the `requireRole` 403 response reveals `yourRole`.
- **Sources:** B-28.
- **Fix:** return a generic message with a request id.

#### S-26 · Low · Miscellaneous hygiene
- **Evidence**
  - `identity.cjs:5637,5718` compares the role with `'super_admin'`, while `normalizeRole` returns `'super admin'`.
  - `GET /api/identity/queue/status/:queueId` has no ownership check (`identity.cjs:6016-6029`).
  - `/api/test-endpoint` is registered after the 404 handler (`server.js:2583`).
  - `/demo/config` asks for a Paystack **secret** key and keeps it in `localStorage` (`src/pages/demo/DemoConfig.tsx:32`).
  - "Test NIN: 22222222221" is shown in production (`src/pages/public/CustomerVerificationPage.tsx:734`).
  - `firebase.json` hosting sets no security headers (CSP, HSTS, frame-ancestors).
  - Storage-rule comments say "Allow anyone" while the code requires auth (`storage.rules:93-100`).
  - `public/salvage-presentation.html` (an internal "Salvage Management System" deck) is served publicly from the site root; confirm that is intended.
- **Sources:** A-28, A-33, B-30, B-33, inventory `customer-verification.json`, new.
- **Fix:** delete the demo routes and the test endpoint; fix the typo; add an ownership check; add hosting headers; remove the public deck if it is not meant to be public.

#### S-27 · Low · Crypto hygiene
- **Evidence:**
  - one static `ENCRYPTION_KEY` for AES-GCM *and* the HMAC cache key;
  - no key id, so rotation is not possible;
  - `clearSensitiveData` is a no-op;
  - every encrypt/decrypt writes a Firestore audit doc;
  - the duplicate check decrypts every verified entry per attempt (`identity.cjs:2619-2660`).
- **Sources:** B-09.
- **Fix:** derive separate keys with HKDF and add `keyId`; use a keyed hash for duplicate detection.

### 3.2 Logic and correctness (L)

#### L-01 · High · Registration wall: a guest's second submission is refused (409 `ACCOUNT_EXISTS`) and the account they never set up blocks them
- **Evidence:**
  - `forms.cjs:658-689` (provisioning and the 409);
  - `forms.cjs:470-529` (silent account with an undisclosed random password);
  - `useEnhancedFormSubmit.ts:630-686`;
  - `GuestIdentityDialog.tsx:101-114`.
  - There is no idempotent retry after a failed first submit: the account is created before the write (`forms.cjs:671` vs `:748`).
  - The full trace is in `REGISTRATION-WALL.md`.
- **Sources:** A (registration-wall section), B (registration-wall section), B-24.
- **Fix:** guest-first submission with email verification by code or link, attach to an existing account by verified email, and offer an optional account after submit [RC-1][RC-45]. See `REGISTRATION-WALL.md`.

#### L-02 · High · The in-app "set new password" page can never set a password
- **Evidence:** `src/pages/auth/ResetPasswordConfirm.tsx:79-80` tests `strength.isValid`, but `validatePasswordStrength` returns `{ valid, ... }` (`src/utils/passwordValidation.ts:54-66`). `!undefined` is always true, so every submit stops with an error.
- **Impact:** this page (`/resetpassword`, `App.tsx:231`) is where the guest "set your password" email is meant to land (`forms.cjs:531-544`). Whether Firebase's action URL points here or to Firebase's hosted page is a console setting not in the repo (UNSURE). If it points here, nobody can set or reset a password.
- **Other issues on the page:**
  - the hint says 6 characters while the rule needs 12;
  - the special-character set differs from sign-up.
- **Sources:** inventory `auth-reset-password-confirm.json`.
- **Fix:** use `strength.valid`; align the hints; add a unit test.

#### L-03 · Critical · Hidden or "optional" date fields block submission on about 10 claim forms
- **Root cause:** `src/utils/validation.ts:1113-1135`. `createFromDateValidation()`/`createToDateValidation()` add a custom test that returns `false` for empty values. `.optional()` and `.notRequired()` do not remove custom tests.
- **Reproduced** with the repo's yup 1.6.1: `{}` gives `['a is invalid', 'b is invalid']`.
- **Affected forms**
  - **Smart Artisan, Generation Z, Motorist, Students and Traveller:** the four incapacity dates (`Smart*.tsx:54-57`) are "optional" but must all be filled. The error appears as a raw `totalIncapacityFrom is invalid` toast on step 4.
  - **Burglary:** `policeDate` (`BurglaryClaimForm.tsx:69-73`) blocks when police were not informed, which is the default.
  - **Public Liability:** `noticeWhen` (`PublicLiabilityClaimForm.tsx:87-90`) blocks when no notice was received, which is the default.
  - **Fire & Special Perils:** `previousClaimDate` (`FireSpecialPerilsClaim.tsx:153`) blocks when there was no previous claim.
  - **Employers Liability cannot be completed at all:**
    - `dateOfEmployment` (`:55`) is always validated, but the field only renders when `isInDirectEmployment === true` (`:703`), while the Select stores the *string* `'true'`;
    - `dateStoppedWorking` (`:103`) blocks too.
  - **Combined GPA:** `dischargeDate` stays required after the answer changes (inventory).
- **Sources:** inventory (`smart-*.json`, `burglary-claim.json`, `public-liability-claim.json`, `fire-special-perils-claim.json`, `employers-liability-claim.json`, `combined-gpa-employers-liability-claim.json`); re-run here.
- **Fix:**
  - make the custom tests `if (!value) return true` and let `.required()` own presence;
  - compare the Select value as a string, or store booleans;
  - add one schema test per form that a minimal "all No" path validates.

#### L-04 · High (likely) · Goods-in-Transit review dialog renders `Date` objects
- **Evidence:** `GoodsInTransitClaim.tsx:1917,1934` render `{watchedValues.periodOfCoverFrom}` and `{watchedValues.dateOfLoss}` as React children. The DatePicker stores `Date` objects (`:178`).
- **Impact:** React throws "Objects are not valid as a React child", and the app ErrorBoundary replaces the page as the review opens.
- **Status:** verified by server render in the inventory, not clicked in a browser.
- **Other issues on this form:** step mappings are off by one, and the total value is silently overwritten (inventory).
- **Sources:** inventory `goods-in-transit-claim.json`.
- **Fix:** format dates; generate the review step from the schema.

#### L-05 · High · Identity remediation: one failed attempt locks the customer out permanently
- **Evidence:**
  - `identity.cjs:3365-3378` sets `status = 'verification_failed'` on *every* failure, including the "attempts remaining" branch.
  - `:2759-2765` rejects any entry with that status as "Maximum verification attempts exceeded".
  - The GET handler only checks `'failed'` (`:2099`), so the page loads, shows "N attempts remaining", and then refuses the submit.
- **Sources:** B-06, inventory `customer-verification.json`.
- **Fix:** use a `pending_retry` status and gate on `verificationAttempts >= max`.

#### L-06 · High · Analytics and dashboard numbers are not derived correctly from the data
- **What is wrong:** filters are not sent; only the end month is used; prices are hard-coded; health widgets query fields that do not exist; counts omit 13 collections; results are truncated at 1k/10k; dates arrive as `{}`; and more.
- **Evidence:** 31 defects in `ANALYTICS-BUGS.md`.
- **Sources:** A-14, A-15, A-16, B-14..B-18, F5, F10.
- **Fix:** see that document. The core fix is one server-side aggregation module over a canonical collection registry, with stored per-call cost.

#### L-07 · High · Dates are stored in four formats, which breaks screens and comparisons
- **The four formats**
  1. The server writes `createdAt: new Date().toLocaleDateString('en-GB')`, e.g. `"02/12/2026"` (`forms.cjs:729`).
  2. yup `string()` dates become `Date.toString()` text.
  3. Raw values become ISO strings (UTC: a Lagos midnight turns into 23:00Z the day before).
  4. Some fields are Firestore Timestamps.
- **Consequences**
  - The customer viewer parses the en-GB string as US M/D/Y. "Submitted: Feb 12, 2026" appears for 2 Dec 2026 (F8, `src/pages/dashboard/UserFormViewer.tsx:319-333,524`).
  - `/admin/claims/*` throws on `createdAt?.toDate()` (F2, `AdminClaimsTable.tsx:72`).
  - DOB comparisons silently pass (S-08).
  - On top of that, every JS `Date` in an API response is serialised as `{}` by `sanitizeObject` (`apps/backend/server-utils/securityMiddleware.cjs:104-131`, mounted at `server.js:748`), and Timestamps arrive as `{_seconds,_nanoseconds}`. Results: F1 and F9.
- **Sources:** F1, F2, F8, F9, inventory (many files).
- **Fix:**
  - one date contract: submit `YYYY-MM-DD` for calendar dates and ISO-8601 with offset for instants;
  - store a Timestamp for `createdAt`;
  - make `sanitizeObject` pass through `Date` (`instanceof Date ? obj.toISOString()`) and Timestamps;
  - migrate existing string `createdAt` values with a one-off script.

#### L-08 · Medium · Remediation NIN matching is brittle
- **Evidence:** `apps/backend/server-services/dataproClient.cjs:433-482` (`parseDate`) and `:525-622`:
  - ISO timestamps, Excel serials and US M/D/Y are rejected;
  - a missing gender column fails the check;
  - all four fields must match exactly.
- **Note:** this is the opposite failure mode to the self-service matcher (S-08). Combined with L-05, a formatting difference becomes a permanent lockout.
- **Sources:** B-08, A (UNSURE on Excel dates).
- **Fix:** one shared, tested matcher; accept ISO and Excel serial dates; make gender optional when absent.

#### L-09 · Medium · NIN/CAC autofill writes stray keys, never fills DOB, and lets signed-in users skip the submit check
- **Evidence:** `src/services/autoFill/FieldMapper.ts:124-140,160-195` and `src/utils/autoFill/fieldMatching.ts:183-191`. `findFormField` falls back to a "virtual" input.
- **Effect:**
  - `dob`, `birthstate`, `birthlga` and `companyStatus` are saved as extra keys;
  - the real `dateOfBirth` and `placeOfBirth` are never filled;
  - a signed-in user whose autofill succeeded skips the submit-time check (no `verified` flag).
- **Sources:** inventory (`individual-kyc.json`, `corporate-kyc.json`, `partners-cdd.json`, `agents-cdd.json`, …).
- **Fix:** let `findFormField` return null; map by schema keys; always run the server check (S-08).

#### L-10 · Medium · Claim status bypasses the lifecycle; "approved" means "offer issued"; some collections cannot be updated
- **Evidence**
  - `PUT /api/forms/:collection/:id/status` sets any status (`forms.cjs:1449-1470`).
  - The Livestock, Fishery and Farm tables call `updateDoc` directly (inventory).
  - Rules allow client updates (`firestore.rules:266`).
  - `legacyStatusForStage('accept')` returns `'approved'` for `offer_issued` (`apps/backend/src/lib/claimLifecycle.cjs:73-85` with `:34`).
  - `validateFormStatusUpdate` rejects `Individual-kyc-form`, `agentsCDD` and `partnersCDD` (`apps/backend/src/middleware/validation.cjs:178-181`) and requires an ignored `updaterUid`.
- **Sources:** A-18, B-03, B-18, inventory.
- **Fix:** route every change through `claimLifecycle.transition`; map statuses explicitly; validate against `ALLOWED_COLLECTIONS`.

#### L-11 · Medium · Ticket ids: `GEN-` for 15 form types, a uniqueness check that never matches, `Math.random`
- **Evidence:**
  - `server.js:461-480`: `FORM_TYPE_PREFIXES` lists 15 legacy claim names plus the 9 KYC/CDD configs. The 5 Smart forms, NEM Home, the 6 agricultural forms, both NFIU forms and Contractors (sent as `'Contractors Plant & Machinery Claim'`, map key without `&`) fall back to `GEN` (`:482,:490-495`).
  - The per-form prefixes in `customerFormPolicy.cjs:35-260` (MTR, SAP, LIV, …) are never used.
  - `COLLECTIONS_TO_CHECK` (`server.js:547-569`) lists collection names that do not exist.
  - The number comes from `Math.random()` (`:504`).
- **Sources:** B-29, inventory (smart-*, livestock, fishery, corporate-nfiu, motor).
- **Fix:** derive the prefix from the single form registry; allocate numbers with a transactional counter, e.g. `NEM-MTR-2026-000123` [RC-37].

#### L-12 · Medium · Self-registered users and broker requests are invisible to administrators
- **Evidence**
  - `/api/users/list` only returns users who have a `users` doc (`users.cjs:654-679`). Self sign-up writes only `userroles`.
  - `brokerRequest` is written (`auth.cjs:506-508`) and read nowhere.
  - After broker sign-up the person lands on a page they are not allowed to see, with no "pending approval" message (inventory `auth-broker-signup.json`).
- **Sources:** A-21, inventory.
- **Fix:** list from `userroles`; build a broker-request queue with a notification; add a "pending approval" state.

#### L-13 · Medium · Frontend and backend disagree about who may do what
- **Evidence**
  - **F3:** Corporate NFIU fails for compliance and claims because `AdminCorporateNFIUTable.tsx:50-52` also reads `formSubmissions`, which only the admin catch-all allows.
  - **F4:** compliance is routed to `/admin/remediation*` (`App.tsx`), but every remediation API is `requireAdmin` (`remediation.cjs:29…`).
  - **F5:** the admin dashboard fires admin-only health endpoints for every staff role (`useAdminDashboard.ts:379-403`; `health.cjs:137`).
- **Sources:** F3, F4, F5, A-30.
- **Fix:** one role/permission matrix consumed by routes, sidebar, rules and API.

#### L-14 · Low · Submission side-effects are inconsistent
- **Evidence**
  - The confirmation email goes to the account email, not the email typed on the form, and greets `formData.name || insuredFirstName || companyName`. Forms that use `nameOfInsured` get "Valued Customer" (`forms.cjs:716-720`).
  - The client sends `status:'processing'`, which the server overwrites with `pending`.
  - Success modals promise SMS updates, but no SMS is sent.
  - Hidden conditional answers and files are not cleared and are still submitted.
  - Files uploaded before the summary are orphaned if the user cancels.
  - The signature date is shown but not saved.
- **Sources:** inventory (motor, all-risk, burglary, smart-*, livestock, …).
- **Fix:** handle these in the schema-driven renderer: clear hidden values, upload on submit, and generate copy from config.

### 3.3 UI and UX (U)

#### U-01 · High · A configuration error gives a blank white page with no message
- **Evidence:** `src/firebase/config.ts:17-31` calls `initializeApp`/`getAuth` at module scope. That module is in the eager import graph, so it throws before React mounts. The `<ErrorBoundary>` in `App.tsx:212` exists but cannot catch module-evaluation errors, and `index.html` has no static fallback.
- **Runtime:** F13; also every route from `/cdd/partners` onward in the first public capture.
- **Sources:** F13.
- **Fix:**
  - initialise Firebase lazily inside a provider wrapped by the boundary;
  - add a `<noscript>` and static "We're having trouble loading" fallback in `index.html`;
  - add a `window.onerror` reporter.

#### U-02 · High · Admin pages crash or show nothing because of date handling
- **Evidence**
  - **F1:** `/admin/remediation` is replaced by "Something went wrong" (`AdminRemediationBatches.tsx:252-259` receives `{}`).
  - **F2:** `/admin/claims/*` shows "No rows" plus an error toast for all roles. `AdminClaimsTable.tsx:72` calls `toDate()` on a string; it also queries the non-existent collections `fireSpecialPerilsClaims`, `goodsInTransitClaims` and `fidelityGuaranteeClaims` (`:49-55`) and ignores its `formType` prop.
  - **F9:** the Users table always shows "N/A" dates (`AdminUsersTable.tsx:106-116`).
  - **F12:** KYC/CDD/NFIU viewers crash on a Timestamp with 0 ns (`IndividualKYCViewer.tsx:37` and three others).
- **Sources:** F1, F2, F9, F12.
- **Fix:** see L-07; delete the legacy `AdminClaimsTable` routes in favour of `AdminUnifiedTable`; add one `toDateSafe()` helper.

#### U-03 · High · Admin viewers and tables hide data customers submitted
- **Evidence**
  - **"Director flattening" in `src/pages/admin/FormViewer.tsx:229-247,256-330`:** any submission with a top-level `email`, `phoneNumber` or `occupation` is treated as a director record, so the insured's email (and on some forms phone or occupation) is hidden. This affects all claim forms that use `email`.
  - **Conditional follow-ups never shown:** `shouldShowField` compares the stored boolean with the mapping string `'true'` (`:250-251`), so "If yes, give details" answers stay hidden. Affected: All Risk, Contractors, Fidelity, Combined GPA and others.
  - **Mapping key mismatches:**
    - Goods in Transit: 8 keys;
    - Rent Assurance: `writtenDeclaration` vs `declarationStatement`;
    - Combined GPA: `ableToDoDuties` vs `ableToDoduties`;
    - Multi-Perils: array vs string conditionals.
  - **Uploads missing from mappings:** `supportingDocuments`, `noticeDocument`.
  - **`AdminUnifiedTable.tsx:664-672`** date-formats any column whose key contains `to`, `from` or `end`, so `gender`, `causeOfInabilityToPay` and `solicitor*` show "N/A".
  - **Dedicated viewers read the wrong collections:** `agents-kyc` instead of `agentsCDD`, `partners-kyc` instead of `partnersCDD`.
  - **Individual CDD's document link is `{}`.**
  - **NAICOM CDD fields are unreachable**, because no marker field is written.
- **Sources:** inventory (all-risk, burglary, combined-gpa, contractors, fidelity, goods-in-transit, rent-assurance, multi-perils, nem-home, professional-indemnity, agents-cdd, partners-cdd, naicom-*, individual-cdd).
- **Fix:** render admin views from the same schema that renders the form (the Form CMS); until then, delete the flattening heuristic, compare conditionals with type coercion, and fix the mappings.

#### U-04 · High · Failures are silent
- **CDD forms:** seven CDD forms (Individual, Corporate, Agents, Brokers, Partners and the two NAICOM forms) never render `VerificationMismatchModal`. On a NIN/CAC mismatch the review dialog closes and nothing is saved or explained.
- **Smart forms:** the five Smart forms never render `showError`, so a 409, 403 or 500 closes the dialog with no message.
- **Mis-indexed step validation:** in Public Liability, Goods in Transit, Money, Multi-Perils, Yield, Contractors, NEM Home and Partners CDD, errors for earlier-step fields only appear as a toast on the last step.
- **Sources:** inventory (individual-cdd, corporate-cdd, agents-cdd, brokers-cdd, partners-cdd, naicom-*, smart-*, public-liability, money-insurance, …).
- **Fix:** use one submit-result component with persistent inline errors and an error summary that links to the field [RF-43]. Never use a toast for a blocking error [RC-38].

#### U-05 · Medium · Misleading copy and pre-selected answers
- **Wrong or misleading copy**
  - KYC/CDD/NFIU declarations talk about "the claim". The DOB error says "to submit a claim".
  - Subtitles promise "supporting documents" on forms with no upload.
  - File-size help says 3 MB or 5 MB, while the real limit is 10 MB.
  - The choosers list documents the forms do not collect.
  - "Contact Support" and "Download Forms (PDF)" are dead buttons.
  - "Test NIN" appears in production.
- **Answers that are not really answered**
  - Yes/No questions default to "No" on most claim forms, so a "required" question is satisfied without the customer answering.
  - Fire's "required" document uploads are not validated.
- **Why it matters:** pre-selected factual answers distort what customers report [RF-49][RF-48]. Pre-ticked or default answers are a dark-pattern risk under NAICOM's 2025 Insurtech Guidelines [RC-16] and the NDPA consent rules [RC-8].
- **Sources:** inventory (claims-forms-index, kyc-chooser, cdd-chooser, all claim files).
- **Fix:** never preselect factual answers or consents [RF-22]; generate help text from the real policy; mark optional fields, not required ones [RF-11][RF-12].

#### U-06 · Medium · Review and summary steps misreport what was entered
- **Evidence:**
  - the summary shows "No document uploaded" because it checks `startsWith('http')` while uploads return `gs://` (KYC, NFIU, Corporate KYC);
  - "Uploaded and verified" is shown for inconclusive checks;
  - the "₦Not provided" placeholder is rendered as a currency value.
- **Sources:** inventory (individual-kyc, corporate-kyc, corporate-nfiu, individual-cdd, farm-property).
- **Fix:** one Check-answers component driven by the schema [RF-42].

#### U-07 · Medium · Authentication screens confuse and contradict each other
- **Evidence**
  - Three similarly named password routes: `/auth/reset-password`, `/resetpassword` and `/auth/password-reset`.
  - Sign-up collects a phone number and notification preference and never stores them.
  - No verification email is sent.
  - The redirect after sign-up (`/`) differs from sign-in (`/dashboard`).
  - The password rule is 12 characters with composition rules, against NIST's guidance: length plus a breached-password check, no composition rules [RC-4].
  - The MFA pages are dead (S-04).
- **Sources:** inventory (auth-*.json).
- **Fix:** see research synthesis A.3–A.4 in `research-claims-ai.md`. Use magic-link or OTP sign-in for customers, add `autocomplete` attributes, and drop the confirm-password field [RC-32].

#### U-08 · Medium · Admin tables: invisible headers, invented totals, raw errors
- **Evidence**
  - **F11:** white-on-white grid headers (`EventsLogPage.tsx:504-508`, `RemediationAuditLogs.tsx:493-497`).
  - **F10:** the events total is `page*limit+1` (`events.cjs:185-199`).
  - **F7:** a broker sees "Failed to fetch data" instead of "No access".
  - **F14:** the verification page defaults to CAC when `verificationType` is missing.
  - The KYC and claims tables have no search box.
- **Sources:** F7, F10, F11, F14.
- **Fix:** design-system table with real counts (`count()` aggregation), empty, error and permission states.

#### U-09 · Low · Route guards and navigation do not describe the access model
- **Evidence:**
  - about 50 `admin/*` routes use only `<ProtectedRoute>` (any signed-in user; `App.tsx:344-692`);
  - routes are duplicated (`admin/kyc/individual` and `admin/kyc/corporate` twice);
  - the remediation pages and `/admin/claims-queue` are missing from the sidebar;
  - `/signin` and `/auth/signin` are duplicates.
- **Sources:** A-30, inventory `auth-signin.json`.
- **Fix:** generate routes and the sidebar from one registry with `allowedRoles`.

#### U-10 · Low · Console noise
- **Evidence:**
  - a `secureStorage` decrypt error on every first dashboard load (`src/utils/secureStorage.ts:87`);
  - MUI "empty width" warnings;
  - `<h2>` nested inside `<h6>`.
- **Sources:** runtime "Noise".
- **Fix:** fix these as the redesigned screens land.

### 3.4 Performance and code quality (P)

#### P-01 · High · Landing page is far too heavy for Nigerian mobile networks
- **Evidence**
  - **Large entry chunk:** the production build has a 1,227 kB (377 kB gzip) entry chunk containing MUI and Firestore (`redesign/audit/bundle-build-log.txt`). The cause is eager auth and dashboard imports in `src/App.tsx:8-28`.
  - **Large hero image:** `src/hero.jpg` is **3.9 MB** and is imported by the landing page (`src/pages/Index.tsx:22`).
  - **Broken preload:** `index.html:12` preloads `/src/hero.jpg` with `fetchpriority="high"`, a path that does not exist in a production build, so the preload is wasted.
  - **Other large chunks:** exceljs 937 kB, DataGrid 446 kB, PieChart 419 kB, jspdf 386 kB.
- **Why it matters:** the research budget is ≤ about 200 KiB of JavaScript for a form shell on a low-end Android on 3G [RF-19][RF-34][RF-35].
- **Sources:** A-31, B-33, new (hero image).
- **Fix:**
  - lazy-load auth, dashboard and MUI;
  - serve the hero as responsive AVIF/WebP of about 100 kB and fix or remove the preload;
  - add `manualChunks` for Firebase;
  - load exceljs, jspdf and charts on demand.

#### P-02 · Medium · Whole-collection reads on hot paths
- **Evidence**
  - The admin dashboard `getDocs` downloads around 27 full collections twice, including PII, just to count (`useAdminDashboard.ts:92,289`).
  - `/api/forms/:collection` reads the whole collection on every page for a count (`forms.cjs:1212`), with offset pagination (`:1195-1200`).
  - `/api/forms/multiple` reads up to 25 collections.
  - The identity list is loaded entirely into memory.
  - A HEAD poll every 30 s runs the full overview plus an audit write (`useRealtimeUpdates.ts:66-69`, `analytics.cjs:97-108`).
  - Every request writes an `eventLogs` doc and may call plain-HTTP `ip-api.com` with the raw IP (`server.js:1246`), which also sends customer IPs to a third party.
- **Sources:** A-15, A-32, B-32.
- **Fix:** `count()` aggregation, cursor pagination, a cheap health endpoint, sampled request logs, HTTPS geolocation (or none).

#### P-03 · Medium · Usage counters lose increments
- **Evidence:** `apiUsageTracker.cjs:142-150,171-179` reads the counter and then writes `+1`, with no transaction or `FieldValue.increment`.
- **Sources:** B-16.
- **Fix:** use `FieldValue.increment(1)` (also see `ANALYTICS-BUGS.md` AN-04).

#### P-04 · Medium · Massive duplication
- **Evidence**
  - 26 claim pages total about 24,200 lines (`GoodsInTransitClaim.tsx` alone is 2,008).
  - The 5 Smart pages are about 97% identical.
  - 63 admin pages total about 27,600 lines, with per-form viewers.
  - There are two submit hooks (849 + 434 lines).
  - Collection lists are hand-copied in at least 5 places that already disagree.
  - `identity.cjs` is 6,093 lines.
- **Sources:** A-33, B-33.
- **Fix:** one form registry (the CMS schema in `redesign/form-schema-spec.md`) driving the renderer, validation, admin table, viewer, PDF, ticket prefix, rules and counts.

#### P-05 · Medium · Weak typing and a red typecheck
- **Evidence:**
  - `tsconfig.app.json:18,21`: `strict:false`, `noImplicitAny:false`;
  - about 1,220–1,250 `any` usages;
  - `tsc --noEmit` fails with 189 errors in `src/__tests__/cac-documents/previewPerformance.test.ts`.
- **Sources:** A-33, B-33, B-34.
- **Fix:** fix or delete the broken test; enable `strict` per folder.

#### P-06 · Medium · Tests lock in the vulnerable rules
- **Evidence:**
  - `src/__tests__/securityRulesRegression.test.ts:14,41` string-matches and *asserts* the claims-reads-KYC and broker-reads-all-CAC rules;
  - there are no emulator rules tests;
  - the full vitest suite does not finish in 590 s;
  - no test covers S-01, S-02, S-03, S-06, S-07, L-03 or L-05.
- **Sources:** A-33, B-34.
- **Fix:** `@firebase/rules-unit-testing` per role × collection; per-route authz tests; a schema test per form.

#### P-07 · Low · Dead code
- **Frontend:**
  - `src/pages/nfiu/CorporateNFIU_fixed.tsx` (empty);
  - `src/pages/kyc/CorporateKYC.tsx.bak`;
  - `EnhancedEventsLogPage.tsx`;
  - the unrouted `AdminCDDTable` and the second `AdminKYCTable` routes;
  - `src/services/migrationService.ts`;
  - the demo pages.
- **Backend:**
  - `apps/backend/server-utils/userManagementEndpoints.cjs` (724 lines, never required);
  - 11 `/submit-*` 410 routes;
  - the log-only `/api/register-user` and `/api/download`;
  - `ipBasedRateLimit`;
  - the second error handler.
- **Sources:** A-33, B-33.
- **Fix:** delete them.

#### P-08 · Low · In-memory state breaks under more than one instance
- **Evidence:** bulk-verification jobs (`identity.cjs` `bulkVerificationJobs`), guest caps, and the session cache all live in process memory.
- **Sources:** B-22, B-33.
- **Fix:** move them to Firestore or Redis.

#### P-09 · Low · Dependency sprawl
- **Evidence:**
  - two UI kits (MUI + Emotion + X-DataGrid alongside about 30 Radix packages);
  - three chart libraries (chart.js, recharts, MUI charts);
  - two tour libraries (driver.js, react-joyride);
  - `ts-node` and `@types/*` listed in `dependencies`.
- **Sources:** A-31.
- **Fix:** standardise on one UI kit and one chart library in the redesign.

---

## 4. UI/UX summary from the runtime run and the inventories

This is the customer- and staff-facing view of the findings above, for the design work.

| Problem | Where | Finding |
|---|---|---|
| Blank page, no message, when config/API key is wrong | every route | U-01 (F13) |
| "Optional" or hidden dates block submit; raw `xyz is invalid` toast | 5 Smart forms, Burglary, Public Liability, Fire, Employers Liability (impossible), Combined GPA | L-03 |
| Review dialog crash | Goods in Transit | L-04 |
| Silent submit failure: mismatch or server error closes the dialog with no message | 7 CDD forms, 5 Smart forms | U-04 |
| Errors shown on the last step for fields on earlier steps | 8+ forms with mis-indexed step maps | U-04 |
| Admin viewer hides customer email, follow-up answers and uploads | FormViewer, AdminUnifiedTable | U-03 |
| Admin pages crash or show "No rows" | `/admin/remediation`, `/admin/claims/*`, KYC/CDD viewers | U-02 (F1, F2, F12) |
| Dates swapped (Feb 12 instead of 2 Dec) or "N/A" | customer viewer, Users table | L-07 (F8, F9) |
| `GEN-xxxxxxxx` ticket numbers that say nothing about the form | 15 form types | L-11 |
| "Set new password" page always refuses | `/resetpassword` | L-02 |
| Second form asks for a password the customer never set | every form, guests | L-01 |
| NIN DOB "verified" but never compared; autofill never fills DOB | KYC, NFIU, CDD | S-08, L-09 |
| One wrong NIN attempt locks a customer out of remediation for good | `/verify/:token` | L-05 |
| Default "No" on Yes/No questions; asterisks on unvalidated uploads | most claim forms | U-05 |
| Summary says "No document uploaded" when one was | KYC, NFIU | U-06 |
| White-on-white table headers; invented totals | Events log, remediation audit | U-08 (F10, F11) |
| Compliance sent to pages the API refuses; dashboard 403s | remediation, `/admin` | L-13 (F4, F5) |
| Broker sign-up lands on "unauthorised" with no "pending approval" | `/auth/broker-signup` | L-12 |
| Dead MFA pages that can lock users out | `/auth/mfa/*` | S-04 |
| 3.9 MB hero + 1.2 MB JS on the landing page | `/` | P-01 |

Design implications (detail in `research-forms.md` synthesis):
- **Show fewer fields at a time.** Show follow-ups only after their trigger answer, one level deep [RF-8][RF-15].
- **Never preselect factual answers** [RF-22].
- **Get error timing right.** Validate on blur, and keep errors persistent and specific [RF-6][RF-43].
- **End every form the same way:** Check answers, then Declaration, then a confirmation page that says what happens next [RF-42][RC-35].
- **Guest-first submission** [RC-1][RC-45].
- **A claim timeline for status tracking** [RC-15][RC-39].

---

## 5. Disputed / not reproduced

| Item | Claim | What the code shows | Resolution |
|---|---|---|---|
| A-29 vs B-04 | A says global `xss-clean` entity-encodes request bodies (mitigating HTML injection, and "silently mutating stored data"). B says it is a no-op. | `app.use(xss())` is at `server.js:745`, `express.json` at `:753`. `xss-clean` only touches an existing `req.body`. | **B is right.** Bodies are never sanitised and stored data is not mutated by it. A's mitigation argument fails, so S-20 stays Medium with no mitigation credited. |
| A-07 (High) vs B-05 (Critical) | Severity of the NIN oracle | Free accounts, 60 lookups/h per account, phone and DOB returned | **Critical** (S-02). |
| A-22 (Medium) / A-23 (High) vs B-10 (Critical) | Severity of CAC exposure | IV is in Storage object metadata (`identity.cjs:2412-2425`), so the decrypt endpoint does complete the chain. Storage listing needs a known entry id. | **Critical**, with the entry-id caveat stated in S-03. |
| Brief: MFA / sessions as "critical" | — | Verified, but needs a stolen password or session first | **High** (S-04, S-05), scheduled in "Now". |
| Brief: claims-reads-KYC as "critical" | — | Verified; needs a staff account | **High** (S-06), scheduled in "Now". |
| A-13/B-26 (Medium) audit forgery | — | Any free account can write `audit-logs`; three audit endpoints are unauthenticated | **Raised to High** (S-11). |
| Runtime F13 "no error boundary" | — | An `ErrorBoundary` exists (`App.tsx:212`), but the throw happens during module evaluation, before React renders | The wording is imprecise; the effect (blank page) is confirmed. Fix is in U-01. |
| B-02 "Bearer ID token skips session expiry" | — | True, but ID tokens expire after 1 h anyway | Kept inside S-05 as a minor point. |
| B-21 `lastActivity` user-writable | — | True (`firestore.rules:132-134`); a user can only extend their own inactivity window | Low impact; noted inside S-05. |
| A UNSURE: `/api/login` custom token bypassing MFA | — | MFA is disabled anyway; the endpoint is unused by the frontend | Moot until MFA returns. Then delete `/api/login` (`auth.cjs:105-132`). |
| B-13 broker client CAC uploads fail | — | Client uploads `application/octet-stream` (`cacStorageService.ts:205`); rule accepts only JPEG/PNG/PDF (`storage.rules:81-86`) | Confirmed by reading; **not exercised at runtime**. Kept inside S-03 as a functional note. |
| L-04 Goods in Transit crash | — | `Date` rendered as a child (`:1917,:1934`) | **Likely**; verified by server render in the inventory, not clicked in a browser. |
| A-30 "data still protected by rules" for admin routes | — | True for broker and customer, who get `/unauthorized` at runtime. **False for claims vs KYC**, because the rules themselves allow it (F6). | Merged into S-06 and U-09. |
| `avgResponseTime: 0` "shown as 0 ms" | — | Returned by the API (`analytics.cjs:224`) but not rendered anywhere in `src/` | Not visible today. It is still a placeholder that must not be shown until measured. See AN-08. |
| Inventory: password reset link lands on the broken page | — | Depends on the Firebase console action URL (not in the repo) | UNSURE. Owner to check the Firebase console → Authentication → Templates → Action URL. |
| A UNSURE: production `trust proxy` | — | `server.js:680` sets `trust proxy` 1 | Resolved. Audit IPs still use raw `X-Forwarded-For` (S-11). |

Nothing in either audit was found to be outright false, apart from A-29's mitigation claim.

---

## 6. Prioritised remediation plan

### Now (this week; small, mostly server-side, no UX decisions needed)
1. **S-01:** delete the `users` → `userroles` role copy; forbid `role` on self-create; add a rules test.
2. **S-02:** match-only autofill responses for non-staff; drop phone and birthplace; add a shared daily spend cap.
3. **S-03:** delete `/api/cac-documents/encrypt|decrypt`; deny client Storage read/update on `cac-documents`; serve files through an ownership-checked route.
4. **S-06 / S-07:** scope `/api/forms/*` by role and assignment; make delete admin-only; disable `/api/update-claim-status`; remove claims from KYC/CDD/NFIU rules.
5. **S-05:** `verifyIdToken(…, true)`; check `disabled`; kill sessions on disable or role change; fix the logout order.
6. **S-11 / S-12:** make audit collections server-write-only; require auth on `/api/audit/*`; delete the catch-all read rule.
7. **L-03 / L-04 / L-02:** fix `createFromDateValidation`/`createToDateValidation`, the Employers Liability boolean, the GIT review dates and `strength.valid`. These unblock about 10 claim forms and password setting.
8. **L-05 / S-09:** remediation retry status; verify the value that gets stored.
9. **L-07 (server part):** make `sanitizeObject` keep Dates and Timestamps. This fixes F1 and F9 and the analytics `{}`.
10. **S-04:** turn on MFA (TOTP or passkey) for super admin and admin first, then the other staff roles. Requires the owner to communicate it to staff.

### Next (2–6 weeks)
- **Registration wall:** implement the recommendation in `REGISTRATION-WALL.md`: guest-first, verified email, attach to an existing account, optional account after submit. This also closes S-14 and part of S-13.
- **S-08:** server-side verification inside submit; strip client-asserted fields; one shared matcher (L-08); a single date contract (L-07); fix autofill mapping (L-09).
- **Analytics:** one server aggregation module and a stored per-call cost (all of `ANALYTICS-BUGS.md`); the admin dashboard reads counts from the server.
- **Admin viewing:** fix the FormViewer heuristics and mappings (U-03); retire `AdminClaimsTable` (U-02); persistent error UI (U-04); ticket prefixes and counter (L-11); claims via lifecycle only (L-10).
- **Remaining security:**
  - S-10: strip plaintext from `identity-entries` and run a one-off clean-up;
  - S-13: ownership by uid and verified email;
  - S-15: no session in `localStorage`;
  - S-16: re-auth before password change, reset links instead of temporary passwords;
  - S-17: identity entries server-write-only;
  - S-18: hashed tokens, log redaction;
  - S-19: events log for super admin only;
  - S-20: email sinks escaped, recipients from records;
  - S-21: limiter keys, Turnstile/App Check;
  - S-22: draft-bound uploads;
  - S-23: Document AI cap and logging;
  - S-24: no PII in `sessionStorage` or logs.
- **P-01:** landing-page weight. **P-06:** emulator rules tests per role × collection.

### Later (with the redesign and Form CMS)
- Generate forms, admin tables, viewers, PDFs, routes, sidebar, ticket prefixes and counts from one schema registry (P-04, U-09, L-13). Most U-findings disappear structurally.
- Strict TypeScript (P-05); delete dead code (P-07); move in-memory state to a shared store (P-08); one UI kit and one chart library (P-09).
- Crypto key management (S-27); hosting security headers (S-26).
- Supabase: re-evaluate once all data access goes through the backend (see `SUPABASE-FEASIBILITY.md`).
- Needs owner permission before building (brief §F): AI claim features, the proposal intake layer, paid SMS/WhatsApp, a new email provider.
