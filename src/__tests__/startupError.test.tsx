import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, screen } from '@testing-library/react';
import { createRoot, type Root } from 'react-dom/client';
import { startApp } from '../startApp';

// Audit U-01: a configuration error thrown while the app's modules load left a blank white page.

let root: Root | null = null;

function mount() {
  const container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  return root;
}

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('startApp', () => {
  it('renders the app when it loads', async () => {
    await act(() => startApp(mount(), async () => ({ default: () => <p>The app</p> })));
    expect(screen.getByText('The app')).toBeInTheDocument();
  });

  it('shows a plain error page, without the error text, when loading throws', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const secret = 'Firebase: Error (auth/invalid-api-key) AIzaSy-not-a-real-key';
    await act(() => startApp(mount(), async () => { throw new Error(secret); }));

    expect(screen.getByRole('heading', { name: 'This page could not load' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '+234 811 793 5563' })).toHaveAttribute('href', 'tel:+2348117935563');
    expect(document.body.textContent).not.toContain('AIzaSy');
    expect(log).toHaveBeenCalled();
  });
});
