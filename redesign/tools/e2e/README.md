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
| `identity-trust.cjs` | Audit S-08 (a browser "verified" flag is ignored; the server decides; unreadable data is not a pass) and S-10 (no plain-text NIN/BVN at rest, masked staff list, trimmed and expiring registry cache, the clean-up script in dry-run and `--apply`). Needs `MOCK_IDENTITY_PROVIDERS=true`. 30 checks. | `node --env-file=<backend.env> redesign/tools/e2e/identity-trust.cjs` |
| `registration-wall.cjs` | Audit L-01: a guest can submit twice with one email and no account is made; an account with that email that never proved it gets nothing; the emailed link creates the account and attaches the forms; no reply says whether an email has an account. 33 checks. Reads its ports from the env file. | `node --env-file=<backend.env> redesign/tools/e2e/registration-wall.cjs` |
| `support-tickets.cjs` | Support tickets: a guest and a signed-in customer report a problem; every super admin and nobody else is emailed (the attempt is recorded on the ticket, and the script checks every recipient was suppressed, so no mail leaves); a customer cannot read anyone else's ticket through the API or straight from Firestore; staff reply and resolve; a customer's answer reopens the ticket; the sixth report in an hour from one address is refused. 39 checks. Refuses to run without `EMAIL_SUPPRESS_PATTERN`. Needs no seed. | `node --env-file=<backend.env> redesign/tools/e2e/support-tickets.cjs` |
| `form-cms-api.mjs` | (Needs the Form CMS seed: `apps/backend/scripts/seed-form-cms.cjs`.) Form CMS API: roles, drafts, approval, publish, restore. | `node redesign/tools/e2e/form-cms-api.mjs` |
| `form-cms-conflict.mjs` | Form CMS: two editors saving the same draft get a 409, not a silent overwrite. | `node redesign/tools/e2e/form-cms-conflict.mjs` |
| `form-cms-browser.mjs` | Form CMS editor in a real browser, with screenshots. | `node redesign/tools/e2e/form-cms-browser.mjs <out-dir>` |
| `landing-screens.cjs` | Landing page screenshots, desktop and phone. | `node redesign/tools/e2e/landing-screens.cjs <out-dir>` |
| `dashboard-screens.cjs` | Customer dashboard screenshots (customer with claims, empty customer, broker). | `node redesign/tools/e2e/dashboard-screens.cjs <out-dir>` |
| `support-screens.cjs` | Every support-ticket screen and state, desktop and phone (form, mistakes, too many reports, not sent, confirmation, dashboard section, customer conversation, staff list empty / full / filtered, staff ticket open / replied / resolved / missing). Needs the seed. Deletes the emulator's support tickets first. Fails on a page error or sideways scroll. | `node --env-file=<backend.env> redesign/tools/e2e/support-screens.cjs redesign/screens/new/support` |

`critical-fixes`, `identity-link`, `identity-trust`, `registration-wall`, `remediation-counts` and `support-tickets` print PASS/FAIL lines and exit non-zero on any failure;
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
