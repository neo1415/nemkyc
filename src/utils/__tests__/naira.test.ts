import { describe, expect, it } from 'vitest';
import { formatNaira } from '../naira';
import { attachedDocumentName } from '../../components/common/AttachedDocumentRow';

describe('formatNaira (U-06)', () => {
  it('formats amounts', () => {
    expect(formatNaira(1250000)).toBe('₦1,250,000');
    expect(formatNaira('1250000')).toBe('₦1,250,000');
    expect(formatNaira('1,250,000')).toBe('₦1,250,000');
  });
  it('never shows a naira sign without an amount', () => {
    expect(formatNaira(undefined)).toBe('Not provided');
    expect(formatNaira('')).toBe('Not provided');
    expect(formatNaira('  ')).toBe('Not provided');
    expect(formatNaira(null, '—')).toBe('—');
  });
  it('shows text that is not a number as typed', () => {
    expect(formatNaira('about two million')).toBe('about two million');
  });
});

describe('attachedDocumentName (U-06)', () => {
  it('names a chosen file before it is uploaded', () => {
    expect(attachedDocumentName(new File(['x'], 'id-card.pdf'))).toBe('id-card.pdf');
  });
  it('names a stored gs:// or https:// path', () => {
    expect(attachedDocumentName('gs://bucket/kyc/123-my%20id.pdf')).toBe('123-my id.pdf');
    expect(attachedDocumentName('https://x.test/a/b/cert.png?token=1')).toBe('cert.png');
  });
  it('reports nothing attached', () => {
    expect(attachedDocumentName(null)).toBeNull();
    expect(attachedDocumentName('')).toBeNull();
    expect(attachedDocumentName({})).toBeNull();
  });
});
