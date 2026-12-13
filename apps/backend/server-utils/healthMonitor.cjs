/**
 * Health Monitoring Service
 * 
 * Monitors the health of external APIs (Datapro, VerifyData) and tracks system metrics.
 * 
 * Features:
 * - Periodic health checks (every 5 minutes)
 * - API status tracking (up/down)
 * - Error rate monitoring
 * - Cost tracking
 * - Alert generation
 * - Firestore persistence
 */

const https = require('https');
const { URL } = require('url');
const { lagosDateKey, monthDateRange, summariseUsage, summariseErrorRate } = require('./usageMetrics.cjs');

// Configuration
const HEALTH_CHECK_INTERVAL = 5 * 60 * 1000; // 5 minutes
const ERROR_RATE_THRESHOLD = 0.10; // 10%
const DATAPRO_API_URL = process.env.DATAPRO_API_URL || 'https://api.datapronigeria.com';
const DATAPRO_SERVICE_ID = process.env.DATAPRO_SERVICE_ID;
const VERIFYDATA_API_URL = process.env.VERIFYDATA_API_URL || 'https://vd.villextra.com';
const VERIFYDATA_SECRET_KEY = process.env.VERIFYDATA_SECRET_KEY;

// In-memory state
let healthCheckInterval = null;
let db = null;

/**
 * Initialize health monitoring
 * @param {object} firestoreDb - Firestore database instance
 */
function initializeHealthMonitor(firestoreDb) {
  db = firestoreDb;
  
  console.log('[HealthMonitor] Initializing health monitoring...');
  
  // Run initial health check
  performHealthCheck();
  
  // Schedule periodic health checks
  healthCheckInterval = setInterval(() => {
    performHealthCheck();
  }, HEALTH_CHECK_INTERVAL);
  
  console.log('[HealthMonitor] Health monitoring initialized. Checks every 5 minutes.');
}

/**
 * Stop health monitoring
 */
function stopHealthMonitor() {
  if (healthCheckInterval) {
    clearInterval(healthCheckInterval);
    healthCheckInterval = null;
    console.log('[HealthMonitor] Health monitoring stopped.');
  }
}

/**
 * The two identity providers. A check never makes a paid lookup:
 *   1. reachability: an HTTPS GET of the provider's base URL with NO credentials. Any HTTP answer
 *      means the host is up and TLS works; only a connection failure or timeout means "down".
 *   2. account state: the outcome of our most recent REAL lookup, read from api-usage-logs
 *      (written by every provider call). A rejected key or empty wallet shows up here in words.
 */
const PROVIDERS = {
  datapro: { label: 'Datapro (NIN)', url: () => DATAPRO_API_URL, configured: () => Boolean(DATAPRO_SERVICE_ID), missing: 'DATAPRO_SERVICE_ID' },
  verifydata: { label: 'VerifyData (CAC)', url: () => VERIFYDATA_API_URL, configured: () => Boolean(VERIFYDATA_SECRET_KEY), missing: 'VERIFYDATA_SECRET_KEY' },
};

/** Error codes that mean our account or key is the problem, with the words staff see. */
const ACCOUNT_PROBLEMS = {
  CREDENTIALS_REJECTED: (label) => `${label} rejected our credentials. Check the key in the server settings.`,
  INVALID_SECRET_KEY: (label) => `${label} rejected our credentials. Check the key in the server settings.`,
  UNAUTHORIZED: (label) => `${label} rejected our credentials. Check the key in the server settings.`,
  INVALID_SERVICE_ID: (label) => `${label} rejected our credentials. Check the key in the server settings.`,
  INSUFFICIENT_BALANCE: (label) => `${label} says our account balance is too low. Top up the account.`,
  NO_ACTIVE_SERVICE: (label) => `${label} says our account has no active service.`,
  CONTACT_ADMINISTRATOR: (label) => `${label} asks us to contact their administrator about our account.`,
};
const OUTAGE_CODES = new Set(['SERVER_ERROR', 'NETWORK_ERROR', 'MAX_RETRIES_EXCEEDED', 'UNEXPECTED_STATUS', 'INVALID_RESPONSE', 'PARSE_ERROR']);

