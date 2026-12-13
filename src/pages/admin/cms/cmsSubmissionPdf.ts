import { answerSummary, type AnswerRow, type FormSchema } from '@/formEngine';
import type { PDFBlueprint, PDFBlueprintField, PDFSubmissionData } from '@/components/pdf/DynamicPDFGenerator';
import type { CmsSubmissionRecord } from '@/config/cmsSubmissions';

export type { CmsSubmissionRecord };

/**
 * The PDF of a Form CMS record, printed from the schema it was answered against: every visible
 * question in form order, with the answer as staff see it on screen (lists, dates, yes/no and file
 * names already worded). Questions of a repeated group come out as "Witness 2: Name".
 *
 * The answers go into the PDF data under generated keys (q1, q2, ...) so the generator's guesses
 * about well-known field names never hide or re-label a question.
 */
export function buildCmsPdf(schema: FormSchema, record: CmsSubmissionRecord, collection: string): { data: PDFSubmissionData; blueprint: PDFBlueprint } {
  const data: PDFSubmissionData = {
    id: record.id,
    collection,
    formType: record.formTitle || schema.title,
    ticketId: record.ticketId,
    status: record.status,
    submittedAt: record.submittedAt ?? record.createdAt ?? record.timestamp,
  };
  let n = 0;
  const put = (label: string, value: string | null, section: string): PDFBlueprintField => {
    n += 1;
    const key = `q${n}`;
    data[key] = value ?? 'Not answered';
    return { key, label, type: 'text', section };
  };
  const fieldsFor = (rows: AnswerRow[], section: string, prefix = ''): PDFBlueprintField[] =>
    rows.flatMap((row) => {
      const label = `${prefix}${row.label}`;
      if (!row.children) return [put(label, row.value, section)];
      if (row.children.length === 0) return [put(label, 'None added', section)];
      return row.children.flatMap((child, i) => fieldsFor(child, section, `${row.label} ${i + 1}: `));
    });

  const sections = answerSummary(schema, record.answers ?? {})
    .map((s) => ({ title: s.title || 'Answers', fields: fieldsFor(s.rows, s.title || 'Answers') }))
    .filter((s) => s.fields.length > 0);

  return { data, blueprint: { title: record.formTitle || schema.title, sections } };
}

/** "Motor-accident-claim-FRM-12345678.pdf" */
export function cmsPdfFileName(record: CmsSubmissionRecord, schema?: FormSchema): string {
  const title = String(record.formTitle || schema?.title || 'form').trim().replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'form';
  return `${title}-${record.ticketId || record.id}.pdf`;
}
