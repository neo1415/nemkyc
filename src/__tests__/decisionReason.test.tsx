import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { checkDecisionReason, currentRejectionReason, decisionHistoryOf } from '../lib/decisionReason';
import DecisionHistory from '../components/admin/DecisionHistory';

afterEach(cleanup);

const entry = (status: string, at: string, reason: string | null = null) => ({ status, reason, byUid: 'u', byName: 'Fatima Bello', byRole: 'compliance', at });

describe('rejection reasons', () => {
  it('checks the same limits as the server', () => {
    expect(checkDecisionReason('short').ok).toBe(false);
    expect(checkDecisionReason('x'.repeat(1001)).ok).toBe(false);
    expect(checkDecisionReason('  Proof of address is old.  ')).toEqual({ ok: true, reason: 'Proof of address is old.' });
  });

  it('lists decisions newest first and skips malformed entries', () => {
    const record = { decisionHistory: [entry('processing', '2026-12-01T09:00:00Z'), { junk: true }, entry('rejected', '2026-12-02T09:00:00Z', 'Missing ID page')] };
    expect(decisionHistoryOf(record).map((e) => e.status)).toEqual(['rejected', 'processing']);
    expect(decisionHistoryOf({})).toEqual([]);
  });

  it('shows the customer the reason only while the form is rejected', () => {
    const decision = entry('rejected', '2026-12-02T09:00:00Z', 'Missing ID page');
    expect(currentRejectionReason({ status: 'rejected', decision })).toBe('Missing ID page');
    expect(currentRejectionReason({ status: 'approved', decision })).toBeNull();
    expect(currentRejectionReason({ status: 'rejected' })).toBeNull();
  });

  it('staff history shows who, when and why', () => {
    render(<DecisionHistory record={{ decisionHistory: [entry('rejected', '2026-12-02T09:00:00Z', 'Missing ID page <b>2</b>')] }} />);
    expect(screen.getByText('Rejected')).toBeInTheDocument();
    expect(screen.getByText(/Fatima Bello \(compliance\)/)).toBeInTheDocument();
    // Plain text, never HTML.
    expect(screen.getByText('Missing ID page <b>2</b>')).toBeInTheDocument();
  });

  it('staff history is not shown when nothing was decided', () => {
    const { container } = render(<DecisionHistory record={{ status: 'pending' }} />);
    expect(container).toBeEmptyDOMElement();
  });
});
