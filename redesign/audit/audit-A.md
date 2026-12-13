# Audit A — NEM Forms app

Auditor A. Code-only audit (no .md files read). Findings are appended as they are confirmed.

## Findings

### A-01 — Critical — Auth/Roles — Self-escalation to `broker` via `users` doc + `/api/exchange-token` fallback
- Evidence:
  - `firestore.rules:80-82` — `allow create: if request.auth != null && ((request.auth.uid == userId && (!("role" in request.resource.data) || request.resource.data.role in ['default', 'broker'])) || isSuperAdmin());` (any signed-in user may create `users/{ownUid}` with `role: 'broker'`).
  - `apps/backend/src/routes/auth.cjs:257-280` — when `userroles/{uid}` is missing, backend reads `users/{uid}.role` and writes it into `userroles/{uid}` with the Admin SDK: `const normalizedRole = normalizeRole(usersData.role || 'default'); ... await db.collection('userroles').doc(uid).set(userData);`
  - Roles everywhere (rules `firestore.rules:7-9`, backend `src/middleware/auth.cjs:38,151`) are read from `userroles`.
- Impact: Attacker creates a Firebase Auth account with the public API key via REST (no `userroles` doc is created that way), writes `users/{uid} = {role:'broker'}` (allowed), then POSTs the ID token to `/api/exchange-token`. Backend mints `userroles/{uid}.role='broker'`. This bypasses the broker-approval gate that `auth.cjs:484-488` explicitly tries to enforce. Broker unlocks identity lists, paid bulk NIN/BVN/CAC verification (cost), NEM-branded outreach email, and read of **every** company's CAC documents in Storage (`storage.rules:401` `allow read: if isBroker() || isAdminOrCompliance();`).
- Fix: Remove the `users`→`userroles` role copy in `auth.cjs:257-284` (create `userroles` with `'default'` only). In `firestore.rules:82` restrict self-create to `role == 'default'` or forbid the `role` key entirely. Same fallback exists client-side in `src/contexts/AuthContext.tsx:143-167` (blocked by rules today, but delete it).

### A-02 — High — Auth — MFA fully disabled for all roles, including super admin
- Evidence: `src/contexts/AuthContext.tsx:87-90` (`mfaRequired`/`mfaEnrollmentRequired`/`emailVerificationRequired` "Always false"), `:274-306` and `:331-376` (MFA checks commented out); backend `apps/backend/src/routes/auth.cjs:289-291` "MFA DISABLED - Simple login tracking only". `SuperAdminRoute.tsx` does not even consult MFA state (unlike `RoleProtectedRoute.tsx:47-55`).
- Impact: A phished/reused password for any admin/super admin gives full access to all KYC/CDD/claims PII, user management, and role changes. The MFA enrollment/verification pages (`/auth/mfa/enroll`, `/auth/mfa/verify`) are dead UI. If an account still has a Firebase factor enrolled, sign-in is blocked with an error (`AuthContext.tsx:391-396`) rather than completing MFA.
- Fix: Re-enable MFA server-side: in `/api/exchange-token` require `decodedToken.firebase.sign_in_second_factor` for staff roles and refuse to mint a session otherwise; use Firebase's `getMultiFactorResolver` flow on the client.

### A-03 — Medium — Auth — No email-verification enforcement anywhere; owner reads trust unverified email
- Evidence: `src/contexts/AuthContext.tsx:90` (`emailVerificationRequired` always false); `/api/exchange-token` (`apps/backend/src/routes/auth.cjs:224-387`) never checks `decodedToken.email_verified`; `firestore.rules:66-68` `isOwner()` compares `resource.data.submittedBy == request.auth.token.email.lower()` with no `email_verified` check; backend detail route also treats any of `data.email`, `data.emailAddress`, `data.userEmail` (customer-typed fields) as proof of ownership (`apps/backend/src/routes/forms.cjs:1400-1404`).
- Impact: An attacker can register (client SDK or `/api/register`) any email address that has no Firebase account yet and is then treated as its owner: (a) reads, via Firestore, all submissions whose `submittedBy` is that address (legacy submissions, or ones left behind after `DELETE /api/users/:id` removed the auth user — `users.cjs:345-348` does not touch submissions); (b) reads via `GET /api/forms/:collection/:id` any submission where that address was typed as a contact email (needs the doc id); (c) "pre-registers" a customer's address so the customer's later guest submission gets 409 `ACCOUNT_EXISTS` (`forms.cjs:677-683`).
- Fix: Require `request.auth.token.email_verified == true` in `isOwner()`; refuse sessions for unverified emails (or restrict them to submission only); base backend ownership only on `submittedByUid`/`userUid`.

### A-04 — Medium — Auth — No application-level account lockout; auth rate limit keyed on attacker-controlled email
- Evidence: no lockout code in `apps/backend` or `src` (grep for `lockedUntil|failedLoginAttempts|lockout` returns nothing). `apps/backend/src/config/rateLimits.cjs:23-26` `keyGenerator: ip + ':' + (req.body?.email || 'anonymous')` with `skipSuccessfulRequests: true`. Sign-in itself happens client-side directly against Firebase (`AuthContext.tsx:253`), so backend limiter never sees password guesses at all.
- Impact: Password spraying across many accounts from one IP is not limited (key changes per email); only Firebase's opaque per-project throttling applies.
- Fix: Enable Firebase Identity Platform password policy + reCAPTCHA Enterprise/App Check on Auth; if keeping `/api/login`, key limiter on IP only plus per-account counter.

### A-05 — Medium — Auth — Logout never sends the Bearer session; `localStorage.clear()` runs before it is read
- Evidence: `src/contexts/AuthContext.tsx:779` `localStorage.clear();` then `:821` `const storedSession = localStorage.getItem('__session');` (always null), so `Authorization: Bearer` is never sent to `/api/logout`.
- Impact: Where third-party cookies are blocked (the very case the Bearer fallback exists for, `auth.cjs:378`), the server session in `sessions/` is not destroyed and remains valid for up to 2h. Also `src/middleware/auth.cjs:14-45` caches sessions for 5 min, and `invalidateSessionCache` only runs on the logging-out instance.
- Fix: Read `__session` before clearing storage; prefer revoking via uid (`admin.auth().revokeRefreshTokens` + delete all `sessions` where uid==).

