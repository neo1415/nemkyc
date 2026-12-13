# Role matrix

Who can see and do what in NEM Forms, per role. Checked on 13 December 2026 against the Firebase
emulators (project `demo-nemforms`) by signing in as each seeded role and checking the sidebar,
opening every staff URL directly, and calling the API with that role's token.

Where the rules live:

- Frontend: `src/config/staffAccess.ts` (areas and roles), `src/config/collectionAccess.ts`
  (which record collections a role may open), `src/components/layout/AdminSidebar.tsx`.
- Backend: `apps/backend/src/middleware/roleSets.cjs` (`ROLE_SETS`), route middleware
  (`requireAdmin`, `requireClaims`, `requireSuperAdmin`, `requireBrokerOrAdmin`), and
  `apps/backend/src/lib/formAccess.cjs` (`staffCanAccessCollection`).
- Firestore rules: `firestore.rules` (not changed in this work).

Tests that keep the frontend and backend in step: `src/config/__tests__/staffAccess.test.ts`,
`src/config/__tests__/collectionAccess.test.ts`, `src/__tests__/adminSidebarRoleScoping.test.tsx`,
`src/__tests__/staffTables.test.tsx`, `apps/backend/server-utils/__tests__/bulkActions.test.cjs`.

Roles: customer (`default`), broker, claims, compliance, admin, super admin. "Yes" means the
sidebar shows it, the URL opens and the API allows it. "No" means all three refuse.

## Sidebar and pages

| Page | Customer | Broker | Claims | Compliance | Admin | Super admin |
| --- | --- | --- | --- | --- | --- | --- |
| Staff panel (`/admin`) | No | No | Yes | Yes | Yes | Yes |
| Claim tables (`/admin/*-claims`) | No | No | Yes (own units) | No | Yes | Yes |
| Claims queue (`/admin/claims-queue`) | No | No | URL only | No | URL only | URL only |
| KYC, CDD and NFIU tables | No | No | No | Yes | Yes | Yes |
| CMS forms: claim answers | No | No | Yes (own units) | No | Yes | Yes |
| CMS forms: KYC and CDD answers | No | No | No | Yes | Yes | Yes |
| CMS forms: other answers | No | No | No | No | Yes | Yes |
| Customer lists (`/admin/identity`) | No | Yes (own lists, no sidebar) | No | Yes | Yes | Yes |
| Remediation | No | No | No | No | Yes | Yes |
| Support | No | No | No | No | Yes | Yes |
| Users and staff | No | No | No | No | Yes (claims and compliance staff) | Yes (everyone) |
| Events log | No | No | No | No | Yes | Yes |
| Form CMS (`/admin/forms`) | No | No | Yes (drafts) | Yes (drafts, approve) | Yes (publish) | Yes (publish) |
| Settings | No | No | Yes | Yes | Yes | Yes |
| Own customer dashboard (`/dashboard`) | Yes | Yes | Yes | Yes | Yes | Yes |

The claims queue is still hidden from the sidebar for everyone (as before); the URL opens for
claim staff.

Record viewers (`/admin/form/:collection/:id`) follow the same split as the tables: claims staff
open claims in their units only, compliance opens KYC, CDD and NFIU only, admins and super admins
open everything.

## Actions

| Action | Claims | Compliance | Admin | Super admin | Server check |
| --- | --- | --- | --- | --- | --- |
| Approve, reject, mark processing (KYC, CDD, NFIU), one or many | No | Yes | Yes | Yes | `requireClaims` + compliance collection + `staffCanAccessCollection` |
| Move a claim through its steps (one at a time) | Yes (own units) | No | Yes | Yes | `requireClaims` + claim access |
| Delete a submission, one or many | No | No | Yes | Yes | `requireAdmin`; Firestore `isAdminOrSuperAdmin` |
| Delete identity lists, one or many | No | Yes | Yes | Yes | `requireBrokerOrAdmin` (brokers: own lists) |
| Delete remediation batches, one or many | No | No | Yes | Yes | `requireAdmin` |
| Email remediation links, one or many | No | No | Yes | Yes | `requireAdmin` |
| Delete users, one or many | No | No | No | Yes (not own account) | `requireSuperAdmin` (`deleteUsers`) |
| Deactivate, resend invite or new temporary password, one (deactivate also many) | No | No | Claims and compliance staff | Everyone except themselves | `requireAdmin` + server `canManage` |
| Change role, claim access, staff sign-in code | No | No | No | Yes | `requireSuperAdmin` |
| Publish or import forms in the Form CMS | No | No | Yes | Yes | `requireRole('admin', 'super admin')` |
| Approve a Form CMS draft | No | Yes | Yes | Yes | `requireRole('compliance', 'admin', 'super admin')` |
| Export CSV (visible rows or ticked rows) | Yes | Yes | Yes | Yes | Rows the role can already read |

