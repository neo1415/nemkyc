'use strict';

const crypto = require('node:crypto');
const tickets = require('../../server-utils/supportTickets.cjs');
const { ROLE_SETS } = require('../middleware/roleSets.cjs');

/**
 * Support desk. Anyone (guest or signed in) reports a problem, with up to 5 screenshots or PDFs;
 * every super admin is emailed the whole issue; admins and super admins reply, assign, move the
 * ticket between statuses and resolve it; the customer is emailed each reply. Every change is kept
 * on the ticket's history and written to the events log.
 *
 *   POST /api/public/support-tickets              anyone: report a problem (JSON, or multipart with files)
 *   GET  /api/public/support-attachments/:token   anyone with a signed link: one attached file
 *   GET  /api/support-tickets/mine                signed in: my tickets, newest first
 *   GET  /api/support-tickets/mine/:ref           signed in: one of my tickets
 *   POST /api/support-tickets/mine/:ref/messages  signed in: add to my ticket (reopens a resolved one)
 *   GET  /api/support-tickets                     staff: every ticket, newest first (?status=)
 *   GET  /api/support-tickets/summary             staff: counts per status (the sidebar badge)
 *   GET  /api/support-tickets/staff-members       staff: who a ticket can be assigned to
 *   GET  /api/support-tickets/:ref                staff: one ticket, with its history
 *   POST /api/support-tickets/:ref/messages       staff: reply (emails the customer)
 *   POST /api/support-tickets/:ref/status         staff: open / in_progress / waiting / resolved
 *   POST /api/support-tickets/:ref/assign         staff: assign to a member of staff, or nobody
 *
 * Tickets live in `support-tickets` (document id = reference); files in Storage under
 * support-attachments/, which browsers cannot write (storage.rules). Browsers never read or write the
 * collection (firestore.rules); everything goes through these routes.
 */
