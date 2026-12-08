import React, { Suspense, lazy, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import Navbar from './Navbar';
import LoadingSpinner from '../common/LoadingSpinner';

// Staff-only chrome loads on demand so visitors never download it (audit P-01).
const AdminSidebar = lazy(() => import('./AdminSidebar'));
const Header = lazy(() => import('./Header'));

const PageLoading = () => (
  <div className="flex justify-center py-16">
    <LoadingSpinner size="lg" />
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
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const location = useLocation();
  
  // Check if current route is dashboard-related
  const isDashboardRoute = location.pathname.startsWith('/admin') || location.pathname === '/dashboard';

  if (loading) {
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

  return (
    <div className="min-h-screen bg-gray-50">
      {/* Admin dashboard view */}
      {isAdmin() && isDashboardRoute && (
        <Suspense fallback={<PageLoading />}>
        <div className="flex h-screen">
          <AdminSidebar open={sidebarOpen} onClose={() => setSidebarOpen(false)} />
          <div className="flex-1 flex flex-col overflow-hidden">
            <Header onMenuClick={() => setSidebarOpen(!sidebarOpen)} />
            <main className="flex-1 overflow-y-auto p-6">
              <Page />
            </main>
          </div>
        </div>
        </Suspense>
      )}

      {/* Regular authenticated view (including admins on non-dashboard pages) */}
      {(!isAdmin() || !isDashboardRoute) && (
        <div className="min-h-screen">
          <Navbar />
          <main className="p-6">
            <Page />
          </main>
        </div>
      )}
    </div>
  );
};

export default Layout;