### A-06 — Medium — Auth — `requireAuth` ignores disabled accounts and revoked tokens
- Evidence: `src/middleware/auth.cjs:147` `admin.auth().verifyIdToken(sessionToken)` (no `checkRevoked=true`); session path (`:212-299`) never checks a `disabled` flag; sessions cached 5 min (`:15`).
- Impact: A user disabled via `PUT /api/users/:userId/status` keeps API access with an existing ID token (≤1h) or session id (≤2h).
- Fix: `verifyIdToken(token, true)`; on disable, delete all `sessions` docs for that uid and clear cache; check `userroles.disabled` in `requireAuth`.

### A-07 — High — PII/NIN — Any self-registered account gets the full NIMC record for any NIN (lookup oracle)
- Evidence: `apps/backend/src/middleware/guestProtection.cjs:10` "Signed-in users keep the full record for auto-fill"; `:216` `if (req.user) return originalJson(match ? { ...body, match } : body);`; per-NIN limiter and daily cap skip signed-in users (`:134` `if (req.user) return next();`, `:156`). `apps/backend/src/routes/verification.cjs:236-243` uses `optionalAuth` (any role incl. `default`) and returns `data: dataproResult.data` (`:393-398`, cached copy `:295-301`), which is `firstName, middleName, lastName, gender, dateOfBirth, phoneNumber, birthlga, birthstate` (`server-services/dataproClient.cjs:285-296`). Limit is 60/h per uid (`guestProtection.cjs:107`). Sign-up is open (`/api/register`, client `createUserWithEmailAndPassword`) and guest submission auto-provisions accounts.
- Impact: Register N throwaway accounts → 60×N full NIN identity records (DOB, phone, birthplace) per hour, each costing NEM ₦100 on cache miss. Classic identity-data exfiltration/oracle; NDPA exposure.
- Fix: Return match-only verdicts to every non-staff caller (drop `data` unless role ∈ broker/compliance/admin); apply per-identity and daily caps to all non-staff users; never return `phoneNumber`.

### A-08 — High — PII/Verification — Identity "verified" flag and registry data on submissions are client-asserted; server never re-verifies
- Evidence: `src/hooks/useEnhancedFormSubmit.ts:379` `return { ...payload, ...(outcome.data ? { verificationData: outcome.data } : {}), verified: true };` — this object becomes `formData`. `apps/backend/src/routes/forms.cjs:724-736` stores `...formData` verbatim (only ticket/submittedBy/status fields are overridden); no NIN/CAC check in `/api/submit-form` (`forms.cjs:659-946`).
- Impact: A customer can POST `/api/submit-form` directly with any NIN/RC and `verified: true` plus fabricated `verificationData`; staff UI shows a verified submission. KYC/AML control is defeated.
- Fix: Do verification server-side inside `/api/submit-form` (or require a server-signed verification receipt bound to NIN + submitter), strip client-supplied `verified`, `verificationData`, `reviewRequired`, `claim`, `status`-like keys from `formData`.

### A-09 — Medium — PII/Verification — NIN/CAC match logic fails open and accepts one-letter names
- Evidence: `apps/backend/src/lib/identityMatch.cjs:96-101` `datesMatch` returns `true` when either side is missing/unparseable; `:163` DOB only checked if the customer typed one (guests only need first/last name, `guestProtection.cjs:177`); `:44` similarity counts `w1.includes(w2) || w2.includes(w1)`, so entered first name `"a"` vs registry `"Adebayo"` scores 1.0 (`:150` threshold 0.6).
- Impact: Supplying someone else's NIN with names like `"a"`/`"o"` and no DOB returns `matches: true`, which then sets `verified: true` (A-08). Also a DOB-guessing oracle (match/no-match per guess) limited only by an in-memory per-instance counter (`guestProtection.cjs:125-150`).
- Fix: Require DOB for NIN checks; treat unparseable dates as mismatch; compare whole tokens (min length ≥2) and require last-name token equality.

### A-10 — High — Roles/IDOR — `claims` role can read every KYC/CDD/NFIU record and every claim collection; claim-assignment scoping is UI-only
- Evidence: Firestore: every KYC/CDD/NFIU collection grants `allow read: if isClaimsOrAdminOrCompliance() ...` (e.g. `firestore.rules:148,155,162,169,176,205,213,220,227`). Backend list `apps/backend/src/routes/forms.cjs:1172` `app.get('/api/forms/:collection', requireAuth, requireClaims, ...)` — no `assignedClaimCollections` check; detail `forms.cjs:1399` `if (!isClaimsOrAdminOrCompliance(req.user.role))` skips ownership for claims without checking assignment. Only the document-download route checks assignments (`forms.cjs:1304-1312`). Storage: `storage.rules:100,111,...` `allow read: if isClaimsOrAdminOrCompliance()` for KYC/CDD folders.
- Impact: A claims officer assigned to e.g. motor claims can read all individual KYC (NIN/BVN, IDs, addresses) and all other claim types via Firestore SDK or `/api/forms/<collection>`.
- Fix: Remove `isClaims()` from KYC/CDD/NFIU rules; for claim collections require `collection in userroles.assignedClaimCollections || claimAccessAll`; enforce the same in `/api/forms/:collection` and `/api/forms/:collection/:id`.

### A-11 — Medium — PII at rest — Full registry records cached and stored unencrypted
- Evidence: `apps/backend/src/routes/verification.cjs:343-357` writes `verificationData: dataproResult.data` (name, DOB, phone, birthplace) in plaintext to `verified-identities` (only the NIN itself is encrypted), with no TTL; the same record is embedded into submissions as `verificationData` (A-08). Fallback rule `firestore.rules:745-748` lets every admin read `verified-identities`.
- Impact: Breach/over-broad admin read exposes NIMC data for every NIN ever looked up, including guests who never submitted.
- Fix: Encrypt `verificationData` with the existing `encryptData`, add a TTL (Firestore TTL policy on `createdAt`), and add an explicit deny rule for `verified-identities`.

