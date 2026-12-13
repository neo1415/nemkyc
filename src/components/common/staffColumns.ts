import type { GridColDef, GridValidRowModel } from '@mui/x-data-grid';

/**
 * Column order for staff tables on a phone: ticket, person or company, date, then status and the
 * row actions, then everything else. Adds a Ticket column when the table has none. Kept apart from
 * StaffDataGrid (which loads the grid) so it can be tested on its own.
 */

const TICKET_FIELDS = ['ticketId', 'ticketNumber', 'claimNumber'];
const NAME_FIELDS = [
  'nameOfInsured', 'insuredName', 'insured', 'policyHolderName', 'fullName', 'name', 'companyName',
  'insuredSurname', 'surname', 'agentsName', 'brokerName', 'nameOfCompany', 'claimantName',
  'firstName', 'lastName', 'insuredFirstName', 'contactPerson', 'submittedBy', 'email',
];
const DATE_FIELDS = ['createdAt', 'submittedAt', 'timestamp', 'dateSubmitted'];

const PHONE_WIDTHS: Record<string, number> = { ticket: 130, name: 150, date: 110 };

function firstOf<R extends GridValidRowModel>(columns: readonly GridColDef<R>[], fields: string[]): GridColDef<R> | undefined {
  for (const field of fields) {
    const column = columns.find((c) => c.field === field);
    if (column) return column;
  }
  return undefined;
}

/** Column order for a phone. Pure, so it is unit-tested on its own. */
export function phoneColumns<R extends GridValidRowModel>(
  columns: readonly GridColDef<R>[],
  { addTicket = true }: { addTicket?: boolean } = {},
): GridColDef<R>[] {
  const actions = columns.find((c) => c.field === 'actions' || c.type === 'actions');
  const fallbackTicket: GridColDef<R> | undefined = addTicket ? {
    field: 'ticketId',
    headerName: 'Ticket',
    sortable: false,
    valueGetter: (_value: unknown, row: R) => (row as Record<string, unknown>)?.ticketId ?? '—',
  } : undefined;
  const ticket = firstOf(columns, TICKET_FIELDS) ?? fallbackTicket;
  const name = firstOf(columns, NAME_FIELDS);
  const date = firstOf(columns, DATE_FIELDS);
  const status = columns.find((c) => c.field === 'status');

  const sized = (column: GridColDef<R> | undefined, width?: number) =>
    column ? ({ ...column, ...(width ? { width, minWidth: width, flex: undefined } : {}) } as GridColDef<R>) : undefined;

  const front = [
    sized(ticket, PHONE_WIDTHS.ticket),
    sized(name, PHONE_WIDTHS.name),
    sized(date, PHONE_WIDTHS.date),
    status,
    actions ? sized(actions, 100) : undefined,
  ].filter((c): c is GridColDef<R> => Boolean(c));
  const taken = new Set(front.map((c) => c.field));
  return [...front, ...columns.filter((c) => !taken.has(c.field))];
}
