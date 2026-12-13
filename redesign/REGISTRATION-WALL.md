# The registration wall

Companion to `redesign/AUDIT.md` findings L-01, L-02 and S-14. Code checked on branch `redesign/platform-audit-31kc1c`. Research references: [RC-n] = `redesign/research-claims-ai.md`, [RF-n] = `redesign/research-forms.md`.

## Summary for the owner

**What a customer experiences today**

1. **First form: it works.** The customer types their email and name and submits. Behind the scenes NEM creates an account for them with a password nobody knows, and emails a "set your password" link that expires after an hour.
2. **Second form, maybe weeks later: it fails.**
   - The app says "this email already has an account, sign in to submit".
   - The customer never chose a password.
   - The link has expired.
   - The in-app page for setting a new password cannot save one (bug L-02).
   - Many customers will give up here, or phone the branch.
3. **Anyone can trigger this for someone else.** Anyone can create that account for any email address, so a customer can hit the wall on their *first* visit too.

**Recommendation:** "submit first, verify after".
- Let anyone submit as a guest.
- Prove the email with a 6-digit code or link *after* the form is safely saved.
- If the email already belongs to an account, attach the submission to it.
- Never block a submission because an account exists.
- Offer "create an account to track your claims" on the success page, as an option.

This matches what the checkout and insurance research says. Forced registration is one of the top reasons people abandon a form (about 1 in 5 [RC-1][RC-2][RC-45]). It also matches NAICOM's 2025 guidance on not forcing or tricking customers into sign-ups [RC-16].

---

## 1. Trace: first guest submission

All paths are relative to the repo root. `forms.cjs` = `apps/backend/src/routes/forms.cjs`.

1. **Customer presses Submit on any form.** `src/hooks/useEnhancedFormSubmit.ts:630-646`: there is no Firebase user, so `requestGuestIdentity()` opens `GuestIdentityDialog`. (The older hook `src/hooks/useAuthRequiredSubmit.ts:199-240` does the same.)
2. **Email step** (`src/components/auth/GuestIdentityDialog.tsx:101-114`; copy: "...otherwise we will create one"):
   - the dialog calls `POST /api/public/account-status` (`GuestIdentityDialog.tsx:53`, handled at `forms.cjs:550-563`), which returns `{exists:false}`;
   - this is an account-enumeration oracle (S-14).
3. **Name step.** The copy says "We will create an account for <email> and email you a link to set your password." No consent checkbox and no privacy-notice link at this point.
4. **The payload is parked in `sessionStorage`.** The full payload, including NIN, BVN and DOB, is kept as `pendingSubmission` (`useEnhancedFormSubmit.ts:268`) in case of a detour. `verified:true` is added at `:379` (S-08).
5. **POST `/api/submit-form` with `guest:{email,name}`** (`useEnhancedFormSubmit.ts:661-668`). Middleware chain at `forms.cjs:655-658`: `requireAuthOrGuest` (`middleware/auth.cjs:327-335`), then the submission rate limit.
6. **`provisionGuestAccount` runs before anything is validated or written** (`forms.cjs:671-689` calling `:470-529`):
   - `admin.auth().getUserByEmail(email)`: not found;
   - `createUser({email, password: <random>, emailVerified:false, displayName})`; the password is never shown to anyone;
   - writes `users/{uid}`, `userroles/{uid}` (role `default`) and `loginMetadata`.
7. **The form data is checked, a ticket id is generated and the record is written.**
   - The `formData` check, ticket generation and idempotency transaction run *after* the account exists (`forms.cjs:716-766`). `submittedBy` is the guest email; `createdAt` is the en-GB string at `:729` (L-07); status is `pending`.
   - The ticket prefix may be `GEN` (L-11).
   - **If anything here fails** (validation, Firestore, transaction), the handler returns 500 (`:935-944`), but **the account remains.** The customer's retry then takes path 2 below and gets 409.
8. **201 response** (`forms.cjs:786`).
9. **Emails** (`forms.cjs:832-858`):
   - a confirmation email;
   - a separate "set your password" email built by `buildSetPasswordLink` (`:535-544`), which uses `generatePasswordResetLink` with `continueUrl=/dashboard?accountSetup=1`.
   - The code comments say the link lands on `/resetpassword` and is valid for **1 hour**.
