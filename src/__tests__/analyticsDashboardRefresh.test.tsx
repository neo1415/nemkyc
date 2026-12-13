// Analytics screen behaviour: Refresh asks the server again instead of showing a cached answer,
// the screen says when it last fetched (no background polling), and the overview shows the
// numbers added for AN-06, AN-18 and AN-30. See redesign/ANALYTICS-BUGS.md.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, renderHook, screen, waitFor } from '@testing-library/react';
import { useAnalyticsDashboard } from '../hooks/analytics/useAnalyticsDashboard';
import { MetricsOverview } from '../components/analytics/MetricsOverview';
import { analyticsAPI } from '../services/analytics/AnalyticsAPI';
import { queryCache } from '../services/analytics/queryOptimization';
import type { AnalyticsSummary, FilterState } from '../types/analytics';

vi.mock('../services/analytics/AnalyticsAPI', () => ({
  analyticsAPI: {
    fetchOverview: vi.fn(),
    fetchUserAttribution: vi.fn(),
    fetchCostTracking: vi.fn(),
    fetchDailyUsage: vi.fn(),
  },
}));

const filters: FilterState = {
  dateRange: { start: new Date(2026, 11, 1), end: new Date(2026, 11, 8) },
  provider: 'all',
  status: 'all',
};

const summary: AnalyticsSummary = {
  totalCalls: 5, totalCost: 250, successRate: 60, failureRate: 40,
  availabilityRate: 80, cacheHits: 1,
  documentAi: { calls: 2, failedCalls: 0, pages: 7, cost: null },
  dataproCalls: 3, dataproCost: 200, verifydataCalls: 2, verifydataCost: 50,
  periodStart: '2026-12-01', periodEnd: '2026-12-08',
  previousPeriodComparison: { callsChange: 0, costChange: 0, successRateChange: 0 },
};

describe('analytics dashboard hook (AN-19)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(analyticsAPI.fetchOverview).mockResolvedValue(summary);
    vi.mocked(analyticsAPI.fetchUserAttribution).mockResolvedValue([]);
    vi.mocked(analyticsAPI.fetchCostTracking).mockResolvedValue({} as never);
    vi.mocked(analyticsAPI.fetchDailyUsage).mockResolvedValue([]);
  });

  it('records when it fetched, and Refresh clears the cache before fetching again', async () => {
    const clear = vi.spyOn(queryCache, 'clear');
    const { result } = renderHook(() => useAnalyticsDashboard(filters));
    await waitFor(() => expect(result.current.lastUpdated).toBeInstanceOf(Date));
    expect(analyticsAPI.fetchOverview).toHaveBeenCalledTimes(1);
    expect(clear).not.toHaveBeenCalled(); // opening the page may use the cache

    await act(async () => { result.current.refetch(); });
    expect(clear).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(analyticsAPI.fetchOverview).toHaveBeenCalledTimes(2));
  });

  it('sends the chosen range, not just a month (AN-02)', async () => {
    renderHook(() => useAnalyticsDashboard(filters));
    await waitFor(() => expect(analyticsAPI.fetchOverview).toHaveBeenCalled());
    expect(analyticsAPI.fetchOverview).toHaveBeenCalledWith(undefined, {
      startDate: '2026-12-01', endDate: '2026-12-08', provider: 'all', status: 'all',
    });
  });
});

describe('overview numbers (AN-06, AN-18, AN-30)', () => {
  it('shows match rate with provider availability, cache hits and Document AI pages', () => {
    render(<MetricsOverview summary={summary} />);
    expect(screen.getByText('60.0%')).toBeInTheDocument();
    expect(screen.getByTestId('availability-line')).toHaveTextContent('Provider answered 80.0% of calls · 1 served from cache');
    expect(screen.getByTestId('document-ai-line')).toHaveTextContent('7');
  });

  it('shows neither line when the server did not send those numbers', () => {
    const { availabilityRate, cacheHits, documentAi, ...old } = summary;
    render(<MetricsOverview summary={old} />);
    expect(screen.queryByTestId('availability-line')).toBeNull();
    expect(screen.queryByTestId('document-ai-line')).toBeNull();
  });
});
