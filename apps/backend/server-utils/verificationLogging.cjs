'use strict';

/**
 * logVerificationComplete: the one place a finished NIN/CAC lookup is recorded.
 *
 * Counting rule (redesign/ANALYTICS-BUGS.md, "one call = one row"):
 *   - A lookup that reached the provider writes exactly one `api-usage-logs` row, however many
 *     HTTP attempts the client needed (`httpCalls` on the row). Retries only follow attempts that
 *     got no answer (network error, provider 5xx/88), which the provider does not bill.
 *   - Billed: the provider answered with a record, whether or not it matched (AN-06). Free: "not
 *     found", outages, and anything mock (AN-22).
 *   - A lookup refused before anything was sent (bad number, provider not configured, our own
 *     rate limit; the client says `reachedProvider: false`) writes no usage row. It still writes
 *     its audit row, so the attempt is visible.
 *   - Cache answers are recorded separately (apiUsageTracker.trackCacheHit) and never as calls.
 *   - The browser never writes usage rows; only this server does.
 *
 * Attribution: server-utils/usageAttribution.cjs.
 */

const { isPlaceholder, GUEST_NO_DETAILS } = require('./usageAttribution.cjs');

function createLogVerificationComplete({ trackDataproAPICall, trackVerifydataAPICall, logVerificationAttempt }) {

  /**
   * Helper function to consolidate verification logging
   * Eliminates duplicate audit log entries by combining API usage tracking and audit logging
   * 
   * @param {Object} db - Firestore database instance
   * @param {Object} params - Logging parameters
   * @param {string} params.provider - API provider ('datapro' or 'verifydata')
   * @param {string} params.verificationType - Type of verification ('NIN' or 'CAC')
   * @param {boolean} params.success - Whether verification succeeded (the details matched)
   * @param {boolean} [params.billable] - Whether the provider billed this call. Defaults to
   *   `success`; pass true for a lookup that reached the provider but did not match (AN-06).
   * @param {string} [params.actorUid] - Signed-in user who made the call, for calls with no list (AN-14)
   * @param {string} [params.actorEmail] - Their email
   * @param {string} [params.actorName] - Their name
   * @param {string} [params.actorType] - 'bulk' for staff list runs; otherwise derived (usageAttribution)
   * @param {string} [params.guestSessionId] - Guest session the call came from (signed header)
   * @param {Object} [params.subject] - { subjectName, subjectEmail, subjectCompany }: who the
   *   customer said they are (typed on the form, or the list entry the link was for)
   * @param {Object} [params.providerResult] - What the provider client returned. When it says the
   *   request never reached the provider (`reachedProvider: false`: bad input, not configured, our
   *   own rate limit), no usage row is written: nothing was sent, so nothing can be billed.
   *   `httpCalls` is stored on the row.
   * @param {string} params.listId - Identity list ID
   * @param {string} params.entryId - Entry ID being verified
   * @param {string} params.identityNumber - Identity number (will be masked)
   * @param {string} params.userId - User ID
   * @param {string} params.userEmail - User email
   * @param {string} params.userName - User name
   * @param {string} params.ipAddress - Client IP address
   * @param {string} params.errorCode - Error code if failed
   * @param {string} params.errorMessage - Error message if failed
   * @param {Object} params.metadata - Additional metadata
   * @returns {Promise<void>}
   */
  async function logVerificationComplete(db, params) {
    const {
      provider,
      verificationType,
      success,
      actorUid,
      actorEmail,
      actorName,
      actorType,
      guestSessionId,
      subject = {},
      providerResult,
      listId,
      entryId,
      identityNumber,
      userId,
      userEmail,
      userName,
      userType = 'customer', // Default to customer
      ipAddress,
      errorCode,
      errorMessage,
      metadata = {}
    } = params;
    const reachedProvider = !(providerResult && providerResult.reachedProvider === false);
    const billable = reachedProvider && (params.billable === undefined ? success : params.billable === true);

    try {
      // Import helper functions from apiUsageTracker
      const { callCost, lookupBrokerInfo } = require('./apiUsageTracker.cjs');

      // Same cost the usage row stores: the tariff for a billable call, nothing otherwise
      const cost = callCost(provider, billable);
    
      // Look up broker information from listId for API usage tracking only
      const brokerInfo = await lookupBrokerInfo(db, listId);
    
      // One usage row per lookup that reached the provider (see apiUsageTracker.buildUsageRow).
      const usageCall = {
        success,
        billable,
        actorUid,
        actorEmail,
        actorName,
        actorType,
        guestSessionId,
        subjectName: subject.subjectName,
        subjectEmail: subject.subjectEmail,
        subjectCompany: subject.subjectCompany,
        httpCalls: providerResult && providerResult.httpCalls,
        errorCode: errorCode || null,
        userId: brokerInfo.userId,
        listId: listId || null,
        entryId: entryId || null
      };
      const masked = identityNumber ? identityNumber.substring(0, 4) + '*******' : '****';
      if (!reachedProvider) {
        console.log(`[Usage] ${provider} lookup refused before it reached the provider (${errorCode}); no usage row`);
      } else if (provider === 'datapro') {
        await trackDataproAPICall(db, { ...usageCall, nin: masked });
      } else if (provider === 'verifydata') {
        await trackVerifydataAPICall(db, { ...usageCall, rcNumber: masked });
      }
    
      // Log verification attempt with CUSTOMER context (not broker). A guest is named by what they
      // typed, never "Anonymous" (usageAttribution.cjs).
      const knownName = subject.subjectName || subject.subjectCompany || actorName || subject.subjectEmail || actorEmail;
      await logVerificationAttempt({
        verificationType,
        identityNumber,
        userId: isPlaceholder(userId) ? actorUid || (guestSessionId ? `guest:${guestSessionId}` : 'unknown') : userId,
        userEmail: isPlaceholder(userEmail) ? actorEmail || subject.subjectEmail || null : userEmail,
        userName: isPlaceholder(userName) ? knownName || GUEST_NO_DETAILS : userName,
        userType: userType, // Customer or broker
        ipAddress: ipAddress || 'unknown',
        result: success ? 'success' : 'failure',
        errorCode: errorCode || null,
        errorMessage: errorMessage || null,
        apiProvider: provider,
        cost,
        metadata: {
          ...metadata,
          listId,
          entryId,
          brokerUserId: brokerInfo.userId, // Track broker for reference
          brokerEmail: brokerInfo.userEmail,
          guestSessionId: guestSessionId || null,
          reachedProvider
        }
      });
    
      console.log(`📝 [AUDIT] Consolidated logging complete: ${provider} ${verificationType} - ${success ? 'SUCCESS' : 'FAILED'} - User: ${userName}`);
    
    } catch (error) {
      console.error('[LogVerificationComplete] Error in consolidated logging:', error);
      // Don't throw - logging failure shouldn't break the main flow
    }
  }

  return logVerificationComplete;
}

module.exports = { createLogVerificationComplete };
