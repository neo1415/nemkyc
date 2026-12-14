import React from 'react';
import { Link } from 'react-router-dom';
import { Menu, LogOut, ExternalLink, UserRound } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';

interface HeaderProps {
  onMenuClick: () => void;
}

/** Top bar of the staff panel. The sidebar carries the logo and the signed-in person. */
const Header: React.FC<HeaderProps> = ({ onMenuClick }) => {
  const { logout } = useAuth();

  return (
    <header className="flex h-16 shrink-0 items-center gap-3 border-b border-[#e8e8e8] bg-white px-4 sm:px-6">
      <button
        type="button"
        onClick={onMenuClick}
        aria-label="Open menu"
        className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-[#3a3a3a] hover:bg-[#f9f1f1] lg:hidden"
      >
        <Menu className="h-5 w-5" aria-hidden />
      </button>
      <span className="whitespace-nowrap text-[15px] font-semibold text-[#1a1a1a] lg:hidden">NEM Forms</span>

      <div className="ml-auto flex items-center gap-1">
        {/* Your own customer dashboard (submissions, claims, account), as customers see it. */}
        <Link
          to="/dashboard"
          className="inline-flex min-h-[40px] items-center gap-2 whitespace-nowrap rounded-lg px-2 text-sm font-medium sm:px-3 text-[#595959] hover:bg-[#f9f1f1] hover:text-[#1a1a1a]"
        >
          <UserRound className="h-4 w-4" aria-hidden />
          <span className="hidden sm:inline">My customer dashboard</span>
          {/* Phones: the icon alone, so Help and Sign out still fit on one line. */}
          <span className="sr-only sm:hidden">My account</span>
        </Link>
        <Link
          to="/"
          className="hidden min-h-[40px] items-center gap-2 rounded-lg px-3 text-sm font-medium text-[#595959] hover:bg-[#f9f1f1] hover:text-[#1a1a1a] sm:inline-flex"
        >
          <ExternalLink className="h-4 w-4" aria-hidden />
          Customer site
        </Link>
        <button
          type="button"
          onClick={() => void logout()}
          className="inline-flex min-h-[40px] items-center gap-2 whitespace-nowrap rounded-lg px-2 text-sm font-medium sm:px-3 text-[#595959] hover:bg-[#f9f1f1] hover:text-[#1a1a1a]"
        >
          <LogOut className="h-4 w-4" aria-hidden />
          Sign out
        </button>
      </div>
    </header>
  );
};

export default Header;