const lastStatus = {}; // service -> status, so an alert is raised once per change, not every 5 minutes

/**
 * Perform health check on both identity providers
 */
async function performHealthCheck() {
  if (!db) {
    console.error('[HealthMonitor] Database not initialized');
    return null;
  }
  
  const timestamp = new Date();
  console.log(`[HealthMonitor] Performing health check at ${timestamp.toISOString()}`);
  const results = {};
  for (const service of Object.keys(PROVIDERS)) {
    results[service] = await checkProvider(service, timestamp);
  }
  return results;
}

/** One HTTPS GET of the base URL, no credentials, no lookup. Resolves { reachable, statusCode, error }. */
function probeReachability(baseUrl, timeoutMs = 10000) {
  return new Promise((resolve) => {
    let target;
    try { target = new URL(baseUrl); } catch { return resolve({ reachable: false, error: 'invalid URL' }); }
    const req = https.request({ hostname: target.hostname, port: target.port || 443, path: '/', method: 'GET', timeout: timeoutMs }, (res) => {
      res.resume();
      resolve({ reachable: true, statusCode: res.statusCode });
    });
    req.on('timeout', () => { req.destroy(new Error('timeout')); });
    req.on('error', (error) => resolve({ reachable: false, error: error.message }));
    req.end();
  });
}

/** The most recent provider calls (newest first), cache hits excluded. */
async function recentProviderCalls(service, limit = 20) {
  const snapshot = await db.collection('api-usage-logs')
    .where('apiProvider', '==', service)
    .orderBy('timestamp', 'desc')
    .limit(limit)
    .get();
  return snapshot.docs.map((doc) => doc.data()).filter((row) => row.source !== 'cache');
}

/**
 * Status of one provider from the probe and the recent calls. Pure, so it is unit-tested.
 * @returns {{ status: 'up'|'down', message: string, errorCode?: string }}
 */
function decideProviderStatus(label, probe, recentCalls) {
  if (!probe.reachable) {
    return { status: 'down', message: `${label} cannot be reached (${probe.error || 'no answer'}).`, errorCode: 'UNREACHABLE' };
  }
  const latest = recentCalls[0];
  if (latest && ACCOUNT_PROBLEMS[latest.errorCode]) {
    return { status: 'down', message: ACCOUNT_PROBLEMS[latest.errorCode](label), errorCode: latest.errorCode };
  }
  const lastThree = recentCalls.slice(0, 3);
  if (lastThree.length === 3 && lastThree.every((row) => OUTAGE_CODES.has(row.errorCode))) {
    return { status: 'down', message: `${label} failed our last three lookups (${lastThree[0].errorCode}).`, errorCode: lastThree[0].errorCode };
  }
  return { status: 'up', message: latest ? `${label} is reachable and our last lookup went through.` : `${label} is reachable. No lookups yet.` };
}

async function checkProvider(service, timestamp) {
  const provider = PROVIDERS[service];
  try {
    if (!provider.configured()) {
      const status = { service, status: 'not_configured', message: `${provider.missing} not configured`, timestamp, responseTime: null };
      await saveHealthStatus(status);
      return status;
    }
    const startTime = Date.now();
    const probe = await probeReachability(provider.url());
    const responseTime = Date.now() - startTime;
    let recent = [];
    try {
      recent = await recentProviderCalls(service);
    } catch (error) {
      console.error(`[HealthMonitor] Could not read recent ${service} calls: ${error.message}`);
    }
    const decision = decideProviderStatus(provider.label, probe, recent);
    const status = { service, ...decision, timestamp, responseTime };
    console.log(`[HealthMonitor] ${provider.label}: ${decision.status.toUpperCase()} - ${decision.message}`);
    await saveHealthStatus(status);
    if (decision.status === 'down' && lastStatus[service] !== `down:${decision.errorCode}`) {
      await generateAlert({ type: 'api_down', service, message: decision.message, timestamp, severity: 'critical' });
    }
    lastStatus[service] = decision.status === 'down' ? `down:${decision.errorCode}` : decision.status;
    return status;
  } catch (error) {
    console.error(`[HealthMonitor] ${service} health check failed: ${error.message}`);
    const status = { service, status: 'error', message: `Health check failed: ${error.message}`, timestamp, responseTime: null };
    await saveHealthStatus(status);
    return status;
  }
}

