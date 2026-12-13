# Supabase migration feasibility

Companion to `redesign/AUDIT.md`. No code was changed. This assessment comes from reading the repo on branch `redesign/platform-audit-31kc1c`. Any migration work needs the owner's permission (brief §F).

## Verdict (for the owner)

**A move to Supabase is possible, but it is not recommended now.**

- **It would not fix today's problems.** The most serious problems in the audit are about *who is allowed to do what*, plus form bugs. Those would have to be redone carefully in Supabase too.
- **The cost now is high.** Migrating now means rewriting about 750 lines of security rules, around 50 screens that talk to the database directly, and the sign-in system, all while the security holes stay open.
- **The cost later is much lower.** The redesign moves all data access behind the backend and drives forms from one registry (the Form CMS). After that, swapping the database underneath is a contained back-end project of roughly half the size.
- **Recommendation:** fix security first, build the CMS, then re-decide. Move earlier only if one of these becomes true:
  - you need SQL reporting that Firestore cannot reasonably provide;
  - Firestore read costs become material;
  - a regulator requires data residency that Supabase can meet and Firebase cannot.

---

## 1. What the app uses from Firebase today

| Area | Usage (counts from source, tests excluded) |
|---|---|
| **Firestore (client)** | `firebase/firestore` imported in about 46 non-test files (53 import lines). Calls: `getDocs` ~48, `query` ~42, `orderBy` ~35, `where` ~34, `getDoc` ~30, `deleteDoc` ~24, `updateDoc` ~16-19, `setDoc` ~16, `writeBatch` 8, `addDoc` 5, `onSnapshot` 1. Admin tables, the dashboard, viewers and the customer dashboard read Firestore directly from the browser. |
| **Firestore (backend, Admin SDK)** | `.where` ~118, `serverTimestamp` ~107, `limit` ~29, `orderBy` ~25, `FieldValue.increment` ~15, batches 6, `runTransaction` 3, cursor `startAfter` 2, `offset` 1. |
| **Collections** | About 37 submission collections (36 in `ALLOWED_COLLECTIONS`, `server.js:1820-1870`, plus legacy `formSubmissions`) and about 30 system collections: `userroles`, `users`, `sessions`, `identity-lists`, `identity-entries`, `verified-identities`, `verification-audit-logs`, `audit-logs`, `api-usage`, `api-usage-logs`, `remediation-*`, `eventLogs`, five `cac-*` variants, `budget-*`, `system-alerts`, `loginMetadata`, `rateLimits`, `form-submission-idempotency`, … |
| **Indexes** | 98 composite indexes (`firestore.indexes.json`). |
| **Security rules** | `firestore.rules` 750 lines / 64 match blocks; `storage.rules` 419 lines. |
| **Auth (client)** | Email/password, Google popup, password-reset send/verify/confirm, `sendEmailVerification`, phone MFA with `RecaptchaVerifier` (code present, disabled), `updatePassword`, `reauthenticateWithCredential`, session persistence, `signInWithCustomToken`, `getIdToken` ~23 call sites. |
| **Auth (Admin)** | `verifyIdToken` 4, `getUserByEmail` 7, `updateUser` 6, `getUser` 4, `createUser` 4, `deleteUser` 3, `generatePasswordResetLink` 2, `createCustomToken` 1, `setCustomUserClaims` 1 (`server.js:2388`). Backend sessions live in Firestore `sessions` (`apps/backend/src/lib/sessions.cjs`). |
| **Storage** | Client: `src/services/cacStorageService.ts` (`uploadBytesResumable`, `getDownloadURL`), 6 import lines. Backend: `bucket.file().save()`, `createReadStream` for uploads and downloads. Encrypted CAC files keep the AES **IV in object custom metadata** (`identity.cjs:2403-2425`). |
| **Hosting** | Firebase Hosting serves the SPA (`firebase.json`). The backend runs on Render (`trust proxy`). No Cloud Functions directory. |
| **Not Firebase** | Email is sent by nodemailer, NIN/CAC/BVN by Datapro and VerifyMe, OCR by Google Document AI. These are unaffected by a database move. |

## 2. Effort

| Work package | Now (current architecture) | After CMS and backend-only data access |
|---|---|---|
| Schema design (jsonb per submission plus extracted columns; system tables) | 1.5–2 wk | 1–1.5 wk |
| Rewrite client Firestore calls (~46 files) to API or `supabase-js` | 3–4 wk | ~0 (already behind the API) |
| Rewrite backend data layer (~300 calls) | 3–4 wk | 2–3 wk (one repository layer) |
| Rules → Postgres RLS / API authorisation, with tests | 2–3 wk | 1 wk (authorisation already in the API) |
| Auth migration (users, roles, sessions, reset/verify flows, MFA) | 2 wk | 1.5–2 wk |
| Storage migration (files plus metadata, signed URLs) | 1 wk | 1 wk |
| Data migration tooling, dry runs, reconciliation, cut-over | 1.5–2 wk | 1.5 wk |
| **Total** | **about 14–18 engineer-weeks; 3–5 months calendar** | **about 8–10 engineer-weeks** |

These are estimates from code size, not a quote. Add contingency for the four date formats (L-07), which have to be normalised either way.

## 3. Risks

