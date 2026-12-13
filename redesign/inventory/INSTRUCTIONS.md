# Field inventory — instructions for inventory agents

Goal: a LOSSLESS, machine-readable inventory of every existing form, so each can be migrated into the Form CMS
without changing behaviour. The owner: "you cannot afford to make a mistake" about which fields are required,
optional, conditional or verified.

Output: one file per form, `redesign/inventory/<form-id>.json`, matching the `FormSchema` type in
`redesign/form-schema-spec.md` (read it first; follow its 4 rules). Write each file as soon as that form is done.

How to determine truth (in this order of authority):
1. The validation that actually blocks submission/next-step (zod/yup schemas, react-hook-form `rules`/`register`,
   manual checks in step validation or submit handlers, shared schema files imported by the page).
2. Conditional rendering in JSX (`watch(...) === 'yes' && …`, `{x === 'other' && …}`), including fields that are
   conditionally *required* via `.when()`/`superRefine`/`refine`.
3. What is written to Firestore on submit (collection name, transformed keys, files → Storage path, any fields added
   server-side). Follow the submit function into shared services/hooks (e.g. src/services, src/hooks, src/utils,
   src/components/forms, apps/backend/src/routes/forms.cjs / claims.cjs) — do not stop at the page file.
4. Labels: copy verbatim from JSX (typos included). Options: copy value AND label exactly.
5. Also record: step/section order, repeaters (min/max), tables, file inputs (accept list, size limits), signature,
   declaration text + checkboxes, auth requirement, post-submit behaviour (emails, PDF), and the admin
   table/viewer that displays it (`src/pages/admin/Admin*Table.tsx`, `*Viewer.tsx`, PDF field policy) — note in
   `discrepancies` any field the form collects that the admin table/viewer/PDF doesn't show, or vice-versa.
6. If asterisk/UI and validation disagree, or a field is collected but never saved, or saved under a different key,
   put it in `discrepancies`. If unsure, write "UNSURE: …" — never guess.

Do not open repo `.md` docs other than this file and the schema spec. Do not edit source. Do not contact Firebase.
