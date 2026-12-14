import React from 'react';
import { formatDisplayDateTime } from '../../utils/dateFormatter';
import { Link, Navigate } from 'react-router-dom';
import { BarChart, Bar, ResponsiveContainer, Tooltip, XAxis, YAxis, CartesianGrid } from 'recharts';
import { AlertTriangle, BarChart3, CheckCircle2, RefreshCw } from 'lucide-react';
import { Button } from '../../components/ui/button';
import { useAuth } from '../../contexts/AuthContext';
import {
  useAdminDashboardStats,
  useMonthlySubmissionData,
  useHealthStatus,
  useErrorRate,
  useAPIUsage,
  useSystemAlerts,
} from '../../hooks/useAdminDashboard';
import { rolesMatch, normalizeRole, hasAnyRole } from '../../utils/roleNormalization';
import { filterAccessibleClaimNavItems } from '../../config/claimAccessPolicy';
import { EmptyState, ErrorState, PageHeader, SkeletonCards, StatusPill } from '../../components/common/States';
import { BarList, SectionCard, StatTile, StatTileGrid } from '../../components/common/StaffCards';
import { BRAND } from '@/theme/brand';

const num = (value: number | undefined) => (value ?? 0).toLocaleString('en-NG');

const linkClass =
  'rounded font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40';

/** Where the "Open" link of a recent submission goes (same mapping as before the redesign). */
function submissionTableUrl(collection: string): string {
  if (collection === 'partners-kyc' || collection === 'partnersCDD') return '/admin/cdd/partners';
  if (collection === 'agents-kyc' || collection === 'agentsCDD') return '/admin/cdd/agents';
  if (collection === 'brokers-kyc') return '/admin/cdd/brokers';
  if (collection === 'individual-kyc') return '/admin/cdd/individual';
  if (collection === 'corporate-kyc') return '/admin/cdd/corporate';
  if (collection === 'Individual-kyc-form') return '/admin/kyc/individual';
  if (collection === 'corporate-kyc-form') return '/admin/kyc/corporate';
  return `/admin/${collection}`;
}

function statusTone(status: string): 'success' | 'warning' | 'danger' | 'info' | 'neutral' {
  const value = status.toLowerCase();
  if (value === 'approved' || value === 'completed') return 'success';
  if (value === 'pending') return 'warning';
  if (value === 'rejected' || value === 'cancelled' || value === 'declined') return 'danger';
  if (value === 'processing') return 'info';
  return 'neutral';
}

const sentenceCase = (text: string) => (text ? text.charAt(0).toUpperCase() + text.slice(1).replace(/[_-]+/g, ' ') : text);

const LinkRow: React.FC<{ links: Array<{ label: string; href: string }> }> = ({ links }) => (
  <span className="flex flex-wrap gap-x-3 gap-y-1">
    {links.map((link) => (
      <Link key={link.href} to={link.href} className={linkClass}>
        {link.label}
      </Link>
    ))}
  </span>
);

const AttentionItem: React.FC<{ tone: 'warning' | 'danger'; title: string; children?: React.ReactNode }> = ({ tone, title, children }) => (
  <li className="flex gap-3 px-5 py-4">
    <AlertTriangle className={tone === 'danger' ? 'mt-0.5 h-5 w-5 shrink-0 text-destructive' : 'mt-0.5 h-5 w-5 shrink-0 text-warning'} aria-hidden />
    <div className="min-w-0 text-[15px]">
      <p className="font-medium text-foreground">{title}</p>
      {children && <div className="mt-1 text-sm text-muted-foreground">{children}</div>}
    </div>
  </li>
);

const MAX_CLAIM_LINKS = 6;

