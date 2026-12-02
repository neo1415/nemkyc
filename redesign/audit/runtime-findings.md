# Runtime findings (signed-in capture against the Firebase Emulator Suite)

How this was produced: `redesign/tools/EMULATOR.md` (emulators with the repo's real
`firestore.rules` / `storage.rules`, backend `apps/backend/server.js` against the emulators, fake
seeded data, Playwright sign-in through `/signin` as 7 users). Evidence per page is in
`redesign/screens/auth/_capture-log.json` (signed in) and `redesign/screens/public/_capture-log.json`
(signed out, entries with `recapturedWithEmulator: true`). Every page rendered something (no blank
pages, nothing still loading after 30 s); median load 1.4 s, max 2.1 s on the dev server.

Severity: **S1** page unusable / data wrong for everyone, **S2** a role cannot do its job or sees
data it should not, **S3** misleading UI, **S4** noise.

## Crashes and pages that fail to load data

### F1 (S1) Every JS `Date` in a backend JSON response is sent as `{}`; Identity Remediation list crashes
- `apps/backend/server-utils/securityMiddleware.cjs:81-129` wraps `res.json` with `sanitizeObject`,
  which rebuilds every object via `Object.entries`. A `Date` has no own enumerable keys, so it
  becomes `{}` (Firestore `Timestamp`s survive as `{_seconds,_nanoseconds}`).
- Verified: `GET /api/remediation/batches` returns `"createdAt":{},"updatedAt":{}`.
- `/admin/remediation` (admin, super admin) then throws `TypeError: d.toLocaleDateString is not a function`
  in `formatDate` (`src/pages/admin/AdminRemediationBatches.tsx:252-259`, used by the `createdAt`
  column `valueFormatter`), and the whole page is replaced by the ErrorBoundary card
  ("Something went wrong"). Screenshot: `screens/auth/admin/admin__remediation--desktop.png`.
- Affects every route that returns `toDate()` values (remediation, identity lists, analytics, users...);
  dates silently render as "N/A" or `Invalid Date` elsewhere.
- For review purposes the page was also captured with a capture-only workaround
  (`--patch-empty-dates`: the browser sees `null` instead of `{}`):
  `admin__remediation--desktop--patched-dates.png`. Even then, the Created column shows N/A.

### F2 (S1) `/admin/claims/*` tables never load (all roles)
- `src/pages/admin/AdminClaimsTable.tsx:72` does `doc.data().createdAt?.toDate()`. The backend
  writes `createdAt: new Date().toLocaleDateString('en-GB')` (a string, `apps/backend/src/routes/forms.cjs:729`),
  so `.toDate` is not a function, the loop throws, and the page shows "No rows" plus the toast
  "Failed to fetch claims data". Seen on `/admin/claims/motor`, `/burglary`,
  `/fire-special-perils`, `/goods-in-transit` for super admin, admin, compliance, claims.
- Same component also queries non-existent collections (`fireSpecialPerilsClaims`,
  `goodsInTransitClaims`, `fidelityGuaranteeClaims`, lines ~42-56) and ignores the `formType` prop,
  so `/admin/claims/motor` and `/admin/claims/burglary` would show the same mixed list if it loaded.
  The per-type pages that do work are `/admin/motor-claims`, `/admin/*-claims` (AdminUnifiedTable).

### F3 (S2) Compliance and claims cannot see Corporate NFIU at all
- `src/pages/admin/AdminCorporateNFIUTable.tsx:50-52` also reads the legacy `formSubmissions`
  collection inside the same try block. `firestore.rules:745-748` (fallback) only lets admin /
  super admin read it, so for compliance and claims the whole fetch fails:
  `FirebaseError: evaluation error ... for 'list' @ L746`, "No rows" and a "Failed to fetch
  Corporate NFIU forms data" toast, although the `corporate-nfiu-form` read itself is allowed.
  Screenshot: `screens/auth/compliance/admin__nfiu__corporate--desktop.png`.

