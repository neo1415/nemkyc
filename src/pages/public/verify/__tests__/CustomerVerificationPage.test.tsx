/**
 * Customer identity link page. Replaces the cac-upload-state-sync tests, which encoded the old
 * page's markup; the behaviours they guarded (file checks, all three CAC documents uploaded,
 * visible network errors) are checked here against the new page.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import CustomerVerificationPage from '../../CustomerVerificationPage';

const json = (body: unknown, ok = true) => Promise.resolve({ ok, json: () => Promise.resolve(body) } as Response);
const link = (type: 'NIN' | 'CAC', extra = {}) => ({ valid: true, entryInfo: { name: type === 'NIN' ? 'Yetunde' : 'Bello Ltd', policyEnding: '4630', verificationType: type, attemptsRemaining: 3, ...extra } });

function open(fetchImpl: (url: string, init?: RequestInit) => Promise<Response>) {
  const fetchMock = vi.fn(fetchImpl);
  vi.stubGlobal('fetch', fetchMock);
  render(<MemoryRouter initialEntries={['/verify/tok123']}><Routes><Route path="/verify/:token" element={<CustomerVerificationPage />} /></Routes></MemoryRouter>);
  return fetchMock;
}
const pdf = (name = 'doc.pdf', size = 1000) => new File([new Uint8Array(size)], name, { type: 'application/pdf' });

afterEach(() => { vi.unstubAllGlobals(); });

describe('customer identity link page', () => {
  it('shows no personal details beyond the first name and policy ending', async () => {
    open(() => json(link('NIN')));
    expect(await screen.findByRole('heading', { name: 'Confirm your NIN' })).toBeTruthy();
    expect(screen.getByText(/Hello Yetunde\./)).toBeTruthy();
    expect(screen.getByText(/policy ending 4630/)).toBeTruthy();
    expect(screen.queryByText(/demo/i)).toBeNull();
  });

  it('asks for 11 digits before sending anything', async () => {
    const f = open(() => json(link('NIN')));
    fireEvent.change(await screen.findByLabelText(/Your NIN/), { target: { value: '1234' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm my NIN' }));
    expect(await screen.findByText('Your NIN has 11 digits. You have entered 4.')).toBeTruthy();
    expect(f).toHaveBeenCalledTimes(1); // only the link lookup
  });

  it('shows the failure and tries left, and closes the link after the last try', async () => {
    let posts = 0;
    open((url, init) => {
      if (init?.method !== 'POST') return json(link('NIN'));
      posts += 1;
      return json({ success: false, error: "The details we hold for you don't match.", attemptsRemaining: 2 - (posts - 1) * 2 });
    });
    fireEvent.change(await screen.findByLabelText(/Your NIN/), { target: { value: '12345678901' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm my NIN' }));
    expect(await screen.findByText('You have 2 tries left.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm my NIN' }));
    expect(await screen.findByRole('heading', { name: "We couldn't confirm your details" })).toBeTruthy();
  });

  it('rejects a file of the wrong type, and uploads all three CAC documents before checking', async () => {
    const f = open((url, init) => {
      if (!init?.method || init.method === 'GET') return json(link('CAC'));
      if (url.includes('upload-document')) return json({ documentId: `d${Math.random()}` });
      return json({ success: true, verified: true });
    });
    fireEvent.change(await screen.findByLabelText('RC number'), { target: { value: 'rc1234567' } });
    const inputs = document.querySelectorAll<HTMLInputElement>('input[type=file]');
    expect(inputs).toHaveLength(3);
    fireEvent.change(inputs[0], { target: { files: [new File(['x'], 'virus.exe', { type: 'application/x-msdownload' })] } });
    expect(await screen.findByText(/PDF|JPG|PNG|file type|not allowed/i, { selector: 'p.text-destructive' })).toBeTruthy();
    inputs.forEach(input => fireEvent.change(input, { target: { files: [pdf()] } }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm company details' }));
    expect(await screen.findByRole('heading', { name: 'Thank you. Your details are confirmed.' })).toBeTruthy();
    const uploads = f.mock.calls.filter(([url]) => String(url).includes('upload-document'));
    expect(uploads).toHaveLength(3);
    const submit = f.mock.calls.find(([url, init]) => init?.method === 'POST' && !String(url).includes('upload-document'));
    expect(Object.keys(JSON.parse(String(submit?.[1]?.body)).documentIds)).toEqual(['certificate_of_incorporation', 'particulars_of_directors', 'share_allotment']);
  });

  it('shows a plain message, not the browser error, when the network fails', async () => {
    open((url, init) => (init?.method === 'POST' ? Promise.reject(new TypeError('Failed to fetch')) : json(link('NIN'))));
    fireEvent.change(await screen.findByLabelText(/Your NIN/), { target: { value: '12345678901' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm my NIN' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/check your connection/));
  });

  it('explains an expired link', async () => {
    open(() => json({ valid: false, expired: true }));
    expect(await screen.findByRole('heading', { name: 'This link has expired' })).toBeTruthy();
  });
});
