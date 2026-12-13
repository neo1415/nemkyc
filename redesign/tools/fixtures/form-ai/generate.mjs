// Builds the three paper-form PDFs used to test "upload a document, get a draft form".
//   node redesign/tools/fixtures/form-ai/generate.mjs
// Writes motor-accident-claim.pdf, property-loss-claim.pdf and short-kyc.pdf next to this file.
// The PDFs are committed, so this only needs to run again when the wording changes.
import { createRequire } from 'module';
import { writeFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const require = createRequire(import.meta.url);
const { jsPDF } = require('jspdf');
const here = dirname(fileURLToPath(import.meta.url));

/**
 * Lines: strings are questions/text; { h } is a heading; { gap } adds space; { small } is a
 * paragraph in smaller type. Answer spaces are drawn as underscores, tick boxes as "[ ]".
 */
function build(file, lines, { compress = false } = {}) {
  const doc = new jsPDF({ unit: 'pt', format: 'a4', compress });
  doc.setProperties({ title: lines[0].title, creator: 'NEM Forms test fixtures' });
  let y = 60;
  const left = 50;
  const page = () => { if (y > 780) { doc.addPage(); y = 60; } };
  for (const l of lines) {
    page();
    // Plain strings first: String.prototype has a .small() method.
    if (typeof l === 'string') { doc.setFontSize(10); doc.text(l, left, y); y += 22; continue; }
    if (l.title) { doc.setFont('helvetica', 'bold'); doc.setFontSize(16); doc.text(l.title, left, y); y += 18; doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.text(l.sub || '', left, y); y += 26; continue; }
    if (l.h) { y += 8; doc.setFont('helvetica', 'bold'); doc.setFontSize(11); doc.text(l.h.toUpperCase(), left, y); y += 20; doc.setFont('helvetica', 'normal'); continue; }
    if (l.small) { doc.setFontSize(9); for (const part of doc.splitTextToSize(l.small, 490)) { page(); doc.text(part, left, y); y += 12; } y += 6; continue; }
    if (l.cols) { doc.setFontSize(10); doc.text(l.cols[0], left, y); doc.text(l.cols[1], left + 300, y); y += 22; continue; }
  }
  writeFileSync(join(here, file), Buffer.from(doc.output('arraybuffer')));
  console.log('wrote', file);
}

build('motor-accident-claim.pdf', [
  { title: 'MOTOR ACCIDENT CLAIM FORM', sub: 'Please complete in block letters. Questions marked * must be answered.' },
  { h: 'Policyholder details' },
  'Full name of policyholder*: ________________________________',
  'Policy number*: ____________________',
  'Phone number*: ____________________',
  'Email address: ______________________________',
  { h: 'The vehicle' },
  'Vehicle registration number*: ______________',
  'Make and model*: ____________________',
  'Year of manufacture: ________',
  { h: 'The accident' },
  'Date of accident*: ____/____/________',
  'Time of accident: ________',
  'Were you driving the vehicle at the time?',
  'Place of accident*: ______________________________________',
  'Describe how the accident happened*: _______________________________________',
  'Was anyone injured?*   [ ] Yes   [ ] No',
  'If yes, give names of the injured persons and the hospital they were taken to: ______________________',
  'Was the accident reported to the police?*   [ ] Yes   [ ] No',
  'If yes, name of police station: ____________________',
  'Estimated cost of repairs (N)*: ______________',
  'Upload photos of the damage: ____________________',
  { h: 'Declaration' },
  { small: 'I declare that the information given above is true and complete to the best of my knowledge. I understand that a false statement may make this claim void.' },
  '[ ] I agree to the declaration above*',
  'Signature of policyholder*: ____________________',
  'Date*: ____/____/________',
]);

build('property-loss-claim.pdf', [
  { title: 'PROPERTY LOSS CLAIM FORM', sub: 'Burglary, theft and fire. Questions marked * must be answered.' },
  { h: 'Claimant' },
  'Name of insured*: ______________________________',
  'Policy number*: ____________________',
  'Address of the insured property*: ________________________________________',
  'Phone number*: ____________________',
  { h: 'The loss' },
  'Date of loss*: ____/____/________',
  'Type of loss*:  [ ] Burglary   [ ] Theft   [ ] Fire   [ ] Flood   [ ] Other',
  'Give full details of how the loss happened*: ______________________________',
  'Was it reported to the police?*   [ ] Yes   [ ] No',
  'If yes, police station: ____________________',
  'If yes, police report number: ____________________',
  'Is the property insured with any other company?*   [ ] Yes   [ ] No',
  'If yes, name of the other insurer: ____________________',
  'Total value of items lost or damaged (N)*: ______________',
  'Attach a copy of the police report: ____________________',
  'Is there anything else we should know about this loss?',
  { h: 'Declaration' },
  { small: 'I declare that the particulars given are true and that I have not withheld any information.' },
  'Signature*: ____________________',
  'Date*: ____/____/________',
], { compress: true });

build('short-kyc.pdf', [
  { title: 'INDIVIDUAL KYC FORM (SHORT)', sub: 'Know your customer. Questions marked * must be answered.' },
  { h: 'Personal details' },
  'Title*:  Mr / Mrs / Miss / Dr / Chief',
  'Surname*: ____________________',
  'First name*: ____________________',
  'Date of birth*: ____/____/________',
  'Gender*:  [ ] Male   [ ] Female',
  'Email address*: ______________________________',
  'Mobile number*: ____________________',
  'Residential address*: ________________________________________',
  { h: 'Identification' },
  'Means of identification*:  [ ] National ID card   [ ] International passport   [ ] Driver\'s licence   [ ] Voter\'s card',
  'Identification number*: ____________________',
  'Issue date: ____/____/________',
  'Expiry date: ____/____/________',
  'Upload a copy of your identification*: ____________________',
  'Are you a politically exposed person?*   [ ] Yes   [ ] No',
  'If yes, state the position held: ____________________',
  { h: 'Declaration' },
  '[ ] I confirm the information above is correct*',
  'Signature*: ____________________',
]);