1. **Passwords.**
   - Firebase stores passwords with a modified scrypt (exported with `firebase auth:export` plus the project's hash parameters).
   - Confirm before planning whether Supabase Auth can import that hash format. If not: lazy migration (check against Firebase on first sign-in, then re-hash) or a forced reset.
   - Silent guest accounts have no known password, so they lose nothing (see `REGISTRATION-WALL.md`).
2. **Security regressions during the move.** 750 lines of rules have to become RLS policies or API checks. The audit shows the current rules are already wrong in places (S-01, S-06, S-12), so a literal translation would carry the holes across. Emulator and pgTAP tests per role × table are a prerequisite.
3. **Dates.** Four formats in stored data (en-GB strings, `Date.toString()` text, ISO, Timestamps; L-07). Every row needs a deterministic conversion. Ambiguous `dd/mm` vs `mm/dd` values must be resolved with the en-GB rule and logged.
4. **Encrypted data.** IVs live in Storage object metadata and in Firestore fields. The migration must carry both exactly, or re-encrypt with a new key and `keyId` (S-27). Plaintext residue in `identity-entries.data` (S-10) should be cleaned *before* migrating, not copied.
5. **Region and data residency.**
   - Check which Supabase regions are available at the time; there may be no African region, in which case EU (e.g. Frankfurt) or London are the nearest options.
   - Under the NDPA, a transfer out of Nigeria needs a lawful basis and adequacy or safeguards [RC-8].
   - The current Firebase region should be checked in the console too. It is not in the repo, so this may already be a cross-border transfer.
6. **Operational change.** Postgres connection limits, backups, migrations and point-in-time recovery become NEM's team's concern (Supabase manages much of this, but not schema migrations).
7. **Parallel running.** During cut-over, writes must go to one system only. That needs a short freeze, or a dual-write period with reconciliation.

## 4. Data migration approach

1. **Fix first.** Close S-01–S-11, remove plaintext residue (S-10), and normalise dates in place (L-07), so dirty data is not migrated.
2. **Export.**
   - Firestore: managed export to GCS (`gcloud firestore export`), or a paged Admin-SDK script that writes NDJSON per collection.
   - Storage: `gsutil -m cp -r`, keeping custom metadata via `gsutil ls -L` / the JSON API.
   - Auth: `firebase auth:export --format=json` plus the hash parameters.
   - All of this runs from a controlled environment with the owner's credentials, never from a developer laptop pointed at production.
3. **Transform.**
   - **Submissions:** one table per family (`claims`, `kyc`, `cdd`, `nfiu`) or one `submissions` table with `form_type`; the original document goes in `data jsonb`. Extracted columns: `ticket_id`, `status`, `submitted_by_uid`, `submitted_by_email`, `created_at timestamptz`, and `firestore_id` for traceability.
   - **System tables:** normalised (`user_roles`, `identity_lists`, `identity_entries`, `audit_log` as append-only).
4. **Load and reconcile.**
   - Load into a staging Supabase project.
   - Reconcile per collection: counts, checksums of the canonical JSON, and a sample of field-level comparisons. Re-run until clean.
5. **Cut over.**
   - Announce a short maintenance window and set Firebase rules to read-only (deny all writes).
   - Run a final delta export of documents with `updatedAt` newer than the last run, plus a full count check.
   - Switch the API configuration.
6. **Rollback.** Keep the Firebase project read-only for 90 days, with the exports archived; rolling back means re-pointing the API.

## 5. What gets better and what gets worse

**Better**
- **Reporting:** SQL with `COUNT`, `SUM` and `GROUP BY` over real timestamps. Most of `ANALYTICS-BUGS.md` (hand-kept collection lists, lost counters, 10k truncation) becomes simple, correct queries.
- **Relational authorisation:** RLS can join broker → list → entry in one policy, which is exactly what the Storage rules cannot do today (S-03). Foreign keys and check constraints stop bad statuses and orphan rows.
- **Append-only audit:** a Postgres table with `INSERT`-only grants and triggers is much stronger than the current forgeable collection (S-11).
- **Cost predictability:** no per-document read billing for dashboards that scan whole collections.
- **Portability:** standard Postgres, with no lock-in to Firestore's data model.

**Worse**
- **Rewrite cost and risk** (section 2), with no visible customer benefit on its own.
- **Auth ecosystem:** Firebase's phone MFA, reCAPTCHA integration, App Check and Google sign-in are mature and already wired in. Supabase has equivalents (TOTP MFA, CAPTCHA, OAuth), but they are different, and SMS OTP in Nigeria needs a provider choice.
- **Realtime and offline:** Firestore's offline cache and listeners are better for flaky mobile networks if drafts move client-side later.
- **Operations:** schema migrations, connection pooling and Postgres tuning are new skills for the team.
- **Region:** possibly further from Nigerian users than today, to be checked (risk 5).

## 6. Recommendation and triggers

**Order:**
1. Fix security ("Now" in `AUDIT.md` §6).
2. Move all browser data access behind the backend API.
3. Build the Form CMS registry.
4. Re-evaluate Supabase.

After step 2, the database can be swapped behind one repository layer at roughly half the cost.

**Reconsider sooner if any of these becomes true:**
- reporting needs (NAICOM returns, loss ratios) outgrow what server-side Firestore aggregation and a BigQuery export can provide;
- the monthly Firestore read bill becomes material;
- a residency requirement appears that Supabase meets and Firebase does not;
- complex relational permissions (broker hierarchies, agency trees) become a product requirement.

An alternative worth costing when the time comes: keep Firestore for operations and stream to BigQuery (the Firebase extension) for reporting. That solves the reporting need with no migration.
