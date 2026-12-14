import React, { Suspense, lazy, useRef } from 'react';
import { Link, Outlet, useLocation } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import Navbar from './Navbar';
import LoadingSpinner from '../common/LoadingSpinner';

// Staff-only chrome loads on demand so visitors never download it (audit P-01).
const StaffShell = lazy(() => import('./StaffShell'));
const StaffPageFrame = lazy(() => import('./StaffShell').then(m => ({ default: m.StaffPageFrame })));

const PageLoading = () => (
  <div className="flex justify-center py-16" role="status" aria-live="polite">
    <LoadingSpinner size="lg" />
    <span className="sr-only">Loading page</span>
  </div>
);

/** The routed page. Pages load on demand; the navbar stays on screen while one does. */
const Page = () => (
  <Suspense fallback={<PageLoading />}>
    <Outlet />
  </Suspense>
);

/** Shown to staff on their own customer dashboard, so they know where they are and how to go back. */
const StaffViewingCustomerBar = () => (
  <div role="note" className="border-b border-border bg-white">
    <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-sm text-muted-foreground sm:px-6 lg:px-8">
      <span>You are seeing the customer dashboard for your own account, as customers see it.</span>
      <Link to="/admin" className="inline-flex min-h-[40px] items-center gap-1.5 font-semibold text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40">
        <ArrowLeft className="h-4 w-4" aria-hidden />
        Back to the staff panel
      </Link>
    </div>
  </div>
);

const Layout: React.FC = () => {
  const { user, isAdmin, loading } = useAuth();
  const location = useLocation();
  // The full-page spinner is for the first check of who is signed in. `loading` also turns on
  // while someone signs in; hiding the page then unmounted the sign-in form, losing what was typed
  // and showing a wrong-password message again on remount.
  const resolvedOnce = useRef(false);
  if (!loading) resolvedOnce.current = true;
  
  // Staff pages get the staff panel. "No access" counts too, so staff who open a page their role
  // cannot see stay in the staff panel instead of being dropped onto the public site.
  // /dashboard is not a staff page: staff who open it see their own customer dashboard exactly as
  // customers do, with a bar that takes them back to the staff panel.
  const isDashboardRoute = location.pathname.startsWith('/admin') || location.pathname === '/unauthorized';
  const staffOnCustomerDashboard = isAdmin() && location.pathname === '/dashboard';

  if (loading && !resolvedOnce.current) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <LoadingSpinner size="lg" text="Loading..." />
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-screen">
        <Navbar />
        <Page />
      </div>
    );
  }

  // Staff on a staff page get the staff panel; everyone else gets the site navbar.
  if (isAdmin() && isDashboardRoute) {
    return (
      <Suspense fallback={<PageLoading />}>
        <StaffShell>
          <Page />
        </StaffShell>
      </Suspense>
    );
  }

  return (
    <div className="min-h-screen bg-background">
      <Navbar />
      {staffOnCustomerDashboard && <StaffViewingCustomerBar />}
      <main>
        {location.pathname.startsWith('/admin') ? (
          // A broker's customer lists live under /admin: same look as the staff panel, without its sidebar.
          <Suspense fallback={<PageLoading />}>
            <StaffPageFrame>
              <Page />
            </StaffPageFrame>
          </Suspense>
        ) : (
          <Page />
        )}
      </main>
    </div>
  );
};

export default Layout;
