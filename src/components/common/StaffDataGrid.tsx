import React from 'react';
import { DataGrid, type DataGridProps, type GridValidRowModel } from '@mui/x-data-grid';
import useMediaQuery from '@mui/material/useMediaQuery';
import { phoneColumns } from './staffColumns';

/**
 * The staff submissions grid. On a phone the first screenful used to be the wide Actions column and
 * Status, so staff could not tell rows apart. On narrow screens this puts the ticket, the person or
 * company, and the date first (adding a Ticket column when the table has none), then status and the
 * row actions, then everything else. Wider screens get the table's own column order.
 */

export const PHONE_QUERY = '(max-width: 640px)';

function StaffDataGrid<R extends GridValidRowModel>(props: DataGridProps<R>) {
  const isPhone = useMediaQuery(PHONE_QUERY, { noSsr: true });
  const { columns } = props;
  const shown = React.useMemo(() => (isPhone ? phoneColumns(columns) : columns), [isPhone, columns]);
  return <DataGrid<R> {...props} columns={shown} />;
}

export default StaffDataGrid;
