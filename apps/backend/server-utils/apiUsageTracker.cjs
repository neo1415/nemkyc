/**
 * API Usage Tracker
 * 
 * Tracks Datapro and VerifyData API calls for cost monitoring and alerting.
 * Stores usage data in Firestore collection: api-usage
 * 
 * Features:
 * - Track API calls per day/month
 * - Store success/failure counts
 * - Calculate costs based on API pricing
 * - Alert when approaching limits
 * - Generate usage reports
 */

const admin = require('./firebaseAdminCompat.cjs');
const { lagosDateKey, lagosMonthKey, monthDateRange, summariseUsage, filterRows } = require('./usageMetrics.cjs');
const { providerTariff } = require('./costCalculator.cjs');
const mockIdentityProviders = require('../src/lib/mockIdentityProviders.cjs');

/**
 * What one provider call costs, in Naira (AN-05).
 *
 * The price comes from costCalculator (NIN_VERIFICATION_COST / CAC_VERIFICATION_COST in the
 * environment, default ₦100 each), so a tariff change is one setting. It is charged only when the
 * call is billable: the provider answered with a record, whether or not it matched the customer's
 * details (AN-06). An outage or "not found" is free.
 *
 * @param {string} apiProvider - 'datapro' (NIN) or 'verifydata' (CAC)
 * @param {boolean} billable - Whether the provider billed for this call
 * @returns {number} Cost in Naira
 */
function calculateCost(apiProvider, billable) {
  return billable ? providerTariff(apiProvider) : 0;
}

/**
 * Look up broker information from listId
 * 
 * @param {Object} db - Firestore database instance
 * @param {string} listId - Identity list ID
 * @returns {Promise<{userId: string, userName: string, userEmail: string}>} Broker information
 */
async function lookupBrokerInfo(db, listId) {
  try {
    if (!listId) {
      return {
        userId: 'unknown',
        userName: 'Unknown User',
        userEmail: 'unknown'
      };
    }
    
    // Query identity-lists collection to get the broker who created the list
    const listDoc = await db.collection('identity-lists').doc(listId).get();
    
    if (!listDoc.exists) {
      return {
        userId: 'unknown',
        userName: 'Unknown User',
        userEmail: 'unknown'
      };
    }
    
    const listData = listDoc.data();
    const createdBy = listData.createdBy;
    
    if (!createdBy) {
      return {
        userId: 'unknown',
        userName: 'Unknown User',
        userEmail: 'unknown'
      };
    }
    
    // Query userroles collection to get broker name and email
    const userDoc = await db.collection('userroles').doc(createdBy).get();
    
    if (!userDoc.exists) {
      return {
        userId: createdBy,
        userName: 'Unknown User',
        userEmail: 'unknown'
      };
    }
    
    const userData = userDoc.data();
    
    return {
      userId: createdBy,
      userName: userData.name || userData.displayName || 'Unknown User',
      userEmail: userData.email || 'unknown'
    };
    
  } catch (error) {
    console.error('[APIUsageTracker] Error looking up broker info:', error);
    return {
      userId: 'unknown',
      userName: 'Unknown User',
      userEmail: 'unknown'
    };
  }
}

/**
 * Record one provider call: bump the daily and monthly counters and write one row to
 * `api-usage-logs` (the rows the analytics screens add up).
 *
 * Counters use FieldValue.increment, so calls finishing at the same moment (bulk runs) are not
 * lost (AN-04). Day and month keys are Lagos time (AN-10). Times are server timestamps.
 */
async function trackAPICall(db, { apiProvider, apiType, maskedField, maskedValue }, callData) {
  const { FieldValue } = admin.firestore;
  const dateKey = lagosDateKey(new Date());
  const monthKey = dateKey.substring(0, 7);
  const success = callData.success === true;
  const brokerInfo = await lookupBrokerInfo(db, callData.listId);
  const now = FieldValue.serverTimestamp();
  const row = buildUsageRow({ apiProvider, apiType, maskedField, maskedValue }, callData, brokerInfo);

  const counters = {
    apiProvider,
    apiType,
    totalCalls: FieldValue.increment(1),
    successCalls: FieldValue.increment(success ? 1 : 0),
    failedCalls: FieldValue.increment(success ? 0 : 1),
    lastCallAt: now,
    updatedAt: now
  };
  await Promise.all([
    db.collection('api-usage').doc(`${apiProvider}-${dateKey}`).set({ ...counters, period: 'daily', date: dateKey }, { merge: true }),
    db.collection('api-usage').doc(`${apiProvider}-${monthKey}`).set({ ...counters, period: 'monthly', month: monthKey }, { merge: true })
  ]);

  await db.collection('api-usage-logs').add({ ...row, timestamp: now, date: dateKey, month: monthKey });
}