Bulk actions run the same checks as the single action, item by item, and write the event log for
each item plus one summary entry (`bulk-delete`, `bulk-decision`). A role never sees a bulk action
it could not take on one row, and the server refuses it anyway.

## API spot checks (emulator, 13 December 2026)

| Call | Customer | Broker | Claims | Compliance | Admin | Super admin |
| --- | --- | --- | --- | --- | --- | --- |
| `POST /api/forms/Individual-kyc-form/bulk-delete` | 403 | 403 | 403 | 403 | 200 | 200 |
| `DELETE /api/forms/Individual-kyc-form/:id` | 403 | 403 | 403 | 403 | 200 | 200 |
| `POST /api/forms/Individual-kyc-form/bulk-decision` | 403 | 403 | 403 | 200 | 200 | 200 |
| `POST /api/forms/motor-claims/bulk-decision` | 403 | 403 | 403 | 403 | 403 | 403 |
| `POST /api/forms/userroles/bulk-delete` | 403 | 403 | 403 | 403 | 400 | 400 |
| `GET /api/form-cms` | 403 | 403 | 200 | 200 | 200 | 200 |
| `GET /api/events-logs` | 403 | 403 | 403 | 403 | 200 | 200 |
| `GET /api/dashboard/submission-records` | 403 | 403 | 200 | 200 | 200 | 200 |
| `GET /api/analytics/overview` | 403 | 403 | 403 | 403 | 403 | 200 |

## Staff emails

| Email | Who gets it |
| --- | --- |
| New claim submitted | The unit's shared mailbox, claims staff whose units cover the claim, admins and super admins. Each person can turn it off in Settings (`newClaim`). |
| New KYC, CDD or NFIU submission | Compliance, admins and super admins (`newComplianceSubmission`, can be turned off). Claims staff never get it. |
| Customer action on a claim | The unit's shared mailbox and claim staff for that unit (admins and super admins included). |
| New support ticket or reply | Super admins only. |
| AI and verification budget alerts | Super admins only. |
| Decision on a KYC, CDD or NFIU form | The customer only, the same email whether decided one by one or in bulk. |

All mail goes through the existing `sendEmail` helper (Resend or SMTP).

## Mismatches found and fixed

1. **Delete shown to roles that cannot delete.** Most submission tables showed Delete in the row
   menu to claims and compliance staff; Firestore refused it. Delete is now shown to admins and
   super admins only (`deleteRecords`), and goes through the backend so it is checked and logged.
   It used to write to Firestore directly and was not in the event log.
2. **Record viewer opened records from another area.** A claims officer could open a KYC record
   URL (and compliance a claim record URL); the page then failed to load. The viewer now shows
   the "no access" state for collections the role cannot open (`canOpenCollection`).
3. **Form CMS hidden by a feature flag check.** The Form CMS link only showed when the "has
   submissions" flag was on. It now follows the role: every staff role may edit drafts (the
   backend allows it), compliance approves, admins and super admins publish.
4. **Staff could not see their own customer dashboard.** `/dashboard` used the staff shell for
   staff, so they never saw what customers see. Staff now get the customer layout there, with a
   bar that says so and a "Back to the staff panel" link. The staff header has a "My customer
   dashboard" link (no email addresses in code).

## Not changed

- No archive action: there is no archive on the backend, so none was added to the bulk bar.
- Claims have no bulk status change: claims move through steps with their own checks and emails,
  one at a time.
- The Firestore rules were not changed.
