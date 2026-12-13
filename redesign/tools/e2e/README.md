# End-to-end checks and screenshot scripts

These scripts run only against the local emulators (`demo-nemforms`, see `../EMULATOR.md`). The
emulators, the backend (port 3002) and Vite (port 5173) must be running, and the emulator must be
seeded. The passwords inside the scripts work only in the emulator.

If `require('playwright')` fails, put `NODE_PATH=$(npm root -g)` in front of the command.
`<backend.env>` is the fake env file made by `../make-emulator-env.sh`.

| Script | What it checks | Run from repo root |
| --- | --- | --- |
| `critical-fixes.cjs` | Audit S-01 (no self-made brokers) and S-03 (brokers limited to their own CAC files, decrypt by path only). 16 checks. | `node --env-file=<backend.env> redesign/tools/e2e/critical-fixes.cjs` |
| `security-high.cjs` | Audit S-05 (disable/role change/sessions), S-06 (claims and compliance scope, admin-only delete), S-07, S-11, S-12, S-19, plus the customer and staff paths that must keep working. 56 checks. Reads emulator hosts and the backend `PORT` from the env file, so it runs on any ports; needs no seed. | `node --env-file=<backend.env> redesign/tools/e2e/security-high.cjs` |
| `nin-lookup-roles.cjs` | Audit S-02: ordinary accounts get a match verdict only, trusted roles get records without phone/birthplace/photo. | `node --env-file=<backend.env> redesign/tools/e2e/nin-lookup-roles.cjs` |
| `identity-link.cjs` | Customer identity link: no personal details in the public response (S-18), a failed try doesn't lock the customer out (L-05), the typed number must equal a pre-loaded one (S-09), outages don't use up a try. 18 checks. | `node --env-file=<backend.env> redesign/tools/e2e/identity-link.cjs` |
| `remediation-counts.cjs` | Remediation batches: approving or rejecting a record moves it between the batch counters; resend gives fresh tries and a working link; the public link shows first name and policy ending only (S-18); a deleted batch is hidden and its links stop working. 14 checks. | `node --env-file=<backend.env> redesign/tools/e2e/remediation-counts.cjs` |
| `identity-rules.cjs` | S-17: identity lists/entries and remediation batches/records can no longer be written from the browser (by brokers or staff); allowed reads still work. 16 checks. | `node --env-file=<backend.env> redesign/tools/e2e/identity-rules.cjs` |
| `decision-email.cjs` | S-20: the approval/rejection email goes only to the address saved on the submission, only for a saved decision, and only for forms the staff member may see; the status PUT ignores a client-sent address and refuses claims (they move only through the claim steps); the four old email routes are gone. Rejection reasons: a KYC/CDD/NFIU rejection (`POST /api/forms/:collection/:id/decision`) and a claim decline need a 10 to 1,000 character reason, stored with who decided and when from the session; the browser cannot write the status, decision or claim block; the rejection email waits for the saved reason. 30 checks. Each run counts against the email rate limit (restart the backend after a few runs). | `node --env-file=<backend.env> redesign/tools/e2e/decision-email.cjs` |
| `request-info.cjs` | "Request more information": compliance asks a KYC customer to correct their date of birth and upload files; the captured email's link opens the response page without signing in, shows only the asked-for questions (current answers filled in) and nothing else from the record; fake PDFs, wrong questions and broken answers are refused; the answer saves the record, keeps the old value in the request history, emails the staff member (questions only, no answers) and is logged. Used, expired, replaced (reminder), cancelled and made-up links are refused; claims staff ask on a claim (claim history and "waiting on" follow) and the customer answers from their account; wrong roles are refused. Needs the seed and a backend from `sweep-backend.cjs`. Deletes what it creates. 64 checks. | `PORT=<sweep port> MAIL_DIR=<sweep mail dir> node --env-file=<backend.env> redesign/tools/e2e/request-info.cjs` |
| `claim-status.cjs` | Claim status: a double click moves a claim once and emails once; a change against a claim that moved since it was opened is refused; a decline needs a reason, is saved with who declined and emailed once with the reason; the customer reads the status and history but cannot change them; the approve/reject PUT refuses claims; hand-written, form-engine and Form CMS claims move by the same route; wrong roles and units are refused; the change and its email are logged. Needs the seed and a backend from `sweep-backend.cjs`. Deletes what it creates. 24 checks. | `PORT=<sweep port> MAIL_DIR=<sweep mail dir> node --env-file=<backend.env> redesign/tools/e2e/claim-status.cjs` |
| `public-upload.cjs` | S-22: the anonymous upload accepts real PDFs and images, refuses a file whose bytes are not the type it claims, an unlisted type and a file over 10 MB with a plain message, and an unknown form folder. 7 checks. | `node --env-file=<backend.env> redesign/tools/e2e/public-upload.cjs` |
| `auth-rate-limit.cjs` | S-21: 55 failed token exchanges from one address, each naming a new email, are refused from the 51st. 2 checks. Trips the limiter for 15 minutes: restart the backend before running other suites. | `node --env-file=<backend.env> redesign/tools/e2e/auth-rate-limit.cjs` |
| `password-change.cjs` | S-16: a user cannot clear their own forced password change; a wrong current password is refused; a change ends the user's other sessions but not the one in use; an expired temporary password gets no session. 10 checks. | `node --env-file=<backend.env> redesign/tools/e2e/password-change.cjs` |
| `ticket-ids.cjs` | L-11: Motor, Smart Artisan, NEM Home, Livestock and Contractors claims each get their own `ABC-12345678` prefix (none falls back to `GEN`). 5 checks. | `node --env-file=<backend.env> redesign/tools/e2e/ticket-ids.cjs` |
| `user-requests.cjs` | L-12: broker sign-ups and claimed roles show in user management with the request; granting or declining it is recorded; ordinary users cannot read the list. 12 checks. | `node --env-file=<backend.env> redesign/tools/e2e/user-requests.cjs` |
| `submission-effects.cjs` | L-14: a signed form saves its signature date, a date the form sent is kept, an unsigned form gets none, and the status is `pending` whatever the browser sent. 5 checks. | `node --env-file=<backend.env> redesign/tools/e2e/submission-effects.cjs` |
| `verify-link-type.cjs` | U-08 F14: a verification link with no `verificationType` asks for a NIN on an individual list and a CAC number on a corporate one; a stored type still wins; an entry nothing describes is refused. 4 checks. | `node --env-file=<backend.env> redesign/tools/e2e/verify-link-type.cjs` |
| `identity-entries-paging.cjs` | P-02: a 120-entry list pages and counts correctly, newest first, with the status filter and free-text search (any column and email), and identity numbers stay masked. 7 checks. | `node --env-file=<backend.env> redesign/tools/e2e/identity-entries-paging.cjs` |
| `staff-email-2fa.cjs` | Staff sign-in code by email in a real browser: the code screen after a staff password, the email (subject, shared layout, plain text, only a hash stored), 403 `SECOND_STEP_REQUIRED` meanwhile, a wrong code, the right code, "Remember this device" skipping the code at the next sign-in, the Settings switch off/on (audit and events log), the phone layout, a customer unaffected, and `STAFF_EMAIL_2FA=off`. Starts its own backend on `PORT_UNDER_TEST` (default 3030) with an SMTP sink; needs Vite at `VITE_URL` (default `http://localhost:5190`) pointed at it. Screenshots go to `<shots-dir>`. 31 checks. | `NODE_PATH=$(npm root -g) node --env-file=<backend.env> redesign/tools/e2e/staff-email-2fa.cjs <shots-dir>` |
| `new-features.cjs` | Four features in a real browser and against the API: rejection reasons (staff dialog, history, customer view; 7 checks), staff settings (profile, email choices honoured by the new-claim sender, super admin system card, phone layout; 17), claim photos and videos (upload type and size checks, server-built list, owner/unit-only downloads and additions, 20-file cap, rules, hand-written page with progress and removal, staff previews and video playback, adding more from the claim page; 28) and drafts saved to the account (server only and encrypted, owner-only API, resume on another browser, newer copy wins either way, engine page photo, deleted on submit and on Discard, phone layout; 26). Screenshots go to `<shots-dir>`. Needs the seed, the backend and Vite from the env file, and VITE_FORM_ENGINE_FORMS listing the Smart claims. | `NODE_PATH=$(npm root -g) node --env-file=<backend.env> redesign/tools/e2e/new-features.cjs <shots-dir> [decisions settings evidence drafts]` |
| `drafts-retention.cjs` | Encrypted cloud drafts and the retention clean-up: a typed NIN is stored only as ciphertext (Firestore read directly), a second browser resumes it, submit deletes the draft and marks its photo attached, the job deletes an expired draft and an unattached upload older than 7 days while keeping attached files and files from before the upload registry. 25 checks. | `NODE_PATH=$(npm root -g) node --env-file=<backend.env> redesign/tools/e2e/drafts-retention.cjs <shots-dir>` |
| `rules-matrix.cjs` | P-06: every collection in `firestore.rules` and every folder in `storage.rules`, tried as ten actors (signed out, two customers, broker, two claims officers, compliance, admin, super admin, disabled admin), compared cell by cell with the reviewed `rules-matrix.baseline.json`. New `match` blocks are picked up on their own. `--write` rewrites the baseline: read the diff first, each changed cell is a change in who may do what. 1,160 checks, about 2 minutes. (The generic probes are refused on `staff-settings`; `form-drafts`, `upload-registry` and `retention-locks` are server only, and the drafts API is tried in `new-features.cjs` and `drafts-retention.cjs`.) | `node --env-file=<backend.env> redesign/tools/e2e/rules-matrix.cjs` |
| `shared-state.cjs` | P-08: starts two backends of its own (ports 3004 and 3005, shared counters on): a request limit counts across both and survives a restart, the guest per-number cap counts across both, a bulk job started on one is watched, paused and resumed from the other, and a job whose server is killed reads as interrupted and finishes elsewhere without checking an entry twice. Clears `rate-limit-counters` first. 15 checks. | `node --env-file=<backend.env> redesign/tools/e2e/shared-state.cjs` |
| `identity-trust.cjs` | Audit S-08 (a browser "verified" flag is ignored; the server decides; unreadable data is not a pass) and S-10 (no plain-text NIN/BVN at rest, masked staff list, trimmed and expiring registry cache, the clean-up script in dry-run and `--apply`). Needs `MOCK_IDENTITY_PROVIDERS=true`. 30 checks. | `node --env-file=<backend.env> redesign/tools/e2e/identity-trust.cjs` |
| `registration-wall.cjs` | Audit L-01: a guest can submit twice with one email and no account is made; an account with that email that never proved it gets nothing; the emailed link creates the account and attaches the forms; no reply says whether an email has an account. 33 checks. Reads its ports from the env file. | `node --env-file=<backend.env> redesign/tools/e2e/registration-wall.cjs` |
| `support-tickets.cjs` | Support desk: a guest and a signed-in customer report a problem (category required); a guest attaches a screenshot and a PDF, checked by their bytes (disguised files, more than 5 files and files over 10 MB refused), stored under `support-attachments/` where only staff can read them and opened through signed links; every super admin and nobody else is emailed (suppressed); a second backend on PORT+1 sends to a local SMTP sink, and the super admin email must carry the whole message, who sent it, the page and a file link that works without signing in; a customer cannot read anyone else's ticket; staff reply (with files), assign, mark waiting and resolve; every step is on the ticket history and in `eventLogs`; when Vite answers at FRONTEND_URL, a browser checks the category filter, a board drag and status menu, and the history on the ticket page. 81 checks. Refuses to run without `EMAIL_SUPPRESS_PATTERN`. Needs the seed only for the browser part. Deletes what it made. | `NODE_PATH=$(npm root -g) node --env-file=<backend.env> redesign/tools/e2e/support-tickets.cjs` |
| `smart-claims-engine.cjs` | P-04 pilot: types the same answers into the old page and the form-engine page of each of the five Smart claim forms in a real browser (signed out, and signed in for one), submits both, and compares the two stored Firestore documents field by field (per-submission values such as the ticket number and timestamps by shape). Also checks the success window. 30 checks. Needs the backend and two Vite servers: `LEGACY_URL` (default `http://localhost:5183`, started without `VITE_FORM_ENGINE_FORMS`) and `ENGINE_URL` (default `http://localhost:5184`, started with all five form ids in it). Creates its own account and deletes it and the claims at the end. Sends 10 guest claims a run (limit 20 an hour: restart the backend before a third run). Needs no seed. | `node --env-file=<backend.env> redesign/tools/e2e/smart-claims-engine.cjs` |
| `live-path.cjs` | **The go-live proof.** The real backend with `MOCK_IDENTITY_PROVIDERS` unset and `VERIFICATION_MODE=datapro`, against local fakes in Datapro's, VerifyData's and Document AI's real wire format (`../fake-providers`). Customer NIN and CAC links with every failure mode, CAC document upload (encrypted at rest), guest and signed-in autofill and the cache, broker bulk verify, Document AI OCR over gRPC, the health monitor, and a second backend with wrong keys ("Provider rejected credentials", no crash). Checks stored results, encryption, one usage/cost row per provider call, the audit log and every customer message, then the customer pages in a browser. 77 checks, about 2 minutes. Starts its own fakes (4610-4614), backends (3015 and 3016) and, if it is not up, Vite on 5187; needs the emulators, no seed. | `node --env-file=<backend.env> redesign/tools/e2e/live-path.cjs` |
| `form-cms-api.mjs` | (Needs the Form CMS seed: `apps/backend/scripts/seed-form-cms.cjs`.) Form CMS API: roles, drafts, approval, publish, restore. | `node redesign/tools/e2e/form-cms-api.mjs` |
| `form-cms-conflict.mjs` | Form CMS: two editors saving the same draft get a 409, not a silent overwrite. | `node redesign/tools/e2e/form-cms-conflict.mjs` |
| `form-cms-browser.mjs` | Form CMS editor in a real browser, with screenshots. | `node redesign/tools/e2e/form-cms-browser.mjs <out-dir>` |
| `landing-screens.cjs` | Landing page screenshots, desktop and phone. | `node redesign/tools/e2e/landing-screens.cjs <out-dir>` |
| `dashboard-screens.cjs` | Customer dashboard screenshots (customer with claims, empty customer, broker). | `node redesign/tools/e2e/dashboard-screens.cjs <out-dir>` |
| `staff-invites.cjs` | Staff invites, registration and idle sign-out in a real browser: a super admin adds a compliance officer, the captured invite email carries a temporary password, the first sign-in forces a new password (the backend refuses everything else meanwhile) and lands in the staff panel with the compliance sidebar; the plain password is in no document or log; an expired temporary password is refused and "Send new password" works; deactivated staff cannot sign in; an admin cannot add an admin or super admin; customer sign-up, email verification and sign-in; broker sign-up as a request; the guest create-account link (`accountSetup=1`); forgot password; and a 2½-hour form fill with long pauses on a simulated clock (no sign-out, a warning before the limit, back to the same form and step after the idle sign-out). 60 checks with the emailed sign-in code on (the default; it reads each code from the mail folder and checks the code comes before the forced password change and is not asked again right after it), 57 with `STAFF_EMAIL_2FA=off` (set `EXPECT_EMAIL_CODE=off`). Needs the seed, a backend started with `sweep-backend.cjs` (its `MAIL_DIR`) and Vite pointed at it. Resets the seeded admins' hourly account-creation counters and sign-in code send windows, and deletes the accounts it made. Screenshots (1280 and 390 wide) go to `<shots-dir>`. See `../../SESSIONS-AND-STAFF-INVITES.md`. | `NODE_PATH=$(npm root -g) MAIL_DIR=<mail-dir> node --env-file=<backend.env> redesign/tools/e2e/staff-invites.cjs [<shots-dir>] [suite ...]` |
| `support-screens.cjs` | The support desk at 1280 and 390 wide (device scale 1): the Support button and dialog on the customer dashboard, a form page and the landing page; staff list, filtered list, board (and the board scrolled on a phone), ticket page with history, staff Help dialog; optionally the super admin email captured by `support-tickets.cjs`. Needs the seed. Deletes the emulator's support tickets first. Fails on a page error or sideways scroll. | `NODE_PATH=$(npm root -g) node --env-file=<backend.env> redesign/tools/e2e/support-screens.cjs <out-dir> [support-staff-email-*.html]` |