### A-12 — Medium — Firestore rules — Catch-all admin read overrides "backend-only" collections
- Evidence: `firestore.rules:745-748` `match /{document=**} { allow read: if isAdminOrSuperAdmin(); ... }`. Firestore ORs all matching rules, so the explicit denies at `:703-705` (`sessions`), `:707-714` (`rateLimits`) are overridden for admins. Also exposes unlisted collections: `verified-identities`, `loginMetadata`, `form-submission-idempotency`, `formSubmissions`, API-usage/cost collections.
- Impact: Any `admin` (not just super admin) can read hashed session docs (uid, IP, UA), all login metadata, and cached NIMC records via the client SDK; deny comments are misleading.
- Fix: Delete the catch-all; add explicit per-collection rules.

### A-13 — Medium — Firestore rules — Client-writable, unvalidated audit logs (forgeable)
- Evidence: `firestore.rules:691` `/audit-logs` `allow create: if isAuthenticatedUser();` (no schema/actor check); `:655,:673` CAC audit logs `allow create: if isBrokerOrAdminOrCompliance();` with no `request.resource.data.actorId == request.auth.uid`. Backend `/api/audit/form_view|form_submission|document_upload` are unauthenticated and CSRF-exempt (`apps/backend/src/routes/auditReports.cjs:27,75,127`; `server.js` CSRF skip list `isPublicAuditEvent`). `/api/download/:fileType/:documentId` logs actor from query `downloaderUid` (`apps/backend/src/routes/forms.cjs:215-230`). Audit IPs come from first `X-Forwarded-For` value (`apps/backend/server.js:973-982`), which the client controls.
- Impact: Any signed-in user can flood or fabricate audit entries attributed to other users/IPs; compliance audit trail is not trustworthy.
- Fix: Make audit collections `create: if false` (write only via Admin SDK); derive actor from `req.user`; derive IP from `req.ip` with `trust proxy` set to the real hop count.

### A-14 — High — Analytics — Super-admin analytics KPIs mix sources, ignore filters and contain hard-coded values (see "Analytics bugs" table)
- Evidence (summary; details in table below): `src/hooks/analytics/useAnalyticsDashboard.ts:55-63` sends only dates/month, never `filters.provider`/`filters.status`; overview and cost endpoints receive only the month of the end date (`formatMonthForAPI(filters.dateRange.end)`); `apps/backend/src/routes/analytics.cjs:111-125` totals from `api-usage` vs `:139-165` provider counts from `api-usage-logs`; `:224` `avgResponseTime: 0, // Not tracked yet`, `:227` `costChange: 0`, `:223` `periodEnd: new Date(month + '-01')`.
- Impact: Dashboard numbers do not reflect the filter the user picked and do not reconcile with each other; cost is a hard-coded ₦100 assumption.
- Fix: One source of truth (`api-usage-logs` with server-side aggregation by date range + provider + status), pass all filters, remove placeholder fields from UI until tracked.

### A-15 — Medium — Analytics — Admin dashboard counts omit whole form families and download entire collections to the browser
- Evidence: `src/hooks/useAdminDashboard.ts:110-115` claims list for the stat cards has 14 collections (no Smart-protection, no agricultural, no `nem-home-protection-claims`), while the monthly chart list `:67-76` has 20 (still no agricultural); KYC/CDD lists `:60-63,:126,:137-139` never include the NFIU collections `individual-nfiu-form` / `corporate-nfiu-form`; every count does `getDocs(collection(db, name))` (`:92`, `:289`) — reads every document (full PII payloads) to the client just to count; recent submissions only scan the first 5 claim collections (`:155`).
- Impact: "Total submissions", "Claims", "Pending/Approved claims" are understated; cards and the 6-month chart disagree; dashboard load cost grows linearly with total history (each refresh = full read of ~30 collections).
- Fix: Single shared collection registry; use `getCountFromServer` / aggregation queries with `where('status', ...)` and `where('timestamp','>=',...)`; or a backend `/api/analytics/submissions` that aggregates.

### A-16 — Medium — Analytics/Logging — Verification attempts are double-logged and attribution comes from client body
- Evidence: `apps/backend/src/routes/verification.cjs:309-323` logs a `pending` `logVerificationAttempt` before the API call, then `logVerificationComplete` (`:366-388`) logs again via `logVerificationAttempt` (`apps/backend/server.js:417-437`); mismatches add a third entry (`guestProtection.cjs:203-213`). User fields are `userId, userName, userEmail` from `req.body` (`verification.cjs:245,278-280,351-353`), not `req.user`. Autofill calls pass `listId: null`, so `lookupBrokerInfo` returns `userId: 'unknown'` (`server-utils/apiUsageTracker.cjs:53-58`) and every customer self-service lookup collapses into one "unknown" row in user attribution (`analytics.cjs:696-731`).
- Impact: Audit log viewer and reports over-count; per-user cost attribution is wrong/forgeable.
- Fix: Log once per call with `result` final; take identity from `req.user`; attribute autofill usage to `req.user.uid` or `guest`.

### A-17 — High — Backend authz/integrity — `/api/update-claim-status` writes to any collection, forges approver, bypasses claim lifecycle
- Evidence: `apps/backend/src/routes/email.cjs:54-64` validates `collectionName` only with `/^[a-z0-9\-]+$/` — no `validateCollectionName` whitelist, no `assignedClaimCollections` check; `:86-111` `admin.firestore().collection(collectionName).doc(documentId).update({ status, approvedBy: approverUid, approverName, ... })`; `approverUid` comes from `req.body` (`:72`) and is used as audit actor (`:117-120`). Path is CSRF-exempt (`apps/backend/server.js` CSRF skip list includes `/api/update-claim-status`). Recipient `userEmail` is taken from the body (`:142,181`).
- Impact: Any `claims` user can set `status: 'approved'` on documents in KYC/CDD collections, `remediation-records`, `identity-lists`, etc., attributing the approval to any other uid (e.g. a super admin), and email arbitrary addresses from the NEM mailbox. Also skips the claim state machine in `src/routes/claims.cjs` / `src/lib/claimLifecycle.cjs`.
- Fix: Whitelist to claim collections the user is assigned to; take approver from `req.user`; load the recipient from the document; route all status changes through `claimLifecycle.transition`; or delete this legacy endpoint.

