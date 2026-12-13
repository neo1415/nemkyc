import { describe, expect, it } from 'vitest';
import { eventLabel, eventSummary, eventTone } from '../pages/admin/eventLabels';

describe('events log wording for sign-in', () => {
  it('a normal sign-in reads as a plain, neutral "Signed in"', () => {
    const row = { action: 'login', targetType: 'user', targetId: 'u1', details: { loginMethod: 'password', secondFactor: null, success: true } };
    expect(eventLabel(row)).toBe('Signed in');
    expect(eventTone(row)).toBe('neutral');
    expect(eventSummary(row)).toBe('Signed in with email and password');
    expect(eventSummary({ ...row, details: { loginMethod: 'password', secondFactor: 'totp' } })).toBe('Signed in with email and password and two-step code');
  });

  it('a wrong password and a refused session say why', () => {
    const failed = { action: 'failed-login', details: { reason: 'auth/wrong-password', reasonText: 'Wrong password' } };
    expect(eventLabel(failed)).toBe('Sign-in failed');
    expect(eventTone(failed)).toBe('danger');
    expect(eventSummary(failed)).toBe('Wrong password');
    const blocked = { action: 'login-blocked', details: { reason: 'MFA_REQUIRED', reasonText: 'Two-step sign-in must be set up first' } };
    expect(eventLabel(blocked)).toBe('Sign-in stopped');
    expect(eventTone(blocked)).toBe('warning');
    expect(eventSummary(blocked)).toBe('Two-step sign-in must be set up first');
  });

  it('sign-out and password events have their own words', () => {
    expect(eventLabel({ action: 'logout' })).toBe('Signed out');
    expect(eventLabel({ action: 'password-change' })).toBe('Password changed');
    expect(eventLabel({ action: 'password-reset-completed' })).toBe('Password reset');
    expect(eventSummary({ action: 'password-reset-by-admin', targetName: 'ada@example.com' })).toBe('Temporary password sent to ada@example.com');
  });

  it('a request the server refused is marked, not shown as if it worked', () => {
    const row = { action: 'password-change', responseStatus: 400 };
    expect(eventLabel(row)).toBe('Password changed (refused)');
    expect(eventTone(row)).toBe('warning');
    expect(eventSummary(row)).toBe('Password not changed');
    expect(eventLabel({ action: 'view', responseStatus: 403 })).toBe('View (refused)');
  });

  it('other rows keep their target summary', () => {
    expect(eventSummary({ action: 'create', targetType: 'api-endpoint', targetId: '/api/identity/lists' })).toBe('api-endpoint: /api/identit...');
    expect(eventSummary({ action: 'send', targetType: 'email', targetId: 'a@b.com' })).toBe('Email to a@b.com');
  });
});
