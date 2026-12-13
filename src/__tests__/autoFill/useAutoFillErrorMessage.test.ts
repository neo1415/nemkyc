import { describe, it, expect, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { IdentifierType } from '../../types/autoFill';

const captured: { config?: any } = {};
vi.mock('../../services/autoFill/InputTriggerHandler', () => ({
  InputTriggerHandler: class {
    constructor(config: unknown) { captured.config = config; }
    attachToField() {}
    detachFromField() {}
  },
}));
vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'u1', email: 'a@b.c', role: 'user' } }) }));

import { useAutoFill } from '../../hooks/useAutoFill';

describe('useAutoFill error text', () => {
  it('keeps the server reason instead of overwriting it with the generic message', () => {
    const formElement = document.createElement('form');
    const input = document.createElement('input');
    formElement.appendChild(input);
    const { result } = renderHook(() => useAutoFill({ formElement, identifierType: IdentifierType.NIN }));
    act(() => { result.current.attachToField(input); });
    act(() => {
      captured.config.onVerificationError({ code: 'VERIFY_AT_SUBMIT', message: "We'll check this number against your details when you submit." });
      captured.config.onVerificationComplete(false);
    });
    expect(result.current.state.error?.message).toMatch(/when you submit/);
  });

  it('falls back to the generic message when no reason was reported', () => {
    const formElement = document.createElement('form');
    const input = document.createElement('input');
    formElement.appendChild(input);
    const { result } = renderHook(() => useAutoFill({ formElement, identifierType: IdentifierType.NIN }));
    act(() => { result.current.attachToField(input); });
    act(() => { captured.config.onVerificationComplete(false); });
    expect(result.current.state.error?.message).toMatch(/could not verify this NIN/);
  });
});
