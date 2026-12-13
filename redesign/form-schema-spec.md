# Form schema spec (draft v0) — target shape for the Form CMS

Every existing form must be expressible in this shape with zero loss. Inventory agents write one
JSON object per form in this shape.

```ts
type FormSchema = {
  id: string;                 // kebab-case, e.g. "motor-claim"
  title: string;              // exactly as shown to users today
  category: "claims" | "kyc" | "cdd" | "nfiu" | "identity" | "other";
  audience: "individual" | "corporate" | "agent" | "broker" | "partner" | "any";
  route: string;              // current React route
  collection: string;         // Firestore collection written on submit
  storageFolder?: string;     // Storage path prefix for uploads
  authRequired: boolean;      // must the user be signed in to submit today?
  sections: Section[];        // in the order the stepper shows them
  declaration?: { text: string; requiresSignature: boolean; requiresDate: boolean; checkboxes: string[] };
  postSubmit: { emailToCustomer: boolean; emailToAdmins: boolean; pdfGenerated: boolean; notes?: string };
  sourceFiles: string[];      // repo-relative files that define this form
  discrepancies: string[];    // UI says X, validation says Y; dead fields; typos; etc.
};

type Section = { id: string; title: string; description?: string; showWhen?: Condition; fields: Field[] };

type Field = {
  key: string;                // exact property name stored in Firestore
  label: string;              // exact label text shown
  type:
    | "text" | "textarea" | "email" | "phone" | "number" | "currency" | "percent"
    | "date" | "time" | "datetime" | "select" | "multiselect" | "radio" | "yesno" | "checkbox"
    | "country" | "state" | "lga" | "city" | "address"
    | "nin" | "bvn" | "cac" | "tin" | "policyNumber" | "accountNumber" | "bank"
    | "file" | "files" | "signature" | "repeater" | "table" | "static";
  required: boolean;          // TRUE only if submission is actually blocked without it (zod/yup/manual check)
  requiredWhen?: Condition;   // conditionally required
  showWhen?: Condition;       // conditionally visible
  options?: { value: string; label: string }[];
  otherSpecifyField?: string; // key of the "please specify" field that appears on "Other"
  validation?: { min?: number; max?: number; minLength?: number; maxLength?: number; pattern?: string;
                 accept?: string[]; maxSizeMB?: number; minDate?: string; maxDate?: string; message?: string };
  verification?: "nin" | "bvn" | "cac" | "tin" | "email-otp" | "phone-otp" | null; // live check against a provider
  autofillFrom?: string;      // e.g. "nin.firstName", "cac.companyName", "user.email"
  placeholder?: string;
  helpText?: string;          // tooltip / helper copy
  defaultValue?: unknown;
  children?: Field[];         // for repeater / table rows
  minItems?: number; maxItems?: number;
  sourceRef: string;          // "src/pages/claims/MotorClaim.tsx:123"
};

type Condition =
  | { field: string; op: "eq" | "neq" | "in" | "truthy" | "falsy"; value?: unknown }
  | { all: Condition[] } | { any: Condition[] };
```

Rules for inventory:
1. `required` comes from the **actual validation** (zod/yup schema, `register({required})`, manual checks before submit),
   not from asterisks. If the asterisk and the validation disagree, record it in `discrepancies`.
2. Every conditional ("if yes, explain", "Other — specify", sections that appear on a choice) must have `showWhen`.
3. Keep labels verbatim, typos included; note typos in `discrepancies`.
4. Never guess. If something can't be determined from code, write it in `discrepancies` as "UNSURE: …".