10. **The customer clicks the link.**
    - If Firebase's action URL points at the app (a console setting, not in the repo), the link opens `src/pages/auth/ResetPasswordConfirm.tsx` (route `/resetpassword`, `src/App.tsx:231`).
    - `ResetPasswordConfirm.tsx:79-80` checks `strength.isValid`, but `validatePasswordStrength` returns `valid` (`src/utils/passwordValidation.ts:54-66`). **Every attempt is rejected** (L-02).
    - If the action URL is Firebase's hosted page, setting the password works, but the hint and policy on that page differ from the app's.
11. **Afterwards.** `src/firebase/config.ts:23` uses `browserSessionPersistence`, so the guest is never actually signed in on this device. The dashboard (`src/services/userSubmissionsService.ts`) lists submissions by `submittedBy == email`, which only works once they can sign in.

## 2. Trace: second guest submission (same email)

1. **Submit, then `GuestIdentityDialog` again.** `account-status` now returns `{exists:true}`, so the dialog switches to **password mode**: "Sign in to submit", with a "Forgot password?" link to `/auth/reset-password`.
2. **If the customer still continues as a guest** (or the client skips the status call), `/api/submit-form` gets to `provisionGuestAccount`. `getUserByEmail` succeeds, so it throws `ACCOUNT_EXISTS` and the handler returns **409** (`forms.cjs:671-689`).
3. **The client handles the 409** (`useEnhancedFormSubmit.ts:671-686`) by reopening the dialog in password mode, or by throwing "This email already has an account. Please sign in to submit."
4. **The customer has no password they know.**
   - The forgot-password path (`/api/public/forgot-password`, `forms.cjs:569-613`) sends another reset link, which leads into the same broken page (step 10 above).
   - The older hook navigates to the legacy `/auth/signup` (`useAuthRequiredSubmit.ts:264`).
5. **If they do manage to sign in**, the submission is restored from `sessionStorage`. Uploaded `File` objects cannot be serialised, so they are dropped and must be re-attached (inventory, multiple claim files). Session-only persistence means the next visit starts again from the wall.

The same 409 happens on the *first* visit if:
- someone else entered the customer's email earlier (squatting, S-14);
- the customer's first attempt failed after provisioning (step 7);
- a broker or agent submitted on the customer's behalf with the customer's email.

## 3. Why this hurts

1. **Abandonment.**
   - Forcing account creation or sign-in before a purchase or claim is one of the most common reasons people abandon a form: 18–24% in Baymard's checkout studies [RC-1][RC-2][RC-45].
   - Insurance claims are filed under stress, often on mobile networks; a password wall at the last step is the worst place to lose someone.
2. **A dead end, not just friction.**
   - The customer never set a password, the link expires in an hour, and the app's own reset page cannot save a password (L-02).
   - There is no path that works without contacting NEM.
3. **Anyone can lock anyone out.** One request with someone else's email creates an account they do not control and blocks their future guest submissions (S-14). The account-status endpoint also tells an attacker which emails are NEM customers.
4. **Consent and transparency.**
   - An account is created as a side effect of submitting a form, and the only disclosure is one sentence in a dialog.
   - NDPA expects a clear purpose and lawful basis for processing [RC-7][RC-8].
   - NAICOM's 2025 Insurtech Guidelines call out dark patterns and forced sign-ups [RC-16].
5. **Data spill.** The full identity payload sits unencrypted in `sessionStorage` during the detour (S-24).
6. **Support cost.** Every failed second submission becomes a phone call or a branch visit.

## 4. Fix options

### Option 1: Guest-first, with the email verified after submit (no Firebase account at submit)
- **How it works**
  - `/api/submit-form` never creates an Auth user. It stores the submission with `submittedByEmail`, `emailVerified:false` and a random `receiptToken` (hashed in Firestore).
  - The success page shows the ticket and "We sent a 6-digit code to a\*\*\*@gmail.com, enter it to confirm your email and get updates". The code is entered on the same page, with `autocomplete="one-time-code"` [RF-11]; a link-based alternative is also offered [RC-6].
  - Until the email is verified, staff see an "email unverified" badge, and status emails are sent only after verification (or only to the address already on the policy).
  - The same response is returned whether or not the email has an account, which removes the enumeration oracle.
  - Turnstile or App Check protects guest endpoints [RC-44].
- **Pros**
  - Never blocks a submission.
  - Removes squatting, the enumeration oracle and the 1-hour link problem.
  - Smallest attack surface.
- **Cons**
  - Needs a small "guest receipts" model and an OTP email.
  - Customers who never verify cannot see their claim in a dashboard; they use the receipt link instead.

