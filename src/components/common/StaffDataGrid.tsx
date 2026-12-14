import React from 'react';
import {
  DataGrid,
  gridPaginatedVisibleSortedGridRowIdsSelector,
  useGridApiRef,
  type DataGridProps,
  type GridDensity,
  type GridRowSelectionModel,
  type GridValidRowModel,
} from '@mui/x-data-grid';
import useMediaQuery from '@mui/material/useMediaQuery';
import { phoneColumns } from './staffColumns';
import { StaffGridContext, StaffGridToolbar, StaffTableNounContext, DENSITY_STORAGE_KEY, type StaffBulkAction } from './StaffGridToolbar';

/**
 * The grid every staff table uses. It gives each table the same toolbar (search, columns, filters,
 * density, export), ticking rows with a select-all for the page, the bulk action bar, and the same
 * paging. Pages pass their columns and rows, plus their own CSV export and bulk actions.
 *
 * On a phone the first screenful used to be the wide Actions column and Status, so staff could not
 * tell rows apart. On narrow screens this puts the ticket, the person or company, and the date first
 * (adding a Ticket column when the table has none), then status and the row actions, then the rest.
 */

export const PHONE_QUERY = '(max-width: 640px)';
export const PAGE_SIZE_OPTIONS = [25, 50, 100];

export type { StaffBulkAction } from './StaffGridToolbar';

export interface StaffDataGridProps<R extends GridValidRowModel> extends DataGridProps<R> {
  /** The page's own CSV export (it knows the full field list and masking). Defaults to the grid's. */
  onExport?: () => void;
  exportDisabled?: boolean;
  /** Bulk actions offered when rows are ticked; each is shown only to the roles it names. */
  bulkActions?: readonly StaffBulkAction<R>[];
  /** Tick boxes on rows. On by default for tables of records. */
  selectable?: boolean;
  searchPlaceholder?: string;
  /** Word for one row in the selection bar, e.g. "submission". */
  noun?: string;
  /** Server-side search (tables paged on the server); otherwise the box searches loaded rows. */
  search?: { value: string; onChange: (value: string) => void };
}

/** Shown inside the grid when search or filters leave no rows. */
function NoMatches() {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-1 px-6 text-center">
      <p className="text-[15px] font-semibold text-foreground">Nothing matches</p>
      <p className="text-sm text-muted-foreground">Try other words, or clear the filters.</p>
    </div>
  );
}

function storedDensity(): GridDensity | undefined {
  try {
    const value = window.localStorage.getItem(DENSITY_STORAGE_KEY);
    return value === 'compact' || value === 'standard' || value === 'comfortable' ? value : undefined;
  } catch {
    return undefined;
  }
}

function StaffDataGrid<R extends GridValidRowModel>(props: StaffDataGridProps<R>) {
  const { onExport, exportDisabled, bulkActions, selectable = true, searchPlaceholder, noun, search, columns, initialState, slots, ...rest } = props;
  const pageNoun = React.useContext(StaffTableNounContext);
  const rowNoun = noun ?? pageNoun ?? 'record';
  // Submission tables lead with the ticket on a phone; other tables (users, batches, events) have none.
  const addTicket = rowNoun === 'submission' || rowNoun === 'claim';
  const isPhone = useMediaQuery(PHONE_QUERY, { noSsr: true });
  const shown = React.useMemo(() => (isPhone ? phoneColumns(columns, { addTicket }) : columns), [isPhone, columns, addTicket]);
  const options = React.useMemo(
    () => ({ onExport, exportDisabled, bulkActions, searchPlaceholder, noun: rowNoun, search }),
    [onExport, exportDisabled, bulkActions, searchPlaceholder, rowNoun, search],
  );
  const [density] = React.useState(storedDensity);
  const ownApiRef = useGridApiRef();
  const apiRef = rest.apiRef ?? ownApiRef;
  const [selection, setSelection] = React.useState<GridRowSelectionModel>(() => ({ type: 'include', ids: new Set() }));
  const { onRowSelectionModelChange } = rest;
  // The free grid's header tick box selects every row; staff asked for the rows on this page.
  const onSelectionChange = React.useCallback<NonNullable<DataGridProps<R>['onRowSelectionModelChange']>>(
    (model, details) => {
      const next: GridRowSelectionModel =
        model.type === 'exclude' && model.ids.size === 0
          ? { type: 'include', ids: new Set(gridPaginatedVisibleSortedGridRowIdsSelector(apiRef).filter((id) => apiRef.current?.isRowSelectable(id) ?? true)) }
          : model;
      setSelection(next);
      onRowSelectionModelChange?.(next, details);
    },
    [apiRef, onRowSelectionModelChange],
  );

  return (
    <StaffGridContext.Provider value={options}>
      <DataGrid<R>
        showToolbar
        checkboxSelection={selectable}
        disableRowSelectionOnClick
        hideFooterSelectedRowCount
        pageSizeOptions={PAGE_SIZE_OPTIONS}
        {...rest}
        apiRef={apiRef}
        rowSelectionModel={rest.rowSelectionModel ?? selection}
        onRowSelectionModelChange={onSelectionChange}
        initialState={{
          ...initialState,
          density: density ?? initialState?.density,
          pagination: { ...initialState?.pagination, paginationModel: { page: 0, pageSize: 25, ...initialState?.pagination?.paginationModel } },
        }}
        slots={{ noRowsOverlay: NoMatches, noResultsOverlay: NoMatches, ...slots, toolbar: StaffGridToolbar }}
        columns={shown}
      />
    </StaffGridContext.Provider>
  );
}

export default StaffDataGrid;
