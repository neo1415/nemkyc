# Analytics and dashboard defects

Companion to `redesign/AUDIT.md` (finding L-06). Every item was checked against the code on branch `redesign/platform-audit-31kc1c`. Sources: A-14, A-15, A-16, B-14..B-18, runtime F5/F10, plus new findings from this pass.

## Status (2026-12-08)

Every item re-checked against the code on branch `wip/analytics-an` (not against this document).
**Done** = already fixed by the earlier "Dates and analytics" commit (1e69530); **Fixed now** = fixed
in this pass, with tests; **Needs owner** = waits for a decision. Nothing is **Won't fix**.
Counts: 17 Done, 13 Fixed now, 1 Needs owner, 0 Won't fix. The sections below keep the original
finding text for history; where it says "Fix:" the table is the current state.

| Item | Status | Evidence (paths under `apps/backend/` unless `src/`) |
|---|---|---|
| AN-01 | Done | `src/hooks/analytics/useAnalyticsDashboard.ts:54-60` sends provider and status; `src/routes/analytics.cjs:136` filters the rows. |
| AN-02 | Done | Same hook sends `startDate`/`endDate`; `analytics.cjs:99` validates them; the whole range is summed. |
| AN-03 | Done | Totals, provider split and cost all come from `summariseUsage` over the same `api-usage-logs` rows (`analytics.cjs:136`, `:703`). |
| AN-04 | Done | `server-utils/apiUsageTracker.cjs:127` uses `FieldValue.increment`; test "AN-04" in `usageMetrics.test.cjs`. |
| AN-05 | Fixed now | Price from `costCalculator` (`NIN_VERIFICATION_COST`/`CAC_VERIFICATION_COST`) stored per row by `buildUsageRow`; `getMonthlyUsageSummary` now adds rows instead of `successes x 100`. Old rows: see owner follow-ups. |
| AN-06 | Fixed now | `identity.cjs:2917,3104,4788,4905` pass `billable:true` for a billed "no match"; rows store `success`, `providerStatus`, `billable`; overview shows "Provider answered x%". Old rows: owner follow-up. |
| AN-07 | Done | One `summariseUsage` feeds overview, cost tab, attribution and export; the monthly summary route now uses it too. |
| AN-08 | Done | `analytics.cjs:162` computes the change against the previous period; the placeholder `avgResponseTime`/`costChange` are gone; `periodStart`/`periodEnd` are the range. |
| AN-09 | Done | `server-utils/securityMiddleware.cjs:115` turns Dates and Timestamps into ISO strings. |
| AN-10 | Done | New rows use `lagosDateKey` (`apiUsageTracker.cjs:117`); ranges use `lagosRange` (`analytics.cjs:1235`); `checkUsageLimits` now uses the Lagos month. Old rows keep UTC keys (owner follow-up). |
| AN-11 | Fixed now | Analytics routes were already on `lagosRange`; `src/routes/events.cjs:130-143` (events log) now uses Lagos days, half-open. |
| AN-12 | Fixed now | `server-utils/auditLogScan.cjs` reads pages until `limit` rows match the filters (up to 20,000 scanned) and returns `truncated`; test "AN-12". |
| AN-13 | Fixed now | `user-attribution` reads every row of the range (no `limit(10000)`) via `loadUsageRows`. |
| AN-14 | Fixed now | Each call is credited to the list owner or the signed-in caller stored on its row (`buildUsageRow`, `groupByUser`); "first user wins" is gone; calls with neither show as "Not signed in". |
| AN-15 | Done | `analytics.cjs:486,508` default the role to `'unknown'`. |
| AN-16 | Fixed now | The `pending` row written before a lookup is ignored by the error rate and the audit list (`summariseErrorRate`, `auditLogScan.matchesFilters`); one lookup is one outcome. The extra row is still written. |
| AN-17 | Fixed now | `verification.cjs:253,469` take user id, email and name from `req.user`, never the body; the limiter was already off the body. |
| AN-18 | Fixed now | `trackCacheHit` writes a free `source:'cache'` row (`verification.cjs:273,490`); the overview shows "served from cache"; cache rows are not provider calls. |
| AN-19 | Fixed now | The 30-second `HEAD /overview` polling is removed from the page; Refresh clears the cache (`useAnalyticsDashboard.ts`); "Last updated" shows the real fetch time. |
| AN-20 | Fixed now | `AdminAnalyticsDashboard.tsx` passes the signed-in user to the report. |
| AN-21 | Needs owner | Budget default is still ₦100,000 when none is saved (`analytics.cjs:697,788,888`). The `0` threshold bug is fixed (`??` in `AnalyticsAPI.ts:233`). Decision: what is the real monthly budget, or should an unset budget read "no budget set"? |
| AN-22 | Fixed now | `MOCK_IDENTITY_PROVIDERS` rows are tagged `mock:true` and cost ₦0 (`callCost`, `rowCost`). |
| AN-23 | Done | `healthMonitor.cjs:408` reads `createdAt`/`result`; `pending` rows no longer count as failures. |
| AN-24 | Done | `healthMonitor.cjs:446` sums today's `api-usage-logs`. |
| AN-25 | Done | `src/utils/submissionStats.ts` `dashboardCollectionsForRole` counts all 35 catalog collections. |
| AN-26 | Done | Cards and chart share one list; NFIU has its own family (`submissionStats.ts`). |
| AN-27 | Done | "Recent" merges every catalog collection (`submissionStats.ts:141`). |
| AN-28 | Done | `claimBucket` (`submissionStats.ts:46`) buckets by lifecycle step. |
| AN-29 | Done | A collection that cannot be read is reported (`useAdminDashboard.ts:59`, banner in `AdminDashboard.tsx`); health widgets are gated by role (`AdminDashboard.tsx:44-45`). Still downloads whole collections to count (see HANDOFF). |
| AN-30 | Fixed now | `documentAi.cjs` writes one `document-ai-usage` row per processor call (pages, success, user); overview returns `documentAi {calls, pages, cost}`. Cost stays null until a price per page is set (owner follow-up). |
| AN-31 | Done | `events.cjs:153` uses a `count()` aggregate for the real total. |

