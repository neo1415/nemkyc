import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '../../components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../components/ui/select';
import { Calendar } from '../../components/ui/calendar';
import { Popover, PopoverContent, PopoverTrigger } from '../../components/ui/popover';
import { CalendarIcon, RefreshCw } from 'lucide-react';
import { format } from 'date-fns';
import { cn } from '../../lib/utils';
import { MetricsOverview } from '../../components/analytics/MetricsOverview';
import { UsageCharts } from '../../components/analytics/UsageCharts';
import { UserAttributionTable } from '../../components/analytics/UserAttributionTable';
import { CostTracker } from '../../components/analytics/CostTracker';
import { AuditLogsViewer } from '../../components/analytics/AuditLogsViewer';
import { ReportGenerator } from '../../components/analytics/ReportGenerator';
import { useAnalyticsDashboard } from '../../hooks/analytics/useAnalyticsDashboard';
import { useBudgetMonitoring } from '../../hooks/analytics/useBudgetMonitoring';
import { useAuth } from '../../contexts/AuthContext';
import { FilterState } from '../../types/analytics';
import { ErrorState, PageHeader, SkeletonCards } from '../../components/common/States';
import ConnectionStatus from '../../components/analytics/ConnectionStatus';
import { showErrorToast, retryOperation } from '../../utils/errorHandling';
import { toast } from '@/hooks/use-toast';
import { analyticsAPI } from '../../services/analytics/AnalyticsAPI';
import { formatDateForAPI } from '../../services/analytics/filterUtils';

