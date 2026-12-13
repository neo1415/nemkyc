/**
 * NEM's contact details for emails and API messages. Keep in step with CONTACTS in
 * src/components/layout/siteLinks.ts (the frontend's copy). All are published on
 * nem-insurance.com: the footer of every page (claims hotline, front desk, support email,
 * address, WhatsApp) and https://nem-insurance.com/faq (claims email, support centre line).
 */
const NEM_CONTACTS = Object.freeze({
  claimsPhone: '+234 811 793 5563',
  claimsEmail: 'claims@nem-insurance.com',
  supportPhone: '01 448 9570',
  frontDeskPhone: '0201 448 9560',
  supportEmail: 'nemsupport@nem-insurance.com',
  whatsapp: '+234 807 126 5772',
  address: '199 Ikorodu Road, Obanikoro, Lagos',
});

module.exports = { NEM_CONTACTS };