### A-18 — Medium — Backend — `PUT /api/forms/:collection/:id/status` rejects mixed-case collections and accepts arbitrary recipients
- Evidence: `apps/backend/src/middleware/validation.cjs:178-181` `param('collection').matches(/^[a-z0-9\-]+$/)` while the whitelist contains `Individual-kyc-form`, `agentsCDD`, `partnersCDD` (`apps/backend/server.js:1822,1832,1834`); also requires body `updaterUid` (`validation.cjs:194-197`) that the handler ignores. Email recipient `userEmail` comes from body (`forms.cjs` handler around `:1453,1513-1549`).
- Impact: Status of Individual KYC, Agents CDD and Partners CDD submissions can never be updated through this API (400). Staff can send "status update" mail to any address.
- Fix: Validate against `ALLOWED_COLLECTIONS`; drop `updaterUid`; resolve recipient from the stored submission.

### A-19 — Medium — Auth — `/api/users/change-password` does not verify the current password
- Evidence: `apps/backend/src/routes/users.cjs:986-993` "We cannot verify the current password on the server side ... we'll trust that the client has verified" then `admin.auth().updateUser(userId, { password: newPassword })`. Route is CSRF-exempt (`/api/users/` prefix in `server.js` skip list).
- Impact: Anyone holding a stolen session id/ID token (2h/1h) turns it into permanent account takeover, including super admin.
- Fix: Verify `currentPassword` server-side via `accounts:signInWithPassword` REST call, then `revokeRefreshTokens` and destroy other sessions.

### A-20 — Medium — Auth — Admin-issued temporary passwords never expire; role changes take up to 5 min
- Evidence: `temporaryPasswordExpiresAt` is written (`apps/backend/src/routes/users.cjs:458,884`) but never read anywhere (grep). Temporary password is sent in clear in email (`users.cjs:489-502`, `:892-907`). Role changes (`users.cjs:166,284`) don't invalidate `sessionCache` (`src/middleware/auth.cjs:14-45`, TTL 5 min).
- Impact: Leaked welcome/reset emails stay valid indefinitely; a demoted admin keeps privileges for up to 5 min per instance.
- Fix: Enforce expiry at token exchange; prefer `generatePasswordResetLink` instead of mailing passwords; clear cache/sessions on role change.

### A-21 — Medium — Users — Self-registered accounts and broker requests are invisible to user management
- Evidence: `/api/users/list` iterates `userroles` but only returns users that also have a `users` doc (`apps/backend/src/routes/users.cjs:654-679`). Self sign-up writes only `userroles` (`src/contexts/AuthContext.tsx:423-429`; `apps/backend/src/routes/auth.cjs:515`). `brokerRequest` is written (`auth.cjs:506-508`) but read nowhere in `src/` or `apps/backend/src` (grep).
- Impact: Super admins cannot see, disable or approve self-registered users; broker sign-up requests go nowhere, which pushes operators to grant roles by hand in the console. Also `N+1` (3 extra reads per user, `users.cjs:683-708`).
- Fix: List from `userroles` (left-join `users`), add a broker-request queue.

### A-22 — Medium — CAC documents — Server-wide decrypt oracle for brokers; broken access check
- Evidence: `apps/backend/src/routes/cacDocuments.cjs:616-660` `POST /api/cac-documents/decrypt` (any broker) decrypts any `{encryptedData, iv}` with the global key; the same `encryptData`/`ENCRYPTION_KEY` (`server-utils/encryption.cjs:43,71,140`) encrypts NIN/BVN/CAC numbers in `identity-entries` (`src/routes/identity.cjs:761,774,787`). `GET /api/cac-documents/:documentId` passes `identityRecordId` (an entry id) to `canAccessIdentityList(userId, role, listId)` (`cacDocuments.cjs:148-151`; `src/middleware/auth.cjs:432-454` looks up `identity-lists/{listId}`), so brokers are always denied and admins always allowed.
- Impact: Any broker (incl. via A-01) can decrypt any ciphertext they obtain (e.g. CAC files, which Storage already lets every broker read: `storage.rules:401`). Brokers cannot use the intended view endpoint.
- Fix: Remove generic encrypt/decrypt endpoints; decrypt server-side only after an ownership check; use per-purpose keys; fix the list lookup.

### A-23 — High — Storage rules — Every broker can read and overwrite every company's CAC documents
- Evidence: `storage.rules:391-412` `match /cac-documents/{identityId}/{documentType}/{fileName}` — `allow read: if isBroker() || isAdminOrCompliance();` and `allow update: if (isBroker() || isAdminOrCompliance()) && ...` with no link between `identityId` and the broker's own lists. Firestore metadata rules do check list ownership (`firestore.rules:598-601`), Storage does not.
- Impact: Broker A lists/guesses `identityId`s (entry ids) and downloads or replaces broker B's clients' certificates of incorporation / director particulars. Combined with A-01 any self-registered user can become a broker.
- Fix: In Storage rules, `firestore.get(/identity-entries/$(identityId)).data.listId` → `identity-lists/$(listId).data.createdBy == request.auth.uid`; or serve CAC files only through the backend with an ownership check and deny direct Storage access.

### A-24 — Medium — Firestore rules — Brokers can create identity entries in any list; users can clear their own `mustChangePassword`
- Evidence: `firestore.rules:539` `allow create: if isBroker() || isAdminOrSuperAdmin();` (no `request.resource.data.listId` ownership check, no field whitelist, plaintext `nin/bvn` allowed on create). `firestore.rules:96-100` self-update on `users/{uid}` forbids only `email, role, createdBy, createdAt`, so `mustChangePassword` / `disabled` / `temporaryPasswordExpiresAt` are user-writable; `src/contexts/AuthContext.tsx:116-119` reads `mustChangePassword` from that doc.
- Impact: Cross-broker list pollution (entries trigger outreach email / paid verification when the owner bulk-sends); forced password change after an admin reset can be skipped by writing `mustChangePassword:false`.
- Fix: Require `get(identity-lists/listId).data.createdBy == request.auth.uid` on create and forbid `nin/bvn/cac/token/status` keys; whitelist self-editable `users` fields (`hasOnly([...tour fields])`).