const AdminAnalyticsDashboard: React.FC = () => {
  // Initialize filter state
  const [filters, setFilters] = useState<FilterState>({
    dateRange: {
      start: new Date(new Date().getFullYear(), new Date().getMonth(), 1), // First day of current month
      end: new Date() // Today
    },
    provider: 'all',
    status: 'all'
  });

  // State for audit logs (for report generation)
  const [auditLogs, setAuditLogs] = useState<any[]>([]);

  // Fetch dashboard data
  const {
    summary,
    userAttribution,
    costTracking,
    dailyUsage,
    loading,
    error,
    lastUpdated,
    refetch
  } = useAnalyticsDashboard(filters);
  const { user } = useAuth();

  // Budget monitoring
  const {
    budgetConfig,
    updateBudgetConfig,
    refetch: refetchBudget,
    loading: budgetLoading
  } = useBudgetMonitoring();

  // Fetch audit logs for report generation
  useEffect(() => {
    const fetchAuditLogs = async () => {
      try {
        const startDate = formatDateForAPI(filters.dateRange.start);
        const endDate = formatDateForAPI(filters.dateRange.end);
        
        const logs = await analyticsAPI.fetchAuditLogs({
          startDate,
          endDate,
          limit: 10000 // Fetch more for reports
        });
        
        setAuditLogs(logs);
      } catch (error) {
        console.error('Error fetching audit logs for report:', error);
        setAuditLogs([]);
      }
    };

    fetchAuditLogs();
  }, [filters.dateRange]);

  // Handle filter changes
  const handleDateRangeChange = (start: Date | undefined, end: Date | undefined) => {
    if (start && end) {
      setFilters(prev => ({
        ...prev,
        dateRange: { start, end }
      }));
    }
  };

  const handleProviderChange = (value: string) => {
    setFilters(prev => ({
      ...prev,
      provider: value as 'all' | 'datapro' | 'verifydata'
    }));
  };

  const handleStatusChange = (value: string) => {
    setFilters(prev => ({
      ...prev,
      status: value as 'all' | 'success' | 'failure'
    }));
  };

  const handleRefresh = async () => {
    try {
      await retryOperation(
        async () => {
          refetch();
          return Promise.resolve();
        },
        {
          maxAttempts: 3,
          delayMs: 1000,
          onRetry: (attempt) => {
            toast({
              title: 'Retrying...',
              description: `Attempt ${attempt} of 3`,
              duration: 2000,
            });
          },
        }
      );
    } catch (error) {
      showErrorToast(
        error as Error,
        'Failed to refresh dashboard data',
        { component: 'AdminAnalyticsDashboard', action: 'refresh' }
      );
    }
  };

  const handleResetFilters = () => {
    setFilters({
      dateRange: {
        start: new Date(new Date().getFullYear(), new Date().getMonth(), 1),
        end: new Date()
      },
      provider: 'all',
      status: 'all'
    });
  };

  const header = (
    <PageHeader
      title="API analytics"
      description="Verification calls to Datapro and VerifyData: how many, what they cost and who made them."
      actions={
        <>
          <ConnectionStatus />
          <Button variant="outline" size="sm" onClick={handleRefresh} disabled={loading} className="h-9">
            <RefreshCw className={cn(loading && 'animate-spin motion-reduce:animate-none')} aria-hidden />
            Refresh
          </Button>
        </>
      }
    />
  );

  if (error) {
    return (
      <div className="analytics-dashboard space-y-6">
        {header}
        <ErrorState
          title="The analytics didn’t load"
          description={
            <>
              <span className="block">{error.message}</span>
              <span className="mt-1 block">Try again in a moment. If it keeps happening, tell the IT team.</span>
            </>
          }
          onRetry={handleRefresh}
        />
        <p className="text-center">
          <Link to="/admin" className="text-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40">
            Back to the dashboard
          </Link>
        </p>
      </div>
    );
  }

  const dateButton = (value: Date | undefined, label: string, onSelect: (date: Date | undefined) => void) => (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          id={`filter-${label}`}
          variant="outline"
          className={cn('w-full justify-start text-left font-normal', !value && 'text-muted-foreground')}
        >
          <CalendarIcon className="text-[#5b5150]" aria-hidden />
          {value ? format(value, 'd MMM yyyy') : <span>Pick a date</span>}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-auto p-0">
        <Calendar mode="single" selected={value} onSelect={onSelect} initialFocus />
      </PopoverContent>
    </Popover>
  );

  return (
    <div className="analytics-dashboard space-y-6">
      {header}

      <section aria-labelledby="analytics-filters-title" className="rounded-2xl border border-[#ece3df] bg-white p-5">
        <div className="flex items-center justify-between gap-3">
          <h2 id="analytics-filters-title" className="text-lg font-semibold text-[#1f1a1a]">Filters</h2>
          <Button variant="ghost" size="sm" onClick={handleResetFilters}>
            Reset filters
          </Button>
        </div>
        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1.5">
            <label htmlFor="filter-start" className="text-sm font-medium text-[#1f1a1a]">Start date</label>
            {dateButton(filters.dateRange.start, 'start', (date) => handleDateRangeChange(date, filters.dateRange.end))}
          </div>
          <div className="space-y-1.5">
            <label htmlFor="filter-end" className="text-sm font-medium text-[#1f1a1a]">End date</label>
            {dateButton(filters.dateRange.end, 'end', (date) => handleDateRangeChange(filters.dateRange.start, date))}
          </div>
          <div className="space-y-1.5">
            <label htmlFor="filter-provider" className="text-sm font-medium text-[#1f1a1a]">API provider</label>
            <Select value={filters.provider} onValueChange={handleProviderChange}>
              <SelectTrigger id="filter-provider">
                <SelectValue placeholder="Select provider" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All providers</SelectItem>
                <SelectItem value="datapro">Datapro (NIN)</SelectItem>
                <SelectItem value="verifydata">VerifyData (CAC)</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <label htmlFor="filter-status" className="text-sm font-medium text-[#1f1a1a]">Status</label>
            <Select value={filters.status} onValueChange={handleStatusChange}>
              <SelectTrigger id="filter-status">
                <SelectValue placeholder="Select status" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All statuses</SelectItem>
                <SelectItem value="success">Success</SelectItem>
                <SelectItem value="failure">Failure</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
      </section>

      {loading && !summary ? (
        <div className="space-y-6">
          <SkeletonCards count={4} label="Loading analytics" />
          <div className="h-72 animate-pulse rounded-2xl bg-[#efe7e3] motion-reduce:animate-none" aria-hidden />
        </div>
      ) : (
        <>
          <MetricsOverview summary={summary} loading={loading} />

          <CostTracker
            data={costTracking}
            budgetConfig={budgetConfig}
            onUpdateBudget={async (config) => {
              await updateBudgetConfig(config);
              refetchBudget();
            }}
            loading={loading || budgetLoading}
          />

          <UsageCharts data={dailyUsage} loading={loading} />

          <UserAttributionTable data={userAttribution} />

          <AuditLogsViewer filters={filters} />

          <ReportGenerator
            data={{
              summary: summary || undefined,
              usageData: dailyUsage && dailyUsage.length > 0 ? dailyUsage : undefined,
              brokerUsage: userAttribution && userAttribution.length > 0 ? userAttribution : undefined,
              auditLogs: auditLogs && auditLogs.length > 0 ? auditLogs : undefined
            }}
            currentUser={{
              // Reports name the person who made them (AN-20)
              email: user?.email ?? 'unknown',
              displayName: user?.name || user?.email || 'Unknown user'
            }}
          />
        </>
      )}

      {lastUpdated && (
        <p className="text-center text-[13px] text-[#8a7d7a]">
          Last updated: {lastUpdated.toLocaleString('en-NG', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' })}
        </p>
      )}
    </div>
  );
};

export default AdminAnalyticsDashboard;
