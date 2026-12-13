# Identity data: who decides "verified", and what is stored

Notes for audit items **S-08** and **S-10** (`AUDIT.md`). Branch `wip/identity-trust`.
Nothing here has been run against the live project. Section 4 lists what the owner must approve.

---

## 1. S-08: the server decides "verified"

**Before.** The browser sent `verified: true` and its own copy of the registry record with the
form, and the server saved both. The matcher also passed when the date of birth was missing or
unreadable, and "Ada" matched "Adaeze" because it compared by substring.

**Now.**

- `/api/submit-form` throws away `verified`, `verificationData` and `identityCheck` if the browser
  sends them (`apps/backend/src/lib/submissionIdentity.cjs`). The browser no longer sends them.
- For the forms that carry a NIN or CAC number, the server compares the customer's answers with
  the registry result it already holds for that number (`verified-identities`) and saves its own
  decision on the submission:

  | Saved field | Meaning |
  | --- | --- |
  | `verified` | `true` only when the server's own comparison passed. |
  | `identityCheck.status` | `verified`, `mismatch`, `inconclusive` (a value was missing or unreadable) or `not_checked` (no registry result on file). |
  | `identityCheck.fields` / `reason` | Which answers differ, or why it could not decide. No registry values. |
  | `reviewRequired`, `reviewReasons` | Set whenever the result is not `verified`, so staff see "Needs manual check". |

- **Submit never calls the paid registry.** It reads the cached result written when the customer's
  number was checked earlier in the form. No cached result means "not checked", not "verified".
- **A form is never rejected** because of this check. It is saved, marked not verified, and flagged
  for a manual check. No answer is dropped.
- The matcher (`apps/backend/src/lib/identityMatch.cjs`) now fails closed:
  - date of birth (NIN) or registration date (CAC) must be present and readable on both sides;
  - names are compared as whole words; a one-letter name never matches;
  - anything it cannot read is reported as `inconclusive`, which is not a pass.

Forms covered: Individual KYC, Individual NFIU, Individual CDD, Agents CDD (NIN); Corporate KYC,
Corporate NFIU, Corporate CDD, NAICOM Corporate CDD, Partners CDD, NAICOM Partners CDD, Brokers CDD
(CAC). The list is `IDENTITY_FORMS` in `submissionIdentity.cjs`.

Staff see the result in the form viewer (`src/pages/admin/FormViewer.tsx`): a green "identity
verified" note, or the "Needs manual check" reasons.

## 2. S-10: no plain-text identity numbers next to the encrypted ones

**Uploaded identity lists (`identity-entries`).**

- The NIN, BVN and CAC/RC number columns of the uploaded row are stored masked, keeping the last
  four characters (`*******8901`). The full number is stored once, encrypted, in `nin` / `bvn` /
  `cac` on the same document. Every other column is stored exactly as uploaded.
- **This is the one place where a stored answer is changed** (ground rule 4 exception): the plain
  number was a duplicate of the encrypted one, so nothing is lost. The export still gives
  authorised staff the full numbers, read from the encrypted copies.
