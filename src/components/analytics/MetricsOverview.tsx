import type { AnalyticsSummary } from '../../types/analytics';
import { StatTile, StatTileGrid } from '../common/StaffCards';
import { formatNaira } from './chartTheme';

interface MetricsOverviewProps {
  summary: AnalyticsSummary | null;
  loading?: boolean;
}

const formatChange = (value: number) => `${value >= 0 ? '+' : ''}${value.toFixed(1)}%`;

/** Change against the previous period, in plain words; no coloured arrows. */
const Change = ({ value }: { value: number }) => (
  <>
    <span className="font-medium text-muted-foreground">{formatChange(value)}</span> from last period
  </>
);

/**
 * The four headline numbers for the chosen period: calls, cost, success rate and calls per provider.
 * Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6
 */
export function MetricsOverview({ summary, loading }: MetricsOverviewProps) {
  if (loading) {
    return (
      <div role="status" aria-live="polite">
        <StatTileGrid>
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-[116px] animate-pulse rounded-2xl bg-sunken motion-reduce:animate-none">
              <span className="sr-only">Loading...</span>
            </div>
          ))}
        </StatTileGrid>
      </div>
    );
  }

  if (!summary) {
    return (
      <div className="rounded-2xl border border-dashed border-input bg-white px-6 py-8 text-center text-[15px] text-muted-foreground" data-testid="metrics-overview">
        <p className="font-semibold text-foreground">No data available</p>
        <p className="mt-1">There are no verification calls in this period. Try a wider date range.</p>
      </div>
    );
  }

  const comparison = summary.previousPeriodComparison || { callsChange: 0, costChange: 0, successRateChange: 0 };
  const totalCalls = summary.totalCalls || 0;
  const totalCost = summary.totalCost || 0;
  const successRate = summary.successRate || 0;
  const dataproCalls = summary.dataproCalls || 0;
  const verifydataCalls = summary.verifydataCalls || 0;

  return (
    <div className="space-y-2" data-testid="metrics-overview">
      <StatTileGrid>
        <StatTile label="Total API calls" value={totalCalls.toLocaleString('en-NG')} hint={<Change value={comparison.callsChange} />} />
        <StatTile label="Total cost" value={formatNaira(totalCost)} hint={<Change value={comparison.costChange} />} />
        <StatTile label="Success rate" value={`${successRate.toFixed(1)}%`} hint={<Change value={comparison.successRateChange} />} />
        <div className="col-span-2 min-w-0 rounded-2xl border border-border bg-white p-5 lg:col-span-1">
          <p className="text-sm font-medium text-muted-foreground">Calls by provider</p>
          <dl className="mt-2 space-y-1.5 text-[15px]">
            <div className="flex items-baseline justify-between gap-2">
              <dt className="truncate text-muted-foreground">Datapro (NIN)</dt>
              <dd className="font-semibold tabular-nums text-foreground">{dataproCalls.toLocaleString('en-NG')}</dd>
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <dt className="truncate text-muted-foreground">VerifyData (CAC)</dt>
              <dd className="font-semibold tabular-nums text-foreground">{verifydataCalls.toLocaleString('en-NG')}</dd>
            </div>
            {summary.documentAi && summary.documentAi.calls > 0 && (
              <div className="flex items-baseline justify-between gap-2" data-testid="document-ai-line">
                <dt className="truncate text-muted-foreground">Document AI (pages)</dt>
                <dd className="font-semibold tabular-nums text-foreground">{summary.documentAi.pages.toLocaleString('en-NG')}</dd>
              </div>
            )}
          </dl>
        </div>
      </StatTileGrid>
      {summary.availabilityRate !== undefined && (
        <p className="text-[13px] text-muted-foreground" data-testid="availability-line">
          Success rate counts calls where the details matched. Provider answered {summary.availabilityRate.toFixed(1)}% of calls
          {summary.cacheHits ? ` · ${summary.cacheHits.toLocaleString('en-NG')} served from cache` : ''}.
        </p>
      )}
    </div>
  );
}
