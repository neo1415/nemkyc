import { Link, useLocation } from 'react-router-dom';
import { useEffect } from 'react';
import { Button } from '../components/ui/button';

/** Shown for any address the app does not know. */
const NotFound = () => {
  const location = useLocation();

  useEffect(() => {
    console.error('404 Error: User attempted to access non-existent route:', location.pathname);
  }, [location.pathname]);

  return (
    <div className="mx-auto flex min-h-[calc(100vh-4rem)] max-w-xl flex-col justify-start px-4 py-12 sm:justify-center sm:py-16 text-foreground">
      <p className="text-sm font-semibold text-primary">Page not found</p>
      <h1 className="mt-2 text-[28px] font-semibold leading-tight tracking-tight sm:text-[32px]">We can't find that page</h1>
      <p className="mt-3 text-[15px] text-muted-foreground">
        The link may be old or mistyped. You can start again from the home page, or go straight to a claim.
      </p>
      <div className="mt-8 flex flex-col gap-3 sm:flex-row">
        <Button asChild size="lg">
          <Link to="/">Go to the home page</Link>
        </Button>
        <Button asChild size="lg" variant="outline">
          <Link to="/claims">Make a claim</Link>
        </Button>
      </div>
      <p className="mt-8 text-sm text-muted-foreground">
        Still stuck?{' '}
        <Link to="/support" className="font-semibold text-primary hover:underline">
          Contact support
        </Link>
      </p>
    </div>
  );
};

export default NotFound;