`live-path`, `critical-fixes`, `smart-claims-engine`, `identity-link`, `identity-trust`, `registration-wall`, `remediation-counts`, `identity-rules`, `decision-email`, `request-info`, `claim-status`, `new-features`, `public-upload`, `support-tickets`, `email-delivery`, `staff-email-2fa` and `ownership` print PASS/FAIL lines and exit non-zero on any failure;
`nin-lookup-roles` prints one line per role, and the Form CMS scripts print each request's status
next to what was expected, so read their output. The PASS/FAIL scripts create their own users with a
timestamp in the email, so they can run more than once on the same seeded emulator.

Support tickets are rate limited in the backend's memory: 20 reports an hour from one connection
(`SUPPORT_TICKETS_PER_IP_PER_HOUR`; `make-emulator-env.sh` sets 1000, add that line to an older
`backend.env`) and 5 an hour from one email address (`SUPPORT_TICKETS_PER_EMAIL_PER_HOUR`).
`support-screens.cjs` sends 2 reports per run as the seeded customer, so after two runs in an hour
restart the backend.

To run a second copy of the stack on other ports, change `PORT`, `FRONTEND_URL`,
`FIRESTORE_EMULATOR_HOST`, `FIREBASE_AUTH_EMULATOR_HOST` and `FIREBASE_STORAGE_EMULATOR_HOST` in
your copy of `backend.env`: those scripts read them from there.

