# End-to-end checks and screenshot scripts

These scripts run only against the local emulators (`demo-nemforms`, see `../EMULATOR.md`). The
emulators, the backend (port 3002) and Vite (port 5173) must be running, and the emulator must be
seeded. The passwords inside the scripts work only in the emulator.

If `require('playwright')` fails, put `NODE_PATH=$(npm root -g)` in front of the command.
`<backend.env>` is the fake env file made by `../make-emulator-env.sh`.

| Script | What it checks | Run from repo root |
| --- | --- | --- |
| `critical-fixes.cjs` | Audit S-01 (no self-made brokers) and S-03 (brokers limited to their own CAC files, decrypt by path only). 16 checks. | `node --env-file=<backend.env> redesign/tools/e2e/critical-fixes.cjs` |
| `nin-lookup-roles.cjs` | Audit S-02: ordinary accounts get a match verdict only, trusted roles get records without phone/birthplace/photo. | `node --env-file=<backend.env> redesign/tools/e2e/nin-lookup-roles.cjs` |
| `identity-link.cjs` | Customer identity link: no personal details in the public response (S-18), a failed try doesn't lock the customer out (L-05), the typed number must equal a pre-loaded one (S-09), outages don't use up a try. 18 checks. | `node --env-file=<backend.env> redesign/tools/e2e/identity-link.cjs` |
| `registration-wall.cjs` | Audit L-01: a guest can submit twice with one email and no account is made; an account with that email that never proved it gets nothing; the emailed link creates the account and attaches the forms; no reply says whether an email has an account. 33 checks. Reads its ports from the env file. | `node --env-file=<backend.env> redesign/tools/e2e/registration-wall.cjs` |
| `form-cms-api.mjs` | (Needs the Form CMS seed: `apps/backend/scripts/seed-form-cms.cjs`.) Form CMS API: roles, drafts, approval, publish, restore. | `node redesign/tools/e2e/form-cms-api.mjs` |
| `form-cms-conflict.mjs` | Form CMS: two editors saving the same draft get a 409, not a silent overwrite. | `node redesign/tools/e2e/form-cms-conflict.mjs` |
| `form-cms-browser.mjs` | Form CMS editor in a real browser, with screenshots. | `node redesign/tools/e2e/form-cms-browser.mjs <out-dir>` |
| `landing-screens.cjs` | Landing page screenshots, desktop and phone. | `node redesign/tools/e2e/landing-screens.cjs <out-dir>` |
| `dashboard-screens.cjs` | Customer dashboard screenshots (customer with claims, empty customer, broker). | `node redesign/tools/e2e/dashboard-screens.cjs <out-dir>` |

`critical-fixes`, `nin-lookup-roles`, `identity-link` and `registration-wall` print PASS/FAIL lines and exit non-zero on any failure; the Form CMS scripts print
each request's status next to what was expected, so read their output. Those four create their
own users with a timestamp in the email, so they can run more than once on the same seeded emulator.