Owner follow-ups (none blocks the code above):

1. **Old `api-usage-logs` rows** (written before this work) have no `cost`/`billable`, UTC day keys, and billed mismatches saved as free failures. They are shown with the old rule (₦100 per match). To see how many rows and how much spend would change, run the dry run `apps/backend/scripts/report-usage-rows.cjs` (emulator only unless `--allow-production`). A back-fill is a separate decision.
2. **Confirm the real tariffs** (`NIN_VERIFICATION_COST`, `CAC_VERIFICATION_COST` on Render; default 100 each) against the Datapro and VerifyData invoices.
3. **Document AI price per page**: set `DOCUMENT_AI_COST_PER_PAGE` (Naira) once known.
4. **Budget** (AN-21), above.

## Summary for the owner

The analytics screens were built quickly, in layers, and the layers disagree with each other.

- **The filters do not filter.** Changing the date range only changes which month is shown. The month is taken from the *end* date, so a range of 1 Jan to 3 Mar shows March only. The provider and status filters are never sent to the server.
- **The costs are guesses.**
  - Every successful lookup is priced at a hard-coded ₦100, whatever the real tariff is.
  - A paid lookup that came back "no match" is recorded as ₦0.
  - Lookups served from the cache, mock lookups and Google Document AI calls are not counted at all, or are counted as if they were paid.
- **Some totals are lost or invented.**
  - When two lookups finish at the same moment, one of them can disappear from the counters.
  - The Events Log total is a guess.
  - The health cards ("error rate", "API usage") query fields that do not exist and always show 0.
- **The submission counts leave out whole form families.** The dashboard cards and charts use hand-written lists that miss agricultural claims, NFIU and several CDD forms, and the two lists disagree with each other.
- **Days are split at 1 a.m. Lagos time, not midnight**, because buckets use UTC.

**Bottom line:** do not use these numbers for budgeting or for reporting to NAICOM until the "Now" fixes below are in.

**The structural fix:**
- store the real cost on each call record at the moment it happens;
- compute every number on the server, from one list of collections;
- use Lagos-time day boundaries.

## Conventions

- `analytics.cjs` = `apps/backend/src/routes/analytics.cjs`
- `tracker` = `apps/backend/server-utils/apiUsageTracker.cjs`
- `useDash` = `src/hooks/useAdminDashboard.ts`
- `useAD` = `src/hooks/analytics/useAnalyticsDashboard.ts`
- `AAPI` = `src/services/analytics/AnalyticsAPI.ts`
- `Page` = `src/pages/admin/AdminAnalyticsDashboard.tsx`