The env file from `../make-emulator-env.sh` sets `STAFF_EMAIL_2FA=off`: the seed and these scripts
sign in as staff with a bare ID token. Add that line to an older `backend.env`. Only
`staff-email-2fa.cjs` turns the emailed staff code on, in its own backend.

`email-delivery.cjs` starts its own backend on `PORT_UNDER_TEST` (default 3008) whose SMTP host is
a sink inside the script, so the emails are really sent and parsed without leaving the machine. It
needs `openssl` for the sink's throwaway certificate.

## full-sweep.cjs: every form, the staff screens, PDFs, emails

One data-driven script. It opens each of the 36 customer forms (21 hand-coded claims, 5 Smart claims,
7 CDD, 2 KYC, 2 NFIU), fills every visible control with Nigerian dummy data, walks the yes/no
branches (`--branches=yes,no`: "yes" answers every yes/no with Yes and picks the first option of
every list, "no" does the opposite), attaches a tiny PDF or JPG to every upload, submits, checks the
success window shows a reference, then reads the stored record from the Firestore emulator and
reports any typed answer it cannot find. Guests run on every form; customers and brokers on a
sample (every third form). First-step and success screenshots go to `<out>/forms/` at 1280px and
390px (the "yes" run uses one width, the "no" run the other).

It needs its own backend, so the guest-submit limits and the mail never touch the shared one:

