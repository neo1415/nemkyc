import React from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import {
  BarChart3,
  Users,
  FileText,
  UserCheck,
  Building2,
  Car,
  ChevronDown,
  X,
  User,
  Home,
  Shield,
  IdCard,
  FileEdit,
  LifeBuoy,
  ListChecks,
} from 'lucide-react';
import { cn } from '../../lib/utils';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '../ui/collapsible';
import { useState } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { normalizeRole } from '../../utils/roleNormalization';
import { canOpen } from '../../config/staffAccess';
import { filterAccessibleClaimNavItems } from '../../config/claimAccessPolicy';

/**
 * Sidebar sections per role. 'admin' and 'super admin' see everything; 'claims' sees only the
 * claims queue and its unit's claim collections; 'compliance' sees only KYC / CDD / NFIU tables.
 */
export function resolveSidebarAccess(rawRole: string | undefined) {
  const role = normalizeRole(rawRole);
  return {
    role,
    canViewUsers: canOpen(role, 'users'),
    canViewClaims: canOpen(role, 'claims'),
    canViewKYCCDD: canOpen(role, 'kycCdd'),
    canViewIdentityCollection: canOpen(role, 'identity'),
    // Support tickets: admins and super admins reply; only super admins are emailed.
    canViewSupport: canOpen(role, 'support'),
    canViewRemediation: canOpen(role, 'remediation'),
  };
}

interface AdminSidebarProps {
  open: boolean;
  onClose: () => void;
}

