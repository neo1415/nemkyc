/**
 * The customer-list page shows only the identity columns that fit the list (people: NIN;
 * companies: CAC and CAC documents) and no emoji, in the staff look.
 */
import { cleanup, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import IdentityListDetail from '../IdentityListDetail';

vi.mock('../../../contexts/AuthContext', () => ({ useAuth: () => ({ firebaseUser: null, user: null }) }));
vi.mock('../../../hooks/useBrokerTourV2', () => ({ useBrokerTourV2: () => ({ advanceTour: vi.fn() }) }));
vi.mock('../../../firebase/config', () => ({ db: {} }));
// The real grid imports CSS that the test runner can't load; this stand-in draws the same headers and cells.
vi.mock('@mui/x-data-grid', () => ({
  // Used by StaffDataGrid around the grid; the stand-in grid renders no toolbar.
  useGridApiRef: () => ({ current: null }),
  gridPaginatedVisibleSortedGridRowIdsSelector: () => [],
  DataGrid: ({ rows, columns }: { rows: Record<string, unknown>[]; columns: { field: string; headerName?: string; valueGetter?: (v: unknown, r: unknown) => unknown; renderCell?: (p: unknown) => unknown }[] }) => (
    <div className="MuiDataGrid-root">
      {columns.map(c => <span key={c.field} className="MuiDataGrid-columnHeaderTitle">{c.headerName}</span>)}
      {rows.map(row => (
        <div key={String(row.id)}>
          {columns.map(c => {
            const raw = c.field.startsWith('data.') ? undefined : row[c.field];
            const value = c.valueGetter ? c.valueGetter(raw, row) : raw;
            return <span key={c.field}>{(c.renderCell ? c.renderCell({ row, value }) : value) as React.ReactNode}</span>;
          })}
        </div>
      ))}
    </div>
  ),
}));

const people = {
  list: { id: 'L1', name: 'Renewals', columns: ['First Name', 'Last Name', 'Email'], emailColumn: 'Email', listType: 'individual', totalEntries: 1, verifiedCount: 0, pendingCount: 1, failedCount: 0, linkSentCount: 0, originalFileName: 'renewals.xlsx' },
  entries: [{ id: 'e1', listId: 'L1', data: { 'First Name': 'Ada', 'Last Name': 'Obi', Email: 'ada@example.com' }, email: 'ada@example.com', status: 'pending', verificationType: 'NIN' }],
};
const companies = {
  list: { ...people.list, id: 'L2', name: 'Fleet', columns: ['Company Name', 'Email', 'RC Number'], listType: 'corporate' },
  entries: [{ id: 'e2', listId: 'L2', data: { 'Company Name': 'Delta Ltd', Email: 'd@example.com', 'RC Number': '123' }, email: 'd@example.com', status: 'pending', verificationType: 'CAC' }],
};

type ListFixture = { list: Record<string, unknown>; entries: Array<Record<string, unknown> & { id: string }> };
const serve = (body: ListFixture) => vi.stubGlobal('fetch', vi.fn(async (url: string) => ({
  ok: true, status: 200,
  json: async () => (String(url).includes('/entries') ? { entries: body.entries, total: body.entries.length } : { list: body.list }),
})));

const headers = async () => {
  await screen.findByText(/^Ada$|^Delta Ltd$/);
  return Array.from(document.querySelectorAll('.MuiDataGrid-columnHeaderTitle')).map(h => h.textContent);
};
const renderPage = (id: string) => render(
  <MemoryRouter initialEntries={[`/admin/identity/${id}`]}><Routes><Route path="/admin/identity/:listId" element={<IdentityListDetail />} /></Routes></MemoryRouter>,
);

beforeEach(() => { vi.spyOn(console, 'log').mockImplementation(() => {}); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('customer list page', () => {
  it('a list of people shows NIN, not CAC, and only the NIN button', async () => {
    serve(people);
    renderPage('L1');
    const cols = await headers();
    expect(cols).toContain('NIN');
    expect(cols).not.toContain('CAC');
    expect(cols).not.toContain('CAC documents');
    const buttons = within(document.querySelector('[data-tour="request-buttons"]') as HTMLElement).getAllByRole('button');
    expect(buttons.map(b => b.textContent)).toEqual(['Select people to send NIN links']);
    expect(document.body.textContent).not.toMatch(/📧|🔒/u);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Renewals');
  });

  it('a list of companies shows CAC and CAC documents, not NIN', async () => {
    serve(companies);
    renderPage('L2');
    const cols = await headers();
    expect(cols).toEqual(expect.arrayContaining(['CAC', 'CAC documents']));
    expect(cols).not.toContain('NIN');
    const buttons = within(document.querySelector('[data-tour="request-buttons"]') as HTMLElement).getAllByRole('button');
    expect(buttons.map(b => b.textContent)).toEqual(['Select companies to send CAC links']);
  });
});
