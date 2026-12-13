# Form data coverage: is every field accounted for?

Checked 2026-12-07. Short answer: **yes.** Every field a customer can fill in on today's 37 live
forms is in the new form definitions, saved under the same name in the same Firestore collection.
The staff record screen and PDF now show every saved answer, including ones their layouts leave out.

## What was checked

A customer's answers pass through three places. Each one is checked by an automated test that runs
in `npm run test:critical`, so a future change that drops a field fails the build.

| Step | Check | Result |
| --- | --- | --- |
| 1. Today's form pages → inventory (`redesign/inventory/*.json`) | `redesign/tools/form-field-audit.mjs` reads each live page's source code and collects every field name it uses (validation schema, default values, inputs, director/witness lists, file uploads), then compares with the inventory. Proven to catch a removed field, both top-level and inside a list. | 37 of 37 forms; 1,372 fields; nothing missing. |
| 2. Inventory → new Form CMS forms (`src/formEngine/seed/`) | `src/formEngine/__tests__/migration.test.ts` compares every field, in order: name, label, type, required, options, show/require conditions. | Identical, for all 37 forms. |
| 3. Saved record → staff screen and PDF | `src/__tests__/formDataCoverage.test.ts`, plus a check in the running app on emulator data. | Fixed in this change (see below). |

All 37 live form pages are covered: 26 claims, Individual and Corporate KYC, Individual and
Corporate NFIU, and the seven CDD forms (Individual, Corporate, NAICOM Corporate, Partners, NAICOM
Partners, Agents, Brokers). The choosers, landing pages and sign-in screens collect no form data.

Saving uses the same field names as today, including numbered files (`pictureOfLoss1`,
`pictureOfLoss2`, ...: see `src/formEngine/storage.ts`). Any name the new form does not know is kept,
not dropped, so old records still open.

## Explained differences (not data loss)

- **Partners CDD**: the old page lists `employerPhone` and `taxIdNumber` for each director in its
  validation rules, but never shows a box for them, so they have always been saved empty. NAICOM
  Partners CDD does ask for them, and its new form has them.
- **Fire and Special Perils claim**: `picturesOfLoss` and `additionalDocuments` are lists of blank
  slots that only count how many upload boxes to show. The files themselves are saved as
  `pictureOfLoss1`, `additionalDocument1` and so on, which the new form keeps.
- Display-only text (data-privacy notices, headings, the printed "Date" and "Place" lines next to
  the signature) holds no answers.

## What was wrong on the staff side, and the fix

All answers were in the database, but staff could not see some of them. The record viewer
(`src/pages/admin/FormViewer.tsx`) and the PDF show only the fields listed in each form's layout
(`src/config/formMappings.ts`), and 131 fields across 21 forms were not listed (some of them signature and consent fields). The worst cases:

- **Corporate CDD and NAICOM Corporate CDD** were shown with the Corporate KYC layout: 19 to 20
  answers hidden, including the directors, bank details and CAC number. The page heading also said
  "Corporate KYC".
- **Individual NFIU**: 26 answers hidden (gender, addresses, employer, bank details, ...).
- **Goods in Transit claim**: 21 answers hidden (owner, witness, police, transporter details, ...).
- **Individual KYC**: 12 hidden (phone, NIN, bank details, ID document).

Fixes (this commit):

1. The viewer and the PDF add an **"Other answers"** section listing every saved answer the layout
   did not show (`src/pages/admin/otherAnswers.ts`). Bookkeeping fields (ticket id, status, dates,
   the claim block) and empty values are left out; files still show as download links in the viewer
   and as attachment names in the PDF, as before.
2. The viewer, heading and PDF use the Corporate CDD and Individual CDD layouts for the
   `corporate-kyc` and `individual-kyc` collections (which hold the CDD forms), as the staff table
   already did.

The proper fix is the new staff record screen, which will be generated from the same form
definitions as the customer forms, so nothing can drift. Until then, "Other answers" ensures no
saved answer is invisible.

## Run it yourself

```bash
node redesign/tools/form-field-audit.mjs          # 0 names to explain = nothing missing
npx vitest --configLoader runner --run src/__tests__/formDataCoverage.test.ts src/formEngine/__tests__/migration.test.ts
```
