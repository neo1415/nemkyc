import React from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const auth = vi.hoisted(() => ({ role: 'super admin' as string | null }));
const staffRoles = ['claims', 'compliance', 'admin', 'super admin'];

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({
    user: auth.role ? { uid: 'u1', role: auth.role, email: 'staff.member@example.com', name: 'Staff Member' } : null,
    loading: false,
    isAdmin: () => staffRoles.includes(auth.role ?? ''),
    logout: vi.fn(),
  }),
}));
vi.mock('../components/layout/Navbar', () => ({ default: () => <nav aria-label="Site">Site navbar</nav> }));

import Layout from '../components/layout/Layout';
import Header from '../components/layout/Header';

afterEach(cleanup);

const renderAt = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route element={<Layout />}>
          <Route path="dashboard" element={<h1>Your dashboard</h1>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );

describe('Staff opening their own customer dashboard', () => {
  it('the staff header links to the customer dashboard (no account is named in code)', () => {
    render(
      <MemoryRouter>
        <Header onMenuClick={() => {}} />
      </MemoryRouter>,
    );
    expect(screen.getByRole('link', { name: /My customer dashboard/ })).toHaveAttribute('href', '/dashboard');
  });

  it('a super admin sees the customer dashboard as customers do, with a way back', async () => {
    auth.role = 'super admin';
    renderAt('/dashboard');
    expect(await screen.findByRole('heading', { name: 'Your dashboard' })).toBeInTheDocument();
    expect(screen.getByText('Site navbar')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Back to the staff panel/ })).toHaveAttribute('href', '/admin');
  });

  it('customers do not see the staff bar', async () => {
    auth.role = 'default';
    renderAt('/dashboard');
    expect(await screen.findByRole('heading', { name: 'Your dashboard' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Back to the staff panel/ })).not.toBeInTheDocument();
  });
});