const AdminSidebar: React.FC<AdminSidebarProps> = ({ open, onClose }) => {
  const { user } = useAuth();
  const location = useLocation();
  const [kycOpen, setKycOpen] = useState(false);
  const [nfiuOpen, setNfiuOpen] = useState(false);
  const [cddOpen, setCddOpen] = useState(false);
  const [claimsOpen, setClaimsOpen] = useState(false);

  // Role-based access control - using normalized role comparison
  const { canViewUsers, canViewClaims, canViewKYCCDD, canViewIdentityCollection, canViewSupport, canViewRemediation } = resolveSidebarAccess(user?.role);

  const navigationItems = [
    {
      name: 'Dashboard',
      href: '/admin',
      icon: BarChart3
    },
    // Claims Queue is hidden until it gets filters and row controls; the page and its
    // /admin/claims-queue route still exist.
    // ...(canViewClaims ? [{
    //   name: 'Claims Queue',
    //   href: '/admin/claims-queue',
    //   icon: ClipboardCheck
    // }] : []),
    ...(canViewUsers ? [{
      name: 'Users',
      href: '/admin/users', 
      icon: Users
    }, {
      name: 'Events Log',
      href: '/admin/events-log',
      icon: Users
    }] : []),
    ...((import.meta.env.DEV || import.meta.env.VITE_FEATURE_FORM_CMS === 'true') && (canViewClaims || canViewKYCCDD) ? [{
      name: 'Form CMS',
      href: '/admin/forms',
      icon: FileEdit
    }] : []),
    ...(canViewIdentityCollection ? [{
      name: 'Identity Collection',
      href: '/admin/identity',
      icon: IdCard
    }] : []),
    // The remediation pages had no link anywhere (audit U-09).
    ...(canViewRemediation ? [{
      name: 'Remediation',
      href: '/admin/remediation',
      icon: ListChecks
    }] : []),
    ...(canViewSupport ? [{
      name: 'Support',
      href: '/admin/support',
      icon: LifeBuoy
    }] : []),
    {
      name: 'Profile',
      href: '/admin/profile',
      icon: User
    }
  ];

  const kycItems = [
    { name: 'Individual KYC', href: '/admin/kyc/individual' },
    { name: 'Corporate KYC', href: '/admin/kyc/corporate' }
  ];

  const nfiuItems = [
    { name: 'Individual NFIU', href: '/admin/nfiu/individual' },
    { name: 'Corporate NFIU', href: '/admin/nfiu/corporate' }
  ];

  const cddItems = [
    { name: 'Individual CDD', href: '/admin/cdd/individual' },
    { name: 'Corporate CDD', href: '/admin/cdd/corporate' },
    { name: 'Partners CDD', href: '/admin/cdd/partners' },
    { name: 'Agents CDD', href: '/admin/cdd/agents' },
    { name: 'Brokers CDD', href: '/admin/cdd/brokers' }
  ];

  const claimsItems = filterAccessibleClaimNavItems(user);

  return (
    <>
      {/* Mobile overlay */}
      {open && (
        <div
          className="fixed inset-0 bg-black bg-opacity-50 z-40 lg:hidden"
          onClick={onClose}
        />
      )}

      {/* Sidebar */}
      <div
        className={cn(
          "fixed left-0 top-0 z-50 h-full w-64 bg-background border-r border-border transform transition-transform duration-300 ease-in-out lg:translate-x-0 lg:static lg:inset-0",
          open ? "translate-x-0" : "-translate-x-full"
        )}
      >
        <div className="flex items-center justify-between h-16 px-4 border-b border-gray-200">
          <h2 className="text-lg font-semibold text-gray-900">Admin Panel</h2>
          <button
            onClick={onClose}
            className="lg:hidden p-2 rounded-md text-gray-400 hover:text-gray-600 hover:bg-gray-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <nav className="mt-5 px-2 space-y-1 overflow-y-auto h-full pb-20">
          {navigationItems.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.name}
                to={item.href}
                end={item.href === '/admin'}
                className={({ isActive }) =>
                  cn(
                    "group flex items-center px-2 py-2 text-sm font-medium rounded-md",
                    isActive
                      ? "bg-red-100 text-red-900"
                      : "text-gray-600 hover:bg-gray-50 hover:text-gray-900"
                  )
                }
              >
                <Icon className="mr-3 h-5 w-5" />
                {item.name}
              </NavLink>
            );
          })}

          {/* KYC Section - Only for compliance, admin, and super admin */}
          {canViewKYCCDD && (
            <Collapsible open={kycOpen} onOpenChange={setKycOpen}>
              <CollapsibleTrigger className="group flex items-center w-full px-2 py-2 text-sm font-medium text-gray-600 rounded-md hover:bg-gray-50 hover:text-gray-900">
                <UserCheck className="mr-3 h-5 w-5" />
                KYC Forms
                <ChevronDown className={cn("ml-auto h-4 w-4 transition-transform", kycOpen && "rotate-180")} />
              </CollapsibleTrigger>
              <CollapsibleContent className="space-y-1">
                {kycItems.map((item) => (
                  <NavLink
                    key={item.name}
                    to={item.href}
                    className={({ isActive }) =>
                      cn(
                        "group flex items-center pl-11 pr-2 py-2 text-sm font-medium rounded-md",
                        isActive
                          ? "bg-red-100 text-red-900"
                          : "text-gray-600 hover:bg-gray-50 hover:text-gray-900"
                      )
                    }
                  >
                    {item.name}
                  </NavLink>
                ))}
              </CollapsibleContent>
            </Collapsible>
          )}

          {/* NFIU Section - Only for compliance, admin, and super admin */}
          {canViewKYCCDD && (
            <Collapsible open={nfiuOpen} onOpenChange={setNfiuOpen}>
              <CollapsibleTrigger className="group flex items-center w-full px-2 py-2 text-sm font-medium text-gray-600 rounded-md hover:bg-gray-50 hover:text-gray-900">
                <Shield className="mr-3 h-5 w-5" />
                NFIU Forms
                <ChevronDown className={cn("ml-auto h-4 w-4 transition-transform", nfiuOpen && "rotate-180")} />
              </CollapsibleTrigger>
              <CollapsibleContent className="space-y-1">
                {nfiuItems.map((item) => (
                  <NavLink
                    key={item.name}
                    to={item.href}
                    className={({ isActive }) =>
                      cn(
                        "group flex items-center pl-11 pr-2 py-2 text-sm font-medium rounded-md",
                        isActive
                          ? "bg-red-100 text-red-900"
                          : "text-gray-600 hover:bg-gray-50 hover:text-gray-900"
                      )
                    }
                  >
                    {item.name}
                  </NavLink>
                ))}
              </CollapsibleContent>
            </Collapsible>
          )}

          {/* CDD Section - Only for compliance, admin, and super admin */}
          {canViewKYCCDD && (
            <Collapsible open={cddOpen} onOpenChange={setCddOpen}>
              <CollapsibleTrigger className="group flex items-center w-full px-2 py-2 text-sm font-medium text-gray-600 rounded-md hover:bg-gray-50 hover:text-gray-900">
                <Building2 className="mr-3 h-5 w-5" />
                CDD Forms
                <ChevronDown className={cn("ml-auto h-4 w-4 transition-transform", cddOpen && "rotate-180")} />
              </CollapsibleTrigger>
              <CollapsibleContent className="space-y-1">
                {cddItems.map((item) => (
                  <NavLink
                    key={item.name}
                    to={item.href}
                    className={({ isActive }) =>
                      cn(
                        "group flex items-center pl-11 pr-2 py-2 text-sm font-medium rounded-md",
                        isActive
                          ? "bg-red-100 text-red-900"
                          : "text-gray-600 hover:bg-gray-50 hover:text-gray-900"
                      )
                    }
                  >
                    {item.name}
                  </NavLink>
                ))}
              </CollapsibleContent>
            </Collapsible>
          )}

          {/* Claims Section - Only for claims, admin, and super admin */}
          {canViewClaims && (
            <Collapsible open={claimsOpen} onOpenChange={setClaimsOpen}>
              <CollapsibleTrigger className="group flex items-center w-full px-2 py-2 text-sm font-medium text-gray-600 rounded-md hover:bg-gray-50 hover:text-gray-900">
                <Car className="mr-3 h-5 w-5" />
                Claims Forms
                <ChevronDown className={cn("ml-auto h-4 w-4 transition-transform", claimsOpen && "rotate-180")} />
              </CollapsibleTrigger>
              <CollapsibleContent className="space-y-1">
                {claimsItems.map((item) => (
                  <NavLink
                    key={item.name}
                    to={item.href}
                    className={({ isActive }) =>
                      cn(
                        "group flex items-center pl-11 pr-2 py-2 text-sm font-medium rounded-md",
                        isActive
                          ? "bg-red-100 text-red-900"
                          : "text-gray-600 hover:bg-gray-50 hover:text-gray-900"
                      )
                    }
                  >
                    {item.name}
                  </NavLink>
                ))}
              </CollapsibleContent>
            </Collapsible>
          )}
        </nav>
      </div>
    </>
  );
};

export default AdminSidebar;