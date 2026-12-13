/**
 * Form CMS schema. One schema drives the customer page, server validation, the staff record
 * view and the PDF, so they cannot disagree. Shape follows redesign/form-schema-spec.md, which
 * every existing form was inventoried into (redesign/inventory/*.json).
 *
 * Pure types: no React, no Firebase, so the backend can share it.
 */

export type FieldType =
  | 'text' | 'textarea' | 'email' | 'phone' | 'number' | 'currency' | 'percent'
  | 'date' | 'time' | 'datetime' | 'select' | 'multiselect' | 'radio' | 'yesno' | 'checkbox'
  | 'country' | 'state' | 'lga' | 'city' | 'address'
  | 'nin' | 'bvn' | 'cac' | 'tin' | 'policyNumber' | 'accountNumber' | 'bank'
  | 'file' | 'files' | 'signature' | 'repeater' | 'table' | 'static' | 'password';

export type ConditionOp =
  | 'eq' | 'neq' | 'in' | 'truthy' | 'falsy'
  /** Multi-select answer includes `value`. */
  | 'contains'
  | 'gt' | 'lt';

export type LeafCondition = { field: string; op: ConditionOp; value?: unknown };
export type Condition = LeafCondition | { all: Condition[] } | { any: Condition[] };

export type FieldValidation = {
  min?: number; max?: number; minLength?: number; maxLength?: number; pattern?: string;
  accept?: string[]; maxSizeMB?: number;
  /** Date tokens: "today", "tomorrow", "today-18y", or an ISO date. */
  minDate?: string; maxDate?: string;
  /** Minimum count of digits, ignoring spaces and symbols (legacy phone rule). */
  minDigits?: number;
  /** Free text kept verbatim from the legacy code. Not always customer-facing copy. */
  message?: string;
};

export type Verification = 'nin' | 'bvn' | 'cac' | 'tin' | 'email-otp' | 'phone-otp' | null;

export type Field = {
  /** Firestore property name. Immutable once a revision using it is published. */
  key: string;
  label: string;
  type: FieldType;
  required: boolean;
  requiredWhen?: Condition;
  showWhen?: Condition;
  options?: { value: string; label: string }[];
  otherSpecifyField?: string;
  validation?: FieldValidation;
  verification?: Verification;
  autofillFrom?: string;
  placeholder?: string;
  helpText?: string;
  defaultValue?: unknown;
  children?: Field[];
  minItems?: number;
  maxItems?: number;
  /** Where the legacy field was defined (kept for audit; empty for fields added in the CMS). */
  sourceRef?: string;
};

export type Section = { id: string; title: string; description?: string; showWhen?: Condition; fields: Field[] };

export type FormCategory = 'claims' | 'kyc' | 'cdd' | 'nfiu' | 'identity' | 'other';

export type FormSchema = {
  id: string;
  title: string;
  category: FormCategory;
  audience: 'individual' | 'corporate' | 'agent' | 'broker' | 'partner' | 'any';
  route: string;
  collection: string;
  storageFolder?: string;
  authRequired: boolean;
  sections: Section[];
  declaration?: { text: string; requiresSignature: boolean; requiresDate: boolean; checkboxes: string[] };
  postSubmit: { emailToCustomer: boolean; emailToAdmins: boolean; pdfGenerated: boolean; notes?: string };
};

/** A stored, versioned form. Published revisions are immutable; there is at most one draft. */
export type FormRevision = {
  formId: string;
  revision: number;
  status: 'draft' | 'published' | 'archived';
  schema: FormSchema;
  changeNote?: string;
  createdBy: string;
  createdAt: string;
  publishedBy?: string;
  publishedAt?: string;
  /** Second approver, required for KYC/CDD/NFIU forms. */
  approvedBy?: string;
  /** Normalisations applied when converting from the legacy inventory, listed for review. */
  migrationNotes?: string[];
  /** For migrated forms: the files the old form lived in and the issues found when inventorying it. */
  legacy?: { sourceFiles: string[]; discrepancies: string[] };
};

export type Answers = Record<string, unknown>;
