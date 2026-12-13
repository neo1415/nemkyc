import { describe, expect, it } from 'vitest';
import {
  collectPdfAttachmentLabels,
  extractAttachmentName,
  isStorageOrFileUrl,
  shouldOmitFieldFromPdfBody
} from '../utils/pdfFieldPolicy';

describe('pdfFieldPolicy', () => {
  it('detects firebase storage urls', () => {
    const url = 'https://firebasestorage.googleapis.com/v0/b/test/o/motor-claims%2Ffile.png?alt=media&token=abc';
    expect(isStorageOrFileUrl(url)).toBe(true);
  });

  it('omits file fields and footer fields from pdf body', () => {
    expect(shouldOmitFieldFromPdfBody('policeReport', 'https://firebasestorage.googleapis.com/a', 'file')).toBe(true);
    expect(shouldOmitFieldFromPdfBody('signature', 'My Name', 'text', 'Declaration & Signature')).toBe(true);
    expect(shouldOmitFieldFromPdfBody('incidentLocation', 'Lagos', 'text', 'Incident Details')).toBe(false);
  });

  it('extracts a readable attachment name from storage urls', () => {
    const url = 'https://firebasestorage.googleapis.com/v0/b/test/o/motor-claims%2F1787817990684_police-report.png?alt=media';
    expect(extractAttachmentName(url, 'policeReport')).toBe('police-report.png');
  });

  it('collects attachment labels without exposing urls', () => {
    const labels = collectPdfAttachmentLabels({
      policeReport: 'https://firebasestorage.googleapis.com/v0/b/test/o/motor-claims%2F1787817990684_police-report.png?alt=media',
      incidentLocation: 'Lagos'
    }, ['policeReport']);

    expect(labels).toContain('police-report.png');
    expect(labels.some((label) => label.includes('firebasestorage'))).toBe(false);
  });
});

describe('describeValue', () => {
  it('never prints [object Object] for nested answers', async () => {
    const { describeValue } = await import('../components/pdf/DynamicPDFGenerator');
    expect(describeValue({ status: 'verified', type: 'NIN' })).toBe('status: verified; type: NIN');
    expect(describeValue([{ a: 1 }, 'x'])).toBe('a: 1, x');
    expect(describeValue('Lagos')).toBe('Lagos');
  });
});

describe('PDF layout helpers', () => {
  it('names generic PDFs after the form', async () => {
    const { genericPdfTitle } = await import('../components/pdf/DynamicPDFGenerator');
    expect(genericPdfTitle({ collection: 'agentsCDD' })).toBe('Agents CDD');
    expect(genericPdfTitle({ formType: 'Partners CDD', collection: 'x' })).toBe('Partners CDD');
    expect(genericPdfTitle({ collection: 'unknown' })).toBe('NEM Insurance Form');
  });

  it('only uses a table for a few columns', async () => {
    const { tableColumnCount, MAX_TABLE_COLUMNS } = await import('../components/pdf/DynamicPDFGenerator');
    const director = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`field${i}`, 'x']));
    expect(tableColumnCount([director])).toBeGreaterThan(MAX_TABLE_COLUMNS);
    expect(tableColumnCount([{ item: 'Car', value: 10 }])).toBe(2);
  });
});

describe('PDF labels from answer keys', () => {
  it('keeps acronyms together', async () => {
    const { formatPdfLabel } = await import('../components/pdf/DynamicPDFGenerator');
    expect(formatPdfLabel('BVNNumber')).toBe('BVN Number');
    expect(formatPdfLabel('NINNumber')).toBe('NIN Number');
    expect(formatPdfLabel('GSMno')).toBe('GSM No');
    expect(formatPdfLabel('taxIDNumber')).toBe('Tax ID Number');
    expect(formatPdfLabel('dateOfBirth')).toBe('Date Of Birth');
    expect(formatPdfLabel('policyNumber')).toBe('Policy Number');
  });
});
