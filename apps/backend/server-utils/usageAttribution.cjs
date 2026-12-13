'use strict';

/**
 * Who a billable provider call is credited to (NIN via Datapro, CAC via VerifyData, Google
 * Document AI), and linking a guest's earlier calls to them once we learn who they are.
 *
 * Attribution rule, applied when the row is written:
 *   1. Signed in: the account (`userId` = uid, with its name and email).
 *   2. A call made for an identity list (customer verification link, bulk or retry): the list
 *      owner pays (`userId` = owner), and the customer entry the link was for is kept as the
 *      subject (`subjectName`, `subjectEmail`, `subjectCompany`).
 *   3. A guest: `userId` = 'unknown', plus whatever identifies them: the guest session id
 *      (from the signed x-guest-session header) and the name, company and email they typed.
 *
 * Linking rule, applied later (never changes cost or counts, only who a row belongs to):
 *   - A form submitted with the same guest session fills the guest's name, email and company
 *     into that session's rows, and gives them to the account if the submitter was signed in.
 *   - When an email is proven (verified sign-in, or the emailed "create an account" link), rows
 *     still credited to nobody whose subject email is that address are given to the account.
 *   Rows already credited to an account or a list owner are never moved.
 *
 * Every function here is pure except linkGuestUsage, which never throws.
 */

const GUEST_NO_DETAILS = 'Guest (no details given)';
const USAGE_COLLECTIONS = ['api-usage-logs', 'document-ai-usage'];
// Old rows and placeholder names that mean "we do not know who this was".
const PLACEHOLDER_NAMES = new Set(['', 'anonymous', 'unknown', 'unknown user', 'not signed in', 'system', 'loading...']);
const MAX_LINK_ROWS = 500;

const text = (value, max = 120) => {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim().replace(/\s+/g, ' ');
  return trimmed ? trimmed.slice(0, max) : null;
};

const email = (value) => {
  const trimmed = text(value, 254);
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(lower) ? lower : null;
};

const isPlaceholder = (value) => !value || PLACEHOLDER_NAMES.has(String(value).trim().toLowerCase());

/** A real account id (not the 'unknown' / 'anonymous' placeholders older rows used). */
const isAccountId = (value) => Boolean(value) && !PLACEHOLDER_NAMES.has(String(value).trim().toLowerCase());

/**
 * Who the customer said they are, from an identity check body: `match` (what they typed, sent for
 * the comparison) and `contact` (the email and name on the form, sent for attribution only).
 */
function subjectFromBody(body) {
  const match = body && typeof body.match === 'object' && body.match ? body.match : {};
  const contact = body && typeof body.contact === 'object' && body.contact ? body.contact : {};
  const fullName = [text(match.firstName, 60), text(match.lastName, 60)].filter(Boolean).join(' ');
  return {
    subjectName: text(fullName) || text(contact.name),
    subjectEmail: email(contact.email),
    subjectCompany: text(match.companyName),
  };
}

/** Subject details for a customer entry on an identity list (verification links, bulk runs). */
function subjectFromEntry(entry) {
  const data = (entry && entry.data) || {};
  const pick = (...keys) => keys.map((k) => text(data[k])).find(Boolean) || null;
  const first = pick('firstName', 'first_name', 'First Name', 'FirstName');
  const last = pick('lastName', 'last_name', 'Last Name', 'LastName', 'surname', 'Surname');
  return {
    subjectName: [first, last].filter(Boolean).join(' ') || text(entry && entry.name) || null,
    subjectEmail: email(entry && entry.email) || email(data.email) || null,
    subjectCompany: pick('companyName', 'company_name', 'Company Name', 'CompanyName'),
  };
}

/**
 * The caller fields every usage row carries. `req.user` is set by the auth middleware; the guest
 * session id is read by the caller from the signed header (guestProtection.guestSessionIdOf).
 */
function callerFields(req, { guestSessionId = null, subject = {} } = {}) {
  const user = req && req.user;
  return {
    actorUid: (user && user.uid) || null,
    actorEmail: email(user && user.email),
    actorName: text(user && (user.name || user.displayName)),
    actorType: user ? 'user' : 'guest',
    guestSessionId: text(guestSessionId, 64),
    subjectName: subject.subjectName || null,
    subjectEmail: subject.subjectEmail || null,
    subjectCompany: subject.subjectCompany || null,
  };
}

/** What the analytics screens call the person behind a row. Never "anonymous". */
function usageDisplayName(row) {
  if (!row) return GUEST_NO_DETAILS;
  if (isAccountId(row.userId) && !isPlaceholder(row.userName)) return row.userName;
  if (isAccountId(row.userId) && email(row.userEmail)) return row.userEmail;
  return row.subjectName || row.subjectCompany || row.subjectEmail
    || (!isPlaceholder(row.userName) ? row.userName : null)
    || GUEST_NO_DETAILS;
}

