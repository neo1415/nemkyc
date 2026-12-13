import { useEffect, useRef, useState, type FocusEvent } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Menu, X } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import logoImage from '../../assets/nem-logo-small.webp';
import { SECTION_LINKS, accountPath } from './siteLinks';
import HelpButton from '../support/HelpButton';

const focusRing = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary';

/**
 * Public and customer navbar. Three links to the landing page sections, Help (the support form,
 * on every page), plus Sign in or My account. On phones the links sit in a full-width panel behind a Menu button.
 */
const Navbar = () => {
  const { user, logout, isAdmin } = useAuth();
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  // Close on every navigation, including a tap on the link for the section you are already on.
  useEffect(() => setOpen(false), [location.key]);

  // Move focus into the panel when it opens.
  useEffect(() => {
    if (open) panelRef.current?.querySelector<HTMLElement>('a, button')?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      buttonRef.current?.focus();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  // Close when keyboard focus leaves the navbar, so the panel never hides what has focus.
  const onBlur = (e: FocusEvent<HTMLElement>) => {
    if (open && e.relatedTarget && !e.currentTarget.contains(e.relatedTarget as Node)) setOpen(false);
  };

  const signOut = () => {
    setOpen(false);
    void logout();
  };

  const account = user ? { label: 'My account', to: accountPath(isAdmin()) } : { label: 'Sign in', to: '/auth/signin' };

  return (
    <header onBlur={onBlur} className="sticky top-0 z-50 border-b border-[#ece3df] bg-white text-[#1f1a1a]">
      <nav aria-label="Main" className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
        <Link to="/" className={`flex shrink-0 items-center gap-2.5 rounded-lg ${focusRing}`}>
          <img src={logoImage} alt="" className="h-9 w-9 rounded object-contain" />
          <span className="whitespace-nowrap text-lg font-semibold tracking-tight text-primary">NEM Forms</span>
        </Link>

        <div className="hidden items-center gap-1 md:flex">
          {SECTION_LINKS.map(link => (
            <Link key={link.to} to={link.to} className={`inline-flex min-h-[48px] items-center rounded-xl px-4 text-[15px] font-medium text-[#5b5150] hover:text-primary ${focusRing}`}>
              {link.label}
            </Link>
          ))}
          {user && (
            <button type="button" onClick={signOut} className={`inline-flex min-h-[48px] items-center rounded-xl px-4 text-[15px] font-medium text-[#5b5150] hover:text-primary ${focusRing}`}>
              Sign out
            </button>
          )}
          <HelpButton variant="nav" />
          <Link to={account.to} className={`ml-2 inline-flex min-h-[48px] items-center rounded-xl border border-[#d9cfcb] px-5 text-[15px] font-semibold hover:border-primary hover:text-primary ${focusRing}`}>
            {account.label}
          </Link>
        </div>

        <div className="flex items-center md:hidden">
        <HelpButton variant="nav" className="px-2" />
        <button
          ref={buttonRef}
          type="button"
          aria-expanded={open}
          aria-controls="mobile-menu"
          onClick={() => setOpen(o => !o)}
          className={`-mr-2 inline-flex min-h-[48px] items-center gap-2 rounded-xl px-3 text-[15px] font-semibold md:hidden ${focusRing}`}
        >
          {open ? <X className="h-5 w-5" aria-hidden /> : <Menu className="h-5 w-5" aria-hidden />}
          {open ? 'Close' : 'Menu'}
        </button>
        </div>
      </nav>

      {open && (
        <div ref={panelRef} id="mobile-menu" className="fixed inset-x-0 bottom-0 top-16 overflow-y-auto overscroll-contain border-t border-[#ece3df] bg-white md:hidden">
          <ul className="px-4 py-2">
            {SECTION_LINKS.map(link => (
              <li key={link.to} className="border-b border-[#ece3df]">
                <Link to={link.to} onClick={() => setOpen(false)} className={`flex min-h-[56px] items-center text-lg font-medium ${focusRing}`}>
                  {link.label}
                </Link>
              </li>
            ))}
          </ul>
          <div className="flex flex-col gap-3 px-4 pb-8 pt-4">
            <Link to={account.to} onClick={() => setOpen(false)} className={`inline-flex min-h-[52px] items-center justify-center rounded-xl bg-primary px-6 text-base font-semibold text-white ${focusRing}`}>
              {account.label}
            </Link>
            {user && (
              <button type="button" onClick={signOut} className={`inline-flex min-h-[52px] items-center justify-center rounded-xl border border-[#d9cfcb] px-6 text-base font-semibold ${focusRing}`}>
                Sign out
              </button>
            )}
          </div>
        </div>
      )}
    </header>
  );
};

export default Navbar;
