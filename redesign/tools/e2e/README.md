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
| `decision-email.cjs` | S-20: the approval/rejection email goes only to the address saved on the submission, only for a saved decision, and only for forms the staff member may see; the status PUT ignores a client-sent address; the four old email routes are gone. 13 checks. Each run counts against the email rate limit (restart the backend after a few runs). | `node --env-file=<backend.env> redesign/tools/e2e/decision-email.cjs` |
| `public-upload.cjs` | S-22: the anonymous upload accepts real PDFs and images, refuses a file whose bytes are not the type it claims, an unlisted type and a file over 10 MB with a plain message, and an unknown form folder. 7 checks. | `node --env-file=<backend.env> redesign/tools/e2e/public-upload.cjs` |
| `auth-rate-limit.cjs` | S-21: 55 failed token exchanges from one address, each naming a new email, are refused from the 51st. 2 checks. Trips the limiter for 15 minutes: restart the backend before running other suites. | `node --env-file=<backend.env> redesign/tools/e2e/auth-rate-limit.cjs` |
| `password-change.cjs` | S-16: a user cannot clear their own forced password change; a wrong current password is refused; a change ends the user's other sessions but not the one in use; an expired temporary password gets no session. 10 checks. | `node --env-file=<backend.env> redesign/tools/e2e/password-change.cjs` |
| `ticket-ids.cjs` | L-11: Motor, Smart Artisan, NEM Home, Livestock and Contractors claims each get their own `ABC-12345678` prefix (none falls back to `GEN`). 5 checks. | `node --env-file=<backend.env> redesign/tools/e2e/ticket-ids.cjs` |
| `user-requests.cjs` | L-12: broker sign-ups and claimed roles show in user management with the request; granting or declining it is recorded; ordinary users cannot read the list. 12 checks. | `node --env-file=<backend.env> redesign/tools/e2e/user-requests.cjs` |
| `submission-effects.cjs` | L-14: a signed form saves its signature date, a date the form sent is kept, an unsigned form gets none, and the status is `pending` whatever the browser sent. 5 checks. | `node --env-file=<backend.env> redesign/tools/e2e/submission-effects.cjs` |
| `verify-link-type.cjs` | U-08 F14: a verification link with no `verificationType` asks for a NIN on an individual list and a CAC number on a corporate one; a stored type still wins; an entry nothing describes is refused. 4 checks. | `node --env-file=<backend.env> redesign/tools/e2e/verify-link-type.cjs` |
| `identity-entries-paging.cjs` | P-02: a 120-entry list pages and counts correctly, newest first, with the status filter and free-text search (any column and email), and identity numbers stay masked. 7 checks. | `node --env-file=<backend.env> redesign/tools/e2e/identity-entries-paging.cjs` |
| `rules-matrix.cjs` | P-06: every collection in `firestore.rules` and every folder in `storage.rules`, tried as ten actors (signed out, two customers, broker, two claims officers, compliance, admin, super admin, disabled admin), compared cell by cell with the reviewed `rules-matrix.baseline.json`. New `match` blocks are picked up on their own. `--write` rewrites the baseline: read the diff first, each changed cell is a change in who may do what. 1,070 checks, about 2 minutes. | `node --env-file=<backend.env> redesign/tools/e2e/rules-matrix.cjs` |
| `shared-state.cjs` | P-08: starts two backends of its own (ports 3004 and 3005, shared counters on): a request limit counts across both and survives a restart, the guest per-number cap counts across both, a bulk job started on one is watched, paused and resumed from the other, and a job whose server is killed reads as interrupted and finishes elsewhere without checking an entry twice. Clears `rate-limit-counters` first. 15 checks. | `node --env-file=<backend.env> redesign/tools/e2e/shared-state.cjs` |
| `identity-trust.cjs` | Audit S-08 (a browser "verified" flag is ignored; the server decides; unreadable data is not a pass) and S-10 (no plain-text NIN/BVN at rest, masked staff list, trimmed and expiring registry cache, the clean-up script in dry-run and `--apply`). Needs `MOCK_IDENTITY_PROVIDERS=true`. 30 checks. | `node --env-file=<backend.env> redesign/tools/e2e/identity-trust.cjs` |
| `registration-wall.cjs` | Audit L-01: a guest can submit twice with one email and no account is made; an account with that email that never proved it gets nothing; the emailed link creates the account and attaches the forms; no reply says whether an email has an account. 33 checks. Reads its ports from the env file. | `node --env-file=<backend.env> redesign/tools/e2e/registration-wall.cjs` |
| `support-tickets.cjs` | Support tickets: a guest and a signed-in customer report a problem; every super admin and nobody else is emailed (the attempt is recorded on the ticket, and the script checks every recipient was suppressed, so no mail leaves); a customer cannot read anyone else's ticket through the API or straight from Firestore; staff reply and resolve; a customer's answer reopens the ticket; the sixth report in an hour from one address is refused. 39 checks. Refuses to run without `EMAIL_SUPPRESS_PATTERN`. Needs no seed. | `node --env-file=<backend.env> redesign/tools/e2e/support-tickets.cjs` |
| `smart-claims-engine.cjs` | P-04 pilot: types the same answers into the old page and the form-engine page of each of the five Smart claim forms in a real browser (signed out, and signed in for one), submits both, and compares the two stored Firestore documents field by field (per-submission values such as the ticket number and timestamps by shape). Also checks the success window. 30 checks. Needs the backend and two Vite servers: `LEGACY_URL` (default `http://localhost:5183`, started without `VITE_FORM_ENGINE_FORMS`) and `ENGINE_URL` (default `http://localhost:5184`, started with all five form ids in it). Creates its own account and deletes it and the claims at the end. Sends 10 guest claims a run (limit 20 an hour: restart the backend before a third run). Needs no seed. | `node --env-file=<backend.env> redesign/tools/e2e/smart-claims-engine.cjs` |
| `live-path.cjs` | **The go-live proof.** The real backend with `MOCK_IDENTITY_PROVIDERS` unset and `VERIFICATION_MODE=datapro`, against local fakes in Datapro's, VerifyData's and Document AI's real wire format (`../fake-providers`). Customer NIN and CAC links with every failure mode, CAC document upload (encrypted at rest), guest and signed-in autofill and the cache, broker bulk verify, Document AI OCR over gRPC, the health monitor, and a second backend with wrong keys ("Provider rejected credentials", no crash). Checks stored results, encryption, one usage/cost row per provider call, the audit log and every customer message, then the customer pages in a browser. 77 checks, about 2 minutes. Starts its own fakes (4610-4614), backends (3015 and 3016) and, if it is not up, Vite on 5187; needs the emulators, no seed. | `node --env-file=<backend.env> redesign/tools/e2e/live-path.cjs` |
| `form-cms-api.mjs` | (Needs the Form CMS seed: `apps/backend/scripts/seed-form-cms.cjs`.) Form CMS API: roles, drafts, approval, publish, restore. | `node redesign/tools/e2e/form-cms-api.mjs` |
| `form-cms-conflict.mjs` | Form CMS: two editors saving the same draft get a 409, not a silent overwrite. | `node redesign/tools/e2e/form-cms-conflict.mjs` |
| `form-cms-browser.mjs` | Form CMS editor in a real browser, with screenshots. | `node redesign/tools/e2e/form-cms-browser.mjs <out-dir>` |
| `landing-screens.cjs` | Landing page screenshots, desktop and phone. | `node redesign/tools/e2e/landing-screens.cjs <out-dir>` |
| `dashboard-screens.cjs` | Customer dashboard screenshots (customer with claims, empty customer, broker). | `node redesign/tools/e2e/dashboard-screens.cjs <out-dir>` |
| `support-screens.cjs` | Every support-ticket screen and state, desktop and phone (form, mistakes, too many reports, not sent, confirmation, dashboard section, customer conversation, staff list empty / full / filtered, staff ticket open / replied / resolved / missing). Needs the seed. Deletes the emulator's support tickets first. Fails on a page error or sideways scroll. | `node --env-file=<backend.env> redesign/tools/e2e/support-screens.cjs redesign/screens/new/support` |

`live-path`, `critical-fixes`, `smart-claims-engine`, `identity-link`, `identity-trust`, `registration-wall`, `remediation-counts`, `identity-rules`, `decision-email`, `public-upload`, `support-tickets`, `email-delivery` and `ownership` print PASS/FAIL lines and exit non-zero on any failure;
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

`email-delivery.cjs` starts its own backend on `PORT_UNDER_TEST` (default 3008) whose SMTP host is
a sink inside the script, so the emails are really sent and parsed without leaving the machine. It
needs `openssl` for the sink's throwaway certificate.

`MOCK_IDENTITY_PROVIDERS=true` (used by `identity-trust.cjs` and quick demos) replaces the NIN/CAC
client functions with a canned answer, so it never runs the code that talks to Datapro or
VerifyData. `live-path.cjs` does: it is the check to run before going live. Its fakes answer by the
last two digits of the number (see `../fake-providers/README.md`).
