'use strict';

/**
 * Outbound email helpers, moved verbatim from server.js. `getTransporter` is read at call time so the
 * nodemailer transporter can still be created (or replaced by the fallback stub) after this factory runs.
 */
function createMailer({ getTransporter, admin, buildNotificationRoleQuery, isValidEmail, logAuditSecurityEvent, normalizeNotificationEmails, resolveAssignedClaimCollections, sanitizeEmail, sanitizeEmailSubject }) {
async function getAllAdminEmails() {
  return getEmailsByRoles(['compliance']);
}

//  Reusable helper
async function getEmailsByRoles(rolesArray) {
  try {
    const roles = buildNotificationRoleQuery(rolesArray);
    const usersSnapshot = await admin.firestore()
      .collection('userroles')
      .where('role', 'in', roles)
      .get();

    const emails = normalizeNotificationEmails(
      usersSnapshot.docs.map(doc => doc.data().email)
    );
    console.log(`Admin/staff notifications enabled for ${emails.length} recipient(s) with roles:`, roles);
    return emails;
  } catch (error) {
    console.error('Error fetching notification recipients from Firestore:', error);
    return [];
  }
}

/**
 * Staff who should hear about a claim in `collection`: every admin / super admin account plus
 * every claims officer whose unit assignment covers the collection (or who has claimAccessAll).
 * Driven by the userroles collection, so it always reflects current accounts, not a static list.
 */
async function getClaimStaffEmails(collection) {
  try {
    const roles = buildNotificationRoleQuery(['claims']);
    const snapshot = await admin.firestore().collection('userroles').where('role', 'in', roles).get();
    const target = String(collection || '').trim().toLowerCase();
    const emails = [];
    for (const doc of snapshot.docs) {
      const data = doc.data() || {};
      if (data.disabled === true || !data.email) continue;
      // Same resolver the authorization checks use: explicit assignedClaimCollections, claimAccessAll,
      // unit-list membership by email, and admin/compliance roles that see every unit.
      const allowed = resolveAssignedClaimCollections({
        email: data.email,
        role: data.role,
        assignedClaimCollections: data.assignedClaimCollections,
        claimAccessAll: data.claimAccessAll,
      });
      if (allowed === null || (Array.isArray(allowed) && allowed.map((c) => String(c).toLowerCase()).includes(target))) {
        emails.push(data.email);
      }
    }
    return normalizeNotificationEmails(emails);
  } catch (error) {
    console.error('Error resolving claim staff recipients:', error);
    return [];
  }
}

/**
 * `content` is an HTML string or a { html, text } pair from emailTemplates.cjs; with a pair the
 * plain-text version goes out too.
 */
function mailBody(content) {
  if (content && typeof content === 'object') {
    return content.text ? { html: content.html, text: content.text } : { html: content.html };
  }
  return { html: content };
}

async function sendEmail(to, subject, content, attachments = []) {
  const body = mailBody(content);
  // Handle sending individual emails if 'to' is an array
  if (Array.isArray(to)) {
    const emailPromises = to.map(email => {
      const sanitizedEmail = sanitizeEmail(email);
      
      // Skip invalid emails
      if (!isValidEmail(sanitizedEmail)) {
        console.error('❌ Invalid email address in array:', email);
        return Promise.resolve(); // Skip this email
      }
      
      const mailOptions = {
        from: '"NEM FORMS Application" <kyc@nem-insurance.com>',
        to: sanitizedEmail,
        subject: sanitizeEmailSubject(subject),
        ...body,
        attachments
      };
      return getTransporter().sendMail(mailOptions);
    });
    return Promise.all(emailPromises);
  }
  
  // Single email recipient
  const sanitizedEmail = sanitizeEmail(to);
  
  // Validate email before sending
  if (!isValidEmail(sanitizedEmail)) {
    console.error('❌ Invalid email address:', to);
    throw new Error('Invalid email address format');
  }
  
  const mailOptions = {
    from: '"NEM FORMS Application" <kyc@nem-insurance.com>',
    to: sanitizedEmail,
    subject: sanitizeEmailSubject(subject),
    ...body,
    attachments
  };
  return getTransporter().sendMail(mailOptions);
}

/**
 * Helper function to send email with retry logic
 */
async function sendEmailWithRetry(emailData, maxRetries = 3) {
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      // Use existing email sending infrastructure
      const info = await getTransporter().sendMail({
        from: '"NEM Insurance" <kyc@nem-insurance.com>',
        to: sanitizeEmail(emailData.to),
        subject: sanitizeEmailSubject(emailData.subject),
        ...mailBody({ html: emailData.html, text: emailData.text })
      });

      // The email allow-list/suppression wrapper resolves instead of throwing when it drops a
      // message; reporting that as "sent" hid undelivered password resets.
      if (info?.suppressed) {
        console.warn(`🔇 Email to ${emailData.to} was NOT sent: blocked by the email allow-list/suppression settings`);
        return { success: false, suppressed: true, error: 'Blocked by email allow-list' };
      }

      console.log(`✅ Email sent successfully to ${emailData.to}`);
      return { success: true };
    } catch (error) {
      if (attempt === maxRetries) {
        console.error(`❌ Failed to send email after ${maxRetries} attempts:`, error.message);

        await logAuditSecurityEvent({
          eventType: 'EMAIL_DELIVERY_FAILED',
          severity: 'high',
          description: `Failed to send email after ${maxRetries} attempts`,
          userId: emailData.userId,
          metadata: {
            to: emailData.to,
            error: error.message,
            attempts: maxRetries
          }
        });

        return { success: false, error: error.message };
      }

      // Exponential backoff: 1s, 2s, 4s
      const delay = 1000 * Math.pow(2, attempt - 1);
      await new Promise(resolve => setTimeout(resolve, delay));
      console.log(`⏳ Retrying email send (attempt ${attempt + 1}/${maxRetries})...`);
    }
  }
}

  return { getAllAdminEmails, getEmailsByRoles, getClaimStaffEmails, sendEmail, sendEmailWithRetry };
}

module.exports = { createMailer };