- If encryption fails, the upload (or the customer's verification) fails with an error. It never
  falls back to storing the number in plain text.
- The entries API returns masked numbers and no longer returns the customer's link token.
- `verificationDetails.matchDetails` keeps only pass/fail per field, not the registry's values.
- Columns treated as identity numbers: NIN, BVN, CAC, CAC Number, RC Number, CAC Registration
  Number (`apps/backend/server-utils/identityRedaction.cjs`). A bare "Registration Number" column
  is left alone because on motor lists it is a number plate.

**Cached registry results (`verified-identities`).**

- Only the fields the app uses are kept: NIN: first, middle and last name, gender, date of birth.
  CAC: name, registration number, status, registration date, type of entity.
  (`KEPT_FIELDS` in `apps/backend/src/lib/identityCache.cjs`.) Phone, address, photo, signature,
  tracking ids and the requester's name and email are no longer stored.
- Every record gets `expiresAt` (30 days after it is written; change with the backend env var
  `IDENTITY_CACHE_TTL_DAYS`). The server ignores expired records even if they are still there.

### Turning on automatic deletion (Firestore TTL)

The code only ignores expired records. To have Firestore delete them, turn on a TTL policy once
per project (staging first, then production):

- Console: Firestore > **Time-to-live** > Create policy > collection group `verified-identities`,
  timestamp field `expiresAt`.
- Or: `gcloud firestore fields ttls update expiresAt --collection-group=verified-identities --enable-ttl --project=<project id>`

Firestore deletes within about a day of the expiry time; there is no extra charge beyond the
normal delete cost. The emulator does not run TTL.

## 3. Clean-up of documents written before the fix

`apps/backend/scripts/strip-plaintext-identity.cjs` (logic and tests in
`apps/backend/server-utils/identityCleanup.cjs`).

What it does:

- `identity-entries`: masks NIN/BVN/CAC columns once the same number is stored encrypted on the
  document (encrypting it first if there was no encrypted copy), encrypts plain top-level numbers,
  and removes registry values from `matchDetails`.
- `verified-identities`: cuts the cached record down to the kept fields, adds `expiresAt`, removes
  the requester's name and email.
- It never deletes a document and never prints a number. If a plain number differs from the
  encrypted one it changes nothing for that column and prints `NEEDS A LOOK <path>`.
- It is safe to run twice.

Safety:

- **Dry run by default.** It prints what it would change and writes nothing. `--apply` writes.
- **Emulator only.** It refuses (exit code 2) unless `FIRESTORE_EMULATOR_HOST` is set and the
  project id starts with `demo-`.
- A real project needs both `--allow-production` and `--confirm-project=<project id>`.
  **This has not been done. The owner must approve it first** (HANDOFF ground rule 5).

On the emulator:

```
node --env-file=<backend.env> apps/backend/scripts/strip-plaintext-identity.cjs           # dry run
node --env-file=<backend.env> apps/backend/scripts/strip-plaintext-identity.cjs --apply
```

When the owner approves a real run (staging first):

1. Deploy the new backend first, so nothing writes plain numbers again.
2. Take a Firestore export (backup) of `identity-entries` and `verified-identities`.
3. Use the same `ENCRYPTION_KEY` as the backend, or the script cannot compare numbers.
4. Dry run with `--allow-production --confirm-project=<id>`, read the output, sort out any
   `NEEDS A LOOK` lines.
5. Run again with `--apply` added. Run a second dry run: it should report nothing to change.

## 4. Decisions for the owner to review

1. **Submit uses the earlier check, not a new paid call.** If a form arrives with no registry
   result on file (for example the provider was down), it is saved as not verified and flagged for
   a manual check.
2. **Mismatched forms are accepted and flagged, not rejected.**
3. **A match now needs the date of birth (or registration date).** Before, a missing date passed.
   Expect more "Needs manual check" items at first.
4. **Names match as whole words.** "Ada" no longer matches "Adaeze".
5. **Cached registry results expire after 30 days**, and the Firestore TTL policy needs switching
   on (section 2).
6. **The staff export still contains full NIN/BVN/CAC numbers.** Staff screens show masks only.
7. **"RC Number" and "CAC Number" columns are now encrypted like NIN.** For such lists the number
   the customer types must equal the uploaded one (the S-09 rule) where before it was not checked.
8. **A bare "Registration Number" column is not masked** (it may be a number plate).
9. **Brokers and staff get a shorter NIN autofill record** (names, gender, date of birth), since
   that is all the cache now keeps.
10. **Old submissions keep their old `verified` / `verificationData` fields.** They are hidden from
    "Other answers" and the PDF but not deleted, and they were set by the browser, so treat
    "verified" on submissions made before this change as unproven.

## 5. Not done here

- KYC/CDD/NFIU submissions still store the NIN, BVN and CAC number the customer typed, in plain
  text, as form answers. They are answers, not duplicates, so they were left. Encrypting them means
  changing every reader (viewer, PDF, exports, search) and is a separate piece of work.
- Old submissions' `verificationData` is not cleaned by the script (see decision 10).
- The per-document "verification status" fields that the browser sets for uploaded CAC documents
  are still client-asserted.
- The browser's own matcher (`src/utils/verificationMatcher.ts`) is unchanged. It only drives
  on-screen hints now; the server's result is the one saved.
- S-11 (who did what, in verification logs) and S-17 are untouched.

## 6. Tests

- `cd apps/backend && npm test`: `identityTrust.test.cjs` (client flag ignored, matcher fails
  closed) and `identityRedaction.test.cjs` (no plain-text number written, cache trimmed and
  expiring, clean-up plans, the script refuses a non-emulator target).
- `redesign/tools/e2e/identity-trust.cjs`: the same, end to end on the emulators, including the
  clean-up script in dry-run and `--apply` mode. 30 checks.
