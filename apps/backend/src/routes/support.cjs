'use strict';

const tickets = require('../../server-utils/supportTickets.cjs');
const { ROLE_SETS } = require('../middleware/roleSets.cjs');

/**
 * Support tickets. Anyone (guest or signed in) reports a problem; every super admin is emailed;
 * admins and super admins reply and resolve; the customer is emailed each reply.
 *
 *   POST /api/public/support-tickets              anyone: report a problem
 *   GET  /api/support-tickets/mine                signed in: my tickets, newest first
 *   GET  /api/support-tickets/mine/:ref           signed in: one of my tickets
 *   POST /api/support-tickets/mine/:ref/messages  signed in: add to my ticket (reopens a resolved one)
 *   GET  /api/support-tickets                     staff: every ticket, newest first (?status=)
 *   GET  /api/support-tickets/:ref                staff: one ticket
 *   POST /api/support-tickets/:ref/messages       staff: reply (emails the customer)
 *   POST /api/support-tickets/:ref/status         staff: open / in_progress / resolved
 *
 * Tickets live in `support-tickets` (document id = reference). Browsers never read or write the
 * collection (firestore.rules); everything goes through these routes.
 */
module.exports = function register(app, ctx) {
  const { admin, db, guestProtection, rateLimit, requireAuth, requireRole, sanitizeEmail, sanitizeEmailSubject } = ctx;
  const requireSupportStaff = requireRole(...ROLE_SETS.admin);
  const collection = () => db.collection(tickets.COLLECTION);
  const counter = () => db.collection('support-ticket-counters').doc('tickets');
  const now = () => admin.firestore.Timestamp.now();
  const frontendUrl = () => process.env.FRONTEND_URL || process.env.APP_URL;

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

  const notFound = (res) => res.status(404).json({ error: 'Ticket not found', code: 'NOT_FOUND' });
  const serverError = (res, label, error) => {
    console.error(`Support tickets: ${label} failed:`, error.message);
    return res.status(500).json({ error: 'Something went wrong on our side. Please try again.' });
  };

  async function loadTicket(ref) {
    if (!tickets.isTicketRef(ref)) return null;
    const snap = await collection().doc(ref).get();
    return snap.exists ? snap.data() : null;
  }

  async function superAdminEmails() {
    const snap = await db.collection('userroles').where('role', 'in', tickets.SUPER_ADMIN_ROLE_VARIANTS).get();
    return tickets.pickSuperAdminEmails(snap.docs.map((doc) => doc.data()));
  }

  /** Sends one message per recipient through the shared transporter (which applies suppression). */
  async function sendEach(recipients, mail) {
    const outcome = { recipients, sent: 0, suppressed: 0, failed: 0 };
    for (const to of recipients) {
      try {
        const result = await ctx.transporter.sendMail({
          from: '"NEM Forms" <kyc@nem-insurance.com>',
          to: sanitizeEmail(to),
          subject: sanitizeEmailSubject(mail.subject),
          html: mail.html,
          text: mail.text,
        });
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
  function notifySuperAdmins(ticket, kind, text) {
    setImmediate(async () => {
      try {
        const recipients = await superAdminEmails();
        if (recipients.length === 0) console.warn(`Support tickets: no super admin to email about ${ticket.ref}`);
        const outcome = await sendEach(recipients, tickets.buildStaffEmail({ ticket, kind, text, frontendUrl: frontendUrl() }));
        await collection().doc(ticket.ref).update({ staffNotice: { ...outcome, kind, at: now() } });
      } catch (error) {
        console.error(`Support tickets: could not notify super admins about ${ticket.ref}:`, error.message);
      }
    });
  }

  /** Emails the address on the ticket and records the attempt (`customerNotice`). */
  function notifyCustomer(ticket, kind, text) {
    setImmediate(async () => {
      try {
        const outcome = await sendEach([ticket.email], tickets.buildCustomerEmail({ ticket, kind, text, frontendUrl: frontendUrl() }));
        await collection().doc(ticket.ref).update({ customerNotice: { ...outcome, kind, at: now() } });
      } catch (error) {
        console.error(`Support tickets: could not email the customer about ${ticket.ref}:`, error.message);
      }
    });
  }

  /**
   * Appends a message inside a transaction and applies `change(ticket)` (extra fields to set).
   * Returns the updated ticket, or { error } when the ticket is missing, not the caller's, or full.
   */
  async function addMessage(ref, message, { ownerUid = null, change = () => ({}) } = {}) {
    const docRef = collection().doc(ref);
    return db.runTransaction(async (tx) => {
      const snap = await tx.get(docRef);
      if (!snap.exists || (ownerUid && snap.data().uid !== ownerUid)) return { error: 'NOT_FOUND' };
      const ticket = snap.data();
      const fields = change(ticket);
      if (fields === null) return { error: 'NOT_ALLOWED', ticket };
      if ((ticket.messages || []).length >= tickets.LIMITS.messages) return { error: 'FULL', ticket };
      const updated = {
        ...ticket,
        ...fields,
        messages: [...(ticket.messages || []), { ...message, at: now() }],
        updatedAt: now(),
      };
      tx.set(docRef, updated);
      return { ticket: updated };
    });
  }

  const sendMessageError = (res, error) => {
    if (error === 'NOT_FOUND') return notFound(res);
    if (error === 'FULL') {
      return res.status(409).json({ error: 'This conversation is full. Please send a new report.', code: 'CONVERSATION_FULL' });
    }
    return res.status(409).json({ error: 'That change is not possible for this ticket.', code: 'NOT_ALLOWED' });
  };

  // ---------- anyone: report a problem ----------

  app.post('/api/public/support-tickets', perConnection, bearerOnlyAuth, perEmail, guestProtection.requireHumanCheck, async (req, res) => {
    const checked = tickets.validateNewTicket(req.body, req.user);
    if (!checked.ok) return res.status(400).json({ error: 'Please check the form.', code: 'INVALID', fields: checked.errors });

    try {
      const ticket = await db.runTransaction(async (tx) => {
        const last = (await tx.get(counter())).data()?.last;
        const number = tickets.nextNumber(last);
        const created = {
          ref: tickets.formatRef(number),
          ...checked.value,
          uid: req.user ? req.user.uid : null,
          status: 'open',
          lastMessageFrom: 'customer',
          messages: [],
          createdAt: now(),
          updatedAt: now(),
        };
        tx.set(counter(), { last: number });
        tx.create(collection().doc(created.ref), created);
        return created;
      });
      notifySuperAdmins(ticket, 'new', ticket.description);
      return res.status(201).json({ ref: ticket.ref });
    } catch (error) {
      return serverError(res, 'create', error);
    }
  });

  // ---------- signed-in customer: their own tickets ----------

  app.get('/api/support-tickets/mine', requireAuth, async (req, res) => {
    try {
      const snap = await collection().where('uid', '==', req.user.uid).get();
      const mine = snap.docs.map((doc) => tickets.toCustomerView(doc.data()))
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
      return res.json({ ticket: tickets.toCustomerView(ticket) });
    } catch (error) {
      return serverError(res, 'get mine', error);
    }
  });

  app.post('/api/support-tickets/mine/:ref/messages', requireAuth, perCustomerReplies, async (req, res) => {
    const checked = tickets.validateReply(req.body);
    if (!checked.ok) return res.status(400).json({ error: checked.error, code: 'INVALID' });
    if (!tickets.isTicketRef(req.params.ref)) return notFound(res);
    try {
      const { ticket, error } = await addMessage(req.params.ref, { kind: 'customer', text: checked.value.text }, {
        ownerUid: req.user.uid,
        // Writing on a resolved ticket reopens it.
        change: (current) => ({ lastMessageFrom: 'customer', status: current.status === 'resolved' ? 'open' : current.status }),
      });
      if (error) return sendMessageError(res, error);
      notifySuperAdmins(ticket, 'reply', checked.value.text);
      return res.status(201).json({ ticket: tickets.toCustomerView(ticket) });
    } catch (error) {
      return serverError(res, 'customer reply', error);
    }
  });

  // ---------- staff ----------

  app.get('/api/support-tickets', requireAuth, requireSupportStaff, async (req, res) => {
    const status = tickets.STATUSES.includes(req.query.status) ? req.query.status : null;
    try {
      // Filtered in memory: a status + date query would need a composite index, and the list is short.
      const snap = await collection().orderBy('createdAt', 'desc').limit(500).get();
      const all = snap.docs.map((doc) => doc.data());
      const counts = Object.fromEntries(tickets.STATUSES.map((s) => [s, all.filter((t) => t.status === s).length]));
      const shown = all.filter((t) => !status || t.status === status).map((t) => tickets.toStaffView(t, { withMessages: false }));
      return res.json({ tickets: shown, counts });
    } catch (error) {
      return serverError(res, 'list', error);
    }
  });

  app.get('/api/support-tickets/:ref', requireAuth, requireSupportStaff, async (req, res) => {
    try {
      const ticket = await loadTicket(req.params.ref);
      return ticket ? res.json({ ticket: tickets.toStaffView(ticket) }) : notFound(res);
    } catch (error) {
      return serverError(res, 'get', error);
    }
  });

  const staffAuthor = (req) => ({ authorUid: req.user.uid, authorName: req.user.name || req.user.email });

  app.post('/api/support-tickets/:ref/messages', requireAuth, requireSupportStaff, async (req, res) => {
    const checked = tickets.validateReply(req.body);
    if (!checked.ok) return res.status(400).json({ error: checked.error, code: 'INVALID' });
    if (!tickets.isTicketRef(req.params.ref)) return notFound(res);
    try {
      const { ticket, error } = await addMessage(req.params.ref, { kind: 'staff', text: checked.value.text, ...staffAuthor(req) }, {
        // The first reply to an open ticket shows the customer someone has picked it up.
        change: (current) => ({ lastMessageFrom: 'staff', status: current.status === 'open' ? 'in_progress' : current.status }),
      });
      if (error) return sendMessageError(res, error);
      notifyCustomer(ticket, 'reply', checked.value.text);
      return res.status(201).json({ ticket: tickets.toStaffView(ticket) });
    } catch (error) {
      return serverError(res, 'staff reply', error);
    }
  });

  app.post('/api/support-tickets/:ref/status', requireAuth, requireSupportStaff, async (req, res) => {
    const status = req.body?.status;
    if (!tickets.STATUSES.includes(status)) return res.status(400).json({ error: 'Unknown status.', code: 'INVALID' });
    if (!tickets.isTicketRef(req.params.ref)) return notFound(res);
    try {
      const { ticket, error } = await addMessage(req.params.ref, { kind: 'status', status, ...staffAuthor(req) }, {
        change: (current) => (tickets.canChangeStatus(current.status, status) ? { status } : null),
      });
      if (error) return sendMessageError(res, error);
      if (status === 'resolved') notifyCustomer(ticket, 'resolved');
      return res.json({ ticket: tickets.toStaffView(ticket) });
    } catch (error) {
      return serverError(res, 'status', error);
    }
  });
};