"Wrong number" describes what the screen or export shows compared with the truth.

---

## A. Filters and periods

### AN-01 · High · Provider and status filters do nothing
- **Evidence:** the filter selects are rendered at `Page:321,336` and stored in state, but `useAD:50-60` only sends `month` to `getOverview` and `getCostTracking`. The audit-log export filters provider/status in memory after truncation (`analytics.cjs` ~1705-1712; see AN-12).
- **Wrong number:** choosing "Dojah" or "Failed" leaves every card and chart unchanged. Users believe they are looking at a filtered view.
- **Fix:** send `provider` and `status` to every endpoint and filter in the Firestore query (add composite indexes); or hide the controls until they work.

### AN-02 · High · Date range collapses to the end month
- **Evidence:** `useAD:50-60` calls `month = formatMonthForAPI(filters.dateRange.end)` for overview and cost. `filterUtils.ts:200-217` formats in browser local time.
- **Wrong number:**
  - A 1 Jan–3 Mar range shows March only, so January and February are missing.
  - A 25–31 Dec range shows the whole of December.
- **Fix:** send `startDate`/`endDate` (ISO dates, Lagos time) and aggregate over the exact range on the server.

### AN-03 · Medium · Totals and breakdown come from different collections
- **Evidence:** in overview, `totalCalls/successfulCalls` come from the `api-usage` monthly counters (`analytics.cjs:111-125`), while the provider split comes from scanning `api-usage-logs` (`:139-165`).
- **Wrong number:** Datapro + VerifyMe ≠ Total whenever a counter update was lost (AN-04) or a log write failed.
- **Fix:** derive both from the same source: a server aggregation over `api-usage-logs`, or `count()` / `sum()` aggregate queries.

### AN-08 · Medium · Placeholder metrics returned as real values
- **Evidence:** `analytics.cjs:222-227` hard-codes `avgResponseTime: 0` and `costChange: 0`. `periodEnd` is built from the same month start, so it equals `periodStart`.
- **Wrong number:**
  - `MetricsOverview.tsx:105-107` shows a "0% vs last period" trend arrow on cost, every month.
  - `avgResponseTime` is not rendered today, but any client that uses it gets 0 ms.
- **Fix:** compute these values (store `durationMs` per call; compare with the previous period), or remove the fields.

### AN-09 · High · Dates in every analytics response arrive as `{}`
- **Evidence:**
  - `res.json` is wrapped by `sanitizeObject` (`apps/backend/server-utils/securityMiddleware.cjs:104-131`, mounted at `server.js:748`), which rebuilds objects with `Object.entries`, so a `Date` becomes `{}`.
  - Affected: `periodStart/periodEnd` (`analytics.cjs:222-223`) and every `toDate()` value in the audit-log and user-attribution responses.
  - Firestore Timestamps arrive as `{_seconds,_nanoseconds}`.
- **Wrong number:** report headers and "last call" columns show "Invalid Date", "N/A" or blank (same root cause as F1).
- **Fix:** in `sanitizeObject`, return `obj.toISOString()` for `Date` and convert Timestamps; send ISO strings from analytics.

### AN-10 · Medium · Days and months are bucketed in UTC, not Lagos time
- **Evidence:**
  - `tracker:128,241` builds `dateKey`/`month` from `toISOString()` (UTC).
  - Daily usage uses UTC bounds (`analytics.cjs:303-304`).
  - User attribution uses UTC bounds too (`:534-535`).
- **Wrong number:** calls between 00:00 and 01:00 WAT are counted on the previous day. Calls between 00:00 and 01:00 on the 1st of a month are counted in the previous month, which matters at month-end budget close.
- **Fix:** compute keys and bounds in `Africa/Lagos`, e.g. with `Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Lagos'})`. Back-fill keys from `timestamp`.

### AN-11 · Medium · Export and audit-log ranges use server-local time
- **Evidence:** `new Date(startDate)` with `new Date(endDate + 'T23:59:59')` at `analytics.cjs:1472-1473,1509-1510,1560-1561` and `:1634-1635`.
  - A date-only string parses as **UTC** midnight.
  - A date-time string without a zone parses as **server-local** time; Render runs in UTC.
