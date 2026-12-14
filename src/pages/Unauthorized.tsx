import React from 'react';
import { Link } from 'react-router-dom';
import { Button } from '../components/ui/button';
import { useAuth } from '../contexts/AuthContext';

/**
 * Where a signed-in person lands when their role cannot open a page (RoleProtectedRoute,
 * SuperAdminRoute). It used to say every account was "pending approval", which was wrong for staff.
 */
const Unauthorized: React.FC = () => {
  const { user, isAdmin } = useAuth();
  const home = user && isAdmin() ? '/admin' : '/dashboard';

  return (
    <div className="mx-auto flex min-h-[calc(100vh-4rem)] max-w-xl flex-col justify-start px-4 py-12 sm:justify-center sm:py-16 text-foreground">
      <p className="text-sm font-semibold text-primary">No access</p>
      <h1 className="mt-2 text-[28px] font-semibold leading-tight tracking-tight sm:text-[32px]">You can't open this page</h1>
      <p className="mt-3 text-[15px] text-muted-foreground">
        Your account doesn't have access to it. If you need it for your work, ask an administrator to change your access.
        If you've just asked for broker or staff access, it starts working once an administrator approves it.
      </p>
      <div className="mt-8 flex flex-col gap-3 sm:flex-row">
        <Button asChild size="lg">
          <Link to={user ? home : '/'}>{user ? 'Go to your dashboard' : 'Go to the home page'}</Link>
        </Button>
        <Button asChild size="lg" variant="outline">
          <Link to="/support">Contact support</Link>
        </Button>
      </div>
    </div>
  );
};

export default Unauthorized;
