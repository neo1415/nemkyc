import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GridColDef } from '@mui/x-data-grid';

const mocks = vi.hoisted(() => ({
  toast: vi.fn(),
  user: { role: 'admin' } as { role: string } | null,
  bulkDelete: vi.fn(),
  bulkDecide: vi.fn(),
}));

vi.mock('../hooks/use-toast', () => ({ useToast: () => ({ toast: mocks.toast }) }));
vi.mock('../contexts/AuthContext', () => ({ useAuth: () => ({ user: mocks.user }) }));
vi.mock('../services/bulkActionsApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/bulkActionsApi')>();
  return { ...actual, bulkDeleteSubmissions: mocks.bulkDelete, bulkDecideSubmissions: mocks.bulkDecide };
});

import StaffDataGrid, { type StaffDataGridProps } from '../components/common/StaffDataGrid';
import { pluralOf, StaffTableNounContext, type StaffBulkAction } from '../components/common/StaffGridToolbar';
import { submissionBulkActions } from '../components/common/submissionBulkActions';
import { runGrouped } from '../services/bulkActionsApi';

interface Row {
  id: string;
  name: string;
  ticketId: string;
}

const rows: Row[] = [
  { id: 'a1', name: 'Adaeze Okafor', ticketId: 'KYC-001' },
  { id: 'b2', name: 'Bola Ade', ticketId: 'KYC-002' },
  { id: 'c3', name: 'Chidi Eze', ticketId: 'KYC-003' },
];
const columns: GridColDef<Row>[] = [{ field: 'name', headerName: 'Name', width: 200 }];

const renderGrid = (bulkActions: StaffBulkAction<Row>[] = [], extra: Partial<StaffDataGridProps<Row>> = {}) =>
  render(
    <div style={{ width: 900 }}>
      <StaffDataGrid<Row> rows={rows} columns={columns} autoHeight disableVirtualization noun="submission" bulkActions={bulkActions} {...extra} />
    </div>,
  );

const rowCheckbox = (name: string) => {
  const cell = screen.getByText(name);
  const row = cell.closest('[role="row"]') as HTMLElement;
  return within(row).getByRole('checkbox');
};

afterEach(cleanup);

beforeEach(() => {
  mocks.toast.mockReset();
  mocks.bulkDelete.mockReset();
  mocks.bulkDecide.mockReset();
  mocks.user = { role: 'admin' };
  try {
    window.localStorage.clear();
  } catch {
    /* storage may be blocked */
  }
});

describe('Shared staff table toolbar', () => {
  it('shows search, columns, filters, density and export in one toolbar', () => {
    renderGrid();
    expect(screen.getByRole('searchbox', { name: 'Search this table' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Columns/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Filters/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Density/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Export CSV/ })).toBeInTheDocument();
  });

  it('calls the page export when one is given', () => {
    const onExport = vi.fn();
    renderGrid([], { onExport });
    fireEvent.click(screen.getByRole('button', { name: /Export CSV/ }));
    expect(onExport).toHaveBeenCalledTimes(1);
  });

  it('remembers the chosen density', () => {
    renderGrid();
    fireEvent.click(screen.getByRole('button', { name: /Density/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: /Compact/ }));
    expect(window.localStorage.getItem('nem.staffTable.density')).toBe('compact');
  });

  it('uses a server search box when the page searches on the server', () => {
    const onChange = vi.fn();
    renderGrid([], { search: { value: '', onChange }, searchPlaceholder: 'Search events' });
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search events' }), { target: { value: 'delete' } });
    expect(onChange).toHaveBeenCalledWith('delete');
  });

  it('plurals nouns in plain English', () => {
    expect(pluralOf('submission')).toBe('submissions');
    expect(pluralOf('batch')).toBe('batches');
    expect(pluralOf('entry')).toBe('entries');
  });
});

