# Audit B — NEM Forms

Auditor B. Method: bottom-up from `firestore.rules`, `storage.rules`, `apps/backend/**`, then `src/**`. No `.md` files were read. Line numbers refer to the working tree at the time of the audit.

## Findings

### B-01 — Critical — AuthZ / Roles — Self-service escalation to `broker` via the `users` → `userroles` fallback in `/api/exchange-token`
- Evidence:
  - `firestore.rules:80-84`: `allow create: if request.auth != null && ((request.auth.uid == userId && (!("role" in request.resource.data) || request.resource.data.role in ['default', 'broker'])) || isSuperAdmin());` (a user may create their own `users/{uid}` doc with `role: 'broker'`).
  - `apps/backend/src/routes/auth.cjs:257-280`: when there is no `userroles/{uid}` doc, it reads `users/{uid}.role`, then `userData = {... role: normalizedRole ...}` and `db.collection('userroles').doc(uid).set(userData)`.
  - Every backend role check reads `userroles` (`src/middleware/auth.cjs:38,151`), and so do the rules (`firestore.rules:8`).
  - `/api/register` deliberately refuses broker (`auth.cjs:484-487`, "broker sign-up is recorded as a request that an admin grants"). The fallback undoes that control.
- Impact: anyone can (1) create a Firebase Auth user with the public web API key (`accounts:signUp`, or `createUserWithEmailAndPassword` in the browser), (2) write `users/{uid}` = `{role:'broker'}` directly to Firestore, which the rules allow, (3) POST the ID token to `/api/exchange-token`. The server then mints `userroles/{uid}.role = 'broker'`. A broker can create identity lists and trigger paid NIN/CAC bulk verification (cost to NEM). They can send NEM-branded verification emails to arbitrary addresses. They can also read, upload or overwrite every company's CAC documents in Storage (see B-05).
- Fix: delete the `users` fallback (return 401 or create `role:'default'` only). Make the `users` create rule allow only `role == 'default'`, or forbid `role` entirely. Make role a server-only field, ideally a custom claim.

### B-02 — High — AuthN — MFA is turned off; a Firebase ID token in a Bearer header skips the session layer entirely
- Evidence: `auth.cjs:289-291` says `// MFA DISABLED - Simple login tracking only`. `server.js:1773` rate-limits `/api/auth/verify-mfa`, but no handler exists for that route (grep shows no `verify-mfa` route). `src/middleware/auth.cjs:139-173`: any `Authorization: Bearer <Firebase ID token>` is accepted through `verifyIdToken(sessionToken)` without `checkRevoked`. That path skips the 2-hour inactivity timeout (`auth.cjs:245`) and server-side session revocation.
- Impact: a phished super-admin password is enough to get full API access, with no second factor. Disabling a user in Firestore (`userroles.disabled`) or destroying their session does not stop a still-valid ID token (up to 1 h). Revoking refresh tokens is not checked either.
- Fix: enforce TOTP/SMS MFA for staff roles (Firebase MFA, then check `decoded.firebase.sign_in_second_factor`). Call `verifyIdToken(token, true)`. Check `userroles.disabled` / `admin.auth().getUser().disabled` in `requireAuth`.

### B-03 — High — AuthZ — The `claims` role can read, re-status and DELETE any submission in any collection, including KYC/CDD/NFIU, and its claim-type assignments are ignored
- Evidence:
  - `src/routes/forms.cjs:1172` `app.get('/api/forms/:collection', requireAuth, requireClaims, ...)`: any whitelisted collection, no `resolveAssignedClaimCollections` check.
  - `forms.cjs:1399`: detail view allows every `isClaimsOrAdminOrCompliance` role.
  - `forms.cjs:1608` `/api/forms/multiple`: up to 25 collections, unpaginated.
  - `forms.cjs:1449` `PUT /api/forms/:collection/:id/status ... requireClaims`: sets any status and skips the claim state machine in `src/lib/claimLifecycle.cjs`.
  - `forms.cjs:1714` `app.delete('/api/forms/:collectionName/:formId', requireAuth, requireClaims, ...)` → `db.collection(collectionName).doc(formId).delete()`. Firestore rules allow delete only for admins (`firestore.rules:268` `allow delete: if isAdminOrSuperAdmin();`), and the Admin SDK bypasses them.
  - Only the document-download route enforces assignments (`forms.cjs:1304-1311`). Even there, `resolveAssignedClaimCollections(req.user)` reads only email-based assignments for cookie sessions, because `req.user` from the session path holds just uid/email/name/role (`src/middleware/auth.cjs:293-299`). Profile `assignedClaimCollections` are therefore ignored and `null` (all access) is returned (`server-utils/customerFormPolicy.cjs:363-388`).
- Impact: a claims officer assigned only to Motor can export every individual's KYC/CDD (NIN, BVN, IDs, addresses) and permanently delete any customer submission or claim. The audit record (`forms.cjs:1720-1731`) only identifies the actor when a Bearer ID token was used, so cookie-session deletions are logged with `actorUid: null`.
- Fix: restrict `/api/forms/*` reads to the role's domain: claims → claim collections ∩ assignments; compliance → KYC/CDD. Make delete admin-only (soft delete). Send all claim status changes through `claimLifecycle`. Take the actor from `req.user`.

### B-04 — Medium — Security middleware — `xss()` and `mongoSanitize()` run before the body parser, so they never touch JSON bodies
- Evidence: `server.js:744-745` `app.use(mongoSanitize()); app.use(xss());` are registered before `server.js:753` `app.use(express.json(...))`. `node_modules/xss-clean/lib/index.js`: `if (req.body) req.body = clean(req.body)`. `req.body` is still undefined at that point.
- Impact: the codebase relies on this "global XSS sanitising", but nothing cleans request bodies except the weak regex `sanitizeHtmlFields` (`src/middleware/validation.cjs:238-268`). That regex only strips `<script>`, `on*=` and `javascript:` from four field names. Combined with B-17 (HTML in status emails), `<a href=…>` and `<img>` reach outgoing mail.
- Fix: remove `xss-clean`, which is deprecated and the wrong layer. HTML-escape at every output sink (email templates). Validate inputs per field.

### B-05 — Critical — Identity / PII — Any signed-in user gets the full NIMC record for any NIN (a national-registry lookup oracle), billed to NEM
- Evidence:
  - `apps/backend/src/routes/verification.cjs:236-243`: `app.post('/api/autofill/verify-nin', optionalAuth, guestProtection.requireHumanCheck, guestProtection.identityMatchResponse('NIN'), guestProtection.identityLookupLimiter, ...)`. Only role check is "signed in", and `default` is enough.
  - `src/middleware/guestProtection.cjs:216` `if (req.user) return originalJson(match ? { ...body, match } : body);` returns the raw record to any signed-in user.
  - `verification.cjs:398-403` returns `data: dataproResult.data`, which per `server-services/dataproClient.cjs:285-295` holds firstName, middleName, lastName, gender, dateOfBirth, phoneNumber, birthlga, birthstate, trackingId.
  - Cache hits are free and return the same record (`verification.cjs:283-289`).
  - Limits for signed-in users are 60/h per uid (`guestProtection.cjs:107`). There is no per-NIN or daily cap for users (`:134`, `:156`).
  - Accounts cost nothing: `/api/register` assigns `default`, and `authLimiter` uses `skipSuccessfulRequests: true` with key `ip + email` (`src/config/rateLimits.cjs:21-26`), so successful registrations are never limited.
- Impact: a script that registers N accounts can enumerate NINs (11 digits) and harvest name, DOB, phone and birthplace of Nigerian citizens at 60 lookups/hour per account. Each cache miss costs NEM ₦100 (`verification.cjs:345`). This is an NDPA/NDPR reportable exposure, and the provider contract may forbid it. `/api/autofill/verify-cac` follows the same pattern for company records (`verification.cjs:467`).
- Fix: return match-only verdicts to everyone, not just guests. Bind a lookup to a form in progress (server-side nonce) and to the account's own name/DOB. Add a per-user per-NIN limit and a global daily spend cap. Require verified email. Do not return phone or birthplace to the browser at all.

