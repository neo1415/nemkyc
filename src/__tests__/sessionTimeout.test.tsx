/**
 * Unexpected sign-outs: someone filling in a form must not be signed out while they are busy, gets
 * a warning first when they are away, keeps their answers, and comes back to the same form.
 */
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const logout = vi.fn().mockResolvedValue(undefined);
let currentUser: { role: string } | null = { role: 'default' };
vi.mock('../contexts/AuthContext', () => ({ useAuth: () => ({ user: currentUser, logout }) }));
vi.mock('../utils/activeForms', () => ({ saveActiveForms: vi.fn().mockResolvedValue('motorClaim') }));

import { useInactivityTimeout } from '../hooks/useInactivityTimeout';
import { saveActiveForms } from '../utils/activeForms';
import SessionExpiryWarning from '../components/auth/SessionExpiryWarning';
import {
  CUSTOMER_IDLE_LIMIT_MS,
  IDLE_WARNING_MS,
  LAST_ACTIVITY_KEY,
  STAFF_IDLE_LIMIT_MS,
  formatCountdown,
  idleLimitFor,
  idleState,
  saveReturnAfterSignIn,
  takeReturnAfterSignIn,
} from '../utils/sessionPolicy';

const MIN = 60 * 1000;
let assign: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: false });
  vi.setSystemTime(new Date('2026-12-14T09:00:00+01:00'));
  localStorage.clear();
  sessionStorage.clear();
  logout.mockClear();
  vi.mocked(saveActiveForms).mockClear();
  currentUser = { role: 'default' };
  assign = vi.fn();
  Object.defineProperty(window, 'location', { configurable: true, value: { ...window.location, assign, pathname: '/claims/motor', search: '' } });
});
afterEach(() => vi.useRealTimers());

const advance = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };

describe('session rules', () => {
  it('staff get 30 minutes away, customers and brokers 60, with a 2 minute warning', () => {
    expect(idleLimitFor('compliance')).toBe(STAFF_IDLE_LIMIT_MS);
    expect(idleLimitFor('super admin')).toBe(30 * MIN);
    expect(idleLimitFor('default')).toBe(CUSTOMER_IDLE_LIMIT_MS);
    expect(idleLimitFor('broker')).toBe(60 * MIN);
    expect(IDLE_WARNING_MS).toBe(2 * MIN);
    expect(idleState(0, 57 * MIN, 60 * MIN)).toBe('active');
    expect(idleState(0, 58 * MIN, 60 * MIN)).toBe('warning');
    expect(idleState(0, 60 * MIN, 60 * MIN)).toBe('expired');
    expect(formatCountdown(105_000)).toBe('1:45');
  });

  it('remembers where to come back to once, only for a page on this site, for a day', () => {
    saveReturnAfterSignIn({ path: '/claims/motor', formType: 'motorClaim' });
    expect(takeReturnAfterSignIn()).toMatchObject({ path: '/claims/motor', formType: 'motorClaim' });
    expect(takeReturnAfterSignIn()).toBeNull();
    saveReturnAfterSignIn({ path: '//evil.example.com' });
    expect(takeReturnAfterSignIn()).toBeNull();
    saveReturnAfterSignIn({ path: '/claims/motor' });
    expect(takeReturnAfterSignIn(Date.now() + 25 * 60 * MIN)).toBeNull();
  });
});

describe('idle sign-out', () => {
  it('never signs out someone who keeps typing, however long the form takes', async () => {
    const { result } = renderHook(() => useInactivityTimeout());
    for (let i = 0; i < 6; i += 1) {
      await advance(50 * MIN);
      fireEvent.input(document.body);
    }
    await advance(10 * 1000);
    expect(result.current.warningRemainingMs).toBeNull();
    expect(logout).not.toHaveBeenCalled();
  });

  it('warns 2 minutes before, and "Stay signed in" keeps them signed in', async () => {
    const { result } = renderHook(() => useInactivityTimeout());
    await advance(58 * MIN + 10 * 1000);
    expect(result.current.warningRemainingMs).not.toBeNull();
    expect(result.current.warningRemainingMs!).toBeLessThanOrEqual(2 * MIN);
    // A brushed mouse does not hide the warning without them seeing it.
    fireEvent.mouseMove(document.body);
    await advance(5 * 1000);
    expect(result.current.warningRemainingMs).not.toBeNull();
    act(() => result.current.staySignedIn());
    expect(result.current.warningRemainingMs).toBeNull();
    await advance(30 * MIN);
    expect(logout).not.toHaveBeenCalled();
  });

  it('after the limit, saves open forms, keeps the drafts and notes the page to come back to', async () => {
    renderHook(() => useInactivityTimeout());
    await advance(60 * MIN + 10 * 1000);
    expect(saveActiveForms).toHaveBeenCalled();
    expect(logout).toHaveBeenCalledWith({ reason: 'idle' });
    expect(assign).toHaveBeenCalledWith('/auth/signin?reason=idle');
    expect(takeReturnAfterSignIn()).toMatchObject({ path: '/claims/motor', formType: 'motorClaim' });
  });

  it('uses the staff limit for staff', async () => {
    currentUser = { role: 'compliance' };
    renderHook(() => useInactivityTimeout());
    await advance(30 * MIN + 10 * 1000);
    expect(logout).toHaveBeenCalledWith({ reason: 'idle' });
  });

  it('activity in another tab counts', async () => {
    const { result } = renderHook(() => useInactivityTimeout());
    await advance(58 * MIN + 10 * 1000);
    expect(result.current.warningRemainingMs).not.toBeNull();
    act(() => {
      localStorage.setItem(LAST_ACTIVITY_KEY, String(Date.now()));
      window.dispatchEvent(new StorageEvent('storage', { key: LAST_ACTIVITY_KEY }));
    });
    expect(result.current.warningRemainingMs).toBeNull();
    await advance(30 * MIN);
    expect(logout).not.toHaveBeenCalled();
  });

  it('does nothing for someone signed out', async () => {
    currentUser = null;
    renderHook(() => useInactivityTimeout());
    await advance(3 * 60 * MIN);
    expect(logout).not.toHaveBeenCalled();
  });
});

describe('the warning', () => {
  it('shows the countdown, says answers are saved, and offers both choices', () => {
    const stay = vi.fn();
    const out = vi.fn();
    render(<SessionExpiryWarning remainingMs={95_000} awayMinutes={60} onStay={stay} onSignOut={out} />);
    expect(screen.getByText('Are you still there?')).toBeInTheDocument();
    expect(screen.getByText(/1:35/)).toBeInTheDocument();
    expect(screen.getByText(/saved on this device/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Stay signed in' }));
    expect(stay).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Sign out now' }));
    expect(out).toHaveBeenCalled();
  });
});

describe('the saved draft remembers the step', () => {
  it('reads the step a draft was saved on, and ignores a bad one', async () => {
    const { buildStoredDraft, readStoredDraft } = await import('../utils/formDraft');
    const stored = { ...buildStoredDraft({ insuredSurname: 'Bakare' }, false), meta: { title: 'Motor claim', path: '/claims/motor', step: 2, steps: 4 } };
    expect(readStoredDraft(stored)).toMatchObject({ step: 2, values: { insuredSurname: 'Bakare' } });
    expect(readStoredDraft({ ...stored, meta: { step: 'two' } })?.step).toBeNull();
  });
});