/**
 * The `api-usage-logs` row for one call, without its time fields. Pure, so it is unit-tested.
 *
 * - `success`: did the lookup match (the outcome the customer sees).
 * - `providerStatus`: 'ok' when the provider answered with a record, else 'error' (AN-06).
 * - `billable` and `cost`: the provider billed this call; a mismatch is billable, an outage is not.
 *   The cost is stored here and never recomputed (AN-05).
 * - `mock`: the lookup came from the local stand-in provider, so it costs nothing (AN-22).
 * - `httpCalls`: HTTP requests the client sent for this lookup. More than 1 only when it retried
 *   after getting no answer (network error, provider 5xx), which the provider does not bill.
 * - Who (usageAttribution.cjs): `userId` is the list owner for list calls, else the signed-in
 *   person (`actorUid`), else 'unknown'. Guests also carry `guestSessionId` and the name, email
 *   and company they typed (`subject*`), so the screens can name them and later link the row.
 */
function buildUsageRow({ apiProvider, apiType, maskedField, maskedValue }, callData, brokerInfo) {
  const success = callData.success === true;
  const billable = callData.billable === undefined ? success : callData.billable === true;
  const mock = mockIdentityProviders.isEnabled();
  const owner = brokerInfo.userId !== 'unknown' ? brokerInfo : null;
  const actorUid = callData.actorUid || null;
  // 'customer_link' (the customer opened the list's link) or 'bulk' (staff ran the list);
  // calls with no list are 'user' (signed in) or 'guest'.
  const actorType = owner ? callData.actorType || 'customer_link' : actorUid ? 'user' : 'guest';
  // callCost() is the one place that knows mock lookups are free.
  return {
    apiProvider,
    apiType,
    [maskedField]: maskedValue,
    success,
    providerStatus: (billable || success) ? 'ok' : 'error',
    billable,
    mock,
    source: 'provider',
    errorCode: callData.errorCode || null,
    httpCalls: mock ? 0 : Number.isInteger(callData.httpCalls) && callData.httpCalls > 0 ? callData.httpCalls : 1,
    userId: owner ? owner.userId : actorUid || 'unknown',
    userName: owner ? owner.userName : callData.actorName || callData.actorEmail || null,
    userEmail: owner ? owner.userEmail : callData.actorEmail || null,
    actorType,
    actorUid,
    guestSessionId: callData.guestSessionId || null,
    subjectName: callData.subjectName || null,
    subjectEmail: callData.subjectEmail || null,
    subjectCompany: callData.subjectCompany || null,
    listId: callData.listId || null,
    entryId: callData.entryId || null,
    cost: callCost(apiProvider, billable)
  };
}

/** calculateCost, except that lookups answered by the local mock provider cost nothing (AN-22). */
function callCost(apiProvider, billable) {
  return mockIdentityProviders.isEnabled() ? 0 : calculateCost(apiProvider, billable);
}

/**
 * Record an answer served from our own cache (AN-18): no provider call, no cost, but visible, so
 * lookup volume and harvesting through the cache show up. Attributed like a provider call. Never
 * throws.
 *
 * @param {Object} callData - { apiProvider, maskedValue, actorUid, actorEmail, actorName,
 *   guestSessionId, subjectName, subjectEmail, subjectCompany }
 */
async function trackCacheHit(db, callData) {
  try {
    const { FieldValue } = admin.firestore;
    const dateKey = lagosDateKey(new Date());
    const isNin = callData.apiProvider === 'datapro';
    const row = buildUsageRow(
      {
        apiProvider: callData.apiProvider,
        apiType: isNin ? 'nin_verification' : 'cac_verification',
        maskedField: isNin ? 'ninMasked' : 'rcNumberMasked',
        maskedValue: callData.maskedValue,
      },
      { ...callData, success: true, billable: false, listId: null, entryId: null },
      { userId: 'unknown' }
    );
    await db.collection('api-usage-logs').add({
      ...row,
      mock: false,
      source: 'cache',
      httpCalls: 0,
      cost: 0,
      timestamp: FieldValue.serverTimestamp(),
      date: dateKey,
      month: dateKey.substring(0, 7)
    });
  } catch (error) {
    console.error('[APIUsageTracker] Error tracking cache hit:', error);
  }
}