### A-25 — Medium — Session — Session id persisted in `localStorage` as a Bearer fallback
- Evidence: `src/services/authService.ts:145` `localStorage.setItem('__session', result.sessionToken);`, read back by `src/services/analytics/AnalyticsAPI.ts:33` and `src/pages/admin/EventsLogPage.tsx:149`; backend returns it in JSON (`apps/backend/src/routes/auth.cjs:378`). Bearer requests are CSRF-exempt (`apps/backend/server.js` `hasBearerAuth`).
- Impact: Defeats the httpOnly cookie: any XSS or malicious browser extension can lift a 2-hour super-admin session.
- Fix: Use Firebase ID tokens (short-lived, in memory) as the Bearer fallback; stop returning/storing the opaque session id.

### A-26 — Medium — PII in browser — Full form payloads (NIN, BVN, DOB, registry data) kept in `sessionStorage`; 620 `console.log` calls ship to production
- Evidence: `src/hooks/useEnhancedFormSubmit.ts:260-275` `sessionStorage.setItem('pendingSubmission', JSON.stringify({ formData: serialisableFormData, ... }))` (also `src/hooks/useAuthRequiredSubmit.ts:35-45`), stored unencrypted even though drafts use AES-GCM (`AuthContext.tsx:850-856`). `grep -rn console.log src` = 620 hits outside tests; examples log emails/roles/user ids (`src/contexts/AuthContext.tsx:99,109,126`, `src/components/auth/SuperAdminRoute.tsx:31-46`). `vite.config.ts` has no `esbuild.drop`.
- Impact: Shared/kiosk machines leak PII to the next user of the tab; console output leaks PII into screen recordings / support tooling.
- Fix: Encrypt or avoid persisting identity fields; clear on success/failure; add `esbuild: { drop: ['console','debugger'] }` for production.

### A-27 — Medium — Logging — Single-use verification tokens and raw IPs end up in logs/visible to low-privilege staff
- Evidence: `apps/backend/server.js:668,707` `morgan('combined', { stream: accessLogStream })` writes full URLs to `access.log`, including `/api/identity/verify/<token>` and `/api/remediation/verify/<token>`; tokens are also stored in plaintext and looked up by equality (`apps/backend/src/routes/identity.cjs:1711-1727,2062-2065`). `/api/events-logs?advanced=true` returns `rawIP`, `ipHash`, `userAgent`, `location` for all events to any `claims` user (`apps/backend/src/routes/events.cjs:22,167-179`).
- Impact: Anyone with log access can complete another customer's identity verification within the 7-day window; claims officers see customers' and staff's IP addresses.
- Fix: Redact `:token` segments in morgan; store `sha256(token)`; gate `advanced` view to super admin.

### A-28 — Low — Backend — Misc. authz/logic bugs
- `apps/backend/src/routes/identity.cjs:5637,5718` role check uses `'super_admin'`, but `normalizeRole` returns `'super admin'` (`src/middleware/auth.cjs:82-84`) → super admins get 403 on other users' bulk jobs.
- `apps/backend/src/routes/identity.cjs:6016-6029` `GET /api/identity/queue/status/:queueId` has no ownership check and returns `result`; ids are `queue_${Date.now()}_${Math.random()...}` (`server-utils/verificationQueue.cjs:39`).
- `apps/backend/server.js:2583` `/api/test-endpoint` is registered after the 404 handler (`:2565`) → dead; still listed in CSRF skip list.
- `apps/backend/src/config/rateLimits.cjs:74` `apiLimiter` has `skipSuccessfulRequests: true` → successful API calls (e.g. 200 responses from token lookup `GET /api/identity/verify/:token` that return `valid:false`) are never counted. `submissionLimiter` keys on `req.body.userUid/userEmail` (`rateLimits.cjs:51`) — attacker-chosen.
- `/api/public/account-status` (`apps/backend/src/routes/forms.cjs:550-563`) is an explicit account-enumeration oracle (rate-limited only).

### A-29 — Low — Email — Staff email templates interpolate unescaped request fields
- Evidence: `apps/backend/src/routes/email.cjs:253-256` (`${formType}`, `${formData?.name}`, `${formData?.email}`), `:362-364` (`${userName}`, `${formType}`), `:156-164` (`${formType}`, `${comment}`), plus arbitrary `pdfAttachment` from the client (`:273-280`). Customer-facing templates in `forms.cjs` do escape (`forms.cjs:1042-1043,1085-1088`).
- Impact: Mitigated today by the global `xss-clean` middleware (`server.js:745`) which entity-encodes `<` in all bodies (and silently mutates stored form data); staff can still send NEM-branded mail with arbitrary attachments to arbitrary recipients (`/send-to-user`).
- Fix: Use `escapeHtml` everywhere; drop `xss-clean` (deprecated, corrupts data) in favour of output encoding; resolve recipients server-side.

### A-30 — Medium — Route guards — ~50 admin routes only require "signed in"; duplicate and shadowed routes
- Evidence: `src/App.tsx:344-692` — every `admin/*-claims`, `admin/kyc/*`, `admin/nfiu/*`, `admin/cdd/*`, `admin/claims/*`, `admin/form/:collection/:id`, `admin/corporate-cdd/:id`, `admin/form/partners-kyc/:id` use `<ProtectedRoute>` (no role). Duplicates: `admin/kyc/individual` at `:515` and `:626`, `admin/kyc/corporate` at `:521` and `:632` (the second pair, `AdminKYCTable`, is unreachable). `AdminCDDTable` is lazily imported (`:59`) but never routed. `admin/analytics` uses `SuperAdminRoute` (`:732-736`), which skips the MFA checks `RoleProtectedRoute` does (`src/components/auth/RoleProtectedRoute.tsx:47-55`). Remediation pages (`:700-716`) and `/admin/claims-queue` have no sidebar entry (`src/components/layout/AdminSidebar.tsx:63-66`).
- Impact: Data is still protected by Firestore rules/backend, but a `default` or `broker` user who opens these URLs gets the admin shell, table chrome and error states (and, for `broker`, whatever the rules allow); maintainers cannot read the access model from routing.
- Fix: Generate admin routes from one registry with `allowedRoles` per family; remove duplicates/dead imports.