describe('Row selection and the bulk bar', () => {
  it('shows no bar until a row is ticked, then the count', () => {
    renderGrid(submissionBulkActions<Row>({ collection: 'Individual-kyc-form' }));
    expect(screen.queryByRole('region', { name: 'Selected rows' })).not.toBeInTheDocument();
    fireEvent.click(rowCheckbox('Adaeze Okafor'));
    fireEvent.click(rowCheckbox('Bola Ade'));
    const bar = screen.getByRole('region', { name: 'Selected rows' });
    expect(within(bar).getByText('2 submissions selected')).toBeInTheDocument();
    fireEvent.click(within(bar).getByRole('button', { name: /Clear/ }));
    expect(screen.queryByRole('region', { name: 'Selected rows' })).not.toBeInTheDocument();
  });

  it('uses the page word for rows and shows the count once', () => {
    render(
      <StaffTableNounContext.Provider value="batch">
        <div style={{ width: 900 }}>
          <StaffDataGrid<Row> rows={rows} columns={columns} autoHeight disableVirtualization />
        </div>
      </StaffTableNounContext.Provider>,
    );
    fireEvent.click(rowCheckbox('Adaeze Okafor'));
    expect(screen.getByText('1 batch selected')).toBeInTheDocument();
    expect(screen.queryByText(/row selected/)).not.toBeInTheDocument();
  });

  it('select all ticks every row on the page', () => {
    renderGrid();
    fireEvent.click(screen.getByRole('checkbox', { name: /Select all rows/i }));
    expect(within(screen.getByRole('region', { name: 'Selected rows' })).getByText('3 submissions selected')).toBeInTheDocument();
  });

  it.each([
    ['claims', [] as string[]],
    ['compliance', ['Change status']],
    ['admin', ['Change status', 'Delete']],
    ['super admin', ['Change status', 'Delete']],
  ])('%s only sees the bulk actions the role may take one at a time', (role, expected) => {
    mocks.user = { role };
    renderGrid(submissionBulkActions<Row>({ collection: 'Individual-kyc-form', decisions: true }));
    fireEvent.click(rowCheckbox('Adaeze Okafor'));
    const bar = screen.getByRole('region', { name: 'Selected rows' });
    for (const label of ['Change status', 'Delete']) {
      const shown = within(bar).queryByRole('button', { name: label }) !== null;
      expect(shown).toBe(expected.includes(label));
    }
  });

  it('asks for confirmation with the count, then deletes and reports success', async () => {
    mocks.bulkDelete.mockResolvedValue([{ id: 'a1', ok: true }, { id: 'b2', ok: true }]);
    const onDeleted = vi.fn();
    renderGrid(submissionBulkActions<Row>({ collection: 'Individual-kyc-form', onDeleted }));
    fireEvent.click(rowCheckbox('Adaeze Okafor'));
    fireEvent.click(rowCheckbox('Bola Ade'));
    fireEvent.click(within(screen.getByRole('region', { name: 'Selected rows' })).getByRole('button', { name: 'Delete' }));

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Delete 2 submissions?')).toBeInTheDocument();
    expect(within(dialog).getByText(/cannot be undone/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete 2 submissions' }));

    await waitFor(() => expect(onDeleted).toHaveBeenCalledWith(['a1', 'b2']));
    expect(mocks.bulkDelete).toHaveBeenCalledWith('Individual-kyc-form', ['a1', 'b2']);
    expect(mocks.toast).toHaveBeenCalledWith({ title: '2 submissions deleted' });
  });

  it('lists the rows that failed and keeps them ticked', async () => {
    mocks.bulkDelete.mockResolvedValue([{ id: 'a1', ok: true }, { id: 'b2', ok: false, error: 'Not found.' }]);
    renderGrid(submissionBulkActions<Row>({ collection: 'Individual-kyc-form' }));
    fireEvent.click(rowCheckbox('Adaeze Okafor'));
    fireEvent.click(rowCheckbox('Bola Ade'));
    fireEvent.click(within(screen.getByRole('region', { name: 'Selected rows' })).getByRole('button', { name: 'Delete' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete 2 submissions' }));

    const dialog = await screen.findByText('1 of 2 done');
    expect(dialog).toBeInTheDocument();
    const list = screen.getByRole('list', { name: 'Not changed' });
    expect(within(list).getByText('KYC-002')).toBeInTheDocument();
    expect(within(list).getByText('Not found.')).toBeInTheDocument();
    expect(mocks.toast).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(within(screen.getByRole('region', { name: 'Selected rows' })).getByText('1 submission selected')).toBeInTheDocument();
  });

  it('needs a reason before rejecting in bulk', async () => {
    mocks.user = { role: 'compliance' };
    mocks.bulkDecide.mockResolvedValue([{ id: 'a1', ok: true }]);
    renderGrid(submissionBulkActions<Row>({ collection: 'Individual-kyc-form', decisions: true }));
    fireEvent.click(rowCheckbox('Adaeze Okafor'));
    fireEvent.click(within(screen.getByRole('region', { name: 'Selected rows' })).getByRole('button', { name: 'Change status' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Change the status of 1 submission?')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('radio', { name: 'Rejected' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Mark 1 as rejected' }));
    expect(mocks.bulkDecide).not.toHaveBeenCalled();
    expect(within(dialog).getByRole('textbox', { name: /Reason/ })).toHaveAttribute('aria-invalid', 'true');
  });
});

describe('Grouped bulk requests', () => {
  it('sends one request per collection and turns a failed request into per-row failures', async () => {
    const perCollection = vi.fn(async (collection: string, ids: string[]) => {
      if (collection === 'motor-claims') throw new Error('You cannot do this.');
      return ids.map((id) => ({ id, ok: true }));
    });
    const results = await runGrouped(
      [
        { id: 'a', collection: 'Individual-kyc-form' },
        { id: 'b', collection: 'motor-claims' },
        { id: 'c', collection: 'Individual-kyc-form' },
      ],
      perCollection,
    );
    expect(perCollection).toHaveBeenCalledTimes(2);
    expect(results).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'a', ok: true }),
        expect.objectContaining({ id: 'c', ok: true }),
        expect.objectContaining({ id: 'b', ok: false, error: 'You cannot do this.' }),
      ]),
    );
  });
});