/**
 * The key rows are grouped by on "Usage by user": the account, else the guest session, else the
 * email they typed, else one 'unknown' bucket for guests who gave nothing.
 */
function attributionKey(row) {
  if (row && isAccountId(row.userId)) return row.userId;
  if (row && row.guestSessionId) return `guest:${row.guestSessionId}`;
  if (row && row.subjectEmail) return `guest-email:${row.subjectEmail}`;
  return 'unknown';
}

/**
 * Name, email and latest time for a group of rows credited to the same person: the first real
 * name any row carries (later rows may have been filled in by a submission), else the guest label.
 */
function describeRows(rows) {
  let name = null;
  let mail = null;
  let latest = null;
  for (const row of rows || []) {
    const rowName = usageDisplayName(row);
    if (!name && rowName !== GUEST_NO_DETAILS) name = rowName;
    if (!mail) mail = email(row.userEmail) || email(row.subjectEmail);
    const t = row.timestamp && typeof row.timestamp.toDate === 'function' ? row.timestamp.toDate()
      : row.timestamp instanceof Date ? row.timestamp : null;
    if (t && (!latest || t > latest)) latest = t;
  }
  return { name: name || GUEST_NO_DETAILS, email: mail, lastActivity: latest ? latest.toISOString() : null };
}

/**
 * The update that links one row, or null when the row must not change. `link` is
 * { uid, userName, userEmail, subject, via }.
 */
function linkUpdate(row, link) {
  if (!row || isAccountId(row.userId)) return null;
  const update = {};
  if (link.uid) {
    update.userId = link.uid;
    if (link.userName) update.userName = link.userName;
    if (link.userEmail) update.userEmail = link.userEmail;
    update.linkedVia = link.via;
  }
  for (const key of ['subjectName', 'subjectEmail', 'subjectCompany']) {
    const value = link.subject && link.subject[key];
    if (value && !row[key]) update[key] = value;
  }
  return Object.keys(update).length ? update : null;
}

/**
 * Give a guest's earlier usage rows to the person we now know they are. Matches rows by guest
 * session id and, when `emailVerified` is true, by the email they typed. Returns how many rows
 * changed. Never throws: linking must not break a submission or a sign-in.
 *
 * @param {object} db Firestore
 * @param {object} p
 * @param {string} [p.guestSessionId]
 * @param {string} [p.email] Proven email (only used with emailVerified)
 * @param {boolean} [p.emailVerified]
 * @param {string} [p.uid] Account to credit
 * @param {string} [p.userName]
 * @param {string} [p.userEmail] The account's email, stored on rows given to it
 * @param {object} [p.subject] { subjectName, subjectEmail, subjectCompany } typed on the form
 */
async function linkGuestUsage(db, { guestSessionId, email: rawEmail, emailVerified = false, uid, userName, userEmail, subject = {} } = {}) {
  const provenEmail = emailVerified ? email(rawEmail) : null;
  if (!db || (!guestSessionId && !provenEmail)) return 0;
  let linked = 0;
  try {
    const { FieldValue } = require('./firebaseAdminCompat.cjs').firestore;
    for (const name of USAGE_COLLECTIONS) {
      const seen = new Set();
      const queries = [];
      if (guestSessionId) queries.push(['guestSessionId', guestSessionId, 'guest-session']);
      if (provenEmail && uid) queries.push(['subjectEmail', provenEmail, 'verified-email']);
      for (const [field, value, via] of queries) {
        const snapshot = await db.collection(name).where(field, '==', value).limit(MAX_LINK_ROWS).get();
        for (const doc of snapshot.docs) {
          if (seen.has(doc.id)) continue;
          seen.add(doc.id);
          const update = linkUpdate(doc.data(), { uid, userName, userEmail: email(userEmail) || provenEmail, subject, via });
          if (!update) continue;
          await doc.ref.update({ ...update, linkedAt: FieldValue.serverTimestamp() });
          linked++;
        }
      }
    }
  } catch (error) {
    console.error('[UsageAttribution] Could not link guest usage:', error.message);
  }
  return linked;
}

module.exports = {
  GUEST_NO_DETAILS,
  attributionKey,
  callerFields,
  describeRows,
  isAccountId,
  isPlaceholder,
  linkGuestUsage,
  linkUpdate,
  subjectFromBody,
  subjectFromEntry,
  usageDisplayName,
};
