import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Audit L-01: an account is an optional extra offered after a guest's form is sent.
const testState = vi.hoisted(() => ({
  lastGuest: null as null | { name: string; email: string },
  user: null as null | { uid: string; email: string; role: string },
}));

vi.mock('../contexts/GuestIdentityContext', () => ({
  useGuestIdentity: () => ({ lastGuest: testState.lastGuest }),
}));
vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ user: testState.user }),
}));
vi.mock('../utils/guestSession', () => ({ getGuestSessionHeaders: vi.fn().mockResolvedValue({}), getStoredGuestSessionHeaders: vi.fn(() => ({})) }));

import SuccessModal from '../components/common/SuccessModal';
import { GuestAccountOffer } from '../components/auth/GuestAccountOffer';
import AccountConfirm from '../pages/auth/AccountConfirm';
import { confirmGuestAccountLink, requestGuestAccountLink } from '../services/guestAccountService';

const ADA = { name: 'Ada Obi', email: 'ada@example.com' };
const LINK_BUTTON = 'Email me a link to create an account';
const reply = (status: number, body: unknown = {}) => ({ ok: status < 300, status, json: async () => body });

beforeEach(() => { testState.lastGuest = null; testState.user = null; });
afterEach(() => vi.unstubAllGlobals());

describe('"form sent" screen', () => {
  it('offers a guest an account without requiring one', () => {
    testState.lastGuest = ADA;
    render(<SuccessModal isOpen onClose={vi.fn()} formType="Motor Claim" />);
    expect(screen.getByText(/You do not need an account/)).toBeTruthy();
    expect(screen.getByRole('button', { name: LINK_BUTTON })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Back to home/ })).toBeTruthy();
  });

  it('shows no account offer to someone who is signed in', () => {
    render(<SuccessModal isOpen onClose={vi.fn()} formType="Motor Claim" />);
    expect(screen.queryByRole('button', { name: LINK_BUTTON })).toBeNull();
  });

  it('shows a signed-in customer their reference and where to track it', () => {
    testState.user = { uid: 'u1', email: 'ada@example.com', role: 'default' };
    render(<SuccessModal isOpen onClose={vi.fn()} formType="Motor Claim" ticketId="MOT-12345678" />);
    expect(screen.getByText('Your reference')).toBeTruthy();
    expect(screen.getByText('MOT-12345678')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Track it in your account/ })).toBeTruthy();
  });

  it("tells a guest their reference was emailed, with no account link", () => {
    testState.lastGuest = ADA;
    render(<SuccessModal isOpen onClose={vi.fn()} formType="Motor Claim" ticketId="MOT-12345678" />);
    expect(screen.getByText('MOT-12345678')).toBeTruthy();
    expect(screen.getByText(/We've emailed this reference to ada@example.com/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Track it in your account/ })).toBeNull();
  });

  it('leaves the reference out when the server sent none', () => {
    render(<SuccessModal isOpen onClose={vi.fn()} formType="Motor Claim" />);
    expect(screen.queryByText('Your reference')).toBeNull();
  });
});

describe('account offer', () => {
  it('sends the link only when asked, then says where it went', async () => {
    const sendLink = vi.fn().mockResolvedValue(undefined);
    render(<GuestAccountOffer guest={ADA} sendLink={sendLink} />);
    expect(sendLink).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: LINK_BUTTON }));
    expect(await screen.findByText(/We sent a link to ada@example.com/)).toBeTruthy();
    expect(sendLink).toHaveBeenCalledWith(ADA);
  });

  it('lets the guest try again when the link could not be sent', async () => {
    const sendLink = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(undefined);
    render(<GuestAccountOffer guest={ADA} sendLink={sendLink} />);

    fireEvent.click(screen.getByRole('button', { name: LINK_BUTTON }));
    expect(await screen.findByText('We could not send the link. Please try again.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: LINK_BUTTON }));
    expect(await screen.findByText(/We sent a link/)).toBeTruthy();
  });

  it('posts the guest to the backend', async () => {
    const fetchMock = vi.fn().mockResolvedValue(reply(200, { success: true }));
    vi.stubGlobal('fetch', fetchMock);
    await requestGuestAccountLink(ADA);
    expect(fetchMock.mock.calls[0][0]).toContain('/api/public/guest-account');
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual(ADA);

    fetchMock.mockResolvedValue(reply(429));
    await expect(requestGuestAccountLink(ADA)).rejects.toThrow('We could not send the link');
  });
});

describe('"create your account" link page', () => {
  const renderPage = (url: string, confirm: (token: string) => Promise<any>) => {
    const goTo = vi.fn();
    render(
      <MemoryRouter initialEntries={[url]}>
        <AccountConfirm confirm={confirm} goTo={goTo} />
      </MemoryRouter>,
    );
    return { goTo };
  };

  it('does nothing until the button is pressed, then goes to choose a password', async () => {
    const confirm = vi.fn().mockResolvedValue({ next: 'set-password', setPasswordUrl: 'https://example.com/set' });
    const { goTo } = renderPage('/account/confirm?token=abc123', confirm);
    expect(confirm).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Create my account' }));
    await waitFor(() => expect(goTo).toHaveBeenCalledWith('https://example.com/set'));
    expect(confirm).toHaveBeenCalledWith('abc123');
  });

  it('sends someone who already has an account to sign in', async () => {
    renderPage('/account/confirm?token=abc123', vi.fn().mockResolvedValue({ next: 'sign-in' }));
    fireEvent.click(screen.getByRole('button', { name: 'Create my account' }));
    expect(await screen.findByText('You already have an account')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Sign in' }).getAttribute('href')).toBe('/auth/signin');
  });

  it('explains a used or expired link and says the forms are safe', async () => {
    renderPage('/account/confirm?token=old', vi.fn().mockRejectedValue(new Error('This link has expired or was already used.')));
    fireEvent.click(screen.getByRole('button', { name: 'Create my account' }));
    expect(await screen.findByText('This link has expired or was already used.')).toBeTruthy();
    expect(screen.getByText(/Your forms are safe/)).toBeTruthy();
  });

  it('cannot be used without a token', () => {
    renderPage('/account/confirm', vi.fn());
    expect((screen.getByRole('button', { name: 'Create my account' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('reads the backend reply', async () => {
    const fetchMock = vi.fn().mockResolvedValue(reply(200, { next: 'set-password', setPasswordUrl: 'https://example.com/set' }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(confirmGuestAccountLink('abc')).resolves.toEqual({ next: 'set-password', setPasswordUrl: 'https://example.com/set' });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ token: 'abc' });

    fetchMock.mockResolvedValue(reply(400, { code: 'LINK_INVALID' }));
    await expect(confirmGuestAccountLink('abc')).rejects.toThrow('expired or was already used');
    fetchMock.mockResolvedValue(reply(503));
    await expect(confirmGuestAccountLink('abc')).rejects.toThrow('try again later');
  });
});