### B-06 — High — Identity remediation — One wrong attempt permanently locks the customer out (the 3-attempt logic is broken)
- Evidence: `src/routes/identity.cjs` POST `/api/identity/verify/:token`. On any failure the handler sets `updateData.status = 'verification_failed'`, in both branches, including "Still have attempts remaining - mark as verification_failed but allow retry" (`identity.cjs:3365-3378`). At the start of the next attempt, `if (entry.status === 'failed' || entry.status === 'verification_failed') { return res.json({ ... error: 'Maximum verification attempts exceeded ...', attemptsRemaining: 0 }) }` (`identity.cjs:2759-2765`). The GET handler only checks `status === 'failed'` (`identity.cjs:2099`), so the page loads and then the submit is refused.
- Impact: a customer who mistypes a NIN once, or whose broker spreadsheet has a DOB/gender formatting difference (B-08), can never complete verification. The UI still shows "N attempts remaining". Brokers see the entry as failed and must resend links. This is a likely driver of low completion rates.
- Fix: keep a `pending_retry` status while attempts < max, and gate on `verificationAttempts >= max`, not on status.

### B-07 — High — Identity remediation — The verified NIN is not the one stored; the customer's input is ignored when the list already has a NIN
- Evidence: `identity.cjs:2854-2905`: `let decryptedNIN = identityNumber; if (entry.nin && isEncrypted(entry.nin)) { decryptedNIN = decryptData(entry.nin.encrypted, entry.nin.iv); }` and then `dataproVerifyNIN(decryptedNIN)`. On success, `identity.cjs:3253-3254`: `const encrypted = encryptData(identityNumber); updateData.nin = encrypted;`, which stores what the customer typed.
- Impact: when the broker's upload already contains a NIN, the customer can type any 11 digits. The provider checks the broker's NIN, and the record is then marked `verified` with an unverified number overwriting it. Verified data is no longer trustworthy for NAICOM/NFIU remediation. The duplicate check (`identity.cjs:2612-2710`) compares the typed value, so it can also be bypassed or tripped.
- Fix: verify exactly the value the customer submits, or reject when it differs from the pre-loaded value. Store the verified value only.

### B-08 — Medium — Identity matching — NIN date-of-birth/name/gender matching is brittle and inconsistent between the two flows
- Evidence:
  - Remediation flow `server-services/dataproClient.cjs:525-622`: strict equality on first name, last name, gender and DOB. All four are required. `parseDate` (`:433-482`) accepts only `D/M/YYYY`, `D-M-YYYY`, `D-Mon-YYYY`, `YYYY-M-D` and `YYYY/M/D`. It returns `null` for ISO timestamps (`1980-01-04T00:00:00.000Z`), Excel serial numbers and US `M/D/YYYY`, and then `dobMatched = apiDOB && excelDOB && ...` is false. A missing gender column gives `'' !== 'male'`, so the check fails.
  - Self-service flow `src/lib/identityMatch.cjs` `datesMatch`: "Missing or unparseable values are not treated as a mismatch" (returns `true`). `calculateSimilarity` uses substring `includes`, so the one-letter name `"A"` matches `"Adebayo"`.
- Impact: in the remediation flow, legitimate customers fail on formatting alone, and B-06 makes that fatal. In the self-service/guest flow, a person can claim another person's NIN with near-empty names and an unparseable DOB and still get `matches: true`.
- Fix: write one shared matcher with tested normalisation. Accept ISO and Excel serial dates. Make gender optional when absent from the source. Use token-level name matching with a minimum length. Treat an unparseable DOB as "unverified", not "match".

### B-09 — Medium — Crypto — AES-GCM is sound per record, but there is no key management and plaintext fallbacks exist
- Evidence:
  - `server-utils/encryption.cjs`: `aes-256-gcm` with a random 16-byte IV per call (no reuse). The single static `ENCRYPTION_KEY` env var is also used as the HMAC key in `hashForCacheLookup`, so one key serves two primitives. There is no key id/version on ciphertexts (rotation is impossible without re-encrypting everything blind) and no AAD binding a ciphertext to its record.
  - `clearSensitiveData` only reassigns a local parameter, so it is a no-op.
  - `identity.cjs:3258` and `:3268`: on encryption failure, `// Store unencrypted as fallback` gives `updateData.nin = identityNumber;`.
  - Every encrypt/decrypt writes a Firestore audit document (`auditLogger.cjs:223-258`). The duplicate check decrypts every verified entry in the list on every attempt (`identity.cjs:2619-2660`), which is O(n) decrypts plus O(n) Firestore writes per customer click.
  - `verified-identities` stores the full provider response (`verificationData`) in plaintext (`verification.cjs:329-344`).
- Fix: fail closed and never store plaintext. Add `keyId` to ciphertexts and use separate HMAC and encryption keys (HKDF). Store a keyed hash of the NIN for duplicate detection instead of decrypting in a loop. Encrypt or minimise `verificationData`.

### B-10 — Critical — Crypto / AuthZ — `/api/cac-documents/decrypt` is a general decryption oracle for the master key, and brokers can read every company's CAC ciphertext
- Evidence:
  - `apps/backend/src/routes/cacDocuments.cjs:616` `app.post('/api/cac-documents/decrypt', requireAuth, requireBrokerOrAdmin, ...)` → `decryptData(encryptedData, iv)` → `res.json({ decrypted: decryptedData })`. No ownership check, no binding to a document id.
  - `/api/cac-documents/encrypt` (`:534`) is the matching encryption oracle.
  - Every NIN/BVN/CAC ciphertext in the system uses the same key (`server-utils/encryption.cjs` `getEncryptionKey`).
  - `storage.rules:401` `allow read: if isBroker() || isAdminOrCompliance();` covers `cac-documents/{identityId}/...`, which is every company. `storage.rules:403-408` also lets any broker overwrite any company's CAC file.
- Impact: any broker (or anyone after B-01) can download any company's encrypted CAC files from Storage and decrypt them through the API. They can likewise decrypt any `{encrypted, iv}` NIN/BVN blob they obtain. The encryption protects nothing against the roles that matter.
- Fix: delete both endpoints. Decrypt only server-side inside an authorised download handler that checks list ownership. Scope the Storage rule to the owner (store `ownerUid` in object metadata, or serve all CAC files through the backend).

### B-11 — High — Data protection — Plaintext NIN/BVN/CAC are kept next to the "encrypted" copies in `identity-entries.data`
- Evidence: `apps/backend/src/routes/identity.cjs:757-807`. NIN/BVN/CAC are read from `entryData` and encrypted into top-level `nin`/`bvn`/`cac`, but the document is written with `data: entryData, // Store all original columns` (`:798`), which still contains the raw `NIN`/`BVN`/`RC` columns. `GET /api/identity/lists/:listId/entries` returns `data`, `nin`, `cac` and the live `token` (`identity.cjs:1029-1040`). Brokers read the same docs directly through `firestore.rules:533-535`.
- Impact: the NDPR "encryption at rest" claim does not hold. Every broker/admin/compliance user and every export path sees full NINs/BVNs. Returning live verification `token`s lets staff or brokers complete a customer's verification themselves.
- Fix: strip identity columns from `data` before storage. Never return `token` (show "link sent at"). Mask identity numbers in API responses.

### B-12 — Medium — AuthZ — Firestore rules let any broker create `identity-entries` in anyone's list and edit status fields of their own entries directly
- Evidence: `firestore.rules:539` `allow create: if isBroker() || isAdminOrSuperAdmin();` has no `listId` ownership check. `:544-551` broker update is allowed on any field except `nin/bvn/cac`, including `status`, `verifiedAt`, `token`, `tokenExpiresAt`, `verificationDetails`.
- Impact: a broker can inject entries (with a chosen `token` and email) into another broker's list. Customer verifications on those entries are then cost-attributed to the victim broker (`logVerificationComplete` → `lookupBrokerInfo(db, listId)`, `server.js:393`). A broker can also mark their own customers `status:'verified'` client-side without any provider call.
- Fix: make `identity-entries` server-write-only (`allow create, update: if false`) and have the backend own every state change.

### B-13 — Medium — Functional — Broker CAC uploads are rejected by Storage rules, and backend CAC access checks pass an entry id as a list id
- Evidence: `src/services/cacStorageService.ts:204-209` uploads with `contentType: 'application/octet-stream'`, but `storage.rules:81-86,394-396` only allow `image/jpeg|jpg|png` or `application/pdf`, so client CAC uploads get `storage/unauthorized`. `cacDocuments.cjs:150` `canAccessIdentityList(userId, userRole, identityRecordId)`: `canAccessIdentityList` loads `identity-lists/{identityRecordId}` (`src/middleware/auth.cjs:441`), but the argument is an entry/identity id, so brokers always get 403 and only staff can view.
- Fix: send the original MIME type, or route uploads through the backend. Resolve entry → list before the ownership check.

