'use strict';

/**
 * One place that turns verification call rows (`api-usage-logs`) into the numbers on the analytics
 * screens, plus Lagos-time day keys. Pure functions, so every number is unit-tested
 * (server-utils/__tests__/usageMetrics.test.cjs). See redesign/ANALYTICS-BUGS.md.
 *
 * Rules:
 * - Cost is the `cost` stored on the row when the call was made. Rows written before that field
 *   existed fall back to the old tariff (₦100 per successful call, ₦0 otherwise). Mock lookups
 *   (`mock: true`) always cost ₦0 (AN-22).
 * - A row counts as successful only when `success === true`. That is the lookup outcome ("did the
 *   customer's details match"). Whether the provider answered is `providerStatus` ('ok' or
 *   'error'): a billed lookup that did not match is `success:false, providerStatus:'ok'` (AN-06).
 * - Answers served from our own cache (`source: 'cache'`) are counted as `cacheHits`, never as
 *   provider calls, and cost nothing (AN-18).
 * - Days and months are Lagos time (WAT, UTC+1, no daylight saving), so a call at 00:30 WAT is
 *   counted on that day, not the day before.
 */

const { LEGACY_TARIFF } = require('./costCalculator.cjs');
const { attributionKey } = require('./usageAttribution.cjs');
const LAGOS_OFFSET_MS = 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** 'YYYY-MM-DD' for the Lagos calendar day of an instant. */
function lagosDateKey(date = new Date()) {
  return new Date(date.getTime() + LAGOS_OFFSET_MS).toISOString().slice(0, 10);
}

/** 'YYYY-MM' for the Lagos calendar month of an instant. */
function lagosMonthKey(date = new Date()) {
  return lagosDateKey(date).slice(0, 7);
}

/** The instant a Lagos calendar day ('YYYY-MM-DD') starts. */
function lagosDayStart(dateKey) {
  return new Date(Date.parse(`${dateKey}T00:00:00Z`) - LAGOS_OFFSET_MS);
}

/**
 * Half-open range [start, end) covering the Lagos days startKey..endKey inclusive, for queries on
 * a Timestamp field: use `>= start` and `< end`.
 */
function lagosRange(startKey, endKey) {
  return { start: lagosDayStart(startKey), end: new Date(lagosDayStart(endKey).getTime() + DAY_MS) };
}

/** First and last day of a 'YYYY-MM' month as date keys. */
function monthDateRange(month) {
  const [y, m] = month.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { startDate: `${month}-01`, endDate: `${month}-${String(last).padStart(2, '0')}` };
}

/** Every date key from startKey to endKey inclusive. */
function eachDateKey(startKey, endKey) {
  const keys = [];
  for (let t = Date.parse(`${startKey}T00:00:00Z`); t <= Date.parse(`${endKey}T00:00:00Z`); t += DAY_MS) {
    keys.push(new Date(t).toISOString().slice(0, 10));
  }
  return keys;
}

/**
 * The period of the same length that ends the day before startKey, e.g. 1-15 Mar -> 15-29 Feb
 * (leap year), for "vs previous period" changes.
 */
function previousRange(startKey, endKey) {
  const days = eachDateKey(startKey, endKey).length;
  const prevEnd = Date.parse(`${startKey}T00:00:00Z`) - DAY_MS;
  const prevStart = prevEnd - (days - 1) * DAY_MS;
  const key = t => new Date(t).toISOString().slice(0, 10);
  return { startDate: key(prevStart), endDate: key(prevEnd) };
}

/** What one call cost, in Naira. */
function rowCost(row) {
  if (row.mock === true) return 0;
  const stored = Number(row.cost);
  if (row.cost !== undefined && row.cost !== null && Number.isFinite(stored)) return stored;
  return row.success === true ? LEGACY_TARIFF[row.apiProvider] || 0 : 0;
}

/**
 * Keep rows matching the screen's filters. provider: 'datapro' | 'verifydata' | 'all';
 * status: 'success' | 'failed' | 'all'. Unknown values do not filter.
 */
function filterRows(rows, { provider, status } = {}) {
  return rows.filter(row => {
    if (provider && provider !== 'all' && row.apiProvider !== provider) return false;
    if (status === 'success' && row.success !== true) return false;
    if ((status === 'failed' || status === 'failure') && row.success === true) return false;
    return true;
  });
}