### Option 2: Attach to the existing account by verified email
- **How it works:** if the email belongs to an existing account, accept the submission anyway. Once the email is proven (OTP or magic link), set `submittedByUid` to that account and email a "sign in to track it" link (Firebase email-link sign-in [RC-6]). No password is ever needed.
- **Pros:** returning customers see everything in one dashboard, and existing accounts keep working.
- **Cons:** on its own it still needs an email proof step, i.e. Option 1's machinery. Without that proof it would let anyone add records to someone else's account.

### Option 3: Optional account creation after submit
- **How it works:** the success page offers "Create an account to track this and future claims", using a magic link or passkey and no password. Declining loses nothing.
- **Pros:** honest consent; fits NAICOM and NDPA expectations [RC-16][RC-8]; builds the account base gradually.
- **Cons:** does not address returning-guest matching by itself.

**Interim quick fix (days, not a long-term option):**
- stop calling `provisionGuestAccount`;
- on `ACCOUNT_EXISTS`, accept the submission as a guest instead of returning 409;
- fix L-02.

This removes the wall immediately while Option 1 is built.

## 5. Recommendation

Adopt **Option 1 as the base, Option 2 on top once the email is verified, and Option 3 on the success page**. This is the guest-first pattern in `research-claims-ai.md` §A:
- **A.1:** guest-first.
- **A.2:** anonymous auth plus verify-then-link for drafts.
- **A.3:** magic link or OTP for customers.
- **A.4:** MFA or passkeys for staff only.

**Rules the implementation must follow**
1. A submission is never refused because an account exists. No 409 on `/api/submit-form`.
2. No Auth user is created without the email owner's action. Delete `provisionGuestAccount`.
3. Identical responses whether or not an email is known. Retire `/api/public/account-status`.
4. Verification by code or link after the record is safely stored; a submit-time password is never required.
5. Ownership is set server-side from a *verified* email or uid (fixes S-13), never from typed form fields.
6. Drafts and resume (later) use Firebase anonymous auth and `linkWithCredential`, so a draft survives sign-in without `sessionStorage` [RC-5].
7. Guest endpoints are protected by Turnstile or App Check [RC-44] and by per-recipient email limits.
8. Disclosure and an optional, un-ticked "keep me updated" choice on the success page [RC-16][RF-22].

**Migration for existing silent accounts:** these accounts have `emailVerified:false`, were created by `provisionGuestAccount`, and have never signed in. Leave them in place, but treat them as passwordless. The first verified email-link sign-in claims the account; nothing is deleted.

**Effort estimate:** quick fix 1–2 days; Options 1+2+3 about 2–3 engineer-weeks, including email templates, the receipt page and tests.

## 6. What is built (branch `wip/registration-wall`)

The wall is gone. This is the recommendation above, with the emailed link doing the job of the
6-digit code.

**What a customer sees now**
1. Submit: a dialog asks for name and email and says "You do not need an account". The form is
   sent. A second form with the same email is sent the same way. Nothing asks for a password.
   People who have an account can choose "Sign in instead".
2. The "form sent" screen offers "Email me a link to create an account". It is optional.
3. The link opens `/account/confirm`. Pressing "Create my account" makes the account and goes to
   the "choose a password" page. If the email already has an account, the forms are added to it
   and the page says "Sign in".

**How it works**
- `/api/submit-form` never creates an account and never answers 409. A guest's record is stored
  with `guestEmail`, `guestName` and **no owner** (`submittedBy`, `submittedByUid` are null).
  The rules and the backend owner checks give nobody access to it by email.
- A guest record gets its owner only when the email is proven: at sign-in when Firebase says the
  email is verified (`/api/exchange-token`), or when the emailed link is opened.
- `guest-submission-index` lists the guest records waiting for each email; `guest-account-links`
  holds the hashed one-time link tokens (24 hours, at most 3 open per email).
- `/api/public/account-status` is removed. `/api/public/guest-account` answers the same for every
  email and only sends mail to an address that has a guest form waiting.
- An account that holds the email but never proved it (open sign-up, or an old silent account) is
  given nothing by the link. The owner is sent to choose a new password, which proves the email;
  the forms are attached at the next sign-in.
- Code: `apps/backend/src/lib/guestSubmissions.cjs`. Checks: `guestSubmissions.test.cjs`,
  `src/__tests__/guestAccount.test.tsx`, `redesign/tools/e2e/registration-wall.cjs`.

**Not built from the recommendation**
- The 6-digit code on the success page and the staff "email unverified" badge. Staff can tell a
  guest record by its `guestEmail` field and empty "Submitted By".
- Anonymous-auth drafts (rule 6) and App Check (rule 7; Turnstile is already supported).
- S-13 for records that do have an owner: emails typed into a form still count as owners there.