### B-14 — High — Analytics — Admin-dashboard health widgets query fields that do not exist, so they always show 0
- Evidence:
  - `apps/backend/server-utils/healthMonitor.cjs:406-408` `db.collection('verification-audit-logs').where('timestamp', '>=', cutoffTime)`. Audit docs have top-level `createdAt` and only a nested `metadata.timestamp` (`server-utils/auditLogger.cjs:108,112`), so the query matches nothing.
  - `:417` counts `data.success === false || data.status === 'failed'`. Audit docs use `result`.
  - `healthMonitor.cjs:463-465` `db.collection('api-usage').where('timestamp','>=',…).where('service','==','datapro')`. `api-usage` docs carry `apiProvider`, `date`/`month` and no `timestamp`, `service` or `cost` (`apiUsageTracker.cjs`).
  - These feed `/api/health/error-rate` and `/api/health/usage`, which `src/pages/dashboard/AdminDashboard.tsx:508-511` displays via `useErrorRate` and `useAPIUsage` (`src/hooks/useAdminDashboard.ts:394-397`).
- Impact: the "Error rate" card is permanently `0.00%` (`0 / 0 failed`) and API usage is permanently 0 calls / ₦0. Budget alerts in `checkBudgetLimits` never fire.
- Fix: query `createdAt`/`result` and `api-usage-logs.timestamp`/`apiProvider`/`cost`. Better, add a single tested aggregation module used by every widget.

### B-15 — High — Analytics — Paid lookups that do not match are recorded as failed with ₦0 cost, and four endpoints compute cost four different ways
- Evidence:
  - Remediation and bulk paths call `logVerificationComplete(db, { ..., success: matchResult.matched, ... })` (`src/routes/identity.cjs:2964,3160,4924,5040`). `apiUsageTracker.calculateCost` returns 0 when `!success`. The provider already returned data (it was billed) but the record says failed and ₦0.
  - Cost formulas:
    - overview: `totalCostFromLogs > 0 ? totalCostFromLogs : dataproCost + verifydataCost` with hard-coded `+= 100` (`analytics.cjs:151,159-161`)
    - daily-usage: `stats.dataproCost += 100` per success (`:410`)
    - cost-tracking: `dataproSuccessCalls * 100` from the `api-usage` counters (`:1001`)
    - export: `broker.totalCost += 100` for every call including failures, and `cost: dataproCalls * 100` (`:1546-1548,1586-1592`)
  - user-attribution falls back to `(dataproCalls*100)+(verifydataCalls*100)` when the logged cost is 0, which charges failed calls (`:815-817`).
- Impact: spend is under-reported on the dashboard (mismatch lookups are free there), over-reported in CSV exports and per-user tables, and the numbers do not reconcile with each other or with the provider invoice.
- Fix: record `providerCharged` separately from `matched`. Store `cost` once at write time from a single pricing config, and have every endpoint sum the stored `cost`.

### B-16 — High — Analytics — Counters lose updates, use UTC dates, and the dashboard ignores the selected range and filters
- Evidence:
  - `server-utils/apiUsageTracker.cjs` daily/monthly docs: `dailyRef.get()` then `update({ totalCalls: (dailyDoc.data().totalCalls || 0) + 1 })`. This is read-modify-write without a transaction or `FieldValue.increment`, so concurrent bulk verification loses increments. Overview `totalCalls` comes from these counters, but provider split and cost come from `api-usage-logs` (`analytics.cjs:116-161`), so the cards do not add up.
  - Dates come from `now.toISOString().split('T')[0]` (UTC). Nigeria is UTC+1, so 00:00–01:00 WAT activity lands on the previous day and month.
  - `src/hooks/analytics/useAnalyticsDashboard.ts`: overview and cost-tracking get only `formatMonthForAPI(filters.dateRange.end)`, while charts and user table get the date range. Provider and status filters are never sent to any of these four APIs.
  - `src/services/analytics/AnalyticsAPI.ts:53-74` caches overview for 2 min and Refresh calls the same cached path, so Refresh shows stale data. `useRealtimeUpdates` is only used for `lastUpdate` and never triggers a fetch (`AdminAnalyticsDashboard.tsx:63`).
  - Overview returns `avgResponseTime: 0`, `costChange: 0`, `periodEnd = periodStart` (`analytics.cjs:223-227`), so "Cost trend" is always 0%.
- Fix: use `FieldValue.increment` in a transaction. Key buckets on Africa/Lagos time. Have one endpoint take `{start,end,provider,status}`. Make Refresh bypass the cache.

### B-17 — Medium — Analytics — Audit-log viewer and reports are truncated before filtering, and dominated by encryption events
- Evidence: `analytics.cjs:1640-1644` `.orderBy('createdAt','desc').limit(Math.min(parseInt(limit), 1000))` runs on all of `verification-audit-logs`. The handler then drops every event that is not `api_call`/`verification_attempt` (`:1679`) and applies provider/status in memory (`:1704-1712`). Each `encryptData`/`decryptData` writes an `encryption_operation` doc to the same collection (`auditLogger.cjs:223-258`), and the duplicate check decrypts every verified entry per attempt (B-09), so the newest 1000 docs are mostly non-verification noise. The dashboard asks for `limit: 10000` for reports (`AdminAnalyticsDashboard.tsx:74`) and gets at most 1000, silently. Self-service lookups log a `pending` attempt and then a final one (`verification.cjs:316` then `logVerificationComplete`), and remediation also logs `api_call` (`identity.cjs:2912`), so one lookup appears 2–3 times.
- Fix: write verification events to their own collection with a composite index on `(eventType, createdAt)`. Use cursor pagination. Log one event per provider call.

### B-18 — Medium — Analytics — Admin dashboard submission counts skip 12 claim collections and NFIU, and "approved" includes un-accepted offers
- Evidence:
  - `src/hooks/useAdminDashboard.ts:110-115`: `claimsCollections` lists 14 legacy collections and omits the 6 Smart/Home and 6 agricultural collections that `firestore.rules:375-471` and the backend registry (`getAllClaimCollections`) define. `getCollectionsForRole` (`:66-77`), used for the monthly chart, includes Smart but not agricultural or NFIU (`individual-nfiu-form`, `corporate-nfiu-form`), so the cards and the chart disagree.
  - "Recent submissions" only looks at the first 5 claim collections (`:155`).
  - `approvedClaims` counts `status === 'approved'` (`:192`), and `claimLifecycle.legacyStatusForStage('accept')` returns `'approved'` as soon as an offer is *issued* (`apps/backend/src/lib/claimLifecycle.cjs:82-85`).
  - Every widget downloads entire collections into the browser with `getDocs(collection(db, name))` just to count (`:92`, `:289`).
- Fix: compute server-side with `count()` aggregation queries over the canonical collection registry. Map lifecycle stages explicitly.

### B-19 — High — AuthZ / Integrity — `/api/update-claim-status` writes to any lowercase collection and records whichever approver the client names
- Evidence: `apps/backend/src/routes/email.cjs:54-62`: `body('collectionName').trim().notEmpty().matches(/^[a-z0-9\-]+$/)`, with no `validateCollectionName`. Then `admin.firestore().collection(collectionName).doc(documentId).update({ status, approvedBy: approverUid, approverName, approvedAt, approvalComment })` (`:84-112`). `approverUid` comes from the body and becomes `actorUid` in the event log (`:117-121`). CSRF is explicitly skipped for this path (`server.js:1725`).
- Impact: any `claims` user can flip `status` on `identity-entries` (e.g. `approved`), `remediation-records`, `cac-document-metadata`, `identity-lists`, `userroles` docs and so on, bypassing every workflow. The approval is attributed to another staff member's uid (repudiation). Approve/reject emails go to any `userEmail` the caller supplies.
- Fix: retire this endpoint (the claim lifecycle API replaces it). At minimum, whitelist claim collections and use `req.user.uid` as approver.

### B-20 — Medium — Email — Staff email endpoints send NEM-branded HTML with arbitrary content and attachments to arbitrary recipients
- Evidence: `src/routes/email.cjs:385-452` `/send-status-update-email` and `:454-519` `/send-claim-approval-email` (requireClaims) interpolate `formType`/`userName` raw into HTML and attach `pdfAttachment.{filename,content}` taken verbatim from the request, sent to `userEmail` from the request. `:352` `/send-to-user` (requireCompliance) does the same. `forms.cjs:1528-1537` puts `comment` into the status email with only the regex filter (B-04), and `userEmail` is not validated in `validateFormStatusUpdate`. Rate limit is 30/h (`email.cjs:231-237`).
- Impact: a compromised or malicious claims/compliance account (no MFA, B-02) can phish customers from NEM's real mailbox with any attachment (`.html`, `.exe`). SPF/DKIM will pass.
- Fix: derive recipient and content server-side from the submission record. Escape all values. Drop free-form attachments.