- **Wrong number:**
  - The first hour of the start day (WAT) is excluded.
  - The last hour of the end day spills into the next day.
  - The final second (23:59:59.xxx) is excluded.
- **Fix:** use half-open `[startLagosMidnight, nextDayLagosMidnight)` ranges built from one helper.

---

## B. Cost and success

### AN-05 · High · Cost is a hard-coded ₦100 in at least five places; the configured costs are ignored
- **Evidence**
  - The cost is set to `100` at:
    - `tracker:27-41`, where `calculateCost` returns 100 on success and 0 otherwise;
    - `analytics.cjs:151,157` (overview provider costs);
    - `:410-418` (daily usage);
    - `:817` (attribution fallback);
    - `:1001-1002` (cost tracking);
    - `:1546-1548` (export).
  - `apps/backend/server-utils/costCalculator.cjs:14-19` reads per-type costs from the environment (e.g. BVN 50), but it is used only at `identity.cjs:4453`.
- **Wrong number:** spend is always `successCount × ₦100`. A BVN lookup that costs ₦50, or a CAC lookup priced differently, is over- or under-stated. A tariff change never shows up.
- **Fix:** write the real `cost` (from `costCalculator`, keyed by provider and type) onto each `api-usage-logs` row at call time. Sum the stored cost everywhere and never recompute it.

### AN-06 · High · Paid "no match" lookups are recorded as free failures; "success rate" is really a match rate
- **Evidence**
  - In `identity.cjs` (2946, 2964, 3142, 3160, 4897, 4924, 5020, 5040), the tracker is called with `success: matchResult.matched`.
  - A lookup that reached the provider (and was billed) but whose data did not match is recorded as `success:false`, cost 0.
- **Wrong number**
  - Spend is under-stated by ₦100 (or the real tariff) for every mismatch.
  - The "success rate" mixes two different things: provider availability and customer data quality.
- **Fix:** record `providerStatus` (ok, error or timeout), `billable` and `matchResult` separately. Cost is billable × tariff. Show the match rate and the availability rate as two metrics.

### AN-07 · Medium · Four different cost formulas
- **Evidence:** overview (`:171-174`), cost tracking (`:1001-1002`), attribution (`:817`, which uses `calls × 100` including failures) and export (`:1546-1548`, which includes failures) each compute cost differently.
- **Wrong number:** the same month shows different spend on the overview card, the cost tab, the per-user table and the CSV.
- **Fix:** keep one cost field per row (AN-05) and one aggregation function.

### AN-18 · Medium · Cache hits are not counted at all
- **Evidence:** `verification.cjs:271-298` returns the cached `verified-identities` record without calling the tracker.
- **Wrong number:** lookup volume is under-stated, and so is the abuse signal (S-02 harvesting via the cache is invisible). Cost is correctly zero, but the absence of rows hides the activity.
- **Fix:** log cache hits with `billable:false, source:'cache'`.

### AN-21 · Low · Budget defaults and warning text are static
- **Evidence:**
  - `AAPI:143` and `analytics.cjs:958-960,1090,1190` default the budget to ₦100,000.
  - `AAPI:212-214` uses `||` fallbacks, so a threshold set to `0` becomes the default.
  - The warning copy is fixed text, not derived from the saved budget.
- **Wrong number:** an unset budget silently shows ₦100,000, and a deliberate 0% alert threshold cannot be saved.
- **Fix:** keep the budget in one config doc; when it is absent, show "no budget set"; use `??`.

### AN-22 · Low · Mock provider calls are tracked like real ones
- **Evidence:** `server.js:79-85` enables mock providers via the environment, and `logVerificationComplete` (`server.js:385-437`) and the tracker do not distinguish them.
- **Wrong number:** a staging or test run adds ₦100 per mock success to spend.
- **Fix:** tag `mock:true` and exclude these rows from cost.

### AN-30 · Medium · Google Document AI usage and cost are never tracked
- **Evidence:** `apps/backend/src/routes/documentAi.cjs` calls the processor without any tracker or log write.
- **Wrong number:** a real Google Cloud spend line, which guests can trigger (S-23), shows ₦0 and 0 calls.
- **Fix:** log each call with pages processed and the price per page.

---

