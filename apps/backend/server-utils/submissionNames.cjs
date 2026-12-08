// Names used in the emails sent after a submission (audit L-14).
//  - The confirmation goes to the account (or guest) email, so it greets that person.
//  - Staff see the name written on the form, which may be someone else (a broker filing for a client).

const text = (value) => (typeof value === 'string' ? value.trim() : '');
const joined = (...parts) => parts.map(text).filter(Boolean).join(' ');

/** The insured or applicant named on the form, or '' when the form has none. */
function formNameOf(formData = {}) {
  const d = formData || {};
  return (
    text(d.name) ||
    text(d.nameOfInsured) ||
    text(d.insuredName) ||
    joined(d.insuredFirstName, d.insuredSurname) ||
    text(d.companyName) ||
    joined(d.firstName, d.middleName, d.lastName || d.surname) ||
    text(d.claimantName)
  );
}

/** Who the confirmation email is addressed to. */
function recipientNameOf({ accountName, guestName, formData } = {}) {
  return text(accountName) || text(guestName) || formNameOf(formData) || 'Valued Customer';
}

module.exports = { formNameOf, recipientNameOf };
