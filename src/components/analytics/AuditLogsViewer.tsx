import { useState, useEffect } from 'react';
import * as React from 'react';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../ui/table';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select';
import { ChevronDown, ChevronUp, Search } from 'lucide-react';
import type { AuditLogEntry, FilterState } from '../../types/analytics';
import { analyticsAPI } from '../../services/analytics/AnalyticsAPI';
import { formatDateForAPI } from '../../services/analytics/filterUtils';
import { SectionCard } from '../common/StaffCards';
import { ErrorState, StatusPill } from '../common/States';

interface AuditLogsViewerProps {
  filters?: FilterState;
  data?: AuditLogEntry[];
  loading?: boolean;
}

const TITLE = 'Audit logs';

const statusTone = (status: string) => (status === 'success' ? 'success' : status === 'failure' ? 'danger' : 'warning');
const sentence = (value: string) => (value ? value.charAt(0).toUpperCase() + value.slice(1) : value);

const formatTimestamp = (timestamp: Date | string) => {
  const date = typeof timestamp === 'string' ? new Date(timestamp) : timestamp;
  if (isNaN(date.getTime())) return 'Invalid date';
  return date.toLocaleString('en-NG', { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
};

export function AuditLogsViewer({ filters, data: externalData, loading: externalLoading }: AuditLogsViewerProps) {
  const [data, setData] = useState<AuditLogEntry[]>(externalData || []);
  const [loading, setLoading] = useState(externalLoading ?? (externalData ? false : true));
  const [failed, setFailed] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [searchTerm, setSearchTerm] = useState('');
  const [providerFilter, setProviderFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [userTypeFilter, setUserTypeFilter] = useState<string>('all');
  const [expandedRows, setExpandedRows] = useState<Set<string>>(new Set());
  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 10;

  useEffect(() => {
    // If external data is provided, use it and don't fetch
    if (externalData !== undefined) {
      setData(externalData);
      setLoading(externalLoading ?? false);
      return;
    }

    // Only fetch if filters are provided
    if (!filters?.dateRange) {
      setLoading(false);
      return;
    }

    const fetchAuditLogs = async () => {
      try {
        setLoading(true);
        setFailed(false);
        const startDate = formatDateForAPI(filters.dateRange.start);
        const endDate = formatDateForAPI(filters.dateRange.end);

        const logs = await analyticsAPI.fetchAuditLogs({
          startDate,
          endDate,
          limit: 1000,
        });

        setData(logs);
      } catch (error) {
        console.error('Error fetching audit logs:', error);
        setData([]);
        setFailed(true);
      } finally {
        setLoading(false);
      }
    };

    fetchAuditLogs();
  }, [filters?.dateRange, externalData, externalLoading, reloadKey]);

  if (loading) {
    return (
      <SectionCard title={TITLE}>
        <div role="status" aria-live="polite" className="h-64 animate-pulse rounded-xl bg-sunken motion-reduce:animate-none">
          <span className="sr-only">Loading audit logs</span>
        </div>
      </SectionCard>
    );
  }

  if (failed) {
    return (
      <SectionCard title={TITLE}>
        <ErrorState title="The audit logs didn’t load" onRetry={() => setReloadKey((key) => key + 1)} />
      </SectionCard>
    );
  }

  if (!data || data.length === 0) {
    return (
      <SectionCard title={TITLE}>
        <p className="py-6 text-center text-[15px] text-muted-foreground">No audit logs available</p>
        <p className="-mt-4 pb-2 text-center text-sm text-subtle">Nothing was logged between these dates. Try a wider date range.</p>
      </SectionCard>
    );
  }

  const filteredData = data.filter((log) => {
    // Old duplicate 'api_call' rows were written as "System"; each lookup also has its own row.
    if (log.userName === 'System') {
      return false;
    }

    const matchesSearch =
      searchTerm === '' ||
      log.userName.toLowerCase().includes(searchTerm.toLowerCase()) ||
      log.userId.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesProvider = providerFilter === 'all' || log.provider === providerFilter;
    const matchesStatus = statusFilter === 'all' || log.status === statusFilter;
    const matchesUserType = userTypeFilter === 'all' || (log as any).userType === userTypeFilter;

    return matchesSearch && matchesProvider && matchesStatus && matchesUserType;
  });

  const totalPages = Math.max(1, Math.ceil(filteredData.length / itemsPerPage));
  const startIndex = (currentPage - 1) * itemsPerPage;
  const paginatedData = filteredData.slice(startIndex, startIndex + itemsPerPage);

  const toggleRowExpansion = (logId: string) => {
    const next = new Set(expandedRows);
    if (next.has(logId)) next.delete(logId);
    else next.add(logId);
    setExpandedRows(next);
  };

  const formatNaira = (amount: number) => `₦${amount.toLocaleString('en-NG')}`;

  const onFilter = (setter: (value: string) => void) => (value: string) => {
    setter(value);
    setCurrentPage(1);
  };

  return (
    <SectionCard title={TITLE} description="Every verification call in this period, newest first." flush>
      <div className="grid gap-3 px-5 pb-4 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_180px_180px_180px]">
        <div className="relative sm:col-span-2 lg:col-span-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-subtle" aria-hidden />
          <Input
            aria-label="Search audit logs"
            placeholder="Search by user name or ID..."
            value={searchTerm}
            onChange={(e) => {
              setSearchTerm(e.target.value);
              setCurrentPage(1);
            }}
            className="pl-9"
          />
        </div>
        <Select value={providerFilter} onValueChange={onFilter(setProviderFilter)}>
          <SelectTrigger aria-label="Provider">
            <SelectValue placeholder="Provider" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All providers</SelectItem>
            <SelectItem value="datapro">Datapro</SelectItem>
            <SelectItem value="verifydata">VerifyData</SelectItem>
          </SelectContent>
        </Select>
        <Select value={statusFilter} onValueChange={onFilter(setStatusFilter)}>
          <SelectTrigger aria-label="Status">
            <SelectValue placeholder="Status" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All statuses</SelectItem>
            <SelectItem value="success">Success</SelectItem>
            <SelectItem value="failure">Failure</SelectItem>
            <SelectItem value="pending">Pending</SelectItem>
          </SelectContent>
        </Select>
        <Select value={userTypeFilter} onValueChange={onFilter(setUserTypeFilter)}>
          <SelectTrigger aria-label="Who made the call">
            <SelectValue placeholder="User type" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Everyone</SelectItem>
            <SelectItem value="user">Signed-in users</SelectItem>
            <SelectItem value="customer">Customers</SelectItem>
            <SelectItem value="system">System</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {filteredData.length === 0 ? (
        <p className="border-t border-border px-5 py-10 text-center text-[15px] text-muted-foreground">
          No calls match these filters. Clear the search or choose “All” to see more.
        </p>
      ) : (
        <>
          <div className="border-t border-border">
            <Table className="min-w-[760px]">
              <TableHeader className="bg-background">
                <TableRow>
                  <TableHead className="w-[52px]">
                    <span className="sr-only">Details</span>
                  </TableHead>
                  <TableHead>Time</TableHead>
                  <TableHead>User</TableHead>
                  <TableHead>Provider</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Cost</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {paginatedData.map((log) => {
                  const isExpanded = expandedRows.has(log.id);
                  return (
                    <React.Fragment key={log.id}>
                      <TableRow>
                        <TableCell className="py-2">
                          <Button
                            variant="ghost"
                            size="icon"
                            onClick={() => toggleRowExpansion(log.id)}
                            aria-expanded={isExpanded}
                            aria-label={`${isExpanded ? 'Hide' : 'Show'} details for ${log.userName}`}
                          >
                            {isExpanded ? <ChevronUp aria-hidden /> : <ChevronDown aria-hidden />}
                          </Button>
                        </TableCell>
                        <TableCell className="whitespace-nowrap text-muted-foreground">{formatTimestamp(log.timestamp)}</TableCell>
                        <TableCell className="font-medium text-foreground">{log.userName}</TableCell>
                        <TableCell className="capitalize">{log.provider}</TableCell>
                        <TableCell className="uppercase">{log.verificationType}</TableCell>
                        <TableCell>
                          <StatusPill tone={statusTone(log.status)}>{sentence(log.status)}</StatusPill>
                        </TableCell>
                        <TableCell className="text-right tabular-nums">{formatNaira(log.cost)}</TableCell>
                      </TableRow>
                      {isExpanded && (
                        <TableRow className="hover:bg-transparent">
                          <TableCell colSpan={7} className="bg-background">
                            <dl className="grid gap-x-6 gap-y-2 p-2 text-sm sm:grid-cols-2">
                              <div className="flex gap-2">
                                <dt className="text-muted-foreground">Name:</dt>
                                <dd className="text-foreground">{log.userName}</dd>
                              </div>
                              <div className="flex gap-2">
                                <dt className="text-muted-foreground">User ID:</dt>
                                <dd className="break-all text-foreground">{log.userId}</dd>
                              </div>
                              <div className="flex gap-2">
                                <dt className="text-muted-foreground">Email:</dt>
                                <dd className="break-all text-foreground">{log.userEmail || 'N/A'}</dd>
                              </div>
                              <div className="flex gap-2">
                                <dt className="text-muted-foreground">IP address:</dt>
                                <dd className="text-foreground">{log.ipAddress}</dd>
                              </div>
                              <div className="flex gap-2 sm:col-span-2">
                                <dt className="text-muted-foreground">Device:</dt>
                                <dd className="break-all text-foreground">{log.deviceInfo}</dd>
                              </div>
                            </dl>
                            {log.errorMessage && (
                              <p className="mx-2 mt-2 rounded-lg bg-destructive-soft p-3 text-sm text-destructive">
                                <span className="font-semibold">Error:</span> {log.errorMessage}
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

          <nav aria-label="Audit log pages" className="flex flex-col gap-3 border-t border-border px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-muted-foreground">
              Showing {startIndex + 1} to {Math.min(startIndex + itemsPerPage, filteredData.length)} of {filteredData.length} logs
            </p>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" onClick={() => setCurrentPage(currentPage - 1)} disabled={currentPage === 1}>
                Previous
              </Button>
              <Button variant="outline" size="sm" onClick={() => setCurrentPage(currentPage + 1)} disabled={currentPage >= totalPages}>
                Next
              </Button>
            </div>
          </nav>
        </>
      )}
    </SectionCard>
  );
}
