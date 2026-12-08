'use strict';

module.exports = function register(app, ctx) {
  const {
    db,
    isValidEmail,
    logAuditSecurityEvent,
    requireAuth,
    requireSuperAdmin,
    sanitizeEmail,
    sanitizeEmailSubject,
    transporter,
  } = ctx;

// ============= ANALYTICS API =============

const usage = require('../../server-utils/usageMetrics.cjs');
const auditScan = require('../../server-utils/auditLogScan.cjs');
const documentAiUsage = require('../../server-utils/documentAiUsage.cjs');
const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;

/** Call rows (api-usage-logs) whose Lagos day key is in [startDate, endDate]. */
async function loadUsageRows(startDate, endDate) {
  const snapshot = await db.collection('api-usage-logs')
    .where('date', '>=', startDate)
    .where('date', '<=', endDate)
    .get();
  return snapshot.docs.map(doc => doc.data());
}

/**
 * Analytics API Health Check
 * 
 * GET /api/analytics/health
 * 
 * Response:
 * - status: 'healthy' or 'unhealthy'
 * - timestamp: Current server time
 * - services: Status of dependent services
 */
app.get('/api/analytics/health', async (req, res) => {
  try {
    // Check Firestore connectivity
    const healthCheck = await db.collection('health-check').doc('test').get();
    
    res.status(200).json({
      status: 'healthy',
      timestamp: new Date().toISOString(),
      services: {
        firestore: 'connected',
        analytics: 'operational'
      }
    });
  } catch (error) {
    res.status(503).json({
      status: 'unhealthy',
      timestamp: new Date().toISOString(),
      error: 'Something went wrong on our side. Please try again.',
    });
  }
});

/**
 * Get analytics dashboard overview
 * 
 * GET /api/analytics/overview?month=YYYY-MM
 * 
 * Query parameters:
 * - month: Month in YYYY-MM format (optional, defaults to current month)
 * 
 * Response:
 * - totalCalls: Total API calls in period
 * - successfulCalls: Successful API calls
 * - failedCalls: Failed API calls
 * - totalCost: Total cost in period
 * - successRate: Success rate percentage
 * - avgResponseTime: Average response time in ms
 * - comparison: Comparison with previous period
 * 
 * Security: Super admin only, rate limited
 * Performance: Cached for 2 minutes
 */
app.get('/api/analytics/overview', requireAuth, requireSuperAdmin, async (req, res) => {
  // The dashboard's 30-second connection check sends HEAD. Express routes HEAD here, which ran
  // the whole overview and an audit write every 30 seconds per open tab (audit P-02). Having
  // passed the auth checks above is the answer.
  if (req.method === 'HEAD') return res.status(204).end();
  const startTime = Date.now();
  
  try {
    // Period: startDate/endDate (YYYY-MM-DD, Lagos days), or a whole month (YYYY-MM).
    const month = req.query.month || usage.lagosMonthKey();
    if (!/^\d{4}-\d{2}$/.test(month)) {
      return res.status(400).json({
        error: 'Invalid month format',
        message: 'Month must be in YYYY-MM format'
      });
    }
    const hasRange = req.query.startDate || req.query.endDate;
    const { startDate, endDate } = hasRange
      ? { startDate: req.query.startDate, endDate: req.query.endDate }
      : usage.monthDateRange(month);
    if (!DATE_KEY.test(startDate || '') || !DATE_KEY.test(endDate || '') || startDate > endDate) {
      return res.status(400).json({
        error: 'Invalid date range',
        message: 'startDate and endDate must be YYYY-MM-DD, with startDate on or before endDate'
      });
    }
    if (startDate > usage.lagosDateKey()) {
      return res.status(400).json({
        error: 'Invalid month',
        message: 'Cannot request data for future months'
      });
    }
    const filters = { provider: req.query.provider, status: req.query.status };

    console.log(`📊 Super Admin ${req.user.email} fetching analytics overview for ${startDate}..${endDate}`);

    // Log to audit system
    await logAuditSecurityEvent({
      eventType: 'analytics_access',
      severity: 'low',
      description: `Super Admin ${req.user.email} accessed analytics overview for ${startDate}..${endDate}`,
      userId: req.user.uid,
      ipAddress: req.ip,
      metadata: {
        startDate,
        endDate,
        userEmail: req.user.email,
        userAgent: req.get('user-agent')
      }
    });

    // Every number comes from the same call rows (AN-03, AN-07), filtered as on screen (AN-01).
    const prev = usage.previousRange(startDate, endDate);
    const [rows, prevRows] = await Promise.all([
      loadUsageRows(startDate, endDate),
      loadUsageRows(prev.startDate, prev.endDate),
    ]);
    const current = usage.summariseUsage(usage.filterRows(rows, filters));
    const before = usage.summariseUsage(usage.filterRows(prevRows, filters));
    // Google Document AI reads (AN-30): calls and pages; cost only once a price per page is set.
    const documentAi = documentAiUsage.summariseDocumentAi(
      (await db.collection('document-ai-usage').where('date', '>=', startDate).where('date', '<=', endDate).get())
        .docs.map(doc => doc.data())
    );

    res.status(200).json({
      totalCalls: current.totalCalls,
      successfulCalls: current.successfulCalls,
      failedCalls: current.failedCalls,
      dataproCalls: current.dataproCalls,
      verifydataCalls: current.verifydataCalls,
      dataproCost: current.dataproCost,
      verifydataCost: current.verifydataCost,
      totalCost: current.totalCost,
      successRate: current.successRate,
      failureRate: current.failureRate,
      // Provider calls that got no answer, and answers we served from our own cache (AN-06, AN-18).
      availabilityRate: current.availabilityRate,
      providerErrors: current.providerErrors,
      cacheHits: current.cacheHits,
      documentAi,
      periodStart: startDate,
      periodEnd: endDate,
      previousPeriodComparison: {
        callsChange: usage.percentChange(current.totalCalls, before.totalCalls),
        costChange: usage.percentChange(current.totalCost, before.totalCost),
        successRateChange: before.totalCalls > 0 ? Math.round((current.successRate - before.successRate) * 100) / 100 : 0
      },
      metadata: {
        requestTime: Date.now() - startTime,
        cached: false,
        generatedAt: new Date().toISOString()
      }
    });
    
  } catch (error) {
    console.error('❌ Error fetching analytics overview:', error);
    
    // Log error to audit system
    await logAuditSecurityEvent({
      eventType: 'analytics_error',
      severity: 'medium',
      description: `Analytics overview fetch failed for ${req.query.month}`,
      userId: req.user?.uid || 'unknown',
      ipAddress: req.ip,
      metadata: {
        error: error.message,
        month: req.query.month,
        userEmail: req.user?.email
      }
    }).catch(err => console.error('Failed to log error:', err));
    
    res.status(500).json({
      error: 'Failed to fetch analytics overview',
      requestId: `req_${Date.now()}`
    });
  }
});

/**
 * Get daily usage data for charts
 * 
 * GET /api/analytics/daily-usage?startDate=YYYY-MM-DD&endDate=YYYY-MM-DD
 * 
 * Query parameters:
 * - startDate: Start date in YYYY-MM-DD format (required)
 * - endDate: End date in YYYY-MM-DD format (required)
 * 
 * Response:
 * - dailyData: Array of daily usage objects with date, totalCalls, successfulCalls, failedCalls
 * - metadata: Request metadata including timing info
 * 
 * Security: Super admin only, rate limited
 * Performance: Limited to 365 days max range
 */
app.get('/api/analytics/daily-usage', requireAuth, requireSuperAdmin, async (req, res) => {
  const startTime = Date.now();
  
  try {
    const { startDate, endDate } = req.query;
    
    // Input validation
    if (!startDate || !endDate) {
      return res.status(400).json({
        error: 'Missing required parameters',
        message: 'startDate and endDate are required',
        example: '/api/analytics/daily-usage?startDate=2024-01-01&endDate=2024-01-31'
      });
    }
    
    // Validate date format (YYYY-MM-DD)
    const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
    if (!dateRegex.test(startDate) || !dateRegex.test(endDate)) {
      return res.status(400).json({
        error: 'Invalid date format',
        message: 'Dates must be in YYYY-MM-DD format'
      });
    }
    
    // Validate date range
    const start = new Date(startDate + 'T00:00:00Z'); // Parse as UTC midnight
    const end = new Date(endDate + 'T23:59:59Z'); // Parse as UTC end of day
    const now = new Date();
    
    if (start > end) {
      return res.status(400).json({
        error: 'Invalid date range',
        message: 'startDate must be before or equal to endDate'
      });
    }
    
    // Allow endDate to be today or in the past (compare dates only, not time)
    const todayMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const endDateOnly = new Date(end.getFullYear(), end.getMonth(), end.getDate());
    
    // Allow endDate to be up to tomorrow (to account for timezone differences)
    const tomorrowMidnight = new Date(todayMidnight);
    tomorrowMidnight.setDate(tomorrowMidnight.getDate() + 1);
    
    if (endDateOnly > tomorrowMidnight) {
      return res.status(400).json({
        error: 'Invalid date range',
        message: 'endDate cannot be more than 1 day in the future'
      });
    }
    
    // Validate date range is not too large (max 365 days)
    const daysDiff = (end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24);
    if (daysDiff > 365) {
      return res.status(400).json({
        error: 'Date range too large',
        message: 'Maximum date range is 365 days'
      });
    }
    
    console.log(`📊 Super Admin ${req.user.email} fetching daily usage from ${startDate} to ${endDate}`);
    
    // Log to audit system
    await logAuditSecurityEvent({
      eventType: 'analytics_access',
      severity: 'low',
      description: `Super Admin ${req.user.email} accessed daily usage analytics`,
      userId: req.user.uid,
      ipAddress: req.ip,
      metadata: {
        startDate,
        endDate,
        userEmail: req.user.email,
        userAgent: req.get('user-agent')
      }
    });
    
    let rows;
    try {
      rows = await loadUsageRows(startDate, endDate);
    } catch (error) {
      console.error('Error querying api-usage-logs by date range:', error);
      return res.status(500).json({
        error: 'Database query failed',
        message: 'Unable to query analytics data. This endpoint requires Firestore composite indexes. Please check Firebase console.'
      });
    }

    // One entry per day, zero-filled; same counting and cost rules as the overview.
    const dailyData = usage.summariseByDay(
      usage.filterRows(rows, { provider: req.query.provider, status: req.query.status }),
      startDate,
      endDate
    );

    res.status(200).json({
      dailyData,
      metadata: {
        totalDays: dailyData.length,
        requestTime: Date.now() - startTime,
        generatedAt: new Date().toISOString()
      }
    });
    
  } catch (error) {
    console.error('❌ Error fetching daily usage:', error);
    
    // Log error to audit system
    await logAuditSecurityEvent({
      eventType: 'analytics_error',
      severity: 'medium',
      description: `Daily usage fetch failed`,
      userId: req.user?.uid || 'unknown',
      ipAddress: req.ip,
      metadata: {
        error: error.message,
        startDate: req.query.startDate,
        endDate: req.query.endDate,
        userEmail: req.user?.email
      }
    }).catch(err => console.error('Failed to log error:', err));
    
    res.status(500).json({
      error: 'Failed to fetch daily usage',
      requestId: `req_${Date.now()}`
    });
  }
});

/**
 * Get user attribution data - shows all users who create lists and send links
 * 
 * GET /api/analytics/user-attribution?startDate=YYYY-MM-DD&endDate=YYYY-MM-DD&sortBy=calls&order=desc
 * 
 * Query parameters:
 * - startDate: Start date in YYYY-MM-DD format (required)
 * - endDate: End date in YYYY-MM-DD format (required)
 * - sortBy: Sort field - 'calls', 'cost', 'successRate', or 'role' (optional)
 * - order: Sort order - 'asc' or 'desc' (optional, default: 'desc')
 * - limit: Maximum number of users to return (optional, default: 100, max: 1000)
 * 
 * Response:
 * - users: Array of user attribution objects with role information
 * - metadata: Request metadata including timing and pagination info
 * 
 * Security: Super admin only, rate limited
 * Performance: Query limited to prevent memory issues
 */
app.get('/api/analytics/user-attribution', requireAuth, requireSuperAdmin, async (req, res) => {
  const startTime = Date.now();
  
  try {
    const { startDate, endDate, sortBy = 'calls', order = 'desc', limit = 100 } = req.query;
    
    // Input validation
    if (!startDate || !endDate) {
      return res.status(400).json({
        error: 'Missing required parameters',
        message: 'startDate and endDate are required',
        example: '/api/analytics/user-attribution?startDate=2024-01-01&endDate=2024-01-31'
      });
    }
    
    // Validate date format (YYYY-MM-DD)
    const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
    if (!dateRegex.test(startDate) || !dateRegex.test(endDate)) {
      return res.status(400).json({
        error: 'Invalid date format',
        message: 'Dates must be in YYYY-MM-DD format'
      });
    }
    
    // Validate date range
    const start = new Date(startDate + 'T00:00:00Z'); // Parse as UTC midnight
    const end = new Date(endDate + 'T23:59:59Z'); // Parse as UTC end of day
    const now = new Date();
    
    if (start > end) {
      return res.status(400).json({
        error: 'Invalid date range',
        message: 'startDate must be before or equal to endDate'
      });
    }
    
    // Allow endDate to be today or in the past (compare dates only, not time)
    const todayMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const endDateOnly = new Date(end.getFullYear(), end.getMonth(), end.getDate());
    
    // Allow endDate to be up to tomorrow (to account for timezone differences)
    const tomorrowMidnight = new Date(todayMidnight);
    tomorrowMidnight.setDate(tomorrowMidnight.getDate() + 1);
    
    if (endDateOnly > tomorrowMidnight) {
      return res.status(400).json({
        error: 'Invalid date range',
        message: 'endDate cannot be more than 1 day in the future'
      });
    }
    
    // Validate date range is not too large (max 1 year)
    const daysDiff = (end - start) / (1000 * 60 * 60 * 24);
    if (daysDiff > 365) {
      return res.status(400).json({
        error: 'Date range too large',
        message: 'Maximum date range is 365 days'
      });
    }
    
    // Validate sortBy
    const validSortFields = ['calls', 'cost', 'successRate', 'role'];
    if (!validSortFields.includes(sortBy)) {
      return res.status(400).json({
        error: 'Invalid sortBy parameter',
        message: `sortBy must be one of: ${validSortFields.join(', ')}`
      });
    }
    
    // Validate order
    if (order !== 'asc' && order !== 'desc') {
      return res.status(400).json({
        error: 'Invalid order parameter',
        message: 'order must be either "asc" or "desc"'
      });
    }
    
    // Validate and sanitize limit
    const parsedLimit = Math.min(Math.max(parseInt(limit) || 100, 1), 1000);
    
    console.log(`📊 Super Admin ${req.user.email} fetching user attribution from ${startDate} to ${endDate}`);
    
    // Log to audit system
    await logAuditSecurityEvent({
      eventType: 'analytics_access',
      severity: 'low',
      description: `Super Admin ${req.user.email} accessed user attribution analytics`,
      userId: req.user.uid,
      ipAddress: req.ip,
      metadata: {
        startDate,
        endDate,
        sortBy,
        order,
        limit: parsedLimit,
        userEmail: req.user.email,
        userAgent: req.get('user-agent')
      }
    });
    
    // Every call row of the range (AN-13: no 10,000-row cap), filtered like the other cards.
    let rows;
    try {
      rows = await loadUsageRows(startDate, endDate);
    } catch (error) {
      console.error('Error querying api-usage-logs by date:', error);
      return res.status(500).json({
        error: 'Database query failed',
        message: 'Unable to query analytics data. This endpoint requires Firestore composite indexes. Please check Firebase console.'
      });
    }

    // Each call is credited to the user stored on its row when it was made: the owner of the
    // list, or the signed-in person who made a call with no list (AN-14). No guessing afterwards.
    const userStatsMap = new Map();
    for (const [userId, userRows] of usage.groupByUser(usage.filterRows(rows, { provider: req.query.provider, status: req.query.status }))) {
      const u = usage.summariseUsage(userRows);
      userStatsMap.set(userId, {
        userId,
        brokerId: userId, // Frontend expects brokerId
        userName: 'Loading...',
        userEmail: 'Loading...',
        userRole: 'unknown',
        totalCalls: u.totalCalls,
        successfulCalls: u.successfulCalls,
        failedCalls: u.failedCalls,
        dataproCalls: u.dataproCalls,
        verifydataCalls: u.verifydataCalls,
        cacheHits: u.cacheHits,
        totalCost: u.totalCost
      });
    }

    // Fetch user details including role and lastActivity
    const users = [];
    
    console.log(`📊 [UserAttribution] Looking up details for ${userStatsMap.size} users`);
    
    for (const [userId, data] of userStatsMap.entries()) {
      if (userId === 'unknown') {
        // Calls with no list and no signed-in user: customer links and guests.
        Object.assign(data, {
          userName: 'Not signed in',
          userEmail: 'customer links and guests',
          userRole: 'unknown',
          lastActivity: null
        });
        data.successRate = data.totalCalls > 0 ? parseFloat(((data.successfulCalls / data.totalCalls) * 100).toFixed(2)) : 0;
        users.push(data);
        continue;
      }

      try {
        // Get user profile from users collection
        const userDoc = await db.collection('users').doc(userId).get();
        
        if (userDoc.exists) {
          const userData = userDoc.data();
          console.log(`[UserAttribution] Found user in users collection:`, { email: userData.email, role: userData.role });
          data.userName = userData.displayName || userData.email || 'Unknown';
          data.userEmail = userData.email || 'unknown@example.com';
          data.userRole = userData.role || 'unknown';
        } else {
          console.log(`[UserAttribution] User ${userId} NOT found in users collection`);
          // User not found in users collection - keep defaults
          data.userName = 'Unknown';
          data.userEmail = 'unknown@example.com';
          data.userRole = 'unknown';
        }
        
        // Get lastActivity from userroles collection (session data)
        // userroles uses userId as document ID, so we can fetch directly
        const userRoleDoc = await db.collection('userroles').doc(userId).get();
        
        if (userRoleDoc.exists) {
          const sessionData = userRoleDoc.data();
          console.log(`[UserAttribution] Found session data with lastActivity:`, sessionData.lastActivity);
          data.lastActivity = sessionData.lastActivity || null;
          
          // If user not found in users collection, try to get info from userroles
          if (!userDoc.exists && sessionData.email) {
            console.log(`[UserAttribution] Using data from userroles:`, { email: sessionData.email, role: sessionData.role });
            data.userName = sessionData.name || sessionData.email || 'Unknown';
            data.userEmail = sessionData.email || 'unknown@example.com';
            data.userRole = sessionData.role || 'unknown';
          }
        } else {
          console.log(`[UserAttribution] No session data found for userId: ${userId}`);
          data.lastActivity = null;
        }
      } catch (err) {
        console.error(`[UserAttribution] Error fetching user ${userId}:`, err);
        data.lastActivity = null;
      }
      
      data.successRate = data.totalCalls > 0 
        ? parseFloat(((data.successfulCalls / data.totalCalls) * 100).toFixed(2))
        : 0;
      
      users.push(data);
    }
    
    // Sort users
    users.sort((a, b) => {
      let aVal, bVal;
      
      switch (sortBy) {
        case 'cost':
          aVal = a.totalCost;
          bVal = b.totalCost;
          break;
        case 'successRate':
          aVal = a.successRate;
          bVal = b.successRate;
          break;
        case 'role':
          // For string comparison
          return order === 'asc' 
            ? a.userRole.localeCompare(b.userRole) 
            : b.userRole.localeCompare(a.userRole);
        case 'calls':
        default:
          aVal = a.totalCalls;
          bVal = b.totalCalls;
          break;
      }
      
      return order === 'asc' ? aVal - bVal : bVal - aVal;
    });
    
    // Apply limit
    const limitedUsers = users.slice(0, parsedLimit);
    
    console.log(`📊 [UserAttribution] Returning ${limitedUsers.length} users (total found: ${users.length})`);
    
    res.status(200).json({ 
      users: limitedUsers,
      metadata: {
        totalUsers: users.length,
        returnedUsers: limitedUsers.length,
        requestTime: Date.now() - startTime,
        generatedAt: new Date().toISOString()
      }
    });
    
  } catch (error) {
    console.error('❌ Error fetching broker usage:', error);
    
    // Log error to audit system
    await logAuditSecurityEvent({
      eventType: 'analytics_error',
      severity: 'medium',
      description: `Broker usage fetch failed`,
      userId: req.user?.uid || 'unknown',
      ipAddress: req.ip,
      metadata: {
        error: error.message,
        startDate: req.query.startDate,
        endDate: req.query.endDate,
        userEmail: req.user?.email
      }
    }).catch(err => console.error('Failed to log error:', err));
    
    res.status(500).json({
      error: 'Failed to fetch broker usage',
      requestId: `req_${Date.now()}`
    });
  }
});

/**
 * Get cost tracking data with budget monitoring
 * 
 * GET /api/analytics/cost-tracking?month=YYYY-MM
 * 
 * Query parameters:
 * - month: Month in YYYY-MM format (optional, defaults to current month)
 * 
 * Response:
 * - currentSpend: Current month spending
 * - projectedSpend: Projected end-of-month spending
 * - budget: Monthly budget limit
 * - alertLevel: 'none', 'warning', or 'critical'
 * - dailyAverage: Average daily spending
 * - breakdown: Cost breakdown by provider
 * - metadata: Request metadata
 * 
 * Security: Super admin only, rate limited
 */
app.get('/api/analytics/cost-tracking', requireAuth, requireSuperAdmin, async (req, res) => {
  const startTime = Date.now();
  
  try {
    const month = req.query.month || usage.lagosMonthKey();
    
    // Validate month format
    if (!/^\d{4}-\d{2}$/.test(month)) {
      return res.status(400).json({
        error: 'Invalid month format',
        message: 'Month must be in YYYY-MM format'
      });
    }
    
    // Validate month is not in the future
    const requestedDate = new Date(month + '-01');
    const currentDate = new Date();
    if (requestedDate > currentDate) {
      return res.status(400).json({
        error: 'Invalid month',
        message: 'Cannot request data for future months'
      });
    }
    
    console.log(`💰 Super Admin ${req.user.email} fetching cost tracking for ${month}`);
    
    // Log to audit system
    await logAuditSecurityEvent({
      eventType: 'analytics_access',
      severity: 'low',
      description: `Super Admin ${req.user.email} accessed cost tracking`,
      userId: req.user.uid,
      ipAddress: req.ip,
      metadata: {
        month,
        userEmail: req.user.email,
        userAgent: req.get('user-agent')
      }
    });
    
    // Get budget config
    const budgetDoc = await db.collection('budget-config').doc('default').get();
    const budgetData = budgetDoc.exists ? budgetDoc.data() : {};
    const budget = budgetData.monthlyBudget ?? 100000;
    const warningThreshold = budgetData.warningThreshold ?? 0.8;
    const criticalThreshold = budgetData.criticalThreshold ?? 0.95;
    
    // Spend for the month, from the same call rows and cost rule as the overview (AN-07).
    const { startDate: monthStartKey, endDate: monthEndKey } = usage.monthDateRange(month);
    const monthly = usage.summariseUsage(await loadUsageRows(monthStartKey, monthEndKey));
    const dataproCost = monthly.dataproCost;
    const verifydataCost = monthly.verifydataCost;
    const currentSpend = monthly.totalCost;

    // Projection: average per elapsed Lagos day of the month, times the days in the month.
    const daysInMonth = Number(monthEndKey.slice(8));
    const today = usage.lagosDateKey();
    const dayOfMonth = today.startsWith(month) ? Number(today.slice(8)) : daysInMonth;
    const dailyAverage = dayOfMonth > 0 ? currentSpend / dayOfMonth : 0;
    const projectedSpend = dailyAverage * daysInMonth;
    
    // Determine alert level
    let alertLevel = 'none';
    const spendRatio = budget > 0 ? currentSpend / budget : 0;
    
    if (spendRatio >= criticalThreshold) {
      alertLevel = 'critical';
    } else if (spendRatio >= warningThreshold) {
      alertLevel = 'warning';
    }
    
    res.status(200).json({
      currentSpend,
      projectedSpend: parseFloat(projectedSpend.toFixed(2)),
      budget,
      alertLevel,
      dailyAverage: parseFloat(dailyAverage.toFixed(2)),
      breakdown: {
        datapro: dataproCost,
        verifydata: verifydataCost
      },
      metadata: {
        daysElapsed: dayOfMonth,
        daysInMonth,
        utilizationPercent: parseFloat((spendRatio * 100).toFixed(2)),
        requestTime: Date.now() - startTime,
        generatedAt: new Date().toISOString()
      }
    });
    
  } catch (error) {
    console.error('❌ Error fetching cost tracking:', error);
    
    // Log error to audit system
    await logAuditSecurityEvent({
      eventType: 'analytics_error',
      severity: 'medium',
      description: `Cost tracking fetch failed`,
      userId: req.user?.uid || 'unknown',
      ipAddress: req.ip,
      metadata: {
        error: error.message,
        month: req.query.month,
        userEmail: req.user?.email
      }
    }).catch(err => console.error('Failed to log error:', err));
    
    res.status(500).json({
      error: 'Failed to fetch cost tracking',
      requestId: `req_${Date.now()}`
    });
  }
});

/**
 * Get budget configuration
 * 
 * GET /api/analytics/budget-config
 * 
 * Response:
 * - monthlyBudget: Monthly budget limit in Naira
 * - warningThreshold: Warning threshold (0.0 to 1.0)
 * - criticalThreshold: Critical threshold (0.0 to 1.0)
 */
app.get('/api/analytics/budget-config', requireAuth, requireSuperAdmin, async (req, res) => {
  try {
    console.log(`⚙️ Super Admin ${req.user.email} fetching budget config`);
    
    const budgetDoc = await db.collection('budget-config').doc('default').get();
    
    if (!budgetDoc.exists) {
      // Return default config
      return res.status(200).json({
        monthlyBudget: 100000,
        warningThreshold: 0.8,
        criticalThreshold: 0.95
      });
    }
    
    res.status(200).json(budgetDoc.data());
    
  } catch (error) {
    console.error('❌ Error fetching budget config:', error);
    res.status(500).json({
      error: 'Failed to fetch budget config',
    });
  }
});

/**
 * Update budget configuration
 * 
 * POST /api/analytics/budget-config
 * 
 * Body:
 * - monthlyBudget: Monthly budget limit in Naira
 * - warningThreshold: Warning threshold (0.0 to 1.0)
 * - criticalThreshold: Critical threshold (0.0 to 1.0)
 */
app.post('/api/analytics/budget-config', requireAuth, requireSuperAdmin, async (req, res) => {
  try {
    const { monthlyBudget, warningThreshold, criticalThreshold } = req.body;
    
    console.log(`⚙️ Super Admin ${req.user.email} updating budget config`);
    
    // Validate input
    if (typeof monthlyBudget !== 'number' || monthlyBudget <= 0) {
      return res.status(400).json({
        error: 'Invalid monthlyBudget',
        message: 'monthlyBudget must be a positive number'
      });
    }
    
    if (typeof warningThreshold !== 'number' || warningThreshold < 0 || warningThreshold > 1) {
      return res.status(400).json({
        error: 'Invalid warningThreshold',
        message: 'warningThreshold must be between 0 and 1'
      });
    }
    
    if (typeof criticalThreshold !== 'number' || criticalThreshold < 0 || criticalThreshold > 1) {
      return res.status(400).json({
        error: 'Invalid criticalThreshold',
        message: 'criticalThreshold must be between 0 and 1'
      });
    }
    
    if (warningThreshold >= criticalThreshold) {
      return res.status(400).json({
        error: 'Invalid thresholds',
        message: 'warningThreshold must be less than criticalThreshold'
      });
    }
    
    // Save to Firestore
    await db.collection('budget-config').doc('default').set({
      monthlyBudget,
      warningThreshold,
      criticalThreshold,
      updatedAt: new Date(),
      updatedBy: req.user.uid
    }, { merge: true });
    
    res.status(200).json({
      success: true,
      message: 'Budget configuration updated successfully'
    });
    
  } catch (error) {
    console.error('❌ Error updating budget config:', error);
    res.status(500).json({
      error: 'Failed to update budget config',
    });
  }
});

/**
 * Check budget usage and send alerts to super admins
 * 
 * This function checks current month's spending against budget limits
 * and sends email alerts when 50% or 90% thresholds are reached.
 * 
 * Should be called periodically (e.g., every hour) via cron job or scheduled function.
 */
async function checkBudgetAlertsAndNotify() {
  try {
    console.log('🔔 Checking budget alerts...');
    
    // Get budget configuration
    const budgetDoc = await db.collection('budget-config').doc('default').get();
    const budgetConfig = budgetDoc.exists ? budgetDoc.data() : {
      monthlyBudget: 100000,
      warningThreshold: 0.8,
      criticalThreshold: 0.95
    };
    
    // Current Lagos month's spending, same rows and cost rule as the cost-tracking card.
    const now = new Date();
    const { startDate: monthStartKey, endDate: monthEndKey } = usage.monthDateRange(usage.lagosMonthKey(now));
    const totalCost = usage.summariseUsage(await loadUsageRows(monthStartKey, monthEndKey)).totalCost;
    
    const utilization = budgetConfig.monthlyBudget > 0 ? totalCost / budgetConfig.monthlyBudget : 0;
    const utilizationPercent = (utilization * 100).toFixed(1);
    
    console.log(`💰 Current spending: ₦${totalCost.toFixed(2)} / ₦${budgetConfig.monthlyBudget} (${utilizationPercent}%)`);
    
    // Check if we need to send alerts
    const alertsDoc = await db.collection('budget-alerts').doc('current-month').get();
    const alertsData = alertsDoc.exists ? alertsDoc.data() : {
      month: usage.lagosMonthKey(now),
      alert50Sent: false,
      alert90Sent: false
    };
    
    // Reset alerts if it's a new month
    const currentMonth = usage.lagosMonthKey(now);
    if (alertsData.month !== currentMonth) {
      alertsData.month = currentMonth;
      alertsData.alert50Sent = false;
      alertsData.alert90Sent = false;
    }
    
    let alertSent = false;
    
    // Check 90% threshold (critical)
    if (utilization >= 0.90 && !alertsData.alert90Sent) {
      await sendBudgetAlert(90, totalCost, budgetConfig.monthlyBudget, utilizationPercent);
      alertsData.alert90Sent = true;
      alertsData.alert90SentAt = new Date();
      alertSent = true;
      console.log('🚨 90% budget alert sent');
    }
    // Check 50% threshold (warning)
    else if (utilization >= 0.50 && !alertsData.alert50Sent) {
      await sendBudgetAlert(50, totalCost, budgetConfig.monthlyBudget, utilizationPercent);
      alertsData.alert50Sent = true;
      alertsData.alert50SentAt = new Date();
      alertSent = true;
      console.log('⚠️ 50% budget alert sent');
    }
    
    // Save alert status
    if (alertSent) {
      await db.collection('budget-alerts').doc('current-month').set(alertsData, { merge: true });
    }
    
    return { success: true, utilization: utilizationPercent, alertSent };
    
  } catch (error) {
    console.error('❌ Error checking budget alerts:', error);
    return { success: false, error: error.message };
  }
}

/**
 * Send budget alert email to all super admin users
 */
async function sendBudgetAlert(threshold, currentSpending, budgetLimit, utilizationPercent) {
  try {
    // Get all super admin users (normalized roles)
    const usersSnapshot = await db.collection('userroles')
      .where('normalizedRole', '==', 'super_admin')
      .get();
    
    if (usersSnapshot.empty) {
      console.log('⚠️ No super admin users found to send budget alert');
      return;
    }
    
    const superAdminEmails = [];
    usersSnapshot.forEach(doc => {
      const user = doc.data();
      if (user.email) {
        superAdminEmails.push(user.email);
      }
    });
    
    if (superAdminEmails.length === 0) {
      console.log('⚠️ No super admin emails found');
      return;
    }
    
    const alertLevel = threshold >= 90 ? 'CRITICAL' : 'WARNING';
    const alertColor = threshold >= 90 ? '#d32f2f' : '#ed6c02';
    const alertIcon = threshold >= 90 ? '🚨' : '⚠️';
    
    const emailContent = `
      <!DOCTYPE html>
      <html>
      <head>
        <style>
          body { font-family: Arial, sans-serif; line-height: 1.6; color: #333; }
          .container { max-width: 600px; margin: 0 auto; padding: 20px; }
          .header { background-color: ${alertColor}; color: white; padding: 20px; text-align: center; border-radius: 5px 5px 0 0; }
          .content { background-color: #f9f9f9; padding: 20px; border: 1px solid #ddd; border-top: none; }
          .alert-box { background-color: white; border-left: 4px solid ${alertColor}; padding: 15px; margin: 15px 0; }
          .stats { background-color: white; padding: 15px; margin: 15px 0; border-radius: 5px; }
          .stat-row { display: flex; justify-content: space-between; padding: 8px 0; border-bottom: 1px solid #eee; }
          .stat-label { font-weight: bold; }
          .footer { text-align: center; padding: 20px; color: #666; font-size: 12px; }
          .button { display: inline-block; padding: 12px 24px; background-color: #800020; color: white; text-decoration: none; border-radius: 5px; margin: 10px 0; }
        </style>
      </head>
      <body>
        <div class="container">
          <div class="header">
            <h1>${alertIcon} Budget ${alertLevel} Alert</h1>
            <p>API Usage Budget Threshold Reached</p>
          </div>
          <div class="content">
            <div class="alert-box">
              <h2 style="margin-top: 0; color: ${alertColor};">${threshold}% Budget Threshold Reached</h2>
              <p>Your monthly API usage budget has reached ${utilizationPercent}% utilization.</p>
            </div>
            
            <div class="stats">
              <h3>Current Month Budget Status</h3>
              <div class="stat-row">
                <span class="stat-label">Current Spending:</span>
                <span>₦${currentSpending.toFixed(2)}</span>
              </div>
              <div class="stat-row">
                <span class="stat-label">Monthly Budget:</span>
                <span>₦${budgetLimit.toFixed(2)}</span>
              </div>
              <div class="stat-row">
                <span class="stat-label">Utilization:</span>
                <span style="color: ${alertColor}; font-weight: bold;">${utilizationPercent}%</span>
              </div>
              <div class="stat-row">
                <span class="stat-label">Remaining Budget:</span>
                <span>₦${(budgetLimit - currentSpending).toFixed(2)}</span>
              </div>
            </div>
            
            <div style="margin: 20px 0;">
              <h3>Recommended Actions:</h3>
              <ul>
                ${threshold >= 90 ? `
                  <li><strong>Review current API usage immediately</strong></li>
                  <li>Consider temporarily pausing non-critical verification operations</li>
                  <li>Increase monthly budget if additional spending is justified</li>
                ` : `
                  <li>Monitor API usage closely for the remainder of the month</li>
                  <li>Review verification patterns to identify optimization opportunities</li>
                  <li>Plan budget adjustments for next month if needed</li>
                `}
                <li>Check the Analytics Dashboard for detailed usage breakdown</li>
              </ul>
            </div>
            
            <div style="text-align: center;">
              <a href="${process.env.FRONTEND_URL || 'https://kyc.nem-insurance.com'}/admin/analytics" class="button">
                View Analytics Dashboard
              </a>
            </div>
          </div>
          <div class="footer">
            <p>This is an automated alert from NEM Insurance KYC System</p>
            <p>You are receiving this because you are a Super Admin</p>
          </div>
        </div>
      </body>
      </html>
    `;
    
    // Send email to all super admins
    const sanitizedEmails = superAdminEmails.map(email => sanitizeEmail(email)).filter(email => isValidEmail(email));
    
    if (sanitizedEmails.length === 0) {
      console.error('❌ No valid super admin emails after sanitization');
      return;
    }
    
    const mailOptions = {
      from: process.env.EMAIL_USER,
      to: sanitizedEmails.join(', '),
      subject: sanitizeEmailSubject(`${alertIcon} ${alertLevel}: API Budget ${threshold}% Threshold Reached`),
      html: emailContent
    };
    
    await transporter.sendMail(mailOptions);
    console.log(`✅ Budget alert email sent to ${sanitizedEmails.length} super admin(s)`);
    
  } catch (error) {
    console.error('❌ Error sending budget alert email:', error);
    throw error;
  }
}

// Check budget alerts every hour
setInterval(async () => {
  await checkBudgetAlertsAndNotify();
}, 60 * 60 * 1000).unref(); // 1 hour

// Also check on server startup (after a 1 minute delay to let everything initialize)
setTimeout(async () => {
  await checkBudgetAlertsAndNotify();
}, 60 * 1000).unref();

/**
 * Manual endpoint to trigger budget alert check (for testing)
 * POST /api/analytics/check-budget-alerts
 */
app.post('/api/analytics/check-budget-alerts', requireAuth, requireSuperAdmin, async (req, res) => {
  try {
    console.log(`🔔 Super Admin ${req.user.email} manually triggering budget alert check`);
    const result = await checkBudgetAlertsAndNotify();
    res.status(200).json(result);
  } catch (error) {
    console.error('❌ Error in manual budget alert check:', error);
    res.status(500).json({
      error: 'Failed to check budget alerts',
    });
  }
});

/**
 * Export analytics report data
 * 
 * GET /api/analytics/export?format=csv&startDate=YYYY-MM-DD&endDate=YYYY-MM-DD&sections=overview,brokers,costs
 * 
 * Query parameters:
 * - format: Report format - 'pdf', 'excel', or 'csv'
 * - startDate: Start date in YYYY-MM-DD format
 * - endDate: End date in YYYY-MM-DD format
 * - sections: Comma-separated list of sections to include
 * 
 * Response: JSON data for report generation (frontend handles file creation)
 */
app.get('/api/analytics/export', requireAuth, requireSuperAdmin, async (req, res) => {
  try {
    const { format, startDate, endDate, sections } = req.query;
    
    if (!format || !startDate || !endDate || !sections) {
      return res.status(400).json({
        error: 'Missing required parameters',
        message: 'format, startDate, endDate, and sections are required'
      });
    }
    
    console.log(`📄 Super Admin ${req.user.email} exporting ${format} report from ${startDate} to ${endDate}`);
    
    const sectionList = sections.split(',');
    const reportData = {
      format,
      startDate,
      endDate,
      generatedAt: new Date().toISOString(),
      generatedBy: req.user.email,
      sections: {}
    };
    
    if (!DATE_KEY.test(startDate) || !DATE_KEY.test(endDate) || startDate > endDate) {
      return res.status(400).json({
        error: 'Invalid date range',
        message: 'startDate and endDate must be YYYY-MM-DD, with startDate on or before endDate'
      });
    }

    // Same Lagos days, rows and cost rule as the screens, so the file matches what staff saw.
    let rows;
    try {
      rows = await loadUsageRows(startDate, endDate);
    } catch (error) {
      console.error('Error querying api-usage-logs for export:', error);
      return res.status(500).json({
        error: 'Database query failed',
        message: 'Unable to query analytics data for export. This requires Firestore composite indexes.'
      });
    }
    const summary = usage.summariseUsage(rows);

    if (sectionList.includes('overview')) {
      reportData.sections.overview = {
        totalCalls: summary.totalCalls,
        successfulCalls: summary.successfulCalls,
        failedCalls: summary.failedCalls,
        successRate: summary.successRate
      };
    }

    if (sectionList.includes('brokers')) {
      reportData.sections.brokers = Array.from(usage.groupByUser(rows), ([userId, userRows]) => {
        const u = usage.summariseUsage(userRows);
        return { userId, totalCalls: u.totalCalls, successfulCalls: u.successfulCalls, failedCalls: u.failedCalls, totalCost: u.totalCost };
      });
    }

    if (sectionList.includes('costs')) {
      reportData.sections.costs = {
        datapro: { calls: summary.dataproCalls, cost: summary.dataproCost },
        verifydata: { calls: summary.verifydataCalls, cost: summary.verifydataCost },
        total: summary.totalCost
      };
    }
    
    res.status(200).json(reportData);
    
  } catch (error) {
    console.error('❌ Error exporting report:', error);
    res.status(500).json({
      error: 'Failed to export report',
    });
  }
});

/**
 * Get audit logs with filtering and pagination
 * 
 * GET /api/analytics/audit-logs?startDate=YYYY-MM-DD&endDate=YYYY-MM-DD&provider=datapro&status=success&limit=100
 * 
 * Query parameters:
 * - startDate: Start date (YYYY-MM-DD) - optional, defaults to 30 days ago
 * - endDate: End date (YYYY-MM-DD) - optional, defaults to today
 * - provider: API provider filter ('datapro' or 'verifydata') - optional
 * - status: Status filter ('success', 'failure', 'pending') - optional
 * - eventType: Event type filter ('api_call', 'verification_attempt', etc.) - optional
 * - limit: Max results (default: 100, max: 1000)
 * 
 * Security: Super admin only
 */
app.get('/api/analytics/audit-logs', requireAuth, requireSuperAdmin, async (req, res) => {
  try {
    const {
      startDate,
      endDate,
      provider,
      status,
      eventType,
      limit = 100
    } = req.query;
    
    // Lagos days, half-open: [start of startDate, start of the day after endDate). Default: last 30 days.
    const endKey = DATE_KEY.test(endDate || '') ? endDate : usage.lagosDateKey();
    const startKey = DATE_KEY.test(startDate || '') ? startDate : usage.lagosDateKey(new Date(Date.now() - 30 * 24 * 60 * 60 * 1000));
    const { start, end } = usage.lagosRange(startKey, endKey);
    
    console.log(`📋 Super Admin ${req.user.email} fetching audit logs from ${start.toISOString()} to ${end.toISOString()}`);
    
    // Pages of the period, newest first, read until `limit` rows pass the provider and status
    // filters, so a filter is applied to the whole period and not to the newest 1,000 rows (AN-12).
    const wantedRows = Math.min(Math.max(parseInt(limit, 10) || 100, 1), 5000);
    let base = db.collection('verification-audit-logs');
    if (eventType) base = base.where('eventType', '==', eventType);
    base = base.where('createdAt', '>=', start).where('createdAt', '<', end).orderBy('createdAt', 'desc');
    const { logs, scanned, truncated } = await auditScan.collectMatching({
      fetchPage: async after => (after ? base.startAfter(after) : base).limit(auditScan.PAGE_SIZE).get(),
      filters: { provider, status },
      limit: wantedRows,
    });

    // Log access
    await logAuditSecurityEvent({
      eventType: 'analytics_access',
      severity: 'low',
      description: `Super Admin ${req.user.email} accessed audit logs`,
      userId: req.user.uid,
      ipAddress: req.ip,
      metadata: {
        startDate: start.toISOString(),
        endDate: end.toISOString(),
        resultCount: logs.length,
        filters: { provider, status, eventType }
      }
    });
    
    res.json({
      logs,
      total: logs.length,
      // true when more rows may match than were returned: raise the limit or narrow the dates
      truncated,
      scanned,
      startDate: start.toISOString(),
      endDate: end.toISOString(),
      filters: { provider, status, eventType }
    });
    
  } catch (error) {
    console.error('❌ Error fetching audit logs:', error);
    res.status(500).json({
      error: 'Failed to fetch audit logs',
    });
  }
});

// ============= END ANALYTICS API =============
};