## C. Counting and lost updates

### AN-04 · High · Counters lose concurrent increments
- **Evidence:** `tracker:142-150` (daily) and `:171-179` (monthly) read the document, add 1 in memory and write it back, with no transaction and no `FieldValue.increment`. Bulk verification runs calls in parallel.
- **Wrong number:** during bulk runs, totals are lower than the real number of calls (and lower than the provider's invoice).
- **Fix:** use `FieldValue.increment(1)` / `increment(cost)`, or drop the counters and aggregate the logs.

### AN-16 · Medium · One verification is logged two or three times
- **Evidence:**
  - `verification.cjs:309-323` writes a `pending` attempt and later the final one.
  - `guestProtection.cjs:203-213` writes an extra mismatch log.
  - `logVerificationComplete` (`server.js:385-437`) also writes.
- **Wrong number:** the audit-log view and export count about 2–3 rows per lookup, so attempt counts and per-user activity are inflated.
- **Fix:** use one row per attempt with a `correlationId`, updated in place.

### AN-17 · Medium · Attribution comes from the request body
- **Evidence:** `verification.cjs:245` takes `userId/userEmail` from the body; the submission limiter is also keyed on it (`rateLimits.cjs:48-53`).
- **Wrong number:** per-user usage can be attributed to anyone the caller names. Real users can look clean while a forged name carries the load.
- **Fix:** use `req.user` only (also S-11).

### AN-31 · Medium · Events Log total is invented
- **Evidence:** `events.cjs:185-199` sets `totalCount = page*limit+1` when more results exist.
- **Wrong number:** "1–25 of 26" while about 120 events exist (F10).
- **Fix:** use a `count()` aggregate query with the same filters.

---

## D. User and broker attribution

### AN-13 · Medium · Attribution reads only the first 10,000 rows
- **Evidence:** `analytics.cjs:616,629` have `limit(10000)`. `hitLimit` is computed (`:865`) but the UI never shows it.
- **Wrong number:** once a month passes 10k calls, the per-user and per-broker tables silently drop the rest.
- **Fix:** aggregate on the server with cursor paging, or keep per-user counters updated with `increment`; show a "partial" flag.

### AN-14 · Medium · Calls without a list are "unknown"; a list is credited to its first user only
- **Evidence:** `tracker:51-58` returns `'unknown'` when `listId` is null (all autofill and self-service calls). `analytics.cjs:641` groups them under `listId 'unknown'`. `:721-725` attributes a list to the first user seen ("first user wins").
- **Wrong number:** most customer-driven usage sits in one "unknown" bucket, and a list shared by two brokers is credited entirely to one of them.
- **Fix:** attribute by the authenticated uid and list owner, recorded at call time.

### AN-15 · Low · Unknown roles are shown as "broker"
- **Evidence:** `analytics.cjs:778,801` default the role to `'broker'`.
- **Wrong number:** customer, admin and guest usage is reported as broker usage.
- **Fix:** default to `'unknown'` and record the role at call time.

---

## E. Audit-log view and export

### AN-12 · High · Audit logs truncated at 1,000 rows before filtering
- **Evidence:** `Page:74` requests `limit=10000`. The server applies `Math.min(limit, 1000)` (`analytics.cjs:1644,1653`), filters to `api_call/verification_attempt` (`:1679`), and then filters provider and status in memory (~`:1705-1712`).
- **Wrong number:** the view and export contain at most 1,000 rows of the period, *then* filtered. Filtering for "failed" can show 12 rows when there were 300.
- **Fix:** filter in the query and paginate with cursors; export via a server job that streams all rows.

### AN-19 · Low · Refresh and real-time polling are misleading and costly
- **Evidence**
  - `AAPI:49-77` caches every response for 2 minutes, so "Refresh" can show stale data.
  - `Page:62` calls `useRealtimeUpdates(30000)` without `onUpdate`, so nothing re-fetches.
  - The hook sends `HEAD /overview` every 30 s (`useRealtimeUpdates.ts:66-79`). That runs the full overview **and writes an audit event** each time (`analytics.cjs:97-108`).
- **Wrong number:**
  - The "live" indicator is shown but the data never updates.
  - The audit log fills with about 120 "viewed analytics" events per hour per open tab.
- **Fix:** bypass the cache on Refresh; remove polling (or add a cheap `/health` endpoint); log views once per session.

### AN-20 · Low · Reports say they were generated by "admin@example.com"
- **Evidence:** `Page:404` hard-codes the author.
- **Wrong number:** every exported report names a non-existent author, which is bad for audit evidence.
- **Fix:** use the signed-in user's email and name.

---

## F. Health widgets

### AN-23 · Medium · Error rate is always 0
- **Evidence:** `apps/backend/server-utils/healthMonitor.cjs:406-417` queries audit logs by `timestamp` and checks `success`/`status`. The audit logger writes `createdAt` and `result` (`auditLogger.cjs:96-112`).
- **Wrong number:** the dashboard shows "Error rate 0%" during outages.
- **Fix:** query `createdAt` and `result`, and add a test with a seeded failure.

### AN-24 · Medium · API usage health is always 0
- **Evidence:** `healthMonitor.cjs:463-474` queries `api-usage` by `timestamp` and `service`; those fields do not exist (the monthly docs have `month`, `totalCalls`, …).
- **Wrong number:** "0 calls today" on the health card.
- **Fix:** read the daily usage doc for today's Lagos date (or the aggregation from AN-03).

### AN-29 · Medium · Dashboard counts fail silently; health calls return 403 for most roles
- **Evidence:**
  - `useDash:89-97` `safeGetDocs` returns 0 on any error (permission, network, missing index).
  - `useDash:289` downloads full collections to count them.
  - `useDash:379-403` call admin-only health routes for every staff role (F5).
- **Wrong number:** a permission error shows "0 submissions" instead of an error. Compliance and claims see 0 or console errors on health.
- **Fix:** use server `count()` endpoints; surface errors; request widgets by role.

---

## G. Submission counts on the admin dashboard

### AN-25 · Medium · "Claims" cards use 14 collections
- **Evidence:** `useDash:110-115` counts 14 claim collections. The platform has 26 claim forms (36 collections in `server.js:1820-1870` `ALLOWED_COLLECTIONS`).
- **Wrong number:** totals and pending counts exclude the agricultural claims (6), Smart claims (5) and NEM Home, among others.
- **Fix:** derive collections from one registry (`ALLOWED_COLLECTIONS` → Form CMS) and serve counts from the backend.

### AN-26 · Medium · Chart and cards disagree; NFIU and agricultural are missing
- **Evidence:**
  - The chart list (`useDash:54-77`) has 20 claim collections, different from the cards' 14.
  - KYC counts use 2 collections and CDD uses 5 (`:126,137-139`).
  - NFIU is counted nowhere.
- **Wrong number:** "Claims this month" on the chart ≠ the card. KYC + CDD + NFIU totals omit NFIU entirely.
- **Fix:** same as AN-25.

### AN-27 · Low · "Recent submissions" come from only five claim types
- **Evidence:** `useDash:155`.
- **Wrong number:** a new Fire or Livestock claim never appears in "Recent", even when it is the newest submission.
- **Fix:** a server endpoint that merges recent submissions across the registry, ordered by a real Timestamp `createdAt` (L-07).

### AN-28 · Low · Status buckets are wrong
- **Evidence:**
  - `useDash:189` counts `pending/processing` as pending.
  - `:192` counts `approved` as approved.
  - `claimLifecycle.cjs:73-85` writes legacy `approved` for `offer_issued`, so offers count as approvals.
  - Other lifecycle states (`awaiting_info`, `assessment`, …) are in neither bucket.
- **Wrong number:** "Approved" includes claims that have only been offered. "Pending" omits claims waiting on the customer.
- **Fix:** bucket by lifecycle stage.

---

## Fix order

| When | Items |
|---|---|
| Now | AN-09 (date serialisation, shared with F1), AN-04 (increment), AN-05/AN-06 (store real cost and billable per row), AN-01/AN-02 (send real filters, or hide them), AN-23/AN-24 (health fields) |
| Next | AN-03, AN-07, AN-10, AN-11, AN-12, AN-13, AN-16, AN-17, AN-18, AN-25–AN-31: one server aggregation module over a canonical collection registry, Lagos-time ranges, `count()`/`sum()` aggregates |
| Later | AN-08 (response-time and trend metrics), AN-14/AN-15 (attribution model), AN-19–AN-22 (polish) |
