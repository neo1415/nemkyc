import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const auth = vi.hoisted(() => ({
  user: null as null | { name: string; email: string },
  admin: false,
  logout: vi.fn(async () => {}),
}));

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ user: auth.user, logout: auth.logout, isAdmin: () => auth.admin }),
}));

import Navbar from '../components/layout/Navbar';
import Footer from '../components/layout/Footer';

function renderAt(path = '/', ui = <Navbar />) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      {ui}
      <Routes><Route path="*" element={<p>page</p>} /></Routes>
    </MemoryRouter>,
  );
}

const menuButton = () => screen.getByRole('button', { name: /menu|close/i });

describe('public navbar', () => {
  beforeEach(() => {
    auth.user = null;
    auth.admin = false;
    auth.logout.mockClear();
  });

  it('links to the landing page sections and to sign in when signed out', () => {
    renderAt();
    const nav = screen.getByRole('navigation', { name: 'Main' });
    expect(within(nav).getByRole('link', { name: 'Make a claim' })).toHaveAttribute('href', '/#claims');
    expect(within(nav).getByRole('link', { name: 'Compliance forms' })).toHaveAttribute('href', '/#compliance');
    expect(within(nav).getByRole('link', { name: 'Help' })).toHaveAttribute('href', '/#help');
    expect(within(nav).getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/auth/signin');
    expect(within(nav).queryByRole('button', { name: 'Sign out' })).toBeNull();
  });

  it('shows My account and Sign out when signed in', () => {
    auth.user = { name: 'Ada', email: 'ada@example.com' };
    renderAt();
    const nav = screen.getByRole('navigation', { name: 'Main' });
    expect(within(nav).getByRole('link', { name: 'My account' })).toHaveAttribute('href', '/dashboard');
    fireEvent.click(within(nav).getByRole('button', { name: 'Sign out' }));
    expect(auth.logout).toHaveBeenCalledTimes(1);
  });

  it('sends staff to the admin dashboard', () => {
    auth.user = { name: 'Staff', email: 'staff@example.com' };
    auth.admin = true;
    renderAt();
    expect(within(screen.getByRole('navigation', { name: 'Main' })).getByRole('link', { name: 'My account' })).toHaveAttribute('href', '/admin');
  });

  it('opens the phone menu, moves focus into it, and closes on Escape with focus back on the button', () => {
    renderAt();
    expect(menuButton()).toHaveAttribute('aria-expanded', 'false');
    expect(document.getElementById('mobile-menu')).toBeNull();

    fireEvent.click(menuButton());
    const panel = document.getElementById('mobile-menu')!;
    expect(menuButton()).toHaveAttribute('aria-expanded', 'true');
    expect(document.activeElement).toBe(within(panel).getByRole('link', { name: 'Make a claim' }));

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(document.getElementById('mobile-menu')).toBeNull();
    expect(document.activeElement).toBe(menuButton());
  });

  it('closes the phone menu when a link is followed', () => {
    renderAt('/claims/motor');
    fireEvent.click(menuButton());
    fireEvent.click(within(document.getElementById('mobile-menu')!).getByRole('link', { name: 'Help' }));
    expect(document.getElementById('mobile-menu')).toBeNull();
  });
});

describe('footer', () => {
  it('shows the real contacts and the same section links', () => {
    renderAt('/', <Footer />);
    expect(screen.getByRole('link', { name: '+234 811 793 5563' })).toHaveAttribute('href', 'tel:+2348117935563');
    expect(screen.getByRole('link', { name: '+234 807 728 4631' })).toHaveAttribute('href', 'tel:+2348077284631');
    expect(screen.getByRole('link', { name: 'nemsupport@nem-insurance.com' })).toHaveAttribute('href', 'mailto:nemsupport@nem-insurance.com');
    expect(screen.getByText('199 Ikorodu Road, Obanikoro, Lagos')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Make a claim' })).toHaveAttribute('href', '/#claims');
    expect(screen.getByText(new RegExp(`© ${new Date().getFullYear()} NEM Insurance Plc`))).toBeInTheDocument();
  });
});
