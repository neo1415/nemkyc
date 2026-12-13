import React, { Suspense, lazy, useRef } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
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

const Layout: React.FC = () => {
  const { user, isAdmin, loading } = useAuth();
  const location = useLocation();
  // The full-page spinner is for the first check of who is signed in. `loading` also turns on
  // while someone signs in; hiding the page then unmounted the sign-in form, losing what was typed
  // and showing a wrong-password message again on remount.
  const resolvedOnce = useRef(false);
  if (!loading) resolvedOnce.current = true;
  
  // Check if current route is dashboard-related. "No access" counts too, so staff who open a page
  // their role cannot see stay in the staff panel instead of being dropped onto the public site.
  const isDashboardRoute = location.pathname.startsWith('/admin') || location.pathname === '/dashboard' || location.pathname === '/unauthorized';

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
    <div className="min-h-screen bg-[#fbf8f6]">
      <Navbar />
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