### A-31 — Medium — Performance — Landing page downloads a 1.23 MB (377 KB gz) entry chunk that includes MUI, Firebase Auth+Firestore and all auth pages
- Evidence: `npx vite build` (run into scratch dir) → `assets/index-*.js 1,227.50 kB │ gzip: 376.60 kB`; the chunk contains MUI (`MuiButton` ×12) and Firestore. Eager imports in `src/App.tsx:8-28` (SignIn, SignUp, BrokerSignUp, ResetPassword*, UserDashboard, MFA*, `PasswordResetPage`, `PasswordResetGuard`); `PasswordResetGuard.tsx` and `PasswordResetPage.tsx` import `@mui/material` (only MUI users in the eager path). `src/main.tsx` + `AuthContext` initialise Firestore on every page; for any signed-in visitor, `AuthContext.tsx:102-117` makes 2 Firestore reads before first render. Three chart libs (`chart.js`+`react-chartjs-2`, `recharts`), two tour libs (`driver.js`, `react-joyride`), MUI+Emotion+X-DataGrid alongside ~30 Radix packages; `ts-node` and `@types/*` in `dependencies` (`package.json`). No `manualChunks`.
- Impact: Slow first paint on Nigerian mobile networks for the public form landing page; duplicate design systems.
- Fix: Lazy-load all auth/dashboard pages and `PasswordResetGuard`'s MUI bits; pick one UI kit (Radix/shadcn) and one chart lib; move `ts-node`/`@types` to devDependencies; add `manualChunks` for firebase.

### A-32 — Medium — Performance/cost — Backend list endpoints read whole collections per request
- Evidence: `apps/backend/src/routes/forms.cjs:1212-1213` `const totalSnapshot = await db.collection(collection).get();` on every page of `/api/forms/:collection`; offset pagination re-reads `offset` docs (`:1195-1200`); `/api/users/list` loads all `userroles` and does 3 sequential reads per user (`users.cjs:654-708`); `useRealtimeUpdates` sends `HEAD /api/analytics/overview` every 30 s (`src/hooks/analytics/useRealtimeUpdates.ts:66-69`), which runs the full overview handler (Express answers HEAD with the GET route) incl. an audit-log write (`analytics.cjs:97-108`).
- Fix: `count()` aggregation queries, cursor pagination, a cheap `/api/analytics/health` for polling.

### A-33 — Medium — Maintainability — Massive duplication, dead files, weak typing, tests that lock in insecure rules
- Duplication: 26 claim pages totalling 24,203 lines (`wc -l src/pages/claims/*.tsx`; largest `GoodsInTransitClaim.tsx` 2,008 lines), 26 of them each call `useForm` with their own schema; 63 files in `src/pages/admin` (27,654 lines) incl. near-duplicate per-claim table wrappers around `AdminUnifiedTable.tsx` and separate per-form viewers (`IndividualKYCViewer`, `CorporateKYCViewer`, … each importing `jspdf`). Two submit hooks with overlapping logic (`src/hooks/useEnhancedFormSubmit.ts` 849 lines, `src/hooks/useAuthRequiredSubmit.ts` 434 lines); `LivestockClaim.tsx:18-19` imports both. Collection lists are hand-copied in ≥5 places (`apps/backend/server.js:1820-1870`, `forms.cjs:20-35`, `useAdminDashboard.ts:54-80,110-139`, `firestore.rules`, `storage.rules`) and already disagree (A-15).
- Dead code: `src/pages/nfiu/CorporateNFIU_fixed.tsx` (unreferenced), `src/pages/kyc/CorporateKYC.tsx.bak` (1,241 lines, committed), `src/pages/admin/EnhancedEventsLogPage.tsx` (unreferenced), `AdminCDDTable`/`AdminKYCTable` routes (A-30), demo routes `/demo/config`, `/demo/verify/nin|cac` (`App.tsx:294-296`) which ask users to paste a Paystack **secret key** into `localStorage` (`src/pages/demo/DemoConfig.tsx:50`) and call `/api/verify/nin` (no such route) / admin-only `/api/verify/cac`; retired `/submit-*` routes (`forms.cjs:105-160`); `/api/register-user` only writes a log (`forms.cjs:163-209`); `/api/download/:fileType/:documentId` only writes a log (`forms.cjs:212-260`).
- Types: `tsconfig.app.json:18,21` `"strict": false`, `"noImplicitAny": false`; 1,223 `any` usages in `src` (excl. tests); `npx tsc --noEmit -p tsconfig.app.json` fails with 189 syntax errors in `src/__tests__/cac-documents/previewPerformance.test.ts`, so `npm run typecheck` is red.
- Tests: rule "tests" are string matches, not emulator tests, and assert the vulnerable rules — `src/__tests__/securityRulesRegression.test.ts:41` expects `allow read: if isBroker() || isAdminOrCompliance();` for CAC files and `:14` expects claims read on KYC collections.
- Fix: One form-definition registry (schema + steps + collection + PDF fields) driving a single claim renderer and a single admin table/viewer; delete dead files; enable `strict` incrementally; Firestore emulator tests via `@firebase/rules-unit-testing`.

## Analytics bugs

