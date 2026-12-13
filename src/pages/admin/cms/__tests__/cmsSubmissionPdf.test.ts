import { describe, expect, it } from 'vitest';
import type { FormSchema } from '@/formEngine';
import { buildCmsPdf, cmsPdfFileName } from '../cmsSubmissionPdf';

const schema: FormSchema = {
  id: 'motor-accident-claim-1a2b3c', title: 'Motor accident claim', category: 'claims', audience: 'any',
  route: '/forms/motor-accident-claim-1a2b3c', collection: 'cms-claim-submissions', authRequired: false,
  postSubmit: { emailToCustomer: false, emailToAdmins: false, pdfGenerated: true },
  sections: [
    { id: 'you', title: 'About you', fields: [
      { key: 'fullName', label: 'Full name', type: 'text', required: true },
      { key: 'policeInformed', label: 'Were the police informed?', type: 'yesno', required: true },
      { key: 'policeStation', label: 'Police station', type: 'text', required: false, showWhen: { field: 'policeInformed', op: 'eq', value: 'true' } },
      { key: 'phone', label: 'Phone', type: 'phone', required: false },
    ] },
    { id: 'loss', title: 'The loss', fields: [
      { key: 'lossDate', label: 'Date of loss', type: 'date', required: true },
      { key: 'witnesses', label: 'Witness', type: 'repeater', required: false, children: [
        { key: 'witnessName', label: 'Name', type: 'text', required: true },
      ] },
      { key: 'photos', label: 'Photos', type: 'files', required: false },
    ] },
  ],
};

const record = {
  id: 'abc', formId: schema.id, formTitle: 'Motor accident claim', cmsRevision: 1, ticketId: 'FRM-12345678', status: 'pending',
  submittedAt: { _seconds: 1765000000, _nanoseconds: 0 },
  answers: {
    fullName: 'Ada Obi', policeInformed: 'false', policeStation: 'should not print',
    lossDate: '2026-12-01', witnesses: [{ witnessName: 'Tunde' }, { witnessName: 'Kemi' }],
    photos: [{ name: 'front.jpg', url: 'gs://bucket/cms-forms/x/front.jpg' }],
  },
};

describe('PDF of a Form CMS record', () => {
  it('prints every visible question in form order, worded as staff see it', () => {
    const { data, blueprint } = buildCmsPdf(schema, record, 'cms-claim-submissions');
    expect(blueprint.title).toBe('Motor accident claim');
    expect(blueprint.sections.map((s) => s.title)).toEqual(['About you', 'The loss']);
    const lines = blueprint.sections.flatMap((s) => s.fields.map((f) => [f.label, data[f.key]]));
    expect(lines).toEqual([
      ['Full name', 'Ada Obi'],
      ['Were the police informed?', 'No'],
      ['Phone', 'Not answered'],
      ['Date of loss', expect.stringMatching(/2026/)],
      ['Witness 1: Name', 'Tunde'],
      ['Witness 2: Name', 'Kemi'],
      ['Photos', 'front.jpg'],
    ]);
    // Hidden follow-up questions are not printed.
    expect(JSON.stringify(data)).not.toContain('should not print');
    // No raw storage links reach the PDF body.
    expect(JSON.stringify(data)).not.toContain('gs://');
  });

  it('carries the ticket, status and date for the reference line', () => {
    const { data } = buildCmsPdf(schema, record, 'cms-claim-submissions');
    expect(data).toMatchObject({ id: 'abc', collection: 'cms-claim-submissions', ticketId: 'FRM-12345678', status: 'pending', formType: 'Motor accident claim' });
    expect(data.submittedAt).toEqual(record.submittedAt);
  });

  it('names the file after the form and the ticket', () => {
    expect(cmsPdfFileName(record, schema)).toBe('Motor-accident-claim-FRM-12345678.pdf');
    expect(cmsPdfFileName({ ...record, ticketId: undefined, formTitle: undefined }, schema)).toBe('Motor-accident-claim-abc.pdf');
  });
});