/**
 * One status for the dashboard (the worst of the providers), with each provider's own status in
 * `services`. The dashboard reads `status` and `message`.
 */
function summariseHealth(statuses) {
  const list = Object.values(statuses || {}).filter(Boolean);
  if (list.length === 0) return null;
  const rank = { error: 4, down: 3, not_configured: 2, unknown: 1, up: 0 };
  const worst = list.reduce((a, b) => ((rank[b.status] ?? 1) > (rank[a.status] ?? 1) ? b : a));
  const problems = list.filter((s) => s.status !== 'up').map((s) => s.message);
  const times = list.map((s) => s.responseTime).filter((t) => typeof t === 'number');
  return {
    service: 'identity-providers',
    status: worst.status,
    message: problems.length ? problems.join(' ') : 'Both identity providers are reachable.',
    errorCode: worst.errorCode || null,
    timestamp: worst.timestamp,
    responseTime: times.length ? Math.max(...times) : null,
    services: statuses,
  };
}

/**
 * Save health status to Firestore
 * CRITICAL FIX: Fire-and-forget with timeout to prevent blocking
 * @param {object} status - Health status data
 */
async function saveHealthStatus(status) {
  if (!db) return;
  
  // Fire-and-forget: Don't block if Firestore is slow
  setImmediate(async () => {
    try {
      // Use Promise.race for timeout (5 seconds max)
      await Promise.race([
        (async () => {
          await db.collection('api-health-status').add({
            ...status,
            createdAt: new Date()
          });
          
          // Also update the latest status document
          await db.collection('api-health-status').doc(`latest-${status.service}`).set({
            ...status,
            updatedAt: new Date()
          });
        })(),
        new Promise((_, reject) => 
          setTimeout(() => reject(new Error('Health status save timeout after 5000ms')), 5000)
        )
      ]);
    } catch (error) {
      console.error(`[HealthMonitor] Failed to save health status: ${error.message}`);
      // Don't throw - logging failures shouldn't break health monitoring
    }
  });
}

/**
 * Generate alert for critical issues
 * CRITICAL FIX: Fire-and-forget with timeout to prevent blocking
 * @param {object} alert - Alert data
 */
async function generateAlert(alert) {
  if (!db) return;
  
  // Fire-and-forget: Don't block if Firestore is slow
  setImmediate(async () => {
    try {
      // Use Promise.race for timeout (5 seconds max)
      await Promise.race([
        db.collection('system-alerts').add({
          ...alert,
          acknowledged: false,
          createdAt: new Date()
        }),
        new Promise((_, reject) => 
          setTimeout(() => reject(new Error('Alert generation timeout after 5000ms')), 5000)
        )
      ]);
      
      console.log(`[HealthMonitor] Alert generated: ${alert.type} - ${alert.message}`);
    } catch (error) {
      console.error(`[HealthMonitor] Failed to generate alert: ${error.message}`);
      // Don't throw - logging failures shouldn't break health monitoring
    }
  });
}

/**
 * Get current API health status
 * @param {string} service - Optional service name ('datapro' or 'verifydata')
 * @returns {Promise<object|null>} Latest health status
 */
async function getHealthStatus(service = null) {
  if (!db) return null;
  
  try {
    if (service) {
      // Get status for specific service
      const snapshot = await db.collection('api-health-status')
        .where('service', '==', service)
        .orderBy('timestamp', 'desc')
        .limit(1)
        .get();
      
      if (!snapshot.empty) {
        return snapshot.docs[0].data();
      }
      return null;
    } else {
      // Get latest status for all services
      const snapshot = await db.collection('api-health-status')
        .orderBy('timestamp', 'desc')
        .limit(10)
        .get();
      
      const statuses = {};
      snapshot.docs.forEach(doc => {
        const data = doc.data();
        if (data.service && !statuses[data.service]) {
          statuses[data.service] = data;
        }
      });
      
      return statuses;
    }
  } catch (error) {
    console.error(`[HealthMonitor] Failed to get health status: ${error.message}`);
    return null;
  }
}

