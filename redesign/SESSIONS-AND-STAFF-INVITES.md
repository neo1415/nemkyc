# Sessions, sign-out and staff invites

## Why people were signed out unexpectedly

1. **A strict 30-minute idle timer in every tab, counted separately.** Only the mouse, keys and
   scroll counted as activity, and each tab kept its own clock. A tab left in the background signed
   the person out (and ended the shared server session) while they were busy in another tab.
   Coming back to a hidden tab after 30 minutes signed out at once. The only warning was a
   10-second toast.
2. **Sign-out wiped the saved answers.** `logout()` cleared all of localStorage, including the
   encrypted form drafts (`formDraft_*`), so answers were lost as well.
3. **The server session had a fixed 2-hour end** that was never extended, so calls that rely on the
   cookie began to fail after 2 hours however busy the person was.
4. **A password change ended the sign-in quietly.** The server changes passwords with the Admin
   SDK, which revokes the browser's Firebase refresh token, so the person was signed out up to an
   hour later.
5. **Half sign-ins.** When the server refused the token exchange, Firebase stayed signed in with no
   server session, so the next page's calls failed and it looked like a sign-out.

## The rules now

| Rule | Value | Where |
| --- | --- | --- |
| Signed out after this long away (staff) | 30 minutes | `src/utils/sessionPolicy.ts` |
| Signed out after this long away (customers and brokers) | 60 minutes | same |
| Warning before that, with a countdown | 2 minutes | same |
| Server session, idle | ends after 2 hours without a request; each request extends it | `apps/backend/src/lib/sessions.cjs` |
| Server session, longest | 12 hours from sign-in, then sign in again | same |
| Firebase sign-in | per tab (`browserSessionPersistence`): a new tab or a closed browser starts signed out | `src/firebase/app.ts` |

- **Away** means no key press, typing, tap, click, scroll or pointer movement in *any* open tab of
  the site. Tabs share the last activity time through localStorage, so a background tab never signs
  out someone working in another tab.
- While the warning shows, only "Stay signed in" keeps the session (a mouse brushed by accident
  does not hide it unseen). "Sign out now" signs out the same way as running out of time.
- Before an idle sign-out, every open form is saved (encrypted, on the device) and the page is
  noted. The drafts are kept; the sign-in page says why they were signed out. After signing in
  again they go back to the same form, on the step they were on, with their answers.
- Signing out with the Sign out button still clears the drafts on the device (shared computers).
- After any password change the browser signs in again with the new password, so it is not signed
  out later. (An account with an authenticator app cannot do this silently and is asked to sign in.)

## Staff invites

- "Add staff" (admins and super admins): name, work email, role, department. Departments are one
  list in `apps/backend/src/config/staffDepartments.json` (the frontend reads the same file).
- Only a super admin may add admins and super admins. An admin may add claims and compliance staff,
  and resend, reset or deactivate only those.
- The person is emailed a random 12-character temporary password (`XXXX-XXXX-XXXX`, mixed case and
  digits). Only a scrypt hash is stored, in `staffInvites/{uid}`, which the browser cannot read. The
  password is never logged and never returned by the API.
- It works once and for 72 hours. An expired one gets no session (`TEMPORARY_PASSWORD_EXPIRED`).
  "Resend invite" / "Send new password" issues a new one.
- Order on the first sign-in: the emailed sign-in code (staff two-step, on by default) first,
  then "Choose your own password", then everything else. Choosing the password forgets remembered
  devices; the browser then signs in again with the new password and keeps the code it just
  passed (for 10 minutes after the change, in the same browser session), so no second code is
  emailed. The emailed-code pass lasts 12 hours, the same as the longest server session.
- Until they choose their own password (8+ characters with a letter and a number), the server
  refuses every request except `POST /api/users/change-password` (`PASSWORD_CHANGE_REQUIRED`), and
  Firestore and Storage rules treat them as having no role.
- An email that already belongs to staff is refused. One that belongs to a customer or broker
  asks first, then gives that account the staff role and emails them (no new password).
- If the email does not send, the account is kept, the dialog and the staff list say so, and the
  email can be sent again.
- Every step is in the events log: `staff-invite-created`, `staff-invite-email-sent` /
  `staff-invite-email-failed`, `staff-invite-resent`, `staff-password-reset`,
  `staff-temp-password-expired`, `staff-first-password-set`, `staff-access-granted`,
  `staff-invite-refused`, `staff-deactivated`, `staff-reactivated`.

Checks: `apps/backend/server-utils/__tests__/staffInvites.test.cjs`,
`apps/backend/server-utils/__tests__/sessionRules.test.cjs`, `src/__tests__/staffInvites.test.tsx`,
`src/__tests__/sessionTimeout.test.tsx` and the browser run `redesign/tools/e2e/staff-invites.cjs`.