/**
 * Track a Datapro (NIN) API call. Never throws: tracking must not break verification.
 *
 * @param {Object} db - Firestore database instance
 * @param {Object} callData - { nin (masked), success, errorCode, userId, listId, entryId }
 */
async function trackDataproAPICall(db, callData) {
  try {
    await trackAPICall(db, { apiProvider: 'datapro', apiType: 'nin_verification', maskedField: 'ninMasked', maskedValue: callData.nin }, callData);
    console.log(`[APIUsageTracker] Tracked Datapro API call: ${callData.success ? 'SUCCESS' : 'FAILED'}`);
  } catch (error) {
    console.error('[APIUsageTracker] Error tracking Datapro API call:', error);
  }
}

/**
 * Track a VerifyData (CAC) API call. Never throws: tracking must not break verification.
 *
 * @param {Object} db - Firestore database instance
 * @param {Object} callData - { rcNumber (masked), success, errorCode, userId, listId, entryId }
 */
async function trackVerifydataAPICall(db, callData) {
  try {
    await trackAPICall(db, { apiProvider: 'verifydata', apiType: 'cac_verification', maskedField: 'rcNumberMasked', maskedValue: callData.rcNumber }, callData);
    console.log(`[APIUsageTracker] Tracked VerifyData API call: ${callData.success ? 'SUCCESS' : 'FAILED'}`);
  } catch (error) {
    console.error('[APIUsageTracker] Error tracking VerifyData API call:', error);
  }
}

/**
 * Get API usage statistics for a date range
 * 
 * @param {Object} db - Firestore database instance
 * @param {string} startDate - Start date (YYYY-MM-DD)
 * @param {string} endDate - End date (YYYY-MM-DD)
 * @param {string} apiProvider - API provider ('datapro' or 'verifydata', optional - returns both if not specified)
 * @returns {Promise<Object>} Usage statistics
 */
async function getAPIUsageStats(db, startDate, endDate, apiProvider = null) {
  try {
    let query = db.collection('api-usage')
      .where('period', '==', 'daily')
      .where('date', '>=', startDate)
      .where('date', '<=', endDate)
      .orderBy('date', 'asc');
    
    if (apiProvider) {
      query = db.collection('api-usage')
        .where('apiProvider', '==', apiProvider)
        .where('period', '==', 'daily')
        .where('date', '>=', startDate)
        .where('date', '<=', endDate)
        .orderBy('date', 'asc');
    }
    
    const usageSnapshot = await query.get();
    
    if (apiProvider) {
      // Return stats for single provider
      let totalCalls = 0;
      let successCalls = 0;
      let failedCalls = 0;
      const dailyStats = [];
      
      usageSnapshot.forEach(doc => {
        const data = doc.data();
        totalCalls += data.totalCalls || 0;
        successCalls += data.successCalls || 0;
        failedCalls += data.failedCalls || 0;
        
        dailyStats.push({
          date: data.date,
          totalCalls: data.totalCalls || 0,
          successCalls: data.successCalls || 0,
          failedCalls: data.failedCalls || 0,
          successRate: data.totalCalls > 0 
            ? Math.round((data.successCalls / data.totalCalls) * 100) 
            : 0
        });
      });
      
      return {
        apiProvider,
        startDate,
        endDate,
        totalCalls,
        successCalls,
        failedCalls,
        successRate: totalCalls > 0 ? Math.round((successCalls / totalCalls) * 100) : 0,
        dailyStats
      };
    } else {
      // Return stats for all providers
      const statsByProvider = {
        datapro: {
          apiProvider: 'datapro',
          startDate,
          endDate,
          totalCalls: 0,
          successCalls: 0,
          failedCalls: 0,
          dailyStats: []
        },
        verifydata: {
          apiProvider: 'verifydata',
          startDate,
          endDate,
          totalCalls: 0,
          successCalls: 0,
          failedCalls: 0,
          dailyStats: []
        }
      };
      
      usageSnapshot.forEach(doc => {
        const data = doc.data();
        const provider = data.apiProvider;
        
        if (statsByProvider[provider]) {
          statsByProvider[provider].totalCalls += data.totalCalls || 0;
          statsByProvider[provider].successCalls += data.successCalls || 0;
          statsByProvider[provider].failedCalls += data.failedCalls || 0;
          
          statsByProvider[provider].dailyStats.push({
            date: data.date,
            totalCalls: data.totalCalls || 0,
            successCalls: data.successCalls || 0,
            failedCalls: data.failedCalls || 0,
            successRate: data.totalCalls > 0 
              ? Math.round((data.successCalls / data.totalCalls) * 100) 
              : 0
          });
        }
      });
      
      // Calculate success rates
      Object.keys(statsByProvider).forEach(provider => {
        const stats = statsByProvider[provider];
        stats.successRate = stats.totalCalls > 0 
          ? Math.round((stats.successCalls / stats.totalCalls) * 100) 
          : 0;
      });
      
      return statsByProvider;
    }
    
  } catch (error) {
    console.error('[APIUsageTracker] Error fetching usage stats:', error);
    throw error;
  }
}