/**
 * Get health status history
 * @param {number} limit - Number of records to retrieve
 * @param {string} service - Optional service name to filter by
 * @returns {Promise<Array>} Health status history
 */
async function getHealthHistory(limit = 100, service = null) {
  if (!db) return [];
  
  try {
    let query = db.collection('api-health-status')
      .orderBy('timestamp', 'desc')
      .limit(limit);
    
    if (service) {
      query = db.collection('api-health-status')
        .where('service', '==', service)
        .orderBy('timestamp', 'desc')
        .limit(limit);
    }
    
    const snapshot = await query.get();
    
    return snapshot.docs.map(doc => ({
      id: doc.id,
      ...doc.data()
    }));
  } catch (error) {
    console.error(`[HealthMonitor] Failed to get health history: ${error.message}`);
    return [];
  }
}

/**
 * Calculate error rate from recent verifications
 * @param {number} hours - Number of hours to look back
 * @returns {Promise<{errorRate: number, total: number, failed: number}>}
 */
async function calculateErrorRate(hours = 24) {
  if (!db) return { errorRate: 0, total: 0, failed: 0 };
  
  try {
    const cutoffTime = new Date(Date.now() - hours * 60 * 60 * 1000);

    // The audit logger writes `createdAt` and `result` (AN-23); `timestamp`/`success` never existed.
    const snapshot = await db.collection('verification-audit-logs')
      .where('createdAt', '>=', cutoffTime)
      .get();
    const { errorRate, total, failed } = summariseErrorRate(snapshot.docs.map(doc => doc.data()));
    
    console.log(`[HealthMonitor] Error rate (last ${hours}h): ${(errorRate * 100).toFixed(2)}% (${failed}/${total})`);
    
    // Check if error rate exceeds threshold
    if (errorRate > ERROR_RATE_THRESHOLD && total >= 10) {
      await generateAlert({
        type: 'high_error_rate',
        service: 'datapro',
        message: `Error rate is ${(errorRate * 100).toFixed(2)}% (threshold: ${ERROR_RATE_THRESHOLD * 100}%)`,
        timestamp: new Date(),
        severity: 'warning',
        details: { errorRate, total, failed, hours }
      });
    }
    
    return { errorRate, total, failed };
  } catch (error) {
    console.error(`[HealthMonitor] Failed to calculate error rate: ${error.message}`);
    return { errorRate: 0, total: 0, failed: 0 };
  }
}

/**
 * Get API usage statistics
 * @param {string} period - 'day' or 'month'
 * @returns {Promise<{calls: number, cost: number}>}
 */
async function getAPIUsage(period = 'day') {
  if (!db) return { calls: 0, cost: 0 };
  
  try {
    // Today's (or this month's) Lagos calls from the call rows (AN-24); `api-usage` has no
    // `timestamp` or `service` field, so the old query always returned 0.
    const today = lagosDateKey();
    const range = period === 'day' ? { startDate: today, endDate: today } : monthDateRange(today.slice(0, 7));
    const snapshot = await db.collection('api-usage-logs')
      .where('date', '>=', range.startDate)
      .where('date', '<=', range.endDate)
      .get();
    const { totalCalls: calls, totalCost: cost } = summariseUsage(snapshot.docs.map(doc => doc.data()));
    
    console.log(`[HealthMonitor] API usage (${period}): ${calls} calls, ₦${cost.toFixed(2)}`);
    
    // Check budget limits
    await checkBudgetLimits(period, calls, cost);
    
    return { calls, cost };
  } catch (error) {
    console.error(`[HealthMonitor] Failed to get API usage: ${error.message}`);
    return { calls: 0, cost: 0 };
  }
}

/**
 * Check if API usage is approaching budget limits
 * @param {string} period - 'day' or 'month'
 * @param {number} calls - Number of API calls
 * @param {number} cost - Total cost
 */