module.exports = function register(app, ctx) {
  const {
    admin, db, getStorage, multer, uuidv4, guestProtection, rateLimit, requireAuth, requireRole, logAction, normalizeRole,
  } = ctx;
  const requireSupportStaff = requireRole(...ROLE_SETS.admin);
  const collection = () => db.collection(tickets.COLLECTION);
  const counter = () => db.collection('support-ticket-counters').doc('tickets');
  const bucket = () => getStorage().bucket();
  const now = () => admin.firestore.Timestamp.now();
  const frontendUrl = () => process.env.FRONTEND_URL || process.env.APP_URL;

  // Signs the links to attached files. A dedicated secret if set, else one the server already has.
  const linkSecret = process.env.SUPPORT_LINK_SECRET || process.env.ENCRYPTION_KEY || process.env.CSRF_SECRET
    || crypto.randomBytes(32).toString('hex');
  const signerFor = (ticket, seconds) => (attachment) => tickets.signAttachmentToken(
    { ref: ticket.ref, id: attachment.id, expiresAt: Date.now() + seconds * 1000 },
    linkSecret,
  );
  const pageSigner = (ticket) => signerFor(ticket, tickets.PAGE_LINK_SECONDS);
  const staffView = (ticket) => tickets.toStaffView(ticket, { sign: pageSigner(ticket) });
  const customerView = (ticket) => tickets.toCustomerView(ticket, { sign: pageSigner(ticket) });
  /** Files for an email: name, size and a link that works without signing in for 7 days. */
  const emailFiles = (ticket, files) => {
    const sign = signerFor(ticket, tickets.EMAIL_LINK_SECONDS);
    return files.map((file) => ({ ...file, url: tickets.attachmentLinkUrl(sign(file), frontendUrl()) }));
  };

  const envInt = (name, fallback) => {
    const value = parseInt(process.env[name] || '', 10);
    return Number.isFinite(value) && value > 0 ? value : fallback;
  };
  const hourly = (name, max, keyGenerator, message) => rateLimit({
    name,
    windowMs: 60 * 60 * 1000,
    max,
    keyGenerator,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (req, res) => res.status(429).json({ error: 'Too many requests', code: 'RATE_LIMITED', message }),
  });
  const TOO_MANY = 'You have sent several reports in the last hour. Please wait a while, or call +234 811 793 5563.';
  // Nigerian carriers share addresses, so the per-connection limit stays well above one person's needs.
  const perConnection = hourly('support-ip', () => envInt('SUPPORT_TICKETS_PER_IP_PER_HOUR', 20), (req) => `support:ip:${req.ip}`, TOO_MANY);
  const perEmail = hourly(
    'support-email',
    () => envInt('SUPPORT_TICKETS_PER_EMAIL_PER_HOUR', 5),
    (req) => `support:email:${tickets.normaliseEmail(req.user ? req.user.email : req.body?.email) || req.ip}`,
    TOO_MANY,
  );
  const perCustomerReplies = hourly('support-reply', 30, (req) => `support:reply:${req.user.uid}`, 'You have sent many messages in the last hour. Please wait a while.');
  const perFileLink = hourly('support-file', 300, (req) => `support:file:${req.ip}`, 'Too many files opened in the last hour. Please wait a while.');

  /**
   * Signs the caller in only from an Authorization header. The session cookie is ignored on
   * purpose: this public route skips the CSRF check, so it must not act on a credential the
   * browser attaches by itself.
   */
  const bearerOnlyAuth = (req, res, next) => {
    if (req.headers.authorization) return requireAuth(req, res, next);
    req.user = null;
    return next();
  };

  // Files arrive as multipart/form-data, held in memory (at most 5 x 10 MB) until their bytes are checked.
  const receive = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: tickets.ATTACHMENTS.maxBytes, files: tickets.ATTACHMENTS.perMessage, fields: 12, parts: 20 },
  }).array('files', tickets.ATTACHMENTS.perMessage);
  /** Reads attached files when the request is multipart; a JSON request passes straight through. */
  const receiveFiles = (req, res, next) => {
    if (!String(req.headers['content-type'] || '').toLowerCase().startsWith('multipart/form-data')) return next();
    return receive(req, res, (err) => {
      if (!err) return next();
      const tooBig = err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE';
      const tooMany = err instanceof multer.MulterError && ['LIMIT_FILE_COUNT', 'LIMIT_UNEXPECTED_FILE'].includes(err.code);
      return res.status(tooBig ? 413 : 400).json({
        error: tooBig ? 'File too large' : 'Files not accepted',
        code: 'INVALID_FILES',
        message: tooBig ? 'Each file must be 10 MB or smaller.'
          : tooMany ? `Attach up to ${tickets.ATTACHMENTS.perMessage} files at a time.`
            : 'These files could not be read. Please try again.',
      });
    });
  };

  const notFound = (res) => res.status(404).json({ error: 'Ticket not found', code: 'NOT_FOUND' });
  const serverError = (res, label, error) => {
    console.error(`Support tickets: ${label} failed:`, error.message);
    return res.status(500).json({ error: 'Something went wrong on our side. Please try again.' });
  };
  const filesError = (res, message) => res.status(400).json({ error: message, code: 'INVALID_FILES', message, fields: { files: message } });

  async function loadTicket(ref) {
    if (!tickets.isTicketRef(ref)) return null;
    const snap = await collection().doc(ref).get();
    return snap.exists ? snap.data() : null;
  }

  /** Writes checked files to Storage. Returns the records to keep on the ticket (no bytes). */
  async function storeFiles(files, from) {
    const stored = [];
    try {
      for (const file of files) {
        const id = uuidv4();
        const path = `${tickets.ATTACHMENT_ROOT}/${id}/${file.name}`;
        await bucket().file(path).save(file.buffer, {
          resumable: false,
          metadata: { contentType: file.contentType, cacheControl: 'private, max-age=0, no-store' },
        });
        stored.push({ id, name: file.name, contentType: file.contentType, size: file.size, path, from, at: now() });
      }
      return stored;
    } catch (error) {
      await removeFiles(stored);
      throw error;
    }
  }

  async function removeFiles(records) {
    await Promise.all(records.map((r) => bucket().file(r.path).delete({ ignoreNotFound: true }).catch(() => {})));
  }

  async function superAdminEmails() {
    const snap = await db.collection('userroles').where('role', 'in', tickets.SUPER_ADMIN_ROLE_VARIANTS).get();
    return tickets.pickSuperAdminEmails(snap.docs.map((doc) => doc.data()));
  }

  /** Sends one message per recipient through the shared sendEmail helper (which applies suppression). */
  async function sendEach(recipients, mail) {
    const outcome = { recipients, sent: 0, suppressed: 0, failed: 0 };
    for (const to of recipients) {
      try {
        const result = await ctx.sendEmail(to, mail.subject, { html: mail.html, text: mail.text });
        if (result && result.suppressed) outcome.suppressed += 1;
        else outcome.sent += 1;
      } catch (error) {
        outcome.failed += 1;
        console.error(`Support tickets: email to ${to} failed:`, error.message);
      }
    }
    return outcome;
  }

  /**
   * Emails every super admin and records the attempt on the ticket (`staffNotice`). Runs after the
   * response is sent: a slow or broken mail server must not make reporting a problem fail.
   */
  function notifySuperAdmins(ticket, kind, text, files = []) {
    setImmediate(async () => {
      try {
        const recipients = await superAdminEmails();
        if (recipients.length === 0) console.warn(`Support tickets: no super admin to email about ${ticket.ref}`);
        const mail = tickets.buildStaffEmail({ ticket, kind, text, files: emailFiles(ticket, files), frontendUrl: frontendUrl() });
        const outcome = await sendEach(recipients, mail);
        await collection().doc(ticket.ref).update({ staffNotice: { ...outcome, kind, files: files.length, at: now() } });
      } catch (error) {
        console.error(`Support tickets: could not notify super admins about ${ticket.ref}:`, error.message);
      }
    });
  }

  /** Emails the address on the ticket and records the attempt (`customerNotice`). */
  function notifyCustomer(ticket, kind, text, files = []) {
    setImmediate(async () => {
      try {
        const mail = tickets.buildCustomerEmail({ ticket, kind, text, files: emailFiles(ticket, files), frontendUrl: frontendUrl() });
        const outcome = await sendEach([ticket.email], mail);
        await collection().doc(ticket.ref).update({ customerNotice: { ...outcome, kind, at: now() } });
      } catch (error) {
        console.error(`Support tickets: could not email the customer about ${ticket.ref}:`, error.message);
      }
    });
  }

  /** Writes one events-log entry (the app's audit trail) for a ticket change. Never blocks the reply. */
  function logSupport(req, action, ticket, details = {}) {
    const user = req.user;
    Promise.resolve(logAction({
      action,
      actorUid: user ? user.uid : null,
      actorDisplayName: user ? user.name || null : ticket.name || null,
      actorEmail: user ? user.email || null : ticket.email,
      actorRole: user ? user.role || null : 'guest',
      targetType: 'support-ticket',
      targetId: ticket.ref,
      details: { ref: ticket.ref, category: tickets.categoryOf(ticket), status: ticket.status, ...details },
      ipMasked: req.ipData?.masked || 'unknown',
      ipHash: req.ipData?.hash || 'unknown',
      rawIP: req.ipData?.raw || null,
      userAgent: req.headers['user-agent'] || 'unknown',
    })).catch((error) => console.error('Support tickets: could not write the events log:', error.message));
  }

  const staffActor = (req) => ({ byUid: req.user.uid, byName: req.user.name || req.user.email, byRole: 'staff' });
  const staffAuthor = (req) => ({ authorUid: req.user.uid, authorName: req.user.name || req.user.email });
  const statusEntry = (from, to, actor) => (from !== to ? { type: 'status', from, to, at: now(), ...actor } : null);

  /**
   * Appends a message inside a transaction and applies `change(ticket)` (extra fields to set, or
   * null to refuse). `files` are stored records to attach to this message; `history(ticket, updated)`
   * gives the history entries to add. Returns { ticket, before } or { error }.
   */
  async function addMessage(ref, message, { ownerUid = null, change = () => ({}), files = [], history = () => [] } = {}) {
    const docRef = collection().doc(ref);
    return db.runTransaction(async (tx) => {
      const snap = await tx.get(docRef);
      if (!snap.exists || (ownerUid && snap.data().uid !== ownerUid)) return { error: 'NOT_FOUND' };
      const ticket = snap.data();
      const fields = change(ticket);
      if (fields === null) return { error: 'NOT_ALLOWED', ticket };
      const messages = ticket.messages || [];
      if (messages.length >= tickets.LIMITS.messages) return { error: 'FULL', ticket };
      const current = ticket.attachments || [];
      if (current.length + files.length > tickets.ATTACHMENTS.perTicket) return { error: 'FILES_FULL', ticket };
      const updated = {
        ...ticket,
        ...fields,
        messages: [...messages, { ...message, ...(files.length ? { attachmentIds: files.map((f) => f.id) } : {}), at: now() }],
        attachments: [...current, ...files.map((f) => ({ ...f, messageIndex: messages.length }))],
        updatedAt: now(),
      };
      updated.history = tickets.withHistory(ticket, ...history(ticket, updated));
      tx.set(docRef, updated);
      return { ticket: updated, before: ticket };
    });
  }

  const sendMessageError = (res, error) => {
    if (error === 'NOT_FOUND') return notFound(res);
    if (error === 'FULL') {
      return res.status(409).json({ error: 'This conversation is full. Please send a new report.', code: 'CONVERSATION_FULL' });
    }
    if (error === 'FILES_FULL') {
      return res.status(409).json({ error: `This ticket already holds ${tickets.ATTACHMENTS.perTicket} files.`, code: 'FILES_FULL' });
    }
    return res.status(409).json({ error: 'That change is not possible for this ticket.', code: 'NOT_ALLOWED' });
  };

  /** Checks and stores the request's files. Returns { records } or sends the error and returns null. */
  async function filesFrom(req, res, from, already = 0) {
    const checked = tickets.checkAttachments(req.files || [], { already });
    if (!checked.ok) { filesError(res, checked.error); return null; }
    return { records: await storeFiles(checked.files, from) };
  }

  // ---------- anyone: report a problem ----------

  app.post('/api/public/support-tickets', perConnection, bearerOnlyAuth, guestProtection.requireHumanCheck, receiveFiles, perEmail, async (req, res) => {
    const checked = tickets.validateNewTicket(req.body, req.user);
    const fileCheck = tickets.checkAttachments(req.files || []);
    if (!checked.ok || !fileCheck.ok) {
      const fields = { ...(checked.ok ? {} : checked.errors), ...(fileCheck.ok ? {} : { files: fileCheck.error }) };
      return res.status(400).json({ error: 'Please check the form.', code: 'INVALID', fields });
    }

    let records = [];
    try {
      records = await storeFiles(fileCheck.files, 'customer');
      const ticket = await db.runTransaction(async (tx) => {
        const last = (await tx.get(counter())).data()?.last;
        const number = tickets.nextNumber(last);
        const reporter = { byUid: req.user ? req.user.uid : null, byName: checked.value.name || checked.value.email, byRole: req.user ? 'customer' : 'guest' };
        const created = {
          ref: tickets.formatRef(number),
          ...checked.value,
          uid: req.user ? req.user.uid : null,
          status: 'open',
          lastMessageFrom: 'customer',
          assignee: null,
          messages: [],
          attachments: records.map((r) => ({ ...r, messageIndex: -1 })),
          history: [{ type: 'created', at: now(), ...reporter, ...(records.length ? { files: records.length } : {}) }],
          createdAt: now(),
          updatedAt: now(),
        };
        tx.set(counter(), { last: number });
        tx.create(collection().doc(created.ref), created);
        return created;
      });
      notifySuperAdmins(ticket, 'new', ticket.description, ticket.attachments);
      logSupport(req, 'support_ticket_created', ticket, { files: records.length, signedIn: Boolean(req.user) });
      return res.status(201).json({ ref: ticket.ref });
    } catch (error) {
      await removeFiles(records);
      return serverError(res, 'create', error);
    }
  });

  // ---------- anyone with a signed link: one attached file ----------

  app.get('/api/public/support-attachments/:token', perFileLink, async (req, res) => {
    const gone = () => res.status(404).json({ error: 'This link has expired or is not valid. Open the ticket to see the file.', code: 'LINK_INVALID' });
    const found = tickets.verifyAttachmentToken(req.params.token, linkSecret);
    if (!found) return gone();
    try {
      const ticket = await loadTicket(found.ref);
      const file = (ticket?.attachments || []).find((a) => a.id === found.id);
      if (!file) return gone();
      const [contents] = await bucket().file(file.path).download();
      const image = file.contentType.startsWith('image/');
      res.set({
        'Content-Type': file.contentType,
        'Content-Length': String(contents.length),
        'Content-Disposition': `inline; filename="${file.name.replace(/[^\w.-]/g, '_')}"`,
        'Cache-Control': 'private, max-age=0, no-store',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
        'Cross-Origin-Resource-Policy': 'cross-origin',
        // An image cannot run anything; a sandbox keeps it that way if a browser ever guesses otherwise.
        ...(image ? { 'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox" } : {}),
      });
      return res.status(200).end(contents);
    } catch (error) {
      if (error && error.code === 404) return gone();
      return serverError(res, 'file', error);
    }
  });

  // ---------- signed-in customer: their own tickets ----------

  app.get('/api/support-tickets/mine', requireAuth, async (req, res) => {
    try {
      const snap = await collection().where('uid', '==', req.user.uid).get();
      const mine = snap.docs.map((doc) => customerView(doc.data()))
        .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
      return res.json({ tickets: mine });
    } catch (error) {
      return serverError(res, 'list mine', error);
    }
  });

  app.get('/api/support-tickets/mine/:ref', requireAuth, async (req, res) => {
    try {
      const ticket = await loadTicket(req.params.ref);
      // Someone else's ticket answers exactly like a missing one.
      if (!ticket || ticket.uid !== req.user.uid) return notFound(res);
      return res.json({ ticket: customerView(ticket) });
    } catch (error) {
      return serverError(res, 'get mine', error);
    }
  });

  app.post('/api/support-tickets/mine/:ref/messages', requireAuth, perCustomerReplies, receiveFiles, async (req, res) => {
    const checked = tickets.validateReply(req.body, { hasFiles: (req.files || []).length > 0 });
    if (!checked.ok) return res.status(400).json({ error: checked.error, code: 'INVALID' });
    if (!tickets.isTicketRef(req.params.ref)) return notFound(res);
    let records = [];
    try {
      const existing = await loadTicket(req.params.ref);
      if (!existing || existing.uid !== req.user.uid) return notFound(res);
      const stored = await filesFrom(req, res, 'customer', (existing.attachments || []).length);
      if (!stored) return undefined;
      records = stored.records;
      const actor = { byUid: req.user.uid, byName: existing.name || existing.email, byRole: 'customer' };
      const { ticket, before, error } = await addMessage(req.params.ref, { kind: 'customer', text: checked.value.text }, {
        ownerUid: req.user.uid,
        files: records,
        // Writing on a resolved ticket reopens it; an answer while staff wait on the customer hands it back.
        change: (current) => ({
          lastMessageFrom: 'customer',
          status: current.status === 'resolved' ? 'open' : current.status === 'waiting' ? 'in_progress' : current.status,
        }),
        history: (current, updated) => [
          { type: 'customer_reply', at: now(), ...actor, ...(records.length ? { files: records.length } : {}) },
          statusEntry(current.status, updated.status, actor),
        ],
      });
      if (error) { await removeFiles(records); return sendMessageError(res, error); }
      notifySuperAdmins(ticket, 'reply', checked.value.text, records);
      logSupport(req, 'support_ticket_customer_reply', ticket, { files: records.length, ...(before.status !== ticket.status ? { from: before.status, to: ticket.status } : {}) });
      return res.status(201).json({ ticket: customerView(ticket) });
    } catch (error) {
      await removeFiles(records);
      return serverError(res, 'customer reply', error);
    }
  });

  // ---------- staff ----------

  async function allTickets() {
    // Filtered in memory: a status + date query would need a composite index, and the list is short.
    const snap = await collection().orderBy('createdAt', 'desc').limit(500).get();
    return snap.docs.map((doc) => doc.data());
  }
  const countsOf = (all) => Object.fromEntries(tickets.STATUSES.map((s) => [s, all.filter((t) => (t.status || 'open') === s).length]));

  app.get('/api/support-tickets', requireAuth, requireSupportStaff, async (req, res) => {
    const status = tickets.STATUSES.includes(req.query.status) ? req.query.status : null;
    try {
      const all = await allTickets();
      const shown = all.filter((t) => !status || t.status === status).map((t) => tickets.toStaffView(t, { withMessages: false }));
      return res.json({ tickets: shown, counts: countsOf(all) });
    } catch (error) {
      return serverError(res, 'list', error);
    }
  });

  app.get('/api/support-tickets/summary', requireAuth, requireSupportStaff, async (req, res) => {
    try {
      const counts = countsOf(await allTickets());
      return res.json({ counts, unresolved: counts.open + counts.in_progress + counts.waiting });
    } catch (error) {
      return serverError(res, 'summary', error);
    }
  });

  const STAFF_ROLE_VARIANTS = [...tickets.SUPER_ADMIN_ROLE_VARIANTS, 'admin', 'Admin', 'ADMIN'];
  const isSupportStaffRole = (role) => ['admin', 'super admin'].includes(normalizeRole(role));

  app.get('/api/support-tickets/staff-members', requireAuth, requireSupportStaff, async (req, res) => {
    try {
      const snap = await db.collection('userroles').where('role', 'in', STAFF_ROLE_VARIANTS).get();
      const members = snap.docs
        .map((doc) => ({ uid: doc.id, ...doc.data() }))
        .filter((u) => u.disabled !== true && isSupportStaffRole(u.role))
        .map((u) => ({ uid: u.uid, name: u.name || u.displayName || u.email || 'Staff' }))
        .sort((a, b) => a.name.localeCompare(b.name));
      return res.json({ members });
    } catch (error) {
      return serverError(res, 'staff members', error);
    }
  });

  app.get('/api/support-tickets/:ref', requireAuth, requireSupportStaff, async (req, res) => {
    try {
      const ticket = await loadTicket(req.params.ref);
      return ticket ? res.json({ ticket: staffView(ticket) }) : notFound(res);
    } catch (error) {
      return serverError(res, 'get', error);
    }
  });

  app.post('/api/support-tickets/:ref/messages', requireAuth, requireSupportStaff, receiveFiles, async (req, res) => {
    const checked = tickets.validateReply(req.body, { hasFiles: (req.files || []).length > 0 });
    if (!checked.ok) return res.status(400).json({ error: checked.error, code: 'INVALID' });
    if (!tickets.isTicketRef(req.params.ref)) return notFound(res);
    let records = [];
    try {
      const existing = await loadTicket(req.params.ref);
      if (!existing) return notFound(res);
      const stored = await filesFrom(req, res, 'staff', (existing.attachments || []).length);
      if (!stored) return undefined;
      records = stored.records;
      const actor = staffActor(req);
      const { ticket, before, error } = await addMessage(req.params.ref, { kind: 'staff', text: checked.value.text, ...staffAuthor(req) }, {
        files: records,
        // The first reply to a new ticket shows the customer someone has picked it up.
        change: (current) => ({ lastMessageFrom: 'staff', status: current.status === 'open' || !current.status ? 'in_progress' : current.status }),
        history: (current, updated) => [
          { type: 'staff_reply', at: now(), ...actor, ...(records.length ? { files: records.length } : {}) },
          statusEntry(current.status, updated.status, actor),
        ],
      });
      if (error) { await removeFiles(records); return sendMessageError(res, error); }
      notifyCustomer(ticket, 'reply', checked.value.text, records);
      logSupport(req, 'support_ticket_reply', ticket, { files: records.length, ...(before.status !== ticket.status ? { from: before.status, to: ticket.status } : {}) });
      return res.status(201).json({ ticket: staffView(ticket) });
    } catch (error) {
      await removeFiles(records);
      return serverError(res, 'staff reply', error);
    }
  });

  app.post('/api/support-tickets/:ref/status', requireAuth, requireSupportStaff, async (req, res) => {
    const status = req.body?.status;
    if (!tickets.STATUSES.includes(status)) return res.status(400).json({ error: 'Unknown status.', code: 'INVALID' });
    if (!tickets.isTicketRef(req.params.ref)) return notFound(res);
    try {
      const actor = staffActor(req);
      const { ticket, before, error } = await addMessage(req.params.ref, { kind: 'status', status, ...staffAuthor(req) }, {
        change: (current) => (tickets.canChangeStatus(current.status || 'open', status) ? { status } : null),
        history: (current) => [statusEntry(current.status || 'open', status, actor)],
      });
      if (error) return sendMessageError(res, error);
      if (status === 'resolved') notifyCustomer(ticket, 'resolved');
      logSupport(req, status === 'resolved' ? 'support_ticket_resolved' : 'support_ticket_status_changed', ticket, { from: before.status || 'open', to: status });
      return res.json({ ticket: staffView(ticket) });
    } catch (error) {
      return serverError(res, 'status', error);
    }
  });

  app.post('/api/support-tickets/:ref/assign', requireAuth, requireSupportStaff, async (req, res) => {
    const uid = req.body?.uid;
    if (uid !== null && (typeof uid !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(uid))) {
      return res.status(400).json({ error: 'Choose a member of staff.', code: 'INVALID' });
    }
    if (!tickets.isTicketRef(req.params.ref)) return notFound(res);
    try {
      let assignee = null;
      if (uid) {
        const profile = (await db.collection('userroles').doc(uid).get()).data();
        if (!profile || profile.disabled === true || !isSupportStaffRole(profile.role)) {
          return res.status(400).json({ error: 'Tickets can only be assigned to an admin or super admin.', code: 'INVALID' });
        }
        assignee = { uid, name: profile.name || profile.displayName || profile.email || 'Staff' };
      }
      const docRef = collection().doc(req.params.ref);
      const result = await db.runTransaction(async (tx) => {
        const snap = await tx.get(docRef);
        if (!snap.exists) return { error: 'NOT_FOUND' };
        const current = snap.data();
        if ((current.assignee?.uid || null) === (assignee?.uid || null)) return { ticket: current, unchanged: true };
        const entry = assignee
          ? { type: 'assigned', assigneeUid: assignee.uid, assigneeName: assignee.name, at: now(), ...staffActor(req) }
          : { type: 'unassigned', at: now(), ...staffActor(req) };
        const updated = { ...current, assignee, history: tickets.withHistory(current, entry), updatedAt: now() };
        tx.set(docRef, updated);
        return { ticket: updated };
      });
      if (result.error) return notFound(res);
      if (!result.unchanged) logSupport(req, 'support_ticket_assigned', result.ticket, { assigneeUid: assignee?.uid || null, assigneeName: assignee?.name || null });
      return res.json({ ticket: staffView(result.ticket) });
    } catch (error) {
      return serverError(res, 'assign', error);
    }
  });
};
