import React, { useEffect, useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import {
  LayoutDashboard,
  Users,
  ScrollText,
  UserCheck,
  Building2,
  FileStack,
  ChevronDown,
  X,
  UserRound,
  Shield,
  IdCard,
  FileEdit,
  LifeBuoy,
  ListChecks,
  Settings,
  Phone,
  type LucideIcon,
} from 'lucide-react';
import { cn } from '../../lib/utils';
import { useAuth } from '../../contexts/AuthContext';
import { normalizeRole } from '../../utils/roleNormalization';
import { canOpen } from '../../config/staffAccess';
import { filterAccessibleClaimNavItems } from '../../config/claimAccessPolicy';
import { CMS_SUBMISSION_AREAS, canOpenCmsArea, cmsListPath } from '../../config/cmsSubmissions';
import logoImage from '../../assets/nem-logo-small.webp';
import { supportApi } from '../../services/supportApi';

/**
 * Tickets not yet resolved, for the Support badge. Refreshed on each page change, when a ticket
 * changes on this screen, and every two minutes. Null until known (or when it cannot be loaded).
 */
export function useOpenSupportCount(enabled: boolean, pathname: string): number | null {
  const [count, setCount] = useState<number | null>(null);
  useEffect(() => {
    if (!enabled) return undefined;
    let live = true;
    const load = () => supportApi.summary().then((s) => { if (live) setCount(s.unresolved); }).catch(() => {});
    load();
    const timer = window.setInterval(load, 120_000);
    window.addEventListener('support-tickets-changed', load);
    return () => { live = false; window.clearInterval(timer); window.removeEventListener('support-tickets-changed', load); };
  }, [enabled, pathname]);
  return enabled ? count : null;
}

/**
 * Sidebar sections per role. 'admin' and 'super admin' see everything; 'claims' sees only the
 * claims queue and its unit's claim collections; 'compliance' sees only KYC / CDD / NFIU tables.
 */
export function resolveSidebarAccess(rawRole: string | undefined) {
  const role = normalizeRole(rawRole);
  return {
    role,
    canViewUsers: canOpen(role, 'users'),
    canViewEvents: canOpen(role, 'events'),
    canViewClaims: canOpen(role, 'claims'),
    canViewKYCCDD: canOpen(role, 'kycCdd'),
    canViewIdentityCollection: canOpen(role, 'identity'),
    // Support tickets: admins and super admins reply; only super admins are emailed.
    canViewSupport: canOpen(role, 'support'),
    canViewRemediation: canOpen(role, 'remediation'),
    canViewSettings: canOpen(role, 'settings'),
    // The Form CMS editor is open to every staff role (drafts); compliance approves, admins publish.
    // It does not depend on which submission tables the role sees.
    canViewFormCms: canOpen(role, 'staff'),
  };
}

interface AdminSidebarProps {
  open: boolean;
  onClose: () => void;
}

interface LinkItem {
  name: string;
  href: string;
  icon?: LucideIcon;
  /** A count shown at the end of the link, e.g. open support tickets. */
  badge?: number | null;
  badgeLabel?: string;
}

const linkClass = (isActive: boolean, nested = false) =>
  cn(
    'flex min-h-[40px] items-center gap-3 rounded-lg text-[14px] font-medium transition-colors',
    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40',
    nested ? 'pl-10 pr-3' : 'px-3',
    isActive ? 'bg-[#f8e9e9] text-primary' : 'text-[#3a3a3a] hover:bg-[#f9f1f1] hover:text-[#1a1a1a]',
  );

const SideLink: React.FC<{ item: LinkItem; nested?: boolean; onNavigate: () => void }> = ({ item, nested, onNavigate }) => {
  const Icon = item.icon;
  return (
    <NavLink to={item.href} end={item.href === '/admin'} onClick={onNavigate} className={({ isActive }) => linkClass(isActive, nested)}>
      {Icon && <Icon className="h-[18px] w-[18px] shrink-0" aria-hidden />}
      <span className="truncate">{item.name}</span>
      {item.badge ? (
        <span className="ml-auto rounded-full bg-[#822627] px-2 py-0.5 text-xs font-semibold text-white" data-testid="support-badge">
          {item.badge > 99 ? '99+' : item.badge}<span className="sr-only"> {item.badgeLabel}</span>
        </span>
      ) : null}
    </NavLink>
  );
};

/** A folding group of form tables. Opens by itself when the current page is inside it. */
const Group: React.FC<{ name: string; icon: LucideIcon; items: LinkItem[]; pathname: string; onNavigate: () => void }> = ({
  name,
  icon: Icon,
  items,
  pathname,
  onNavigate,
}) => {
  const containsCurrent = items.some((item) => pathname === item.href || pathname.startsWith(`${item.href}/`));
  const [open, setOpen] = useState(containsCurrent);
  useEffect(() => {
    if (containsCurrent) setOpen(true);
  }, [containsCurrent]);
  const id = `sidebar-group-${name.replace(/\W+/g, '-').toLowerCase()}`;

  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((value) => !value)}
        className={cn(linkClass(false), 'w-full', containsCurrent && !open && 'text-primary')}
      >
        <Icon className="h-[18px] w-[18px] shrink-0" aria-hidden />
        <span className="truncate">{name}</span>
        <ChevronDown className={cn('ml-auto h-4 w-4 shrink-0 text-[#737373] transition-transform', open && 'rotate-180')} aria-hidden />
      </button>
      {open && (
        <div id={id} className="mt-0.5 flex flex-col gap-0.5">
          {items.map((item) => (
            <SideLink key={item.href} item={item} nested onNavigate={onNavigate} />
          ))}
        </div>
      )}
    </div>
  );
};

