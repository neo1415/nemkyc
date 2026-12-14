import { useState } from 'react';
import * as React from 'react';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../ui/table';
import { Button } from '../ui/button';
import { ChevronDown, ChevronUp, Download } from 'lucide-react';
import type { BrokerUsage } from '../../types/analytics';
import { formatDate } from '../../utils/dateFormatter';
import { SectionCard } from '../common/StaffCards';
import { StatusPill } from '../common/States';
import { formatNaira } from './chartTheme';

interface UserAttributionTableProps {
  data: BrokerUsage[];
  loading?: boolean;
  onExportCSV?: () => void;
}

type SortField = 'userName' | 'totalCalls' | 'totalCost' | 'successRate' | 'lastActivity' | 'userRole';
type SortDirection = 'asc' | 'desc';

const columns: Array<{ field: SortField; label: string; numeric?: boolean }> = [
  { field: 'userName', label: 'Name' },
  { field: 'userRole', label: 'Role' },
  { field: 'totalCalls', label: 'Total calls', numeric: true },
  { field: 'totalCost', label: 'Cost', numeric: true },
  { field: 'successRate', label: 'Success rate', numeric: true },
  { field: 'lastActivity', label: 'Last activity' },
];

const TITLE = 'Usage by user';

/** Guests are grouped by their guest session or typed email, not an account id. */
const isGuestKey = (id: string | undefined) => !id || id === 'unknown' || id.startsWith('guest');

/**
 * Who made the verification calls, with sorting, pagination and CSV export.
 * Requirements: 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 5.11
 */