/** True when the row is an answer from our own cache, not a provider call. */
const isCacheHit = row => row.source === 'cache';

/**
 * Did the provider answer? Rows with `providerStatus` say so; older rows did not record it, so
 * a failed row is counted as a provider failure (the old, pessimistic reading).
 */
function providerAnswered(row) {
  if (row.providerStatus) return row.providerStatus === 'ok';
  return row.success === true;
}

const round2 = n => Math.round(n * 100) / 100;
const percent = (part, whole) => (whole > 0 ? round2((part / whole) * 100) : 0);

/** Totals, provider split and cost for a set of call rows. Every number comes from the same rows. */
function summariseUsage(rows) {
  const s = {
    totalCalls: 0, successfulCalls: 0, failedCalls: 0,
    dataproCalls: 0, verifydataCalls: 0, dataproSuccessCalls: 0, verifydataSuccessCalls: 0,
    dataproCost: 0, verifydataCost: 0, totalCost: 0,
    cacheHits: 0, providerErrors: 0, mockCalls: 0,
  };
  for (const row of rows) {
    if (isCacheHit(row)) { s.cacheHits++; continue; }
    const ok = row.success === true;
    const cost = rowCost(row);
    s.totalCalls++;
    if (ok) s.successfulCalls++; else s.failedCalls++;
    if (!providerAnswered(row)) s.providerErrors++;
    if (row.mock === true) s.mockCalls++;
    s.totalCost += cost;
    if (row.apiProvider === 'datapro' || row.apiProvider === 'verifydata') {
      s[`${row.apiProvider}Calls`]++;
      if (ok) s[`${row.apiProvider}SuccessCalls`]++;
      s[`${row.apiProvider}Cost`] += cost;
    }
  }
  return {
    ...s,
    successRate: percent(s.successfulCalls, s.totalCalls),
    failureRate: percent(s.failedCalls, s.totalCalls),
    // Share of calls the provider answered, whether or not the customer's details matched.
    availabilityRate: percent(s.totalCalls - s.providerErrors, s.totalCalls),
  };
}

/** One summary per Lagos day from startKey to endKey, zero-filled. Rows are grouped by their `date` key. */
function summariseByDay(rows, startKey, endKey) {
  const byDay = new Map();
  for (const row of rows) {
    if (!byDay.has(row.date)) byDay.set(row.date, []);
    byDay.get(row.date).push(row);
  }
  return eachDateKey(startKey, endKey).map(date => {
    const { successRate, failureRate, availabilityRate, ...counts } = summariseUsage(byDay.get(date) || []);
    return { date, ...counts };
  });
}

/**
 * Rows grouped by who each call is credited to (usageAttribution.attributionKey): the account,
 * else the guest session, else the email the guest typed, else 'unknown'. Every call is credited
 * to exactly one group (AN-14).
 */
function groupByUser(rows) {
  const byUser = new Map();
  for (const row of rows) {
    const userId = attributionKey(row);
    if (!byUser.has(userId)) byUser.set(userId, []);
    byUser.get(userId).push(row);
  }
  return byUser;
}

/** Percentage change from `before` to `now`; 0 when there is nothing to compare with. */
function percentChange(now, before) {
  return before > 0 ? round2(((now - before) / before) * 100) : 0;
}

/**
 * Error rate over verification audit-log rows (`verification-audit-logs`). Only finished
 * `verification_attempt` rows count (the 'pending' row written before the lookup is not an
 * outcome, AN-16); a row failed when its `result` is not 'success'.
 */
function summariseErrorRate(auditRows) {
  const attempts = auditRows.filter(row => row.eventType === 'verification_attempt' && row.result !== 'pending');
  const failed = attempts.filter(row => row.result !== 'success').length;
  const total = attempts.length;
  return { errorRate: total > 0 ? failed / total : 0, total, failed };
}

module.exports = {
  lagosDateKey,
  lagosMonthKey,
  lagosDayStart,
  lagosRange,
  monthDateRange,
  eachDateKey,
  previousRange,
  rowCost,
  isCacheHit,
  providerAnswered,
  filterRows,
  summariseUsage,
  summariseByDay,
  groupByUser,
  percentChange,
  summariseErrorRate,
};
