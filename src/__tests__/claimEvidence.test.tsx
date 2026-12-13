import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { checkEvidenceFile, evidenceFilesOf, evidenceUploadsOf, formatFileSize, type EvidenceUpload } from '../config/evidencePolicy';

const uploads = vi.hoisted(() => ({
  calls: [] as { file: File; onProgress: (f: number) => void; resolve: (v: unknown) => void; reject: (e: unknown) => void; cancel: ReturnType<typeof vi.fn> }[],
}));

vi.mock('@/services/evidenceService', () => {
  class EvidenceUploadCancelled extends Error {}
  return {
    EvidenceUploadCancelled,
    uploadEvidence: (file: File, onProgress: (f: number) => void) => {
      let resolve!: (v: unknown) => void;
      let reject!: (e: unknown) => void;
      const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
      const cancel = vi.fn(() => reject(new EvidenceUploadCancelled('cancelled')));
      uploads.calls.push({ file, onProgress, resolve, reject, cancel });
      return { promise, cancel };
    },
  };
});

const { default: ClaimEvidenceUpload } = await import('../components/claims/ClaimEvidenceUpload');

const MB = 1024 * 1024;
const fileOf = (name: string, type: string, size = 1000) => {
  const file = new File(['x'], name, { type });
  Object.defineProperty(file, 'size', { value: size });
  return file;
};

describe('which photos and videos may be added', () => {
  it('accepts the photo and video types the backend accepts, up to 50 MB', () => {
    expect(checkEvidenceFile(fileOf('a.jpg', 'image/jpeg')).ok).toBe(true);
    expect(checkEvidenceFile(fileOf('a.HEIC', '')).ok).toBe(true);
    expect(checkEvidenceFile(fileOf('clip.mov', '')).ok).toBe(true);
    expect(checkEvidenceFile(fileOf('clip.webm', 'video/webm')).ok).toBe(true);
    expect(checkEvidenceFile(fileOf('big.mp4', 'video/mp4', 50 * MB)).ok).toBe(true);
  });

  it('refuses documents, other types and anything over 50 MB, saying why', () => {
    const pdf = checkEvidenceFile(fileOf('report.pdf', 'application/pdf'));
    expect(pdf).toMatchObject({ ok: false });
    expect(!pdf.ok && pdf.reason).toMatch(/not a photo or video/);
    const big = checkEvidenceFile(fileOf('long.mp4', 'video/mp4', 50 * MB + 1));
    expect(!big.ok && big.reason).toMatch(/larger than 50 MB/);
    expect(checkEvidenceFile(fileOf('x.gif', 'image/gif')).ok).toBe(false);
  });

  it('reads only well-formed lists from a record or a draft', () => {
    expect(evidenceFilesOf({ evidenceFiles: [{ key: 'ev-0123abcd', name: 'a.jpg', contentType: 'image/jpeg' }, { key: 'bad' }, null] })).toHaveLength(1);
    expect(evidenceFilesOf({})).toEqual([]);
    expect(evidenceUploadsOf([{ url: 'gs://b/claim-evidence/x/a.jpg', name: 'a.jpg', contentType: 'image/jpeg', size: 3 }, { url: 'https://x' }])).toHaveLength(1);
    expect(formatFileSize(4.25 * MB)).toBe('4.3 MB');
    expect(formatFileSize(800 * 1024)).toBe('800 KB');
  });
});

function Harness({ max, onBusy }: { max?: number; onBusy?: (b: boolean) => void }) {
  const [value, setValue] = useState<EvidenceUpload[]>([]);
  return (
    <>
      <ClaimEvidenceUpload value={value} onChange={setValue} max={max} onBusyChange={onBusy} />
      <output data-testid="value">{JSON.stringify(value.map(v => v.name))}</output>
    </>
  );
}

describe('adding photos and videos to a claim', () => {
  beforeEach(() => { uploads.calls.length = 0; });

  it('shows progress, holds back submit while uploading, then lists the file', async () => {
    const onBusy = vi.fn();
    render(<Harness onBusy={onBusy} />);
    fireEvent.change(screen.getByTestId('evidence-input'), { target: { files: [fileOf('damage.jpg', 'image/jpeg', 2 * MB)] } });
    expect(uploads.calls).toHaveLength(1);
    act(() => uploads.calls[0].onProgress(0.4));
    expect(screen.getByRole('progressbar', { name: 'Uploading damage.jpg' })).toHaveAttribute('aria-valuenow', '40');
    expect(onBusy).toHaveBeenLastCalledWith(true);

    await act(async () => { uploads.calls[0].resolve({ url: 'gs://b/claim-evidence/u/1_damage.jpg', name: 'damage.jpg', contentType: 'image/jpeg', size: 2 * MB }); });
    expect(screen.getByTestId('value')).toHaveTextContent('["damage.jpg"]');
    expect(screen.getByText('1 of 10 added')).toBeInTheDocument();
    expect(onBusy).toHaveBeenLastCalledWith(false);
  });

  it('can remove a file, or cancel one still uploading, before submitting', async () => {
    render(<Harness />);
    fireEvent.change(screen.getByTestId('evidence-input'), { target: { files: [fileOf('a.jpg', 'image/jpeg'), fileOf('b.mp4', 'video/mp4')] } });
    await act(async () => { uploads.calls[0].resolve({ url: 'gs://b/claim-evidence/u/a.jpg', name: 'a.jpg', contentType: 'image/jpeg', size: 1000 }); });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel uploading b.mp4' }));
    expect(uploads.calls[1].cancel).toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByText('b.mp4')).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'Remove a.jpg' }));
    expect(screen.getByTestId('value')).toHaveTextContent('[]');
  });

  it('says why a file was refused and keeps to the limit', async () => {
    render(<Harness max={2} />);
    fireEvent.change(screen.getByTestId('evidence-input'), {
      target: { files: [fileOf('notes.pdf', 'application/pdf'), fileOf('1.jpg', 'image/jpeg'), fileOf('2.jpg', 'image/jpeg'), fileOf('3.jpg', 'image/jpeg')] },
    });
    expect(uploads.calls.map(c => c.file.name)).toEqual(['1.jpg', '2.jpg']);
    expect(screen.getByRole('alert')).toHaveTextContent(/notes.pdf is not a photo or video.*up to 2 photos and videos/);
  });

  it('shows the server’s reason when an upload fails, and lets the customer remove it', async () => {
    render(<Harness />);
    fireEvent.change(screen.getByTestId('evidence-input'), { target: { files: [fileOf('fake.jpg', 'image/jpeg')] } });
    await act(async () => { uploads.calls[0].reject(new Error('This file does not look like a photo or video we accept.')); });
    expect(screen.getByText('This file does not look like a photo or video we accept.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Remove fake.jpg' }));
    expect(screen.queryByText('fake.jpg')).not.toBeInTheDocument();
  });
});