const Section: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <div className="flex flex-col gap-0.5">
    <p className="px-3 pb-1 pt-4 text-[11px] font-semibold uppercase tracking-[0.08em] text-[#737373]">{title}</p>
    {children}
  </div>
);

const kycItems: LinkItem[] = [
  { name: 'Individual KYC', href: '/admin/kyc/individual' },
  { name: 'Corporate KYC', href: '/admin/kyc/corporate' },
];

const nfiuItems: LinkItem[] = [
  { name: 'Individual NFIU', href: '/admin/nfiu/individual' },
  { name: 'Corporate NFIU', href: '/admin/nfiu/corporate' },
];

const cddItems: LinkItem[] = [
  { name: 'Individual CDD', href: '/admin/cdd/individual' },
  { name: 'Corporate CDD', href: '/admin/cdd/corporate' },
  { name: 'Partners CDD', href: '/admin/cdd/partners' },
  { name: 'Agents CDD', href: '/admin/cdd/agents' },
  { name: 'Brokers CDD', href: '/admin/cdd/brokers' },
];

const roleLabel: Record<string, string> = {
  'super admin': 'Super admin',
  admin: 'Admin',
  claims: 'Claims officer',
  compliance: 'Compliance',
};

const AdminSidebar: React.FC<AdminSidebarProps> = ({ open, onClose }) => {
  const { user } = useAuth();
  const { pathname } = useLocation();
  const access = resolveSidebarAccess(user?.role);
  const openTickets = useOpenSupportCount(access.canViewSupport, pathname);
  const cmsOn = import.meta.env.DEV || import.meta.env.VITE_FEATURE_FORM_CMS === 'true';
  const claimsItems: LinkItem[] = filterAccessibleClaimNavItems(user);
  // Answers to forms made in the Form CMS, one list per area the account may open.
  const cmsItems: LinkItem[] = cmsOn
    ? CMS_SUBMISSION_AREAS.filter((area) => canOpenCmsArea(user, area)).map((area) => ({ name: area.title.replace(' made in the CMS', ''), href: cmsListPath(area.area) }))
    : [];

  // Escape closes the drawer on small screens.
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const hasSubmissions = access.canViewClaims || access.canViewKYCCDD;
  const hasCustomers = access.canViewIdentityCollection || access.canViewRemediation || access.canViewSupport;
  const hasManage = access.canViewUsers || access.canViewEvents || access.canViewSettings || (cmsOn && access.canViewFormCms);

  return (
    <>
      {open && <div className="fixed inset-0 z-40 bg-[#1a1a1a]/40 lg:hidden" onClick={onClose} aria-hidden />}

      <aside
        aria-label="Staff menu"
        className={cn(
          'fixed left-0 top-0 z-50 flex h-full w-[264px] flex-col border-r border-[#e8e8e8] bg-white transition-transform duration-200 ease-out lg:static lg:translate-x-0',
          open ? 'translate-x-0' : '-translate-x-full',
        )}
      >
        <div className="flex h-16 shrink-0 items-center justify-between gap-2 border-b border-[#e8e8e8] px-4">
          <NavLink to="/admin" onClick={onClose} className="flex items-center gap-2.5 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40">
            <img src={logoImage} alt="" className="h-8 w-8 rounded object-contain" />
            <span className="leading-tight">
              <span className="block text-[15px] font-semibold text-[#1a1a1a]">NEM Forms</span>
              <span className="block text-xs text-[#595959]">Staff</span>
            </span>
          </NavLink>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close menu"
            className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-[#595959] hover:bg-[#f9f1f1] lg:hidden"
          >
            <X className="h-5 w-5" aria-hidden />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 pb-6 pt-2">
          <SideLink item={{ name: 'Dashboard', href: '/admin', icon: LayoutDashboard }} onNavigate={onClose} />

          {hasSubmissions && (
            <Section title="Submissions">
              {access.canViewClaims && <Group name="Claims Forms" icon={FileStack} items={claimsItems} pathname={pathname} onNavigate={onClose} />}
              {access.canViewKYCCDD && <Group name="KYC Forms" icon={UserCheck} items={kycItems} pathname={pathname} onNavigate={onClose} />}
              {access.canViewKYCCDD && <Group name="CDD Forms" icon={Building2} items={cddItems} pathname={pathname} onNavigate={onClose} />}
              {access.canViewKYCCDD && <Group name="NFIU Forms" icon={Shield} items={nfiuItems} pathname={pathname} onNavigate={onClose} />}
              {cmsItems.length > 0 && <Group name="New forms (answers)" icon={FileEdit} items={cmsItems} pathname={pathname} onNavigate={onClose} />}
            </Section>
          )}

          {hasCustomers && (
            <Section title="Customers">
              {access.canViewIdentityCollection && <SideLink item={{ name: 'Customer lists', href: '/admin/identity', icon: IdCard }} onNavigate={onClose} />}
              {/* The remediation pages had no link anywhere (audit U-09). */}
              {access.canViewRemediation && <SideLink item={{ name: 'Remediation', href: '/admin/remediation', icon: ListChecks }} onNavigate={onClose} />}
              {access.canViewSupport && (
                <SideLink
                  item={{ name: 'Support', href: '/admin/support', icon: LifeBuoy, badge: openTickets, badgeLabel: openTickets === 1 ? 'open ticket' : 'open tickets' }}
                  onNavigate={onClose}
                />
              )}
            </Section>
          )}

          {hasManage && (
            <Section title="Manage">
              {access.canViewUsers && <SideLink item={{ name: access.role === 'super admin' ? 'Users' : 'Staff', href: '/admin/users', icon: Users }} onNavigate={onClose} />}
              {access.canViewEvents && <SideLink item={{ name: 'Events log', href: '/admin/events-log', icon: ScrollText }} onNavigate={onClose} />}
              {cmsOn && access.canViewFormCms && <SideLink item={{ name: 'Form CMS', href: '/admin/forms', icon: FileEdit }} onNavigate={onClose} />}
              {access.canViewSettings && <SideLink item={{ name: 'Settings', href: '/admin/settings', icon: Settings }} onNavigate={onClose} />}
            </Section>
          )}
          {/* Claims Queue is hidden until it gets filters and row controls; /admin/claims-queue still exists. */}

          <div className="mt-4 border-t border-[#e8e8e8] pt-3">
            <SideLink item={{ name: 'Help and contacts', href: '/admin/help', icon: Phone }} onNavigate={onClose} />
          </div>
        </nav>

        <div className="shrink-0 border-t border-[#e8e8e8] p-3">
          <NavLink to="/admin/profile" onClick={onClose} className={({ isActive }) => cn(linkClass(isActive), 'min-h-[52px]')}>
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#f2f2f2] text-[#595959]">
              <UserRound className="h-4 w-4" aria-hidden />
            </span>
            <span className="min-w-0 leading-tight">
              <span className="block truncate">{user?.name || user?.email || 'Your profile'}</span>
              <span className="block truncate text-xs font-normal text-[#595959]">{roleLabel[access.role] ?? 'Profile'}</span>
            </span>
          </NavLink>
        </div>
      </aside>
    </>
  );
};

export default AdminSidebar;
