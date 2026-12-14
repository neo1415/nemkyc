import type React from 'react';
import {
  LineChart,
  Line,
  BarChart,
  Bar,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
} from 'recharts';
import type { UsageDataPoint } from '../../types/analytics';
import { SectionCard } from '../common/StaffCards';
import { CHART, formatNaira, shortDate } from './chartTheme';
import { BRAND } from '@/theme/brand';

interface UsageChartsProps {
  data: UsageDataPoint[];
  loading?: boolean;
}

const axisProps = {
  tickLine: false,
  tick: CHART.axis,
} as const;

const legendStyle = { fontSize: 13, color: BRAND.mutedForeground, paddingTop: 8 };

const ChartBox: React.FC<{ label: string; children: React.ReactElement }> = ({ label, children }) => (
  <div className="h-[260px] md:h-[300px]" role="img" aria-label={label}>
    <ResponsiveContainer width="100%" height="100%">
      {children}
    </ResponsiveContainer>
  </div>
);

/**
 * Usage over the chosen period: calls per day, cost per day, success against failure, and cost trend.
 * Datapro is NEM red, VerifyData warm grey.
 * Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 10.1, 10.2, 10.3
 */
export function UsageCharts({ data, loading }: UsageChartsProps) {
  if (loading) {
    return (
      <div role="status" aria-live="polite" className="grid gap-4 md:grid-cols-2">
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="h-[320px] animate-pulse rounded-2xl bg-sunken motion-reduce:animate-none">
            <span className="sr-only">Loading...</span>
          </div>
        ))}
      </div>
    );
  }

  if (!data || data.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-input bg-white px-6 py-10 text-center text-[15px] text-muted-foreground">
        <p className="font-semibold text-foreground">No chart data available</p>
        <p className="mt-1">There were no verification calls on any day in this period.</p>
      </div>
    );
  }

  const totalSuccess = data.reduce((sum, d) => sum + d.successCount, 0);
  const totalFailure = data.reduce((sum, d) => sum + d.failureCount, 0);
  const totalOutcomes = totalSuccess + totalFailure;
  const successShare = totalOutcomes > 0 ? (totalSuccess / totalOutcomes) * 100 : 0;
  const failureShare = totalOutcomes > 0 ? 100 - successShare : 0;
  const tooltipNaira = (value: number) => formatNaira(value);

  return (
    <div className="grid gap-4 md:grid-cols-2" data-testid="usage-charts">
      <SectionCard title="Daily API calls" description="Calls to each provider per day." className="md:col-span-2">
        <ChartBox label="Line chart of daily API calls for Datapro and VerifyData">
          <LineChart data={data} margin={{ top: 4, right: 8, bottom: 0, left: -12 }}>
            <CartesianGrid vertical={false} stroke={CHART.grid} />
            <XAxis dataKey="date" tickFormatter={shortDate} axisLine={{ stroke: CHART.grid }} minTickGap={16} {...axisProps} />
            <YAxis allowDecimals={false} axisLine={false} {...axisProps} />
            <Tooltip labelFormatter={(label) => shortDate(String(label))} contentStyle={CHART.tooltip} />
            <Legend wrapperStyle={legendStyle} iconType="plainline" />
            <Line type="monotone" dataKey="dataproCalls" stroke={CHART.primary} name="Datapro (NIN)" strokeWidth={2} dot={false} />
            <Line type="monotone" dataKey="verifydataCalls" stroke={CHART.secondary} name="VerifyData (CAC)" strokeWidth={2} dot={false} />
          </LineChart>
        </ChartBox>
      </SectionCard>

      <SectionCard title="Cost comparison" description="What each provider cost per day.">
        <ChartBox label="Bar chart of daily cost for Datapro and VerifyData">
          <BarChart data={data} margin={{ top: 4, right: 8, bottom: 0, left: 4 }}>
            <CartesianGrid vertical={false} stroke={CHART.grid} />
            <XAxis dataKey="date" tickFormatter={shortDate} axisLine={{ stroke: CHART.grid }} minTickGap={16} {...axisProps} />
            <YAxis tickFormatter={formatNaira} axisLine={false} width={72} {...axisProps} />
            <Tooltip formatter={tooltipNaira} labelFormatter={(label) => shortDate(String(label))} contentStyle={CHART.tooltip} cursor={CHART.cursor} />
            <Legend wrapperStyle={legendStyle} iconType="square" />
            <Bar dataKey="dataproCost" fill={CHART.primary} name="Datapro cost" radius={[4, 4, 0, 0]} maxBarSize={24} />
            <Bar dataKey="verifydataCost" fill={CHART.secondary} name="VerifyData cost" radius={[4, 4, 0, 0]} maxBarSize={24} />
          </BarChart>
        </ChartBox>
      </SectionCard>

      <SectionCard title="Cost trends" description="Total cost per day, split by provider.">
        <ChartBox label="Stacked area chart of daily cost for Datapro and VerifyData">
          <AreaChart data={data} margin={{ top: 4, right: 8, bottom: 0, left: 4 }}>
            <CartesianGrid vertical={false} stroke={CHART.grid} />
            <XAxis dataKey="date" tickFormatter={shortDate} axisLine={{ stroke: CHART.grid }} minTickGap={16} {...axisProps} />
            <YAxis tickFormatter={formatNaira} axisLine={false} width={72} {...axisProps} />
            <Tooltip formatter={tooltipNaira} labelFormatter={(label) => shortDate(String(label))} contentStyle={CHART.tooltip} />
            <Legend wrapperStyle={legendStyle} iconType="square" />
            <Area type="monotone" dataKey="dataproCost" stackId="1" stroke={CHART.primary} fill={CHART.primary} fillOpacity={0.25} name="Datapro cost" />
            <Area type="monotone" dataKey="verifydataCost" stackId="1" stroke={CHART.secondary} fill={CHART.secondary} fillOpacity={0.35} name="VerifyData cost" />
          </AreaChart>
        </ChartBox>
      </SectionCard>

      <SectionCard title="Success and failure" description="Calls whose details matched, against calls that failed." className="md:col-span-2">
        <div className="space-y-3">
          <div className="flex h-3 overflow-hidden rounded-full bg-muted" aria-hidden>
            <div className="h-full bg-success" style={{ width: `${successShare}%` }} />
            <div className="h-full bg-destructive" style={{ width: `${failureShare}%` }} />
          </div>
          <dl className="flex flex-wrap gap-x-8 gap-y-2 text-[15px]">
            <div className="flex items-center gap-2">
              <span className="h-2.5 w-2.5 rounded-full bg-success" aria-hidden />
              <dt className="text-muted-foreground">Success</dt>
              <dd className="font-semibold tabular-nums text-foreground">
                {totalSuccess.toLocaleString('en-NG')} ({successShare.toFixed(1)}%)
              </dd>
            </div>
            <div className="flex items-center gap-2">
              <span className="h-2.5 w-2.5 rounded-full bg-destructive" aria-hidden />
              <dt className="text-muted-foreground">Failure</dt>
              <dd className="font-semibold tabular-nums text-foreground">
                {totalFailure.toLocaleString('en-NG')} ({failureShare.toFixed(1)}%)
              </dd>
            </div>
          </dl>
        </div>
      </SectionCard>
    </div>
  );
}
