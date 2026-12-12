import { describe, expect, it } from 'vitest';
import { LETTERHEAD, pdfReferenceLine } from '@/components/pdf/DynamicPDFGenerator';

describe('PDF letterhead', () => {
  it('prints the address once and one line of contact details', () => {
    const all = Object.values(LETTERHEAD).join('\n');
    expect(LETTERHEAD.company).toBe('NEM Insurance Plc');
    expect(all.match(/Ikorodu Road/gi)).toHaveLength(1);
    expect(LETTERHEAD.contact).toContain('Head office 0201 448 9560');
    expect(LETTERHEAD.contact).toContain('Claims +234 811 793 5563');
    expect(LETTERHEAD.contact).toContain('nemsupport@nem-insurance.com');
    expect(all).not.toMatch(/claims@nem-insurance\.com|nem@nem-insurance\.com/);
  });
});

describe('PDF reference line', () => {
  it('shows the ticket, the lifecycle step of a claim and the submitted date', () => {
    expect(pdfReferenceLine({ ticketId: 'MOT-12345678', status: 'approved', claim: { step: 'offer_queried' }, submittedAt: '10/12/2026' }))
      .toBe('Ticket MOT-12345678  •  Status: Accept · Offer queried  •  Submitted 10 Dec 2026');
  });

  it('shows the status word of a KYC form and skips what is missing', () => {
    expect(pdfReferenceLine({ ticketId: 'KYC-1', status: 'approved' })).toBe('Ticket KYC-1  •  Status: Approved');
    expect(pdfReferenceLine({})).toBe('');
  });
});