async function checkBudgetLimits(period, calls, cost) {
  // Budget limits (configurable via environment variables)
  const DAILY_CALL_LIMIT = parseInt(process.env.DAILY_API_CALL_LIMIT) || 1000;
  const MONTHLY_CALL_LIMIT = parseInt(process.env.MONTHLY_API_CALL_LIMIT) || 20000;
  const DAILY_COST_LIMIT = parseFloat(process.env.DAILY_API_COST_LIMIT) || 10000; // ₦10,000
  const MONTHLY_COST_LIMIT = parseFloat(process.env.MONTHLY_API_COST_LIMIT) || 200000; // ₦200,000
  
  const callLimit = period === 'day' ? DAILY_CALL_LIMIT : MONTHLY_CALL_LIMIT;
  const costLimit = period === 'day' ? DAILY_COST_LIMIT : MONTHLY_COST_LIMIT;
  
  const callUsagePercent = (calls / callLimit) * 100;
  const costUsagePercent = (cost / costLimit) * 100;
  
  // Alert at 80% usage
  if (callUsagePercent >= 80 && callUsagePercent < 100) {
    await generateAlert({
      type: 'budget_warning',
      service: 'datapro',
      message: `API call usage is at ${callUsagePercent.toFixed(1)}% of ${period}ly limit (${calls}/${callLimit} calls)`,
      timestamp: new Date(),
      severity: 'warning',
      details: { period, calls, callLimit, callUsagePercent }
    });
  }
  
  if (costUsagePercent >= 80 && costUsagePercent < 100) {
    await generateAlert({
      type: 'budget_warning',
      service: 'datapro',
      message: `API cost is at ${costUsagePercent.toFixed(1)}% of ${period}ly budget (₦${cost.toFixed(2)}/₦${costLimit.toFixed(2)})`,
      timestamp: new Date(),
      severity: 'warning',
      details: { period, cost, costLimit, costUsagePercent }
    });
  }
  
  // Critical alert at 100% usage
  if (callUsagePercent >= 100) {
    await generateAlert({
      type: 'budget_exceeded',
      service: 'datapro',
      message: `API call limit EXCEEDED for ${period} (${calls}/${callLimit} calls)`,
      timestamp: new Date(),
      severity: 'critical',
      details: { period, calls, callLimit, callUsagePercent }
    });
  }
  
  if (costUsagePercent >= 100) {
    await generateAlert({
      type: 'budget_exceeded',
      service: 'datapro',
      message: `API cost budget EXCEEDED for ${period} (₦${cost.toFixed(2)}/₦${costLimit.toFixed(2)})`,
      timestamp: new Date(),
      severity: 'critical',
      details: { period, cost, costLimit, costUsagePercent }
    });
  }
}

/**
 * Get unacknowledged alerts
 * @returns {Promise<Array>} List of unacknowledged alerts
 */
async function getUnacknowledgedAlerts() {
  if (!db) return [];
  
  try {
    const snapshot = await db.collection('system-alerts')
      .where('acknowledged', '==', false)
      .orderBy('createdAt', 'desc')
      .limit(50)
      .get();
    
    return snapshot.docs.map(doc => ({
      id: doc.id,
      ...doc.data()
    }));
  } catch (error) {
    console.error(`[HealthMonitor] Failed to get alerts: ${error.message}`);
    return [];
  }
}

/**
 * Acknowledge an alert
 * @param {string} alertId - Alert document ID
 * @param {string} acknowledgedBy - User ID who acknowledged
 */
async function acknowledgeAlert(alertId, acknowledgedBy) {
  if (!db) return;
  
  try {
    await db.collection('system-alerts').doc(alertId).update({
      acknowledged: true,
      acknowledgedBy,
      acknowledgedAt: new Date()
    });
    
    console.log(`[HealthMonitor] Alert ${alertId} acknowledged by ${acknowledgedBy}`);
  } catch (error) {
    console.error(`[HealthMonitor] Failed to acknowledge alert: ${error.message}`);
  }
}

module.exports = {
  decideProviderStatus,
  summariseHealth,
  initializeHealthMonitor,
  stopHealthMonitor,
  performHealthCheck,
  getHealthStatus,
  getHealthHistory,
  calculateErrorRate,
  getAPIUsage,
  getUnacknowledgedAlerts,
  acknowledgeAlert
};