| # | Where (file:line) | Number/chart | Bug | Effect |
|---|---|---|---|---|
| 1 | `src/hooks/analytics/useAnalyticsDashboard.ts:55-63` | All KPIs/charts | `filters.provider` and `filters.status` are never sent; the Provider/Status selects (`AdminAnalyticsDashboard.tsx:318-346`) do nothing except for the audit table | Filters are cosmetic |
| 2 | `useAnalyticsDashboard.ts:53,58,60` | Overview cards, Cost tracker | Only `formatMonthForAPI(filters.dateRange.end)` is sent; start date ignored | Picking 1–15 Jan shows whole-January totals; a range spanning months shows only the last month |
| 3 | `apps/backend/src/routes/analytics.cjs:111-125` vs `:139-165` | Total/Success/Failed vs Datapro/VerifyData calls & cost | Totals come from `api-usage` monthly aggregates, provider split and cost from `api-usage-logs` | Provider calls don't sum to total; two counters can drift (aggregate increments vs log docs) |
| 4 | `analytics.cjs:151,157,174-176`; `:1001-1002`; `:817`; `server-utils/apiUsageTracker.cjs:496,524` | Total cost, cost tracker, per-user cost | Price hard-coded ₦100 for both providers in ≥5 places, while `server-utils/costCalculator.cjs:16-18` reads `NIN_VERIFICATION_COST`/`CAC_VERIFICATION_COST` env | If prices change (env), estimates and dashboard disagree |
| 5 | `analytics.cjs:224` | Avg response time | `avgResponseTime: 0, // Not tracked yet` | Always 0 |
| 6 | `analytics.cjs:227`; `src/components/analytics/MetricsOverview.tsx:105-107` | Cost trend arrow | `costChange: 0, // Not calculated yet` rendered as a trend | Always "0%" |
| 7 | `analytics.cjs:222-223` | Period label | `periodEnd: new Date(month + '-01')` = `periodStart` | Wrong period end |
| 8 | `src/hooks/analytics/useRealtimeUpdates.ts:66-79`; `AdminAnalyticsDashboard.tsx:62` | "Last updated" footer | Polls `HEAD /overview` every 30 s and bumps `lastUpdate`, but no `onUpdate` is passed so nothing is refetched | Footer claims fresh data that is stale |
| 9 | `AdminAnalyticsDashboard.tsx:403-406` | Generated report "prepared by" | `currentUser={{ email: 'admin@example.com', displayName: 'Admin User' }}` | Hard-coded author on every report |
| 10 | `AdminAnalyticsDashboard.tsx:74` vs `analytics.cjs:1644,1653,1700-1715` | Report audit log section / audit table | UI asks `limit: 10000`, backend caps at 1000 **then** drops non-verification events and applies provider/status filters in memory | Reports and filtered audit views silently truncated (fewer than requested even when more exist) |
| 11 | `analytics.cjs:1634` (and export `:1473,1510,1561`) vs `:303-304` | Audit log date window vs usage date window | Audit logs use server-local `new Date(endDate + 'T23:59:59')`; usage endpoints use `...Z` (UTC); tracker writes UTC `date` keys (`apiUsageTracker.cjs:128,241`) while the UI formats local dates (`filterUtils.ts:200-205`) | Calls made 00:00–01:00 Lagos time land on the previous day; audit table and charts disagree at day edges |
| 12 | `analytics.cjs:613-629` | User attribution table | Hard limit 10,000 logs; `hitQueryLimit` returned but not displayed | Busy months silently undercount |
| 13 | `server-utils/apiUsageTracker.cjs:53-58` + `server.js:393-404`; `analytics.cjs:696-731` | User attribution | Autofill/customer lookups have `listId:null` → `userId:'unknown'` | All customer self-service verification cost lands in one "Unknown" row; multiple uids per list → "use first one" (`:721-725`) |
| 14 | `analytics.cjs:776-778,801` | User role column | Role read from `users` doc, defaulting to `'broker'` when missing | Non-brokers labelled broker |
| 15 | `verification.cjs:309-323` + `server.js:417-437` + `guestProtection.cjs:203-213` | Audit log counts | Pending + final (+ mismatch) entries per lookup | Verification attempts double/triple-counted |
| 16 | `verification.cjs:245,278-280,351-353` | Attribution fields in audit/cache | `userId/userEmail/userName` from request body | Forgeable attribution |
| 17 | `src/hooks/useAdminDashboard.ts:110-115` | Admin dashboard "Claims", "Pending", "Approved", "Total submissions" | 14 claim collections only (no Smart, Home, Agricultural) | Undercount |
| 18 | `useAdminDashboard.ts:67-76` vs `:110-115` | 6-month chart vs cards | Chart includes 20 claim collections (Smart+Home, no Agricultural); cards 14 | Chart and cards disagree |
| 19 | `useAdminDashboard.ts:60-63,126,137-139` | KYC/CDD counts & chart | NFIU collections (`individual-nfiu-form`, `corporate-nfiu-form`) never counted | NFIU submissions invisible on dashboard |
| 20 | `useAdminDashboard.ts:92,289` | All dashboard numbers | Client-side `getDocs` of entire collections to count | Cost/latency grows with history; silently 0 on permission error (`:93-96`) |
| 21 | `useAdminDashboard.ts:155` | "Recent submissions" | Only first 5 claim collections scanned | Recent claims of other types never shown |
| 22 | `analytics.cjs:958,1089-1093` | Budget | Default budget `100000` hard-coded when no config | Utilisation % is against a made-up budget until configured |

## Registration wall mechanism

- **Firestore rules**: every submission collection has `allow create: if false` (`firestore.rules:149,156,...,503`), so the browser can never write a submission directly; everything goes through `POST /api/submit-form`.
- **Backend**: `/api/submit-form` (`apps/backend/src/routes/forms.cjs:659`) runs `requireAuthOrGuest` (`src/middleware/auth.cjs:327-335`): if the request carries no cookie/Authorization **and** has a `guest: {name,email}` object, it proceeds as guest; otherwise full `requireAuth`. For guests, `provisionGuestAccount` (`forms.cjs:470-529`) creates a Firebase Auth user (random never-disclosed password), `users`+`userroles` docs (`role:'default'`), binds `submittedBy` to that email, and emails a set-password link (`forms.cjs:844-860`). If the email already has an account it returns **409 `ACCOUNT_EXISTS`** (`forms.cjs:677-683`). There is **no formType restriction** for guests — the comment at `forms.cjs:657` ("all other forms still require authentication") is not implemented.
- **Frontend**: both submit hooks (`src/hooks/useEnhancedFormSubmit.ts:626-654`, `src/hooks/useAuthRequiredSubmit.ts:199-212`) open `GuestIdentityDialog` (`src/contexts/GuestIdentityContext.tsx`) when `!user`; on 409 they re-open it in "account exists, sign in" mode (`useEnhancedFormSubmit.ts:671-686`). The payload is parked in `sessionStorage.pendingSubmission` and resubmitted after sign-in.
- **Effective wall**: (a) anyone whose email already has an account (including accounts auto-created by an earlier guest submission) must sign in before submitting — that is the wall users hit on their second form; (b) uploads go through `/api/public/upload` (no auth) because Storage rules require `request.auth != null` for create (`storage.rules:59-61`); (c) if Turnstile is configured, guests need an `x-guest-session` (`guestProtection.cjs:85-93`). `useAuthRequiredSubmit.ts:264` still contains a `navigate('/auth/signup')` path (legacy "sign up to submit").
- **Why**: so every submission has a real uid/email for the customer dashboard and the Firestore `isOwner()` read rule (`firestore.rules:66-68`), which keys on `submittedBy == token.email`.