```
# 1. a backend on 3011 whose mail goes to a local SMTP sink, written to MAIL_DIR as .eml files
NODE_PATH=$(npm root -g) PORT_UNDER_TEST=3011 MAIL_DIR=/tmp/sweep/mail \
  node --env-file=<backend.env> redesign/tools/e2e/sweep-backend.cjs
# 2. Vite on 5181 pointed at it (emulator env, VITE_API_BASE_URL=http://localhost:3011)
# 3. the sweep
NODE_PATH=$(npm root -g) SWEEP_OUT=/tmp/sweep SWEEP_MAIL=/tmp/sweep/mail \
  SEED_OUTPUT=redesign/tools/.seed-output.json \
  node --env-file=<backend.env> redesign/tools/e2e/full-sweep.cjs \
  --phase=forms,staff,users,dashboard,identity,emails --as=guest,customer,broker
```

Phases: `forms` (the above; `--forms=motor-claim,...` to pick some, `--resume` to redo only what
has not passed), `staff` (who can open which admin screens, every record's PDF downloaded and page 1
rendered with `pdftoppm`, then compliance and claims decisions on QA records), `users` (super admin
creates a user and changes the role; plain admin is refused; analytics), `dashboard` (the customer
dashboard lists the customer's submissions), `identity` (light: the verification link and autofill
screens work with `MOCK_IDENTITY_PROVIDERS=true`), `emails` (turns every captured message into
`.eml`, `.html` and `.png` under `<out>/emails/`).

Every browser context sends its own `X-Forwarded-For`, so the per-IP limits see each run as a
different visitor. All mail goes to `qa.tester502@gmail.com`-style addresses and only reaches the
local sink. The identity forms use the mock provider's fixed record (first name Test, last name
Customer, born 01/01/1990, company "Test Company Ltd") so the "details do not match" window does not
appear. Output files: `forms-results.json`, `staff-results.json`, `users-results.json`,
`dashboard-results.json`, `identity-results.json`, plus the screenshot, PDF and email folders.

`MOCK_IDENTITY_PROVIDERS=true` (used by `identity-trust.cjs` and quick demos) replaces the NIN/CAC
client functions with a canned answer, so it never runs the code that talks to Datapro or
VerifyData. `live-path.cjs` does: it is the check to run before going live. Its fakes answer by the
last two digits of the number (see `../fake-providers/README.md`).