/**
 * Monthly API usage summary, added up from the call rows (`api-usage-logs`) like every analytics
 * screen, so the cost is the stored cost of each call, not calls times a fixed price (AN-05, AN-07).
 *
 * @param {Object} db - Firestore database instance
 * @param {string} month - Month (YYYY-MM, Lagos time)
 * @param {string} apiProvider - 'datapro' or 'verifydata' (optional: returns both)
 * @returns {Promise<Object>} One summary, or one per provider
 */
async function getMonthlyUsageSummary(db, month, apiProvider = null) {
  try {
    const { startDate, endDate } = monthDateRange(month);
    const snapshot = await db.collection('api-usage-logs')
      .where('date', '>=', startDate)
      .where('date', '<=', endDate)
      .get();
    const rows = snapshot.docs.map(doc => doc.data());

    const summarise = provider => {
      const s = summariseUsage(filterRows(rows, { provider }));
      return {
        apiProvider: provider,
        month,
        totalCalls: s.totalCalls,
        successCalls: s.successfulCalls,
        failedCalls: s.failedCalls,
        successRate: Math.round(s.successRate),
        estimatedCost: s.totalCost,
        currency: 'NGN'
      };
    };

    if (apiProvider) return summarise(apiProvider);
    return { datapro: summarise('datapro'), verifydata: summarise('verifydata') };
  } catch (error) {
    console.error('[APIUsageTracker] Error fetching monthly summary:', error);
    throw error;
  }
}

/**
 * Check if usage is approaching limits and send alerts
 * 
 * @param {Object} db - Firestore database instance
 * @param {string} apiProvider - API provider ('datapro' or 'verifydata')
 * @param {number} monthlyLimit - Monthly call limit
 * @param {number} alertThreshold - Percentage threshold for alerts (default: 80)
 * @returns {Promise<Object>} Alert status
 */
async function checkUsageLimits(db, apiProvider, monthlyLimit = 10000, alertThreshold = 80) {
  try {
    const currentMonth = lagosMonthKey(new Date()); // YYYY-MM, Lagos time (AN-10)
    
    const summary = await getMonthlyUsageSummary(db, currentMonth, apiProvider);
    const usagePercent = (summary.totalCalls / monthlyLimit) * 100;
    
    const alert = {
      apiProvider,
      month: currentMonth,
      totalCalls: summary.totalCalls,
      monthlyLimit,
      usagePercent: Math.round(usagePercent),
      shouldAlert: usagePercent >= alertThreshold,
      alertLevel: usagePercent >= 95 ? 'critical' : usagePercent >= alertThreshold ? 'warning' : 'normal',
      message: null
    };
    
    if (usagePercent >= 95) {
      alert.message = `CRITICAL: ${apiProvider.toUpperCase()} API usage at ${alert.usagePercent}% of monthly limit (${summary.totalCalls}/${monthlyLimit} calls)`;
      console.error(`[APIUsageTracker] ${alert.message}`);
    } else if (usagePercent >= alertThreshold) {
      alert.message = `WARNING: ${apiProvider.toUpperCase()} API usage at ${alert.usagePercent}% of monthly limit (${summary.totalCalls}/${monthlyLimit} calls)`;
      console.warn(`[APIUsageTracker] ${alert.message}`);
    }
    
    return alert;
    
  } catch (error) {
    console.error('[APIUsageTracker] Error checking usage limits:', error);
    throw error;
  }
}

module.exports = {
  trackDataproAPICall,
  trackVerifydataAPICall,
  trackCacheHit,
  buildUsageRow,
  callCost,
  getAPIUsageStats,
  getMonthlyUsageSummary,
  checkUsageLimits,
  calculateCost,
  lookupBrokerInfo
};