## Things I checked and found fine
- Session ids: 256-bit random, only SHA-256 stored, 2h TTL, regex-validated (`apps/backend/src/lib/sessions.cjs:9-42`).
- Remediation/identity link tokens: `crypto.randomBytes(32)` (`identity.cjs:1711`, `remediation.cjs:128,624`), 7-day expiry checked on GET/POST/upload (`identity.cjs:2108-2110,2394-2396,2771-2773`), single-use via `status === 'verified'`; enumeration infeasible (but see A-27 for logging).
- CORS: explicit allow-list with `credentials:true`; a disallowed Origin makes the `cors` middleware error out before routes (`src/config/cors.cjs:40-81`), which together with the JSON-only content-type policy (`server-utils/contentTypePolicy.cjs:28-40`) blocks practical CSRF on the CSRF-exempt routes. (Relies on CORS erroring — fragile.)
- `/api/forms/:collection/:id/documents/:field`: ownership check for non-staff and root-folder whitelist against planted `gs://` paths (`forms.cjs:1319-1344`); streams with `attachment` + `nosniff`.
- Customer-facing confirmation/notification emails escape user input (`forms.cjs:1039-1145`).
- Submission writes: server overrides `ticketId/status/submittedBy/userUid` after spreading `formData` (`forms.cjs:724-736`); idempotency via transaction (`:748-766`).
- `/api/register` always assigns `default` and records broker requests rather than granting (`auth.cjs:484-508`) — but see A-01 bypass.
- `userroles` self-update forbids `role`, `claimAccessAll`, `assignedClaimCollections`, `disabled` (`firestore.rules:132-134`); self-create limited to `default/user` (`:114-116`).
- Multer limits 10 MB/5 files with MIME allow-list (`server.js:883-909`) and a client policy that mirrors it (`src/config/filePolicy.ts`). (MIME is client-declared; no magic-byte check — Low.)
- No `dangerouslySetInnerHTML` in app code; `chart.tsx:77` explicitly avoids it.
- User management endpoints are all `requireAuth, requireSuperAdmin` (`users.cjs:77-946`), self-deletion blocked (`:337`).
- PDF generation is entirely client-side (jsPDF) from data the viewer is already allowed to read; `/api/pdf/download` only logs (`forms.cjs:1786-1831`). No server-side HTML→PDF injection surface.
- Two critical vitest files pass (`adminSidebarRoleScoping`, `securityRulesRegression`); frontend `vite build` succeeds.

## UNSURE
- Whether `signInWithCustomToken` from `/api/login` (`auth.cjs:129-132`, returns `customToken`) bypasses a user's enrolled Firebase MFA; the endpoint is not used by the frontend but is live and rate-limited only by `authLimiter`.
- Whether Firebase "email enumeration protection" is enabled in the project; if not, `/api/login` (`auth.cjs:105-108`) also distinguishes `EMAIL_NOT_FOUND` vs `INVALID_PASSWORD`.
- Excel DOB handling for bulk NIN matching: `server-services/dataproClient.cjs:433-481` `parseDate` returns `null` for ISO timestamps and assumes DD/MM for slashes, and `:575-578` treats `null` as mismatch (fails closed), while `src/lib/identityMatch.cjs:96-101` fails open. Whether real uploads reach `parseDate` as `YYYY-MM-DD` depends on `src/utils/fileParser.ts` `formatDateValue`, which I did not trace fully.
- Whether `verification-audit-logs`/`audit-logs` writers set `createdAt` consistently (affects analytics range queries).
- Whether production sets `trust proxy` correctly for `req.ip` (guest limiters rely on it); audit IPs use raw `X-Forwarded-For` regardless (A-13).

## Severity count
Critical 1 (A-01) · High 7 (A-02, A-07, A-08, A-10, A-14, A-17, A-23) · Medium 23 · Low 2 (A-28, A-29) · Total 33.

## Executive summary
1. Critical: any self-registered user can become a `broker` by writing `users/{uid}.role='broker'` (allowed by `firestore.rules:80-82`) and calling `/api/exchange-token`, which copies it into `userroles` (`auth.cjs:257-280`) — bypassing broker approval (A-01).
2. Broker is a high-value role: Storage lets every broker read and overwrite every company's CAC files (A-23), and a generic decrypt endpoint shares the NIN/BVN key (A-22).
3. MFA is disabled for every role including super admin; email verification is never enforced; there is no lockout; `change-password` skips the current-password check (A-02, A-03, A-04, A-19).
4. Any signed-in account (sign-up is open) gets the full NIMC record (DOB, phone, birthplace) for any NIN at 60/h per account (A-07). KYC "verified" flags are set by the client and never re-checked on the server; the name/DOB matcher fails open (A-08, A-09).
5. The `claims` role can read all KYC/CDD/NFIU PII, and claim-assignment scoping applies only in the UI (A-10). The legacy `/api/update-claim-status` writes to any collection and accepts a forged approver (A-17).
6. Audit trails can be forged: client-writable audit collections, unauthenticated audit endpoints, actor IDs taken from the request body, and IPs from X-Forwarded-For (A-13, A-16).
7. Analytics really is not built from actual data. The provider/status filters are never sent, KPIs use only the end-date month, totals and breakdowns come from different collections, several values are hard-coded (₦100, 0 ms, 0% cost change, "admin@example.com"), results are silently truncated, and the admin dashboard leaves out Smart, Agricultural and NFIU forms (A-14, A-15, table of 22 bugs).
8. Registration wall: guests can submit any form type (an account is created automatically). Anyone whose email already has an account gets a 409 `ACCOUNT_EXISTS` and must sign in. Firestore blocks every direct client create.
9. Performance: the landing page loads a 1.23 MB (377 KB gz) entry chunk with MUI and Firestore. The app ships two UI kits, three chart libraries and two tour libraries. Dashboards and list APIs read entire collections (A-31, A-32, A-15).
10. Maintainability: there are about 24k lines across 26 near-duplicate claim pages and about 27k lines across 63 admin pages. Dead and backup files are committed, `strict` is off, there are 1,223 `any`, and `tsc` is red. The rules "tests" are string matches that assert the vulnerable rules (A-30, A-33).
