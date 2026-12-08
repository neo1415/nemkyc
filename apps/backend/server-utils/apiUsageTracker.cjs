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
const { lagosDateKey } = require('./usageMetrics.cjs');

/**
 * Calculate cost for an API call
 * 
 * Based on updated pricing policy:
 * - Datapro: ₦100 per successful verification
 * - VerifyData: ₦100 per successful verification
 * - Failed verifications: ₦0 (no charge)
 * 
 * @param {string} apiProvider - API provider ('datapro' or 'verifydata')
 * @param {boolean} success - Whether the call succeeded
 * @returns {number} Cost in Naira (₦100 for successful calls, ₦0 for failed calls)
 */
function calculateCost(apiProvider, success) {
  // Only charge for successful verifications
  // Failed verifications cost ₦0
  if (!success) {
    return 0;
  }
  
  // Both Datapro and VerifyData cost ₦100 per successful verification
  if (apiProvider === 'datapro') {
    return 100;
  } else if (apiProvider === 'verifydata') {
    return 100;
  }
  
  return 0;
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
  const cost = calculateCost(apiProvider, success);
  const brokerInfo = await lookupBrokerInfo(db, callData.listId);
  const now = FieldValue.serverTimestamp();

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

  await db.collection('api-usage-logs').add({
    apiProvider,
    apiType,
    [maskedField]: maskedValue,
    success,
    errorCode: callData.errorCode || null,
    userId: brokerInfo.userId,
    userName: brokerInfo.userName,
    userEmail: brokerInfo.userEmail,
    listId: callData.listId || null,
    entryId: callData.entryId || null,
    cost,
    timestamp: now,
    date: dateKey,
    month: monthKey
  });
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
 * Get monthly API usage summary
 * 
 * @param {Object} db - Firestore database instance
 * @param {string} month - Month (YYYY-MM)
 * @param {string} apiProvider - API provider ('datapro' or 'verifydata', optional - returns both if not specified)
 * @returns {Promise<Object>} Monthly usage summary
 */
async function getMonthlyUsageSummary(db, month, apiProvider = null) {
  try {
    if (apiProvider) {
      // Get summary for specific provider
      const monthlyDocId = `${apiProvider}-${month}`;
      const monthlyDoc = await db.collection('api-usage').doc(monthlyDocId).get();
      
      if (!monthlyDoc.exists) {
        return {
          apiProvider,
          month,
          totalCalls: 0,
          successCalls: 0,
          failedCalls: 0,
          successRate: 0,
          estimatedCost: 0
        };
      }
      
      const data = monthlyDoc.data();
      const totalCalls = data.totalCalls || 0;
      const successCalls = data.successCalls || 0;
      const failedCalls = data.failedCalls || 0;
      
      // Calculate cost: Only successful calls are charged
      // Datapro: ₦100 per successful call
      // VerifyData: ₦100 per successful call
      const costPerCall = 100; // Both providers cost ₦100
      const estimatedCost = successCalls * costPerCall; // Only charge for successful calls
      
      return {
        apiProvider,
        month,
        totalCalls,
        successCalls,
        failedCalls,
        successRate: totalCalls > 0 ? Math.round((successCalls / totalCalls) * 100) : 0,
        estimatedCost,
        currency: 'NGN'
      };
    } else {
      // Get summary for all providers
      const summaries = {};
      
      for (const provider of ['datapro', 'verifydata']) {
        const monthlyDocId = `${provider}-${month}`;
        const monthlyDoc = await db.collection('api-usage').doc(monthlyDocId).get();
        
        if (monthlyDoc.exists) {
          const data = monthlyDoc.data();
          const totalCalls = data.totalCalls || 0;
          const successCalls = data.successCalls || 0;
          const failedCalls = data.failedCalls || 0;
          
          // Calculate cost: Only successful calls are charged
          const costPerCall = 100; // Both providers cost ₦100
          const estimatedCost = successCalls * costPerCall; // Only charge for successful calls
          
          summaries[provider] = {
            apiProvider: provider,
            month,
            totalCalls,
            successCalls,
            failedCalls,
            successRate: totalCalls > 0 ? Math.round((successCalls / totalCalls) * 100) : 0,
            estimatedCost,
            currency: 'NGN'
          };
        } else {
          summaries[provider] = {
            apiProvider: provider,
            month,
            totalCalls: 0,
            successCalls: 0,
            failedCalls: 0,
            successRate: 0,
            estimatedCost: 0,
            currency: 'NGN'
          };
        }
      }
      
      return summaries;
    }
    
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
    const now = new Date();
    const currentMonth = now.toISOString().substring(0, 7); // YYYY-MM
    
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
  getAPIUsageStats,
  getMonthlyUsageSummary,
  checkUsageLimits,
  calculateCost,
  lookupBrokerInfo
};
