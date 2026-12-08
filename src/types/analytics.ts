/**
 * Analytics Dashboard Type Definitions
 * 
 * Type definitions for the API Analytics & Cost Tracking Dashboard
 */

export interface AnalyticsSummary {
  totalCalls: number;
  totalCost: number;
  successRate: number;
  failureRate: number;
  /** Share of provider calls that got an answer, whether or not the customer's details matched (AN-06). */
  availabilityRate?: number;
  /** Answers served from our own cache: no provider call, no cost (AN-18). */
  cacheHits?: number;
  /** Google Document AI reads (AN-30); cost is null until a price per page is set. */
  documentAi?: { calls: number; failedCalls: number; pages: number; cost: number | null };
  dataproCalls: number;
  dataproCost: number;
  verifydataCalls: number;
  verifydataCost: number;
  /** First and last Lagos day of the period, 'YYYY-MM-DD'. */
  periodStart: string;
  periodEnd: string;
  previousPeriodComparison: {
    callsChange: number;
    costChange: number;
    successRateChange: number;
  };
}

export interface UsageDataPoint {
  date: string;
  dataproCalls: number;
  verifydataCalls: number;
  totalCalls: number;
  dataproCost: number;
  verifydataCost: number;
  totalCost: number;
  successCount: number;
  failureCount: number;
}

export interface BrokerUsage {
  userId?: string; // Backend returns userId
  brokerId: string;
  userName: string; // Changed from brokerName - this is user attribution
  userEmail: string; // Changed from brokerEmail - this is user attribution
  userRole?: string;
  totalCalls: number;
  dataproCalls: number;
  verifydataCalls: number;
  totalCost: number;
  successRate: number;
  lastActivity: Date;
}

export interface AuditLogEntry {
  id: string;
  timestamp: Date | string;
  userId: string;
  userName: string;
  userType?: 'user' | 'customer' | 'system';
  userEmail?: string;
  provider: 'datapro' | 'verifydata' | string;
  verificationType: 'nin' | 'cac' | string;
  status: 'success' | 'failure' | 'pending' | string;
  cost: number;
  ipAddress: string;
  deviceInfo: string;
  errorMessage?: string | null;
  requestData?: Record<string, any> | null;
  responseData?: Record<string, any> | null;
}

export interface BudgetConfig {
  monthlyLimit: number;
  warningThreshold: number; // percentage (e.g., 80)
  criticalThreshold: number; // percentage (e.g., 100)
  notificationEnabled: boolean;
}

export interface FilterState {
  dateRange: {
    start: Date;
    end: Date;
  };
  provider: 'all' | 'datapro' | 'verifydata';
  status: 'all' | 'success' | 'failure';
  brokerId?: string;
}

export interface CostTrackingData {
  currentSpending: number;
  budgetLimit: number;
  utilization: number;
  projectedCost: number;
  alertLevel: 'normal' | 'warning' | 'critical';
  daysElapsed: number;
  daysInMonth: number;
}
