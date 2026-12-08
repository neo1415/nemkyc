import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import {
  Answer,
  AnswerList,
  DocumentList,
  DocumentRow,
  SubmissionHeader,
  formatSubmittedDate,
  isUnanswered,
} from '@/components/common/SubmissionView';
import { StaffTablePage, countLabel, statusTone } from '@/components/common/StaffTablePage';

afterEach(cleanup);

describe('submission view pieces', () => {
  it('shows an empty answer as "Not answered" instead of hiding it', () => {
    render(
      <AnswerList>
        <Answer label="Middle name" value="" />
        <Answer label="Occupation" value="N/A" />
        <Answer label="First name" value="Ada" />
      </AnswerList>,
    );
    expect(screen.getByText('Middle name')).toBeInTheDocument();
    expect(screen.getAllByText('Not answered')).toHaveLength(2);
    expect(screen.getByText('Ada')).toBeInTheDocument();
  });

  it('keeps a zero or "No" answer visible', () => {
    expect(isUnanswered(0)).toBe(false);
    expect(isUnanswered('No')).toBe(false);
    expect(isUnanswered('  ')).toBe(true);
    expect(isUnanswered([])).toBe(true);
  });

  it('puts an answer outside a list in its own definition list', () => {
    const { container } = render(<Answer label="Address" value="1 Marina" />);
    expect(container.querySelector('dl > div > dt')?.textContent).toBe('Address');
  });

  it('lists a missing document as not uploaded and a present one with a download action', () => {
    const onDownload = vi.fn();
    render(
      <DocumentList>
        <DocumentRow name="CAC certificate" available onDownload={onDownload} />
        <DocumentRow name="NIN slip" available={false} onDownload={onDownload} />
      </DocumentList>,
    );
    fireEvent.click(screen.getByRole('button', { name: /download/i }));
    expect(onDownload).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Not uploaded')).toBeInTheDocument();
  });

  it('shows the ticket, date and status in the header', () => {
    render(
      <MemoryRouter>
        <SubmissionHeader title="Motor claim" ticketId="MOT-12345678" submittedAt="8 Dec 2026" status="in_review" backTo="/admin" />
      </MemoryRouter>,
    );
    expect(screen.getByRole('heading', { level: 1, name: 'Motor claim' })).toBeInTheDocument();
    expect(screen.getByTestId('ticket-id-value').textContent).toBe('MOT-12345678');
    expect(screen.getByText('Submitted 8 Dec 2026')).toBeInTheDocument();
    expect(screen.getByText('In review')).toBeInTheDocument();
  });

  it('formats Firestore-like timestamps and leaves unknown text alone', () => {
    expect(formatSubmittedDate({ seconds: Date.UTC(2026, 11, 8, 12) / 1000 })).toBe('8 Dec 2026');
    expect(formatSubmittedDate(null)).toBeNull();
    expect(formatSubmittedDate('not a date')).toBe('not a date');
  });
});

describe('staff table frame', () => {
  it('maps status words to tones', () => {
    expect(statusTone('Approved')).toBe('success');
    expect(statusTone('rejected')).toBe('danger');
    expect(statusTone('processing')).toBe('warning');
    expect(statusTone('something else')).toBe('neutral');
  });

  it('counts with Nigerian number formatting', () => {
    expect(countLabel(1)).toBe('1 submission');
    expect(countLabel(1204, 'claim')).toBe('1,204 claims');
  });

  it('shows the empty state when there are no rows', () => {
    render(<StaffTablePage title="Motor claims" count={0} loading={false}><div>grid</div></StaffTablePage>);
    expect(screen.getByText('No submissions yet')).toBeInTheDocument();
    expect(screen.queryByText('grid')).not.toBeInTheDocument();
  });

  it('shows the error with Try again when loading failed', () => {
    const onRetry = vi.fn();
    render(<StaffTablePage title="Motor claims" count={0} loading={false} error onRetry={onRetry}><div>grid</div></StaffTablePage>);
    fireEvent.click(screen.getByRole('button', { name: /try again/i }));
    expect(onRetry).toHaveBeenCalled();
  });

  it('shows a skeleton on first load and the table once rows arrive', () => {
    const { rerender } = render(<StaffTablePage title="Motor claims" count={0} loading><div>grid</div></StaffTablePage>);
    expect(screen.getByRole('status')).toBeInTheDocument();
    rerender(<StaffTablePage title="Motor claims" count={3} shownCount={2} loading={false}><div>grid</div></StaffTablePage>);
    expect(screen.getByText('grid')).toBeInTheDocument();
    expect(screen.getByText('Showing 2 of 3 submissions')).toBeInTheDocument();
  });
});
