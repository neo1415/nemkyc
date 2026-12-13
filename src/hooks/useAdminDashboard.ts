import { useQuery } from '@tanstack/react-query';
import { api } from '../api/client';
import {
  summariseSubmissions,
  type SubmissionRecord,
  type SubmissionStats,
} from '../utils/submissionStats';

export interface DashboardStats extends SubmissionStats {
  totalUsers: number;
  /** Collections that could not be read (permission, network or index error); their counts are missing. */
  failedCollections: string[];
}

export interface HealthStatus {
  service: string;
  status: 'up' | 'down' | 'not_configured' | 'error' | 'unknown';
  message: string;
  timestamp: Date;
  responseTime?: number;
  errorCode?: string;
  /** Each provider's own status (datapro, verifydata); `status` above is the worst of them. */
  services?: Record<string, Omit<HealthStatus, 'services'>>;
}

export interface ErrorRateStats {
  errorRate: number;
  errorRatePercent: string;
  total: number;
  failed: number;
  hours: number;
}

export interface APIUsageStats {
  calls: number;
  cost: number;
  period: 'day' | 'month';
}

export interface SystemAlert {
  id: string;
  type: string;
  service: string;
  message: string;
  timestamp: Date;
  severity: 'critical' | 'warning' | 'info';
  acknowledged: boolean;
  details?: any;
}

// Every number comes from the same records, the same collection list (the submission catalog)
// and the same rules (src/utils/submissionStats.ts). The server sends only the fields those rules
// read, from the collections this staff member may see (audit P-02); a collection it could not
// read is reported, not counted as 0 (AN-29).
interface DashboardRecordsResponse {
  records: SubmissionRecord[];
  failedCollections: string[];
  totalUsers: number;
}

const fetchDashboardStats = async (): Promise<DashboardStats> => {
  const { records, failedCollections, totalUsers } = await api.get<DashboardRecordsResponse>('/api/dashboard/submission-records');
  return {
    ...summariseSubmissions(records),
    totalUsers,
    failedCollections,
  };
};

// React Query hooks
export const useAdminDashboardStats = (userRole: string, assignedClaims?: string[] | null) => {
  return useQuery({
    queryKey: ['adminDashboardStats', userRole, assignedClaims ?? null],
    queryFn: fetchDashboardStats,
    enabled: !!userRole,
    staleTime: 1000 * 60 * 5, // 5 minutes cache
    gcTime: 1000 * 60 * 10, // 10 minutes garbage collection
    retry: 1, // Only retry once on failure
    retryDelay: 1000, // 1 second retry delay
  });
};

/** The six-month chart; shares the stats query, so the documents are read once. */
export const useMonthlySubmissionData = (userRole: string, assignedClaims?: string[] | null) => {
  return useQuery({
    queryKey: ['adminDashboardStats', userRole, assignedClaims ?? null],
    queryFn: fetchDashboardStats,
    enabled: !!userRole,
    staleTime: 1000 * 60 * 5,
    gcTime: 1000 * 60 * 10,
    retry: 1,
    retryDelay: 1000,
    select: (stats: DashboardStats) => stats.monthlyData,
  });
};


// ============= HEALTH MONITORING HOOKS =============

/**
 * Fetch API health status
 */
const fetchHealthStatus = async (): Promise<HealthStatus> => {
  const response = await api.get('/api/health/status');
  return response;
};

/**
 * Fetch error rate statistics
 */
const fetchErrorRate = async (hours: number = 24): Promise<ErrorRateStats> => {
  const response = await api.get(`/api/health/error-rate?hours=${hours}`);
  return response;
};

/**
 * Fetch API usage statistics
 */
const fetchAPIUsage = async (period: 'day' | 'month' = 'day'): Promise<APIUsageStats> => {
  const response = await api.get(`/api/health/usage?period=${period}`);
  return response;
};

/**
 * Fetch unacknowledged alerts
 */
const fetchAlerts = async (): Promise<SystemAlert[]> => {
  const response = await api.get('/api/health/alerts');
  return response.alerts;
};

/**
 * Hook to get API health status
 */
export const useHealthStatus = (enabled = true) => {
  return useQuery({
    queryKey: ['healthStatus'],
    queryFn: fetchHealthStatus,
    enabled,
    staleTime: 1000 * 60, // 1 minute cache
    gcTime: 1000 * 60 * 5, // 5 minutes garbage collection
    retry: 1,
    retryDelay: 1000,
    refetchInterval: 1000 * 60 * 5, // Refetch every 5 minutes
  });
};

/**
 * Hook to get error rate statistics
 */
export const useErrorRate = (hours: number = 24, enabled = true) => {
  return useQuery({
    queryKey: ['errorRate', hours],
    queryFn: () => fetchErrorRate(hours),
    enabled,
    staleTime: 1000 * 60 * 5, // 5 minutes cache
    gcTime: 1000 * 60 * 10, // 10 minutes garbage collection
    retry: 1,
    retryDelay: 1000,
  });
};

/**
 * Hook to get API usage statistics
 */
export const useAPIUsage = (period: 'day' | 'month' = 'day', enabled = true) => {
  return useQuery({
    queryKey: ['apiUsage', period],
    queryFn: () => fetchAPIUsage(period),
    enabled,
    staleTime: 1000 * 60 * 5, // 5 minutes cache
    gcTime: 1000 * 60 * 10, // 10 minutes garbage collection
    retry: 1,
    retryDelay: 1000,
  });
};

/**
 * Hook to get system alerts
 */
export const useSystemAlerts = (enabled = true) => {
  return useQuery({
    queryKey: ['systemAlerts'],
    queryFn: fetchAlerts,
    enabled,
    staleTime: 1000 * 60, // 1 minute cache
    gcTime: 1000 * 60 * 5, // 5 minutes garbage collection
    retry: 1,
    retryDelay: 1000,
    refetchInterval: 1000 * 60 * 2, // Refetch every 2 minutes
  });
};
