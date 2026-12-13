'use strict';

/**
 * Staff email notification preferences (staff settings page). Each staff account can turn off the
 * emails below; nothing is off until they say so. Stored in `staff-settings/{uid}` (backend only;
 * firestore.rules lets the owner read it), with the account email so the senders can filter by
 * address without looking up every user.
 *
 * Shared unit mailboxes (claim routing) are not personal accounts and are never filtered.
 */

const COLLECTION = 'staff-settings';

/** Every preference, who it is for, and its wording on the settings page. */
const NOTIFICATIONS = Object.freeze({
  newClaim: Object.freeze({
    roles: Object.freeze(['claims', 'admin', 'super admin']),
    label: 'A new claim for a unit I work on',
  }),
  newComplianceSubmission: Object.freeze({
    roles: Object.freeze(['compliance', 'admin', 'super admin']),
    label: 'A new KYC, CDD or NFIU form to review',
  }),
});

const NOTIFICATION_KEYS = Object.freeze(Object.keys(NOTIFICATIONS));

/** The preferences a role can set. */
function notificationKeysFor(role) {
  return NOTIFICATION_KEYS.filter((key) => NOTIFICATIONS[key].roles.includes(role));
}

/** Stored preferences with defaults filled in (everything on). */
function withDefaults(stored = {}) {
  return Object.fromEntries(NOTIFICATION_KEYS.map((key) => [key, stored?.[key] !== false]));
}

/**
 * Checks a request body: only known keys, only booleans. Returns { ok, notifications } or
 * { ok: false, error }.
 */
function checkNotificationUpdate(body, role) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, error: 'Send the settings to change.' };
  const allowed = new Set(notificationKeysFor(role));
  const entries = Object.entries(body);
  if (entries.length === 0) return { ok: false, error: 'Send the settings to change.' };
  for (const [key, value] of entries) {
    if (!allowed.has(key)) return { ok: false, error: `Unknown setting: ${String(key).slice(0, 40)}` };
    if (typeof value !== 'boolean') return { ok: false, error: 'Each setting is on or off.' };
  }
  return { ok: true, notifications: Object.fromEntries(entries) };
}

/** Lower-case emails of staff who turned this notification off. */
async function optedOutEmails(db, key) {
  if (!NOTIFICATION_KEYS.includes(key)) return new Set();
  const snapshot = await db.collection(COLLECTION).where(`notifications.${key}`, '==', false).get();
  return new Set(snapshot.docs.map((doc) => String(doc.data().email || '').trim().toLowerCase()).filter(Boolean));
}

/**
 * Removes staff who turned `key` off. If the lookup fails, everyone still gets the email: a
 * missed claim is worse than an unwanted message.
 */
async function withoutOptedOut(db, emails, key) {
  const list = Array.isArray(emails) ? emails : [];
  if (list.length === 0) return list;
  try {
    const off = await optedOutEmails(db, key);
    return list.filter((email) => !off.has(String(email || '').trim().toLowerCase()));
  } catch (error) {
    console.warn('Notification preferences not read; sending to everyone:', error.message);
    return list;
  }
}

module.exports = {
  COLLECTION,
  NOTIFICATIONS,
  NOTIFICATION_KEYS,
  notificationKeysFor,
  withDefaults,
  checkNotificationUpdate,
  optedOutEmails,
  withoutOptedOut,
};