### B-21 — Medium — Sessions — The session token is put in localStorage; password change does not check the current password; disabling a user does not end their sessions
- Evidence:
  - `auth.cjs:378` returns `sessionToken` in JSON, and `src/services/authService.ts:144-145` stores it with `localStorage.setItem('__session', result.sessionToken)`. `AnalyticsAPI.ts:33-35` and `EventsLogPage.tsx:149-151` send it as Bearer. That defeats the `httpOnly` cookie: any XSS steals a 2-hour session.
  - `src/routes/users.cjs:986-988`: "We cannot verify the current password ... we'll trust that the client has verified".
  - `users.cjs` `/api/users/:userId/status` only calls `admin.auth().updateUser(userId, { disabled })`. Neither `requireAuth` path checks `disabled` or deletes `sessions` docs (`src/middleware/auth.cjs:132-305`).
  - Temporary passwords are emailed in clear (`users.cjs:492,895`).
  - The inactivity timeout keys on `userroles.lastActivity` (`auth.cjs:253`), which is per user (not per session) and which the user can write directly (not in the rule's blocked list, `firestore.rules:134`).
- Fix: keep the session id only in the cookie, or use short-lived Firebase ID tokens alone. Re-authenticate with the current password (REST `signInWithPassword`) before changing it. On disable or role change, delete the user's sessions, call `revokeRefreshTokens`, and invalidate the cache. Use set-password links instead of temporary passwords.

### B-22 — Medium — Rate limiting — Several limiters are keyed or configured so they can be bypassed
- Evidence (`src/config/rateLimits.cjs`):
  - `apiLimiter` has `skipSuccessfulRequests: true` (`:74`), so successful scraping of `/api/*` is never limited.
  - `submissionLimiter` key is `ip + (req.body?.userUid || req.body?.userEmail)` (`:48-53`), and the client chooses that value.
  - `authLimiter` key is `ip + req.body.email` with `skipSuccessfulRequests` (`:21-26`), so password spraying across many emails and unlimited sign-ups are not limited.
  - The guest daily cap and per-identity limit are in-process memory (`guestProtection.cjs:125-172`), so they reset on deploy and multiply per instance.
  - Turnstile is off unless `TURNSTILE_SECRET_KEY` is set (`guestProtection.cjs:29`).
  - `ipBasedRateLimit` (`server.js:190`) is a single global bucket that no route uses.
- Fix: key on `req.ip` plus the authenticated uid only. Count successes for read APIs. Use a shared store (Redis/Firestore) for caps. Make Turnstile mandatory for guest endpoints.

### B-23 — Medium — Uploads — Anonymous upload endpoint: client-declared MIME type, no magic-byte check, orphan objects never cleaned up
- Evidence: `src/routes/forms.cjs:618-654` `/api/public/upload` has no auth and up to 240 files/hour/IP (`rateLimits.cjs:141-152`) at 10 MB each (`server.js:886`). Type check is `allowedMimes.includes(file.mimetype)` (`server.js:903`), which is the client-supplied header, and the stored `contentType` is that same header (`forms.cjs:641`). Objects are never linked or expired if no submission follows. The download endpoint serves stored `contentType` back (`forms.cjs:1356-1358`), mitigated by `attachment` + `nosniff`.
- Impact: storage-cost DoS (≈2.4 GB/h per IP) and hosting of arbitrary files with a spoofed type. Storage rules (`storage.rules:92-357`) look strict, but they are bypassed because every customer upload goes through this endpoint (`src/services/fileService.ts:26`).
- Fix: issue upload slots bound to a draft submission (signed, short-lived). Sniff magic bytes. Put a lifecycle rule on an `incoming/` prefix. Require Turnstile.

### B-24 — Medium — Guest flow — Silent account creation for any email, account enumeration, and email bombing
- Evidence: `forms.cjs:470-529` `provisionGuestAccount` creates a Firebase user for whatever `guest.email` is submitted, without verifying ownership. It sends a confirmation plus a set-password link to that address (`forms.cjs:835-860`) and binds the submission to that account. `/api/public/account-status` returns `{exists:true|false}` (`forms.cjs:550-563`), and `/api/login` distinguishes `EMAIL_NOT_FOUND` from `INVALID_PASSWORD` (`auth.cjs:105-108`). `/api/public/forgot-password` sends NEM-branded reset mail for any address at 20/h/IP (`forms.cjs:569-613`, `rateLimits.cjs:114-126`).
- Impact: an attacker can create accounts in other people's names (squatting their email, so the real owner later hits "account exists"), spam arbitrary addresses from NEM's domain, and enumerate which emails are NEM customers.
- Fix: do not create accounts for guests. Store guest submissions with a receipt token and an email-OTP link, and let customers claim them later. Return uniform responses. Limit by recipient address as well as by IP.

### B-25 — Medium — Customer verification page — The token link reveals name, email, DOB and policy number; tokens are stored in plaintext and shown to brokers
- Evidence: `src/routes/identity.cjs:2234-2268` returns `entryInfo` with `name, policyNumber, firstName, lastName, email, dateOfBirth` (and `companyName, registrationNumber, registrationDate` for CAC) to any holder of `/verify/:token`. The token is stored in plaintext and queried with `.where('token','==',token)` (`:2064-2066`), and is returned by `GET /api/identity/lists/:listId/entries` (`:1035`). Expiry is 7 days, and the token is only "used up" when `status === 'verified'` (`:2089`).
- Impact: a forwarded or intercepted email (or a broker, or anyone who reads Firestore under B-12) exposes DOB and contact details. Staff can complete a verification as the customer.
- Fix: show only first name and masked policy number. Store `sha256(token)`. Never return tokens from APIs. Shorten expiry and bind it to the email recipient (OTP).

### B-26 — Medium — Firestore rules — The admin read-all fallback, user-writable audit logs, and ownership by unverified email
- Evidence:
  - `firestore.rules:745-748` `match /{document=**} { allow read: if isAdminOrSuperAdmin(); }`. Rules are OR-ed, so admins can read `sessions` (despite `:703-705`), `verified-identities` (full NIMC records), `eventLogs` (raw IPs), `api-usage*`, `form-submission-idempotency`, `loginMetadata` and `budget-config` from the browser.
  - `:691` `audit-logs` `allow create: if isAuthenticatedUser();` and `:655,:673` brokers can create CAC audit logs, so any user can forge audit entries.
  - `:66-68` `isOwner` compares `submittedBy` to `request.auth.token.email.lower()` without `email_verified`. The backend ownership checks also trust customer-supplied `formData.email/emailAddress/userEmail` (`forms.cjs:1400-1404`, `claims.cjs:64-70`), because `submissionData = { ...formData, ... }` keeps those fields (`forms.cjs:724-736`).
- Impact: a person listed as `email` inside someone else's submission (for example, a broker submits for client X) can read it, accept or query claim offers on it (`claims.cjs:240`) and download its documents. Admin XSS or a stolen admin session gets the whole database.
- Fix: replace the catch-all with explicit per-collection rules. Make audit collections server-write-only. Base ownership only on server-set `submittedByUid`, and require `email_verified` in rules.

### B-27 — Medium — AuthZ — The claims role can read the whole system event log, including raw IPs, by passing `?advanced=true`
- Evidence: `src/routes/events.cjs:22` `app.get('/api/events-logs', requireAuth, requireClaims, ...)`. `:167-179` strips `rawIP/ipHash/userAgent/location` only `if (advanced !== 'true')`, and `advanced` is a query parameter.
- Fix: restrict to super admin, and gate advanced fields by role, not by query parameter.

### B-28 — Medium — Error leakage — Internal error messages are returned to clients
- Evidence: 11 occurrences of `details: error.message` in `src/routes/*` (e.g. `auth.cjs:197`, `auth.cjs:564` exposes Firebase "email already exists"; `forms.cjs:1255,1439,1591`; `email.cjs:225,448,517`). Many more return `message: error.message` (e.g. `identity.cjs` entries `:1093-1097`, `analytics.cjs:271`, `cacDocuments.cjs`). `requireRole` 403 returns `requiredRoles` and `yourRole` (`src/middleware/auth.cjs:384-389`).
- Fix: use a generic message plus a request id, and keep details in logs.

### B-29 — Low — Integrity — Ticket-ID uniqueness check queries collections that do not exist
- Evidence: `server.js:547-569` `COLLECTIONS_TO_CHECK = ['claims-motor', 'kyc-individual', 'cdd-individual', ...]`, while the real names are `motor-claims`, `Individual-kyc-form`, `individual-kyc` and so on (`server.js:1820-1870`). The number comes from `Math.random()` (`server.js:504`). Each submission performs 21 useless queries, and duplicates are never detected (8-digit space).
- Fix: use a Firestore counter or transactionally-reserved IDs, or query the real collections.

### B-30 — Low — Storage / config — Stale and misleading rules, and no security headers on hosting
- Evidence: `storage.rules:93-100` comments say "Allow unauthenticated" and "Read: Allow anyone", but the code requires auth (`isValidFileType` requires `request.auth != null`, `:60`) and restricts reads to staff. Agricultural claim folders have no storage rule (`storage.rules` has none for `livestock-claims` etc.), though the backend upload covers them. `firebase.json` `hosting` sets no `headers` (no CSP, HSTS, `X-Frame-Options` or `Referrer-Policy` for the SPA). Helmet CSP only applies to API JSON.
- Fix: correct the comments. Add hosting headers, including a strict CSP.

### B-31 — Low — AuthN — No server-enforced email verification; client sign-up bypasses the backend password policy
- Evidence: `/api/exchange-token` never checks `decodedToken.email_verified` (`auth.cjs:247-249`). `src/contexts/AuthContext.tsx:419` signs up with `createUserWithEmailAndPassword`, which uses Firebase's 6-character minimum, while `/api/register` requires 12+ with complexity (`auth.cjs:450-455`).
- Fix: require `email_verified` for non-guest flows, and enforce a password policy in Firebase Auth settings.

### B-32 — Medium — Performance — Full-collection scans on hot paths, in both browser and server
- Evidence:
  - `forms.cjs:1212` `const totalSnapshot = await db.collection(collection).get();` reads the whole collection on every page request just to get a count. `forms.cjs:1196` implements offset pagination by reading `offset` docs.
  - `forms.cjs:1647-1653` `/api/forms/multiple` reads up to 25 entire collections, and can issue up to 4 full queries per collection.
  - `identity.cjs:1024` loads every entry of a list and then paginates and searches in memory.
  - `identity.cjs:2615-2660` loads and decrypts every verified entry on each customer attempt.
  - `src/hooks/useAdminDashboard.ts:92,289` downloads every document of ~27 collections plus `userroles` into the browser, twice (stats and monthly chart).
  - Every API request writes an `eventLogs` doc (`server.js:1074-1236`) and optionally makes a plain-HTTP call to `ip-api.com` with the raw client IP (`server.js:1246`).
- Fix: use `count()` aggregation, cursor pagination, server-side search indexes, and keyed hashes for duplicate detection. Sample request logs. Drop the plain-HTTP geolocation (it also leaks IPs to a third party).

### B-33 — Low — Maintainability — Bundle size, duplication, type safety, dead code
- Evidence (production build run locally with `vite build`): main chunk `index-eDr8UyX5.js` is 1,227.50 kB (376.60 kB gzip). Other large chunks: `exceljs.min` 936.59 kB, `DataGrid` 445.64 kB, `PieChart` 418.82 kB, `jspdf` 385.64 kB, `html2canvas` 201.04 kB. Vite warns about chunks over 500 kB.
  - The six Smart-protection claim pages are 748 lines each and differ by about 21 lines after renaming (`src/pages/claims/Smart*.tsx`, 3,776 lines total).
  - 1,252 `any` occurrences (`: any`, `as any`, `<any>`, `any[]`) across 409 non-test TS/TSX files (141,595 LOC). `tsconfig.app.json:18,21` sets `"strict": false, "noImplicitAny": false`.
  - Dead code:
    - `apps/backend/server-utils/userManagementEndpoints.cjs` (724 lines, never required)
    - `handleFormSubmission` and the 11 `/submit-*` routes that always return 410 (`forms.cjs:100-460`)
    - `getFormData` (`forms.cjs:80`)
    - `/api/register-user` and `/api/download/...`, which only log (`forms.cjs:163-260`)
    - `/api/test-endpoint`, registered after the 404 handler (`server.js:2583`), and the second error handler (`server.js:2595`), both unreachable
    - `ipBasedRateLimit` (`server.js:190`)
    - `src/services/migrationService.ts` (no importers)
    - `rateLimits` for `/api/auth/verify-mfa`, a route that does not exist (`server.js:1773`)
  - `identity.cjs` is 6,093 lines.
  - Bulk-verification jobs live in an in-memory `Map` (`identity.cjs` `bulkVerificationJobs`), so they are lost on restart and not shared between instances. The super-admin check there compares against `'super_admin'`, but `normalizeRole` returns `'super admin'` (`identity.cjs:5637`), so super admins cannot view other users' jobs.
- Fix: lazy-load exceljs/jspdf/html2canvas/charts on demand. Generate claim pages from config. Enable `strict` gradually. Delete dead modules.

### B-34 — Low — Test health
- Evidence: `npm run test:critical` passed 26 files / 344 tests. Backend `npm test` (node:test) passed 70/70. The full legacy suite (`vitest --run src`, 258 test files) did not finish within a 590 s timeout (exit 124), and failing tests (`×`) appeared in the partial output. `tsc --noEmit -p tsconfig.app.json` fails with 189 errors, all in `src/__tests__/cac-documents/previewPerformance.test.ts`, which has syntax errors (`TS1005`/`TS1109` at line 652 onward). CI `typecheck` is therefore red. No test covers B-01, B-03, B-05, B-06, B-07, B-10 or B-19. The claims/forms authorization tests (`securityRoutePolicy.test.cjs`) check middleware names only, not collection scoping.
- Fix: fix or delete the broken test. Add authorization tests that call routes with each role against each collection.

---

## Endpoint table

Global chain for every route (`apps/backend/server.js`), in order:
1. compression, cors (whitelist, credentials), morgan, helmet+CSP, hpp
2. mongoSanitize and xss-clean (both no-ops on bodies, B-04)
3. stripServiceId, security headers, validateOrigin
4. express.json 10 MB, cookieParser
5. processIP, request id, Content-Type must contain `application/json` (multipart for two upload paths), request logging into `eventLogs`
6. CSRF double-submit, skipped for every path in `server.js:1718-1740` and for any request with a Bearer header
7. path rate limiters (`server.js:1770-1815`)

"Auth" below means `requireAuth`: session cookie, Bearer session id, or Bearer Firebase ID token. Roles (`claims`, `compliance`, `admin`, `super admin`, `broker`, `default`) refer to `userroles.role`.

| Method | Path | Middleware / authz | Validation | Notes / issues |
|---|---|---|---|---|
| GET | `/`, `/health` | none | – | fine |
| GET | `/csrf-token` | none | – | |
| POST | `/api/public/guest-session` | publicFormSubmissionLimiter | Turnstile if configured | Turnstile optional (B-22) |
| POST | `/api/login` | authLimiter | none | enumeration, `details` leak (B-24, B-28); returns custom token |
| POST | `/api/logout` | none | – | destroys session |
| POST | `/api/exchange-token` | authLimiter | idToken | **users→userroles role fallback (B-01)**; no MFA; no `email_verified` (B-02, B-31); returns session id in body (B-21) |
| GET | `/api/auth/mfa-status/:uid` | Auth; self or admin/compliance | – | ok |
| POST | `/api/register` | authLimiter, express-validator | email/password/displayName/role ignored | always `default`; broker = pending request |
| POST | `/api/register-user` | Auth+superAdmin | – | log-only no-op (dead) |
| GET | `/api/download/:fileType/:documentId` | Auth+compliance | – | log-only no-op; `downloaderUid` from query is logged as actor |
| POST | `/api/generate-sample-events` | Auth+superAdmin | non-prod only | |
| POST | `/api/public/account-status` | guestProvisionLimiter, humanCheck | email regex | account enumeration (B-24) |
| POST | `/api/public/forgot-password` | guestProvisionLimiter, humanCheck | email regex | NEM-branded reset mail to anyone, 20/h/IP |
| POST | `/api/public/upload` | publicUploadLimiter, humanCheck, multer | client MIME, root whitelist | anonymous 10 MB uploads (B-23) |
| POST | `/api/submit-form` | publicFormSubmissionLimiter, guestProvisionLimiter, requireAuthOrGuest, humanCheck, validateFormSubmission | partial | guest account creation (B-24); `...formData` mass-assignment (B-26) |
| POST | `/submit-kyc-*`, `/submit-cdd-*`, `/submit-claim-*` (11) | rejectDeprecated → 410 | – | dead |
| GET | `/api/forms/:collection` | Auth+claims | whitelist | claims reads KYC/CDD, ignores assignment (B-03); full scan for count (B-32) |
| GET | `/api/forms/:collection/:id/documents/:field` | Auth; staff or owner | field regex, root whitelist for customers | owner via form-supplied email (B-26); claims assignment check is the only one in /api/forms |
| GET | `/api/forms/:collection/:id` | Auth; staff or owner | whitelist | owner via `email`/`emailAddress`/`userEmail` from formData (B-26) |
| POST | `/api/claims/:collection/:id/transition` | Auth+claims, sensitiveLimiter | lifecycle | assertStaffScope ok; no maker-checker for offer/payment |
| POST | `/api/claims/:c/:id/offer/:v/accept`, `/query` | Auth, sensitiveLimiter | owner | owner via form-supplied email (B-26) |
| POST | `/api/claims/:c/:id/documents/:key` | Auth; staff or owner | `gs://` regex | staff not scope-checked; any `gs://` path accepted |
| PUT | `/api/forms/:collection/:id/status` | Auth+claims, validateFormStatusUpdate | status enum; collection regex `[a-z0-9-]` | bypasses claim lifecycle; uppercase collections (`Individual-kyc-form`, `agentsCDD`, `partnersCDD`) fail validation; email to arbitrary `userEmail` (B-03, B-20) |
| POST | `/api/forms/multiple` | Auth+claims | whitelist, ≤25 | unpaginated, any collection (B-03, B-32) |
| DELETE | `/api/forms/:collectionName/:formId` | Auth+claims | whitelist | **claims can hard-delete any submission** (B-03) |
| POST | `/api/pdf/download` | Auth+claims | – | log only |
| POST | `/api/update-claim-status` | Auth+claims, sensitiveLimiter; CSRF skipped | regex only | **arbitrary collection write, forged approver** (B-19) |
| POST | `/send-to-admin-and-compliance` | Auth+compliance, staffEmailLimiter | none | raw HTML, attachments |
| POST | `/send-to-admin-and-claims` | Auth+claims | none | same |
| POST | `/send-to-user` | Auth+compliance | email | arbitrary recipient (B-20) |
| POST | `/send-status-update-email`, `/send-claim-approval-email` | Auth+claims | presence only | arbitrary recipient + attachment (B-20) |
| GET | `/api/events-logs`, `/api/events-logs/:id` | Auth+claims | pagination | raw IP via `?advanced=true` (B-27) |
| POST | `/api/cleanup-expired-ips` | Auth+superAdmin | – | |
| POST | `/api/admin/rate-limit/reset` | Auth+superAdmin | service enum | |
| POST | `/api/generate-test-events` | Auth+superAdmin (non-prod) / 404 | – | |
| GET | `/api/users`, `/api/users/list` | Auth+superAdmin | – | returns full `userroles` |
| PUT/PATCH | `/api/users/:userId/role` | Auth+superAdmin | role enum | no session/token revocation; 5-min role cache (B-21) |
| PUT | `/api/users/:userId/claim-access` | Auth+superAdmin | bool/array | |
| DELETE | `/api/users/:userId` | Auth+superAdmin | – | `users` doc left behind |
| POST | `/api/users/create` | Auth+superAdmin, userCreationRateLimit | validator | emails temp password (B-21) |
| PUT | `/api/users/:userId/status` | Auth+superAdmin | bool | sessions survive disable (B-21) |
| POST | `/api/users/:userId/reset-password` | Auth+superAdmin | – | emails temp password |
| POST | `/api/users/change-password` | Auth | complexity | current password not verified (B-21) |
| POST | `/api/verify/cac` | Auth+admin, verificationRateLimiter | – | paid |
| POST | `/api/autofill/verify-nin` | optionalAuth, humanCheck, matchOnly(guest), limiters | 11 digits | **full NIMC record to any user (B-05)**; body `userId/userEmail` logged as actor |
| POST | `/api/autofill/verify-cac` | same | – | same pattern for CAC |
| POST | `/api/document-ai/process` | (see `documentAi.cjs:13`) guest limiters | – | not reviewed in depth (UNSURE) |
| GET | `/api/remediation/batches`, `/:batchId`, `/records`, `/export`, `/audit-logs` | Auth+admin | – | |
| POST/DELETE/PATCH | `/api/remediation/batches…`, `/records/:id`, `/resend`, `/send-emails` | Auth+admin | – | |
| GET/POST | `/api/remediation/verify/:token` | none (token) | – | 256-bit token |
| POST | `/api/identity/lists` | Auth+broker/compliance/admin | columns/email col | stores plaintext identity columns (B-11); no entry cap |
| GET | `/api/identity/lists`, `/:listId`, `/entries`, `/activity`, `/export` | Auth+broker+; broker ownership | – | entries return live `token`, raw `data` (B-11) |
| DELETE | `/api/identity/lists/:listId` | Auth+broker+; ownership | – | |
| POST | `/api/identity/lists/:listId/analyze-send-links`, `/send` | Auth+broker+ | – | NEM-branded email to uploaded addresses |
| POST | `/api/identity/entries/:entryId/resend` | Auth+broker+ | – | |
| POST | `/api/identity/entries/:entryId/retry-verification` | Auth+compliance/admin | – | |
| POST | `/api/identity/lists/:listId/analyze-bulk-verify`, `/bulk-verify` | Auth+broker+, bulkVerificationRateLimiter | – | paid; in-memory job map |
| GET/POST | `/api/identity/bulk-verify/:jobId/status`, `/pause` | Auth; owner or admin | – | `'super_admin'` typo (B-33) |
| POST | `/api/identity/bulk-verify/:jobId/resume` | Auth+broker+ | – | |
| GET | `/api/identity/verify/:token` | none (token) | – | PII incl. DOB (B-25) |
| POST | `/api/identity/verify/:token` | verificationRateLimiter | 11 digits NIN | lockout bug (B-06), wrong value verified (B-07) |
| POST | `/api/identity/verify/:token/upload-document` | none (token), multer | type | |
| GET | `/api/identity/rate-limit-status`, `/api-usage/*`, `/queue/stats` | Auth+admin | – | |
| GET | `/api/identity/queue/status/:queueId` | Auth | – | any user can read any queue item (IDOR, low) |
| GET | `/api/identity/queue/user` | Auth | – | |
| POST | `/api/cac-documents/upload` | Auth+broker+ | – | |
| GET | `/api/cac-documents/:documentId`, `/identity/:identityId`, `/:id/download` | Auth; `canAccessIdentityList(identityRecordId)` | – | wrong id type (B-13) |
| PUT/DELETE | `/api/cac-documents/:documentId(/replace)` | Auth+broker+ | – | |
| POST | `/api/cac-documents/encrypt`, `/decrypt` | Auth+broker+ | – | **decryption oracle (B-10)** |
| GET | `/api/audit/logs`, `/api/audit/stats` | Auth+admin | – | |
| POST | `/api/audit/form_view`, `/form_submission`, `/document_upload` | **none**, CSRF skipped | – | unauthenticated audit-log writes (log poisoning, Firestore cost) |
| POST | `/api/audit/admin_action` | Auth | – | any user can write "admin action" audit records |
| GET | `/api/health/status`, `/history`, `/error-rate`, `/alerts`; POST `/alerts/:id/acknowledge` | Auth+admin | – | error-rate always 0 (B-14) |
| GET | `/api/health/usage` | Auth+superAdmin | – | always 0 (B-14) |
| GET | `/api/analytics/health` | **none** | – | leaks `error.message` |
| GET | `/api/analytics/overview`, `/daily-usage`, `/user-attribution`, `/cost-tracking`, `/budget-config`, `/export`, `/audit-logs` | Auth+superAdmin | partial | see analytics table |
| POST | `/api/analytics/budget-config`, `/check-budget-alerts` | Auth+superAdmin | numeric | |
| POST | `/api/check-birthdays`, `/api/test-birthday-email` | Auth+superAdmin, emailLimiter | – | |
| POST | `/api/test-endpoint` | Auth+superAdmin | – | unreachable (after 404) |

## Collections table

| Collection | Written by (code) | Read by (code) | PII held | Rule (`firestore.rules`) | Mismatch / note |
|---|---|---|---|---|---|
| `users` | `forms.cjs:493` (guest), `users.cjs` create, `server.js:2405` (startup), client sign-up | `auth.cjs:261` fallback, `analytics.cjs:437`, `identity.cjs` broker email lookup | name, email, phone, role | `:76-106` self-create with role `default`/`broker` | **role source for escalation (B-01)**; role here can diverge from `userroles` |
| `userroles` | `auth.cjs:279,515`, `users.cjs`, `AuthContext.tsx:161,423` | `auth.cjs` middleware (authoritative role), rules `:8` | name, email, DOB (`auth.cjs:512`), phone, `lastActivity` | `:110-143` self-update except role/claim fields | user can set `lastActivity` (B-21) |
| `sessions` | `src/lib/sessions.cjs` | same | uid, masked IP, UA | `:703-705` deny, **overridden by `:745` admin read** | B-26 |
| `loginMetadata` | `auth.cjs:294-310,518` | – | email, role, login count | fallback (admin read) | |
| `Individual-kyc-form`, `corporate-kyc-form` (KYC) | `/api/submit-form` | `/api/forms/*`, `useAdminDashboard` | full KYC: name, DOB, address, ID numbers, BVN, NIN, documents (gs://) | `:168,182` create false; staff+owner read; admin/compliance update | claims role can read and delete (B-03) |
| `individual-kyc`, `corporate-kyc` (CDD), `agentsCDD`, `brokers-kyc`, `partnersCDD` | `/api/submit-form` (`forms.cjs:1014-1027`) | same | CDD: directors, BVN/NIN, bank details, documents | `:154-259` | rules also define unused names (`individual-kyc-forms`, `corporate-kyc-forms`, `partners-kyc`, `agents-kyc`, `brokers-cdd`, `naicom-*-cdd`); naming chaos |
| `individual-nfiu-form`, `corporate-nfiu-form` | `/api/submit-form` | `/api/forms/*` | NFIU: identity, source of funds | `:204-217` | missing from dashboard counts (B-18) |
| 26 claim collections (`motor-claims` … `multi-perils-crop-claims`) + 4 legacy camelCase | `/api/submit-form`, `claims.cjs`, `email.cjs`, `forms.cjs` status | `/api/forms/*`, claims UI, dashboard | claimant identity, bank details, loss details, documents | `:263-505` create false; claims/admin/compliance update **any field** | client-side Firestore update bypasses lifecycle; dashboard counts only 14 (B-18) |
| `formSubmissions` | `/api/submit-form` fallback (`forms.cjs:1031`) | – | any | no rule → admin read only | owner cannot read own submission |
| `form-submission-idempotency` | `forms.cjs:744-765` | same | none (hash) | fallback | |
| `identity-lists` | `identity.cjs` | identity routes, rules | list name, broker uid, counts | `:510-526` | |
| `identity-entries` | `identity.cjs` (+ broker client per rules) | identity routes, Customer page | **raw NIN/BVN/RC in `data`**, encrypted copies, email, DOB, token | `:531-557` broker create on any list (B-12) | B-11, B-12 |
| `identity-logs` | `identity.cjs:76` | activity endpoint | email, IP masked | `:560-573` | rules also define `identity-activity-logs` (unused) |
| `verified-identities` | `verification.cjs:329-344` | autofill cache | **full NIMC record** (name, DOB, phone, birthplace) plaintext, NIN encrypted | no rule → admin read via fallback | B-05, B-09, B-26; never expires |
| `remediation-batches`, `remediation-records`, `remediation-audit-logs` | `remediation.cjs`, `server.js:1907` | remediation routes | name, email, policy no., NIN/CAC | `:719-741` | |
| `cac-documents` (backend), `cac-document-metadata`, `cacDocumentMetadata` (frontend), `cacDocumentAuditLogs`, `cac-document-audit-logs` | `cacDocuments.cjs`, `src/services/cacMetadataService.ts` | both | company docs metadata, IV | `:595-678`; `cac-documents` has no rule | three parallel metadata collections |
| `audit-logs` | `server.js:1998`, clients | admin UI | user ids | `:684-696` **any authenticated create** | log forgery (B-26) |
| `verification-audit-logs` | `auditLogger.cjs` (every encrypt/decrypt, security event, verification) | analytics, health | masked NIN, emails, IPs | fallback | noise drowns analytics (B-17) |
| `eventLogs` | `server.js:1411` (every request) | `/api/events-logs` | actor email/phone, **raw IP**, request bodies (sanitised) | fallback | B-27, B-32 |
| `api-usage`, `api-usage-logs` | `apiUsageTracker.cjs` | analytics | masked NIN/RC, broker email | fallback | B-15, B-16 |
| `budget-config`, `budget-alerts`, `system-alerts`, `api-health-status`, `health-check`, `notifications`, `rateLimits`, `migration-logs` | analytics/health/rateLimiter; `migration-logs` from dead `migrationService.ts` | – | none | `rateLimits` deny; others fallback | `migration-logs` writes would be denied |

## Analytics bugs table

| # | Metric / widget | Where shown | Source | Problem | Evidence |
|---|---|---|---|---|---|
| A1 | Error rate % / "x / y failed" | Admin dashboard | `/api/health/error-rate` | queries non-existent top-level `timestamp` and checks `success`/`status` instead of `result`, so it is always 0 | `healthMonitor.cjs:406-417` |
| A2 | API usage calls / cost | Admin dashboard | `/api/health/usage` | queries `api-usage` by `timestamp` and `service`, neither of which exists, so it is always 0 | `healthMonitor.cjs:463-474` |
| A3 | Total cost | Analytics overview | sum of `api-usage-logs.cost` | mismatched-but-billed lookups recorded `success:false`, `cost:0`, so cost is under-reported | `identity.cjs:2964,3160,4924,5040`; `apiUsageTracker.calculateCost` |
| A4 | Success rate | overview, charts, users | `success` flag | is actually a *match* rate, not a provider-success rate | same |
| A5 | Total calls vs provider split | overview cards | `api-usage` counters vs `api-usage-logs` | two sources; counters lose increments (read-modify-write) | `apiUsageTracker.cjs` daily/monthly update; `analytics.cjs:116-161` |
| A6 | Daily buckets / month | all | `toISOString()` UTC | WAT activity 00:00–01:00 is booked to the previous day/month | `apiUsageTracker.cjs` `dateKey` |
| A7 | Overview & cost tracker | analytics | `month = formatMonthForAPI(range.end)` | ignores the chosen start date; charts use the full range | `useAnalyticsDashboard.ts` |
| A8 | Provider / status filters | analytics | – | never sent to overview, cost, daily or users APIs | `useAnalyticsDashboard.ts`, `AnalyticsAPI.ts:95-125,160-165` |
| A9 | Refresh / "live" | analytics | 2-min client cache | Refresh hits the cache; the 30 s realtime hook never refetches | `AnalyticsAPI.ts:53-74`; `AdminAnalyticsDashboard.tsx:63` |
| A10 | Cost trend, avg response time, period end | overview | hard-coded | `costChange: 0`, `avgResponseTime: 0`, `periodEnd = periodStart` | `analytics.cjs:223-227` |
| A11 | Cost per broker (table) | user attribution | fallback estimate | when stored cost is 0, charges ₦100 for every call *including failures* | `analytics.cjs:815-817` |
| A12 | User attribution names | user table | `listId` → broker | all self-service (autofill/guest) lookups have `listId:null` and collapse into "unknown"; body `userId/userEmail` are never used | `server.js:393`; `verification.cjs:366-370` |
| A13 | User attribution | user table | `limit(10000)` | truncated silently past 10k logs (only a `hitQueryLimit` flag) | `analytics.cjs:616,629` |
| A14 | CSV / PDF export costs | report generator | export endpoint | `+100` per call including failures; mixed UTC/local date bounds | `analytics.cjs:1546-1548,1586-1592`; `new Date(startDate)` vs `new Date(endDate+'T23:59:59')` |
| A15 | Audit-log table / reports | analytics | `verification-audit-logs` limit 1000 | limit applied before discarding encryption/security events; UI asks for 10,000; each lookup appears 2–3× (pending + final + api_call) | `analytics.cjs:1640-1653,1679`; `AdminAnalyticsDashboard.tsx:74` |
| A16 | Budget utilisation | cost tracker | `api-usage` success counters × ₦100 | a third cost formula that disagrees with overview/export; default budget hard-coded ₦100,000 in 3 places | `analytics.cjs:958,1001`; `AnalyticsAPI.ts:150,212`; `CostTracker.tsx:21` |
| A17 | Warning text | cost tracker | static | says "80%" and "exceeded" regardless of configured thresholds | `CostTracker.tsx:163,172` |
| A18 | Cache hits | all | – | cached autofill hits log only a `verification_attempt` (cost 0) and never reach `api-usage*`, so volume served is under-reported | `verification.cjs:269-298` |
| A19 | Mock provider | all | `MOCK_IDENTITY_PROVIDERS` | mock lookups are still tracked as ₦100 calls if staging shares the project | `server.js:79-85` + tracker |
| A20 | Submissions total / claims / KYC / CDD | admin dashboard | browser `getDocs` | omits 12 claim collections and NFIU; chart and cards use different lists; recent list covers only 5 claim types | `useAdminDashboard.ts:66-77,110-115,155` |
| A21 | Approved claims | admin dashboard | `status==='approved'` | lifecycle maps "offer issued" to `approved`; legacy `/status` endpoint sets status without lifecycle | `claimLifecycle.cjs:82-85`; `forms.cjs:1470` |
| A22 | Pending claims | admin dashboard | `pending|processing` | ignores claims stuck in `offer_issued` / customer-waiting states | `useAdminDashboard.ts:189` |

## Registration wall: how it works and what a secure alternative needs

**Current mechanism (code, not rules).**
- All form collections have `allow create: if false` (`firestore.rules:149-505`), so every submission goes through `POST /api/submit-form`.
- Storage rules require `request.auth != null` for every form upload (`storage.rules:60`). The SPA avoids that by uploading through the anonymous `/api/public/upload` (`src/services/fileService.ts:26`).
- On submit, `src/hooks/useAuthRequiredSubmit.ts:199-211` and `useEnhancedFormSubmit.ts:633-646` open `GuestIdentityDialog` for signed-out users. They can sign in, or give name + email.
- The backend `requireAuthOrGuest` (`src/middleware/auth.cjs:327-335`) then *creates a Firebase account* for that email (`forms.cjs:470-529`) and emails a set-password link.
- If the email already has an account, the server returns 409 `ACCOUNT_EXISTS` and the customer must sign in (`forms.cjs:677-682`, `useAuthRequiredSubmit.ts:230-240`). This applies to every form type: KYC, CDD, NFIU and all claims (`getFirestoreCollection` maps any `formType`).
- So the "wall" is now a silent registration: every guest becomes an account, and returning customers are forced through password sign-in or reset.
- `pendingSubmission` (the full form, PII included) is kept in `sessionStorage` across the sign-in detour (`useAuthRequiredSubmit.ts:39-53`).

**What a secure no-account alternative needs.**
1. A server-issued draft id plus a short-lived signed upload token per draft. `/api/public/upload` only accepts objects for an open draft, with magic-byte sniffing and an `incoming/` lifecycle TTL.
2. Mandatory Turnstile (or equivalent) on the draft, the upload, identity lookups and the submit.
3. Email OTP or magic link to prove the address before the submission is bound to it. Store `submitterEmail` + `emailVerifiedAt`. Do not create a Firebase user.
4. A receipt token (hashed at rest) returned to the guest for status checks. Accounts link existing submissions later by verified email.
5. Server-owned fields only: allow-list `formData` keys per form schema. Never accept `email`/`userUid`/`status` from the client for ownership.
6. Uniform responses (no `ACCOUNT_EXISTS` / `exists:true`), with per-recipient email limits.
7. Firestore/Storage rules unchanged (no client writes). The backend remains the only writer.

## Checked and fine
- Session ids are 32 random bytes, only the SHA-256 is stored, and they expire after 2 h (`src/lib/sessions.cjs`).
- Verification and remediation link tokens are 32 random bytes (`identity.cjs:1711`, `remediation.cjs:128`).
- AES-256-GCM uses a fresh random IV per encryption with the auth tag verified (`encryption.cjs`). There is no IV reuse.
- CORS is an explicit whitelist with credentials. The JSON-only Content-Type gate plus `express.json` means a cross-site simple POST arrives with an empty body, so classic CSRF on the CSRF-exempt paths is impractical (low residual risk on body-less actions like `/api/logout`).
- `getFirestoreCollection` validates against `ALLOWED_COLLECTIONS` (`server.js:1876-1887`).
- The customer document download enforces the customer-upload-root allow-list and `attachment` + `nosniff` (`forms.cjs:1339-1361`).
- New submission and confirmation emails HTML-escape name and form type (`forms.cjs:1039-1090`). Identity verification emails use `escapeHtmlServer`.
- `/api/register` cannot assign privileged roles (`auth.cjs:487`).
- Super-admin-only user management routes all carry `requireSuperAdmin`.
- Claim lifecycle transitions are validated centrally (`claimLifecycle.cjs:150-180`), with actor kind enforced.
- `trust proxy` is 1 and limiters key on `req.ip` (except those noted in B-22).
- Critical vitest suite (344 tests) and backend node tests (70) pass.

## UNSURE
- Whether Firebase Auth email/password **client sign-up** is enabled in the live project. The SPA uses `createUserWithEmailAndPassword` (`AuthContext.tsx:419`), so it almost certainly is, and B-01 depends on it.
- Whether production sets `TURNSTILE_SECRET_KEY`, `ENCRYPTION_KEY` and `MOCK_IDENTITY_PROVIDERS` correctly. With no `ENCRYPTION_KEY`, the identity routes store plaintext (B-09).
- Whether Datapro bills for lookups whose fields do not match (I assumed yes, since the provider returned data). This affects the size of the B-15 under-count.
- Deployed rules may differ from the repo files. All findings are against the repo.
- `documentAi.cjs` (`/api/document-ai/process`) and `birthdays.cjs` were only skimmed. `remediation.cjs` verify flow was not traced line by line.
- Whether multiple backend instances run. The in-memory caps, job maps and session cache assume one instance.

## Executive summary (10 lines)
1. **Critical:** anyone can become a `broker`. Self-create `users/{uid}.role='broker'` (allowed by `firestore.rules:80-84`), then `/api/exchange-token` copies it into `userroles` (`auth.cjs:257-280`). [B-01]
2. **Critical:** `/api/cac-documents/decrypt` decrypts any ciphertext with the master key for any broker, and Storage lets every broker read and overwrite every company's CAC files. Encryption gives no protection. [B-10]
3. **Critical:** any signed-in account, which is free to create, gets the full NIMC record (name, DOB, phone, birthplace) for any NIN through `/api/autofill/verify-nin`, at NEM's expense. [B-05]
4. **High:** no MFA (it is disabled in code). Bearer ID tokens bypass session expiry and revocation. Disabled users keep their sessions. [B-02, B-21]
5. **High:** the claims role can read all KYC/CDD, hard-delete any submission, and (via `/api/update-claim-status`) write status to *any* collection under a forged approver uid. [B-03, B-19]
6. **High:** remediation is broken: one wrong attempt locks the customer out for good. The NIN that gets verified can differ from the one stored. Raw NIN/BVN sit in plaintext next to the "encrypted" copies. [B-06, B-07, B-11]
7. **Analytics are not trustworthy:**
   - health widgets query non-existent fields and always show 0
   - paid mismatches are booked as ₦0 failures, and four endpoints use four cost formulas
   - counters lose updates and use UTC days
   - the UI ignores its own date-range and provider filters; Refresh is cached
   - audit views are truncated before filtering

   [B-14..B-18, table A1-A22]
8. **The "registration wall" is now a silent account creation.** Every guest email becomes a Firebase account and returning users get a 409 that forces sign-in. Uploads run through an anonymous 10 MB endpoint with client-declared MIME types. A no-account design needs drafts, signed upload slots, email OTP and receipts. [B-23, B-24]
9. **Hygiene gaps:**
   - rules have an admin read-all fallback that covers `sessions` and `verified-identities`
   - any user can forge audit logs
   - ownership is inferred from customer-supplied emails
   - limiters skip successful requests or key on body fields
   - errors leak `error.message`

   [B-22, B-26, B-28]
10. **Build and tests:**
    - build passes, but the main chunk is 1.23 MB (377 kB gzip) and exceljs adds 937 kB
    - 1,252 `any`, `strict:false`, ~97 % duplicated Smart claim pages, ~1k lines of dead backend code
    - `tsc` fails on one broken test file; critical (344) and backend (70) suites pass

**Counts:** Critical 3 · High 9 · Medium 17 · Low 5 (34 findings).