### F4 (S2) Compliance is routed into Identity Remediation but the API refuses it
- `src/App.tsx` allows `['admin','compliance','super admin']` on `/admin/remediation`,
  `/admin/remediation/audit-logs`, `/admin/remediation/:batchId`; every backend route uses
  `requireAdmin` = admin / super admin (`apps/backend/src/routes/remediation.cjs:29,86,...`).
  Compliance gets `403` on `/api/remediation/batches`, `/api/remediation/audit-logs`,
  `/api/remediation/batches/:id` and an empty page with an error toast. (Firestore rules, by contrast,
  do let compliance read `remediation-audit-logs`.) Decide which is intended and align both.

### F5 (S3) Admin dashboard calls endpoints the role may not use
- `/admin` for admin: `403 /api/health/usage` (super admin only, `apps/backend/src/routes/health.cjs:137`).
  For compliance and claims: `403` on `/api/health/status`, `/error-rate`, `/usage`, `/alerts`
  (all `requireAdmin`). `src/hooks/useAdminDashboard.ts:379-403` fires them for every staff role,
  producing console errors on every dashboard load. Gate the queries by role.

## Access control observations

### F6 (S2) Claims staff can open, export and delete KYC / CDD / NFIU (PII) by URL
- The KYC/CDD/NFIU table and viewer routes are only `ProtectedRoute` (any signed-in user) and the
  table components let any staff role through; Firestore rules allow claims to list these
  collections. Claims user saw full Individual KYC with Delete and Export CSV
  (`screens/auth/claims/admin__kyc__individual--desktop.png`), and the form viewers for KYC/CDD/NFIU
  records. The sidebar hides these links for claims, so it is reachable only by URL, but the data
  is not protected. Mirror case: compliance can open claim tables and claim viewers incl. "Move claim".
- Broker and customers are correctly bounced to `/unauthorized` from all admin tables and viewers.

### F7 (S4) Broker opening another user's list gets a raw error
- `/admin/identity/<admin-owned list>` as broker: `403` on `/api/identity/lists/:id` and
  `/entries`; page shows a generic "Failed to fetch data" instead of "not found / no access".

## Wrong data on screen

### F8 (S3) Customer viewer shows the wrong submission date (day and month swapped)
- `/submission/motor-claims/<id>` header chip "Submitted: Feb 12, 2026" for a claim submitted on
  2 Dec 2026 (System Information on the same page says Dec 2, 2026). `createdAt` is the en-GB
  string "02/12/2026" and `formatDate(formData.createdAt)` (`src/pages/dashboard/UserFormViewer.tsx:521-524`)
  parses it with `new Date()`, i.e. as US M/D/Y. Any day <= 12 is swapped; days > 12 give Invalid Date.
  Screenshot: `screens/auth/customer/submission__motor-claims__sample--desktop.png`.

### F9 (S3) Users table: "Date Created" / "Date Modified" are always N/A
- `/api/users` returns Firestore Timestamps serialised as `{_seconds,_nanoseconds}`;
  `formatDateTime` in `src/pages/admin/AdminUsersTable.tsx:106-116` only accepts objects with
  `.toDate()` or `Date` instances. Screenshot: `screens/auth/super-admin/admin__users--desktop.png`.

### F10 (S3) Events Log total is invented
- `apps/backend/src/routes/events.cjs:185-199` estimates `totalCount` as `page*limit+1`, so the grid
  says "1–25 of 26" while ~120 events exist. Users cannot see how many events match a filter.

### F11 (S3) Data grid column headers are invisible (white on white)
- `/admin/events-log` and `/admin/remediation/audit-logs`: the `sx` sets
  `& .MuiDataGrid-columnHeaders { backgroundColor: primary.main; color: white }`
  (`src/pages/admin/EventsLogPage.tsx:504-508`, `src/pages/admin/RemediationAuditLogs.tsx:493-497`);
  in MUI X v8 the header cells paint their own (white) background, so only white text remains.
  Screenshots: `screens/auth/super-admin/admin__events-log--desktop.png`,
  `screens/auth/admin/admin__remediation__audit-logs--desktop.png`.