const AdminDashboard: React.FC = () => {
  const { user } = useAuth();
  const canAccessAdminDashboard = Boolean(user && !rolesMatch(user.role, 'default') && !rolesMatch(user.role, 'broker'));

  const {
    data: stats,
    isLoading: statsLoading,
    isFetching: statsFetching,
    error: statsError,
    refetch: refetchStats,
  } = useAdminDashboardStats(canAccessAdminDashboard ? user?.role || '' : '', user?.assignedClaimCollections);

  const {
    data: monthlyData,
    isLoading: monthlyLoading,
    error: monthlyError,
    refetch: refetchMonthly,
  } = useMonthlySubmissionData(canAccessAdminDashboard ? user?.role || '' : '', user?.assignedClaimCollections);

  // Health widgets call admin-only routes, and usage is super admin only (audit F5/AN-29).
  const canViewHealth = canAccessAdminDashboard && hasAnyRole(user?.role, ['admin', 'super admin']);
  const canViewUsage = canAccessAdminDashboard && normalizeRole(user?.role) === 'super admin';

  const { data: healthStatus, isLoading: healthLoading, refetch: refetchHealth } = useHealthStatus(canViewHealth);
  const { data: errorRate, isLoading: errorRateLoading, refetch: refetchErrorRate } = useErrorRate(24, canViewHealth);
  const { data: apiUsage, isLoading: apiUsageLoading, refetch: refetchAPIUsage } = useAPIUsage('day', canViewUsage);
  const { data: alerts, refetch: refetchAlerts } = useSystemAlerts(canViewHealth);

  if (!canAccessAdminDashboard) {
    return <Navigate to="/dashboard" replace />;
  }

  const handleRefresh = () => {
    refetchStats();
    refetchMonthly();
    if (canViewHealth) {
      refetchHealth();
      refetchErrorRate();
      refetchAlerts();
    }
    if (canViewUsage) refetchAPIUsage();
  };

  const userRole = user?.role;
  const isSuperAdmin = normalizeRole(userRole) === 'super admin';
  const canViewKYCCDD = hasAnyRole(userRole, ['compliance', 'admin', 'super admin']);
  const canViewClaims = hasAnyRole(userRole, ['claims', 'admin', 'super admin']);
  const claimLinks = canViewClaims ? filterAccessibleClaimNavItems(user) : [];

  const header = (
    <PageHeader
      title="Dashboard"
      description={
        canViewClaims && !canViewKYCCDD
          ? 'Claims you can see, and what is waiting for a decision.'
          : !canViewClaims && canViewKYCCDD
            ? 'KYC, CDD and NFIU submissions you can see.'
            : 'Submissions across the forms you can see, and what needs attention.'
      }
      actions={
        <>
          {isSuperAdmin && (
            <Button asChild variant="ghost" size="sm" className="text-primary">
              <Link to="/admin/analytics">
                <BarChart3 aria-hidden />
                Analytics
              </Link>
            </Button>
          )}
          <Button variant="outline" size="sm" onClick={handleRefresh} disabled={statsFetching}>
            <RefreshCw className={statsFetching ? 'animate-spin motion-reduce:animate-none' : undefined} aria-hidden />
            {statsFetching ? 'Refreshing…' : 'Refresh'}
          </Button>
        </>
      }
    />
  );

  if ((statsLoading || monthlyLoading) && !stats && !monthlyData) {
    return (
      <div className="space-y-6">
        {header}
        <SkeletonCards count={4} label="Loading dashboard" />
        <div className="grid gap-6 lg:grid-cols-2" aria-hidden>
          <div className="h-72 animate-pulse rounded-2xl bg-sunken motion-reduce:animate-none" />
          <div className="h-72 animate-pulse rounded-2xl bg-sunken motion-reduce:animate-none" />
        </div>
      </div>
    );
  }

  if (statsError || monthlyError || !stats) {
    return (
      <div className="space-y-6">
        {header}
        <ErrorState title="The dashboard didn’t load" onRetry={handleRefresh} />
      </div>
    );
  }

  const months = monthlyData ?? stats.monthlyData;
  const thisMonth = months[months.length - 1];
  const lastMonth = months[months.length - 2];

  const families: Array<{ label: string; value: number; hint?: React.ReactNode }> = [];
  if (canViewKYCCDD) {
    families.push({
      label: 'KYC',
      value: stats.kycForms,
      hint: <LinkRow links={[{ label: 'Individual', href: '/admin/kyc/individual' }, { label: 'Corporate', href: '/admin/kyc/corporate' }]} />,
    });
    families.push({
      label: 'CDD',
      value: stats.cddForms,
      hint: (
        <LinkRow
          links={[
            { label: 'Individual', href: '/admin/cdd/individual' },
            { label: 'Corporate', href: '/admin/cdd/corporate' },
            { label: 'Partners', href: '/admin/cdd/partners' },
            { label: 'Agents', href: '/admin/cdd/agents' },
            { label: 'Brokers', href: '/admin/cdd/brokers' },
          ]}
        />
      ),
    });
    families.push({
      label: 'NFIU',
      value: stats.nfiuForms,
      hint: <LinkRow links={[{ label: 'Individual', href: '/admin/nfiu/individual' }, { label: 'Corporate', href: '/admin/nfiu/corporate' }]} />,
    });
  }
  if (canViewClaims) {
    families.push({
      label: 'Claims',
      value: stats.claimsForms,
      hint: `${num(stats.pendingClaims)} pending, ${num(stats.approvedClaims)} approved`,
    });
  }
  families.sort((a, b) => b.value - a.value);

  const errorPercent = parseFloat(errorRate?.errorRatePercent || '0');
  const healthDown = canViewHealth && (healthStatus?.status === 'down' || healthStatus?.status === 'error');
  const highErrorRate = canViewHealth && errorPercent > 5;
  const alertCount = canViewHealth ? alerts?.length ?? 0 : 0;
  const pendingClaims = canViewClaims ? stats.pendingClaims : 0;
  const attentionCount = (pendingClaims > 0 ? 1 : 0) + (alertCount > 0 ? 1 : 0) + (healthDown ? 1 : 0) + (highErrorRate ? 1 : 0);
  const showAttention = canViewClaims || canViewHealth;

  const noSubmissions = stats.totalSubmissions === 0;

  return (
    <div className="space-y-6">
      {header}

      {stats.failedCollections.length > 0 && (
        <div role="status" className="flex gap-3 rounded-2xl border border-warning-line bg-warning-soft p-4 text-[15px] text-foreground">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-warning" aria-hidden />
          <p>
            Some numbers are incomplete: we couldn’t read {stats.failedCollections.join(', ')}. Use Refresh to try again.
          </p>
        </div>
      )}

      <StatTileGrid>
        <StatTile label="Total submissions" value={num(stats.totalSubmissions)} hint="All forms you can see" />
        <StatTile
          label="This month"
          value={num(thisMonth?.submissions)}
          hint={lastMonth ? `${num(lastMonth.submissions)} in ${lastMonth.month}` : 'Submitted this month'}
        />
        {canViewClaims && <StatTile label="Pending claims" value={num(stats.pendingClaims)} hint="Waiting for a decision" />}
        {canViewClaims && <StatTile label="Approved claims" value={num(stats.approvedClaims)} hint="Offer accepted or later" />}
        {isSuperAdmin && <StatTile label="Total users" value={num(stats.totalUsers)} hint="All accounts" />}
      </StatTileGrid>

      {showAttention && (
        <SectionCard id="attention" title="Needs attention" flush>
          {attentionCount === 0 ? (
            <p className="flex items-center gap-2 px-5 pb-5 text-[15px] text-muted-foreground">
              <CheckCircle2 className="h-5 w-5 text-success" aria-hidden />
              Nothing needs your attention right now.
            </p>
          ) : (
            <ul className="divide-y divide-border border-t border-border">
              {pendingClaims > 0 && (
                <AttentionItem tone="warning" title={`${num(pendingClaims)} ${pendingClaims === 1 ? 'claim is' : 'claims are'} waiting for a decision`}>
                  {claimLinks.length > 0 && (
                    <>
                      <LinkRow links={claimLinks.slice(0, MAX_CLAIM_LINKS).map((item) => ({ label: item.name, href: item.href }))} />
                      {claimLinks.length > MAX_CLAIM_LINKS && (
                        <p className="mt-1">The other {claimLinks.length - MAX_CLAIM_LINKS} claim tables are under Claims Forms in the menu.</p>
                      )}
                    </>
                  )}
                </AttentionItem>
              )}
              {healthDown && <AttentionItem tone="danger" title="NIN and CAC checks are not working">{healthStatus?.message}</AttentionItem>}
              {highErrorRate && (
                <AttentionItem tone={errorPercent > 10 ? 'danger' : 'warning'} title={`${errorRate?.errorRatePercent}% of API calls failed in the last 24 hours`}>
                  {num(errorRate?.failed)} of {num(errorRate?.total)} calls failed.
                </AttentionItem>
              )}
              {alertCount > 0 && alerts && (
                <AttentionItem tone={alerts.some((a) => a.severity === 'critical') ? 'danger' : 'warning'} title={`${alertCount} system ${alertCount === 1 ? 'alert' : 'alerts'}`}>
                  {alerts[0].message}
                  {alertCount > 1 && ` (and ${alertCount - 1} more)`}
                </AttentionItem>
              )}
            </ul>
          )}
        </SectionCard>
      )}

      {noSubmissions ? (
        <EmptyState
          title="No submissions yet"
          description="When customers send forms you can see, the numbers and recent submissions show up here."
        />
      ) : (
        <div className="grid gap-6 lg:grid-cols-2">
          <SectionCard id="by-form" title="Submissions by form" description="All time, for the forms you can see.">
            <BarList items={families} />
          </SectionCard>

          <SectionCard id="by-month" title="Submissions by month" description="The last six months, Lagos time.">
            <div className="h-64" role="img" aria-label={`Submissions by month: ${months.map((m) => `${m.month} ${m.submissions}`).join(', ')}`}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={months} margin={{ top: 4, right: 4, bottom: 0, left: -16 }}>
                  <CartesianGrid vertical={false} stroke={BRAND.border} />
                  <XAxis dataKey="month" tickLine={false} axisLine={{ stroke: BRAND.border }} tick={{ fill: BRAND.mutedForeground, fontSize: 13 }} />
                  <YAxis allowDecimals={false} tickLine={false} axisLine={false} tick={{ fill: BRAND.mutedForeground, fontSize: 13 }} />
                  <Tooltip
                    cursor={{ fill: BRAND.accent }}
                    formatter={(value: number) => [value.toLocaleString('en-NG'), 'Submissions']}
                    contentStyle={{ borderRadius: 12, borderColor: BRAND.border, fontSize: 13 }}
                  />
                  <Bar dataKey="submissions" fill={BRAND.primary} radius={[6, 6, 0, 0]} maxBarSize={40} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </SectionCard>
        </div>
      )}

      {canViewHealth && (
        <SectionCard id="health" title="System health" description="The NIN and CAC services the forms use.">
          <dl className="grid gap-4 sm:grid-cols-3">
            <div>
              <dt className="text-sm text-muted-foreground">API status</dt>
              <dd className="mt-1 flex items-center gap-2">
                {healthLoading && !healthStatus ? (
                  <span className="text-[15px] text-subtle">Checking…</span>
                ) : healthStatus?.status === 'up' ? (
                  <>
                    <StatusPill tone="success">Online</StatusPill>
                    {healthStatus.responseTime != null && <span className="text-[13px] text-subtle">{healthStatus.responseTime} ms</span>}
                  </>
                ) : healthStatus?.status === 'down' || healthStatus?.status === 'error' ? (
                  <StatusPill tone="danger">Offline</StatusPill>
                ) : healthStatus?.status === 'not_configured' ? (
                  <StatusPill tone="neutral">Not configured</StatusPill>
                ) : (
                  <StatusPill tone="neutral">Unknown</StatusPill>
                )}
              </dd>
            </div>
            <div>
              <dt className="text-sm text-muted-foreground">Failed calls, last 24 hours</dt>
              <dd className="mt-1 text-[15px] text-foreground">
                {errorRateLoading && !errorRate ? (
                  <span className="text-subtle">Checking…</span>
                ) : (
                  <>
                    <span className="font-semibold tabular-nums">{errorRate?.errorRatePercent || '0.00'}%</span>{' '}
                    <span className="text-[13px] text-subtle">
                      ({num(errorRate?.failed)} of {num(errorRate?.total)})
                    </span>
                  </>
                )}
              </dd>
            </div>
            {canViewUsage && (
              <div>
                <dt className="text-sm text-muted-foreground">API calls, all time</dt>
                <dd className="mt-1 text-[15px] text-foreground">
                  {apiUsageLoading && !apiUsage ? (
                    <span className="text-subtle">Checking…</span>
                  ) : (
                    <>
                      <span className="font-semibold tabular-nums">{num(apiUsage?.calls)}</span>{' '}
                      <span className="text-[13px] text-subtle">
                        (₦{(apiUsage?.cost || 0).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })})
                      </span>
                    </>
                  )}
                </dd>
              </div>
            )}
          </dl>
        </SectionCard>
      )}

      {stats.recentSubmissions.length > 0 && (
        <SectionCard id="recent" title="Recent submissions" description="The five newest you can see." flush>
          <ul className="divide-y divide-border border-t border-border">
            {stats.recentSubmissions.map((submission) => (
              <li key={`${submission.collection}-${submission.id}`} className="flex flex-col gap-2 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="truncate text-[15px] font-medium text-foreground">{submission.formType}</p>
                  <p className="truncate text-sm text-muted-foreground">
                    {submission.submittedBy} ·{' '}
                    {formatDisplayDateTime(submission.timestamp)}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-3">
                  {submission.status && submission.collection.includes('claims') && (
                    <StatusPill tone={statusTone(submission.status)}>{sentenceCase(submission.status)}</StatusPill>
                  )}
                  <Button asChild variant="outline" size="sm">
                    <Link to={submissionTableUrl(submission.collection)} aria-label={`Open ${submission.formType} table`}>
                      Open
                    </Link>
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </SectionCard>
      )}
    </div>
  );
};

export default AdminDashboard;