export function UserAttributionTable({ data, loading, onExportCSV }: UserAttributionTableProps) {
  const [sortField, setSortField] = useState<SortField>('totalCalls');
  const [sortDirection, setSortDirection] = useState<SortDirection>('desc');
  const [expandedRows, setExpandedRows] = useState<Set<string>>(new Set());
  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 10;

  if (loading) {
    return (
      <SectionCard title={TITLE}>
        <div role="status" aria-live="polite" className="h-64 animate-pulse rounded-xl bg-sunken motion-reduce:animate-none">
          <span className="sr-only">Loading usage by user</span>
        </div>
      </SectionCard>
    );
  }

  if (!data || data.length === 0) {
    return (
      <SectionCard title={TITLE}>
        <p className="py-6 text-center text-[15px] text-muted-foreground">No usage in this period. Nobody made a verification call between these dates.</p>
      </SectionCard>
    );
  }

  // Anomaly detection: users with unusually high usage (>2x average)
  const avgCalls = data.reduce((sum, b) => sum + b.totalCalls, 0) / data.length;
  const anomalyThreshold = avgCalls * 2;
  const isAnomaly = (broker: BrokerUsage) => broker.totalCalls > anomalyThreshold;

  const sortedData = [...data].sort((a, b) => {
    let aValue: any = a[sortField];
    let bValue: any = b[sortField];

    if (sortField === 'lastActivity') {
      aValue = new Date(aValue).getTime();
      bValue = new Date(bValue).getTime();
    }

    if (sortDirection === 'asc') {
      return aValue > bValue ? 1 : -1;
    } else {
      return aValue < bValue ? 1 : -1;
    }
  });

  const totalPages = Math.ceil(sortedData.length / itemsPerPage);
  const startIndex = (currentPage - 1) * itemsPerPage;
  const paginatedData = sortedData.slice(startIndex, startIndex + itemsPerPage);

  const handleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDirection(sortDirection === 'asc' ? 'desc' : 'asc');
    } else {
      setSortField(field);
      setSortDirection('desc');
    }
  };

  const toggleRowExpansion = (brokerId: string) => {
    const next = new Set(expandedRows);
    if (next.has(brokerId)) next.delete(brokerId);
    else next.add(brokerId);
    setExpandedRows(next);
  };

  return (
    <div data-testid="user-attribution-table">
      <SectionCard
        title={TITLE}
        description={`${sortedData.length.toLocaleString('en-NG')} ${sortedData.length === 1 ? 'person' : 'people'} made verification calls in this period.`}
        actions={
          onExportCSV && (
            <Button onClick={onExportCSV} variant="outline" size="sm">
              <Download aria-hidden />
              Export CSV
            </Button>
          )
        }
        flush
      >
        <div className="border-t border-border">
          <Table className="min-w-[720px]">
            <TableHeader className="bg-background">
              <TableRow>
                <TableHead className="w-[52px]">
                  <span className="sr-only">Details</span>
                </TableHead>
                {columns.map((column) => {
                  const active = sortField === column.field;
                  return (
                    <TableHead
                      key={column.field}
                      aria-sort={active ? (sortDirection === 'asc' ? 'ascending' : 'descending') : 'none'}
                      className={column.numeric ? 'text-right' : undefined}
                    >
                      <button
                        type="button"
                        onClick={() => handleSort(column.field)}
                        className="inline-flex min-h-[40px] items-center gap-1 rounded font-semibold text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
                      >
                        {column.label}
                        {/* A text arrow, not an icon, so the header buttons stay distinct from the row buttons. */}
                        <span aria-hidden className={active ? 'text-primary' : 'invisible'}>
                          {sortDirection === 'asc' ? '↑' : '↓'}
                        </span>
                      </button>
                    </TableHead>
                  );
                })}
              </TableRow>
            </TableHeader>
            <TableBody>
              {paginatedData.map((broker) => {
                const key = broker.userId || broker.brokerId;
                const isExpanded = expandedRows.has(key);
                const anomaly = isAnomaly(broker);
                return (
                  <React.Fragment key={key || Math.random().toString()}>
                    <TableRow className={anomaly ? 'bg-warning-soft' : undefined}>
                      <TableCell className="py-2">
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => toggleRowExpansion(key)}
                          aria-expanded={isExpanded}
                          aria-label={`${isExpanded ? 'Hide' : 'Show'} details for ${broker.userName}`}
                        >
                          {isExpanded ? <ChevronUp aria-hidden /> : <ChevronDown aria-hidden />}
                        </Button>
                      </TableCell>
                      <TableCell className="font-medium text-foreground">
                        <div className="flex items-center gap-2">
                          {broker.userName}
                          {anomaly && <StatusPill tone="warning">High usage</StatusPill>}
                        </div>
                      </TableCell>
                      <TableCell className="capitalize text-muted-foreground">{broker.userRole || 'N/A'}</TableCell>
                      <TableCell className="text-right tabular-nums">{broker.totalCalls.toLocaleString('en-NG')}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatNaira(broker.totalCost)}</TableCell>
                      <TableCell className="text-right tabular-nums">{broker.successRate.toFixed(1)}%</TableCell>
                      <TableCell className="text-muted-foreground">{formatDate(broker.lastActivity)}</TableCell>
                    </TableRow>
                    {isExpanded && (
                      <TableRow className="hover:bg-transparent">
                        <TableCell colSpan={7} className="bg-background">
                          <dl className="grid gap-x-6 gap-y-2 p-2 text-sm sm:grid-cols-2">
                            <div className="flex gap-2">
                              <dt className="text-muted-foreground">Email:</dt>
                              <dd className="text-foreground">{broker.userEmail || 'Not given'}</dd>
                            </div>
                            <div className="flex gap-2">
                              <dt className="text-muted-foreground">User ID:</dt>
                              <dd className="break-all text-foreground">
                                {isGuestKey(broker.brokerId) ? 'No account (guest)' : broker.brokerId}
                              </dd>
                            </div>
                            <div className="flex gap-2">
                              <dt className="text-muted-foreground">Datapro calls:</dt>
                              <dd className="tabular-nums text-foreground">{broker.dataproCalls.toLocaleString('en-NG')}</dd>
                            </div>
                            <div className="flex gap-2">
                              <dt className="text-muted-foreground">VerifyData calls:</dt>
                              <dd className="tabular-nums text-foreground">{broker.verifydataCalls.toLocaleString('en-NG')}</dd>
                            </div>
                          </dl>
                          {anomaly && (
                            <p className="mx-2 mt-2 rounded-lg bg-warning-soft p-3 text-sm text-warning">
                              This person made more than twice the average number of calls in this period.
                            </p>
                          )}
                        </TableCell>
                      </TableRow>
                    )}
                  </React.Fragment>
                );
              })}
            </TableBody>
          </Table>
        </div>

        <nav aria-label="Usage by user pages" className="flex flex-col gap-3 border-t border-border px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-muted-foreground">
            Showing {startIndex + 1} to {Math.min(startIndex + itemsPerPage, sortedData.length)} of {sortedData.length} users
          </p>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={() => setCurrentPage(currentPage - 1)} disabled={currentPage === 1}>
              Previous
            </Button>
            {Array.from({ length: totalPages }, (_, i) => i + 1)
              .slice(0, 5)
              .map((page) => (
                <Button
                  key={`page-${page}`}
                  variant={currentPage === page ? 'default' : 'outline'}
                  size="sm"
                  aria-current={currentPage === page ? 'page' : undefined}
                  aria-label={`Page ${page}`}
                  onClick={() => setCurrentPage(page)}
                >
                  {page}
                </Button>
              ))}
            <Button variant="outline" size="sm" onClick={() => setCurrentPage(currentPage + 1)} disabled={currentPage === totalPages}>
              Next
            </Button>
          </div>
        </nav>
      </SectionCard>
    </div>
  );
}