### F12 (S4, latent) KYC/CDD/NFIU viewers crash on a Timestamp with 0 nanoseconds
- `value.seconds && value.nanoseconds` in `IndividualKYCViewer.tsx:37`, `IndividualCDDViewer.tsx:23`,
  `IndividualNFIUViewer.tsx:32`, `CorporateCDDViewer.tsx:106` treats `nanoseconds === 0` as "not a
  timestamp" and renders the object: "Objects are not valid as a React child (found: object with
  keys {seconds, nanoseconds})", ErrorBoundary replaces the page. First seed (whole-second
  timestamps) hit this on 3 viewers; real server timestamps rarely have 0 ns, so production impact is
  rare but random. The seed now uses non-zero milliseconds.

## Public / signed-out pages

### F13 (S1) Missing or rejected Firebase API key = blank white page, no error boundary
- Coordinator's public capture (dummy key, no emulator): every route from `/cdd/partners` onward
  rendered a blank white page with `Firebase: Error (auth/invalid-api-key)`.
- Reproduced here: Vite with `VITE_FIREBASE_API_KEY` unset, `/` and `/cdd/partners` both give
  `#root` with 0 children, body text length 0, pageerror `Firebase: Error (auth/invalid-api-key)`.
- Cause: `src/firebase/config.ts` calls `initializeApp` / `getAuth` at module scope, and that module
  is in the eager import graph of `src/App.tsx` (AuthContext). The throw happens while modules
  evaluate, before React mounts, so `ErrorBoundary` (rendered inside `App`) never exists, and
  `index.html` has no static fallback. Any config error = blank site with no message.
- With the emulator config, all 13 requested routes plus two valid `/verify/<token>` links render
  (re-captured into `redesign/screens/public/`, overwriting the blank shots):
  `/cdd/partners`, `/cdd/naicom-partners`, `/cdd/individual`, `/cdd/agents`, `/cdd/brokers`,
  `/demo/config`, `/demo/verify/nin`, `/demo/verify/cac`, `/verify/invalid-token-test`
  (400 from `/api/identity/verify/...`, page shows the invalid-link state),
  `/dashboard` and `/admin` (redirect to `/auth/signin`), `/unauthorized`, 404 page,
  `verify__valid-identity-token` (NIN flow), `verify__valid-remediation-token` (remediation flow).

### F14 (S3) Verification page defaults to CAC when the entry has no `verificationType`
- `/verify/<token>` for an individual list entry without `verificationType` showed "CAC Verification
  Required / Corporate client information" for a person. The real send-links endpoint sets the
  field, so this needs a missing-field edge case (e.g. migrated or manually-created entries); the
  page should derive the type from the list or show an error rather than assume CAC.
  (The seed now sets `verificationType`; the published screenshot shows the correct NIN flow.)

## Noise (S4)
- Every first `/dashboard` load logs `Decryption error: SyntaxError ... at decrypt (src/utils/secureStorage.ts:87)`
  from `secureStorageClearExpired`, in a fresh browser profile, so items written by the app itself
  are later unreadable by it.
- `MUI X: useResizeContainer - The parent DOM element of the Data Grid has an empty width` on
  `/admin/remediation` (mobile) and `/admin/events-log` (claims, desktop).
- `validateDOMNesting: <h2> cannot appear as a child of <h6>` on `/admin/remediation`.

## Not covered / limits
- MFA enrol/verify screens render as static pages (MFA is disabled in `AuthContext`); no SMS flow.
- File downloads were not clicked (placeholder PDFs exist in the Storage emulator).
- Extras not captured because no matching control was found: "empty search" on KYC/claims tables
  (no search box), "Edit" dialog on Users (no role-named Edit button).
- Seed artefact visible in KYC tables captured before the fix: Middle Name equals First Name.
