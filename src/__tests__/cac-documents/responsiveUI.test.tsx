/**
 * CAC document preview at different screen sizes (Requirements 15.1, 15.2, 15.5).
 *
 * The preview is an MUI dialog, so it renders into document.body, not the render container.
 * Zoom controls and the PDF frame appear once the document has loaded.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { CACDocumentPreview } from '../../components/identity/CACDocumentPreview';
import { CACDocumentMetadata, CACDocumentType, DocumentStatus } from '../../types/cacDocuments';

vi.mock('../../services/cacStorageService', () => ({
  getDocumentForPreview: vi.fn().mockResolvedValue(new ArrayBuffer(100)),
  downloadDocument: vi.fn().mockResolvedValue(undefined)
}));

vi.mock('../../services/cacEncryptionService', () => ({
  createBlobFromDecryptedData: vi.fn((data, mimeType) => new Blob([data], { type: mimeType }))
}));

vi.mock('../../services/cacAccessControl', () => ({
  shouldShowDocumentActions: vi.fn().mockReturnValue(true)
}));

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { uid: 'user-123', email: 'test@example.com', role: 'admin' }
  })
}));

function setViewportSize(width: number, height: number) {
  Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: width });
  Object.defineProperty(window, 'innerHeight', { writable: true, configurable: true, value: height });
  window.dispatchEvent(new Event('resize'));
}

function createMockDocument(overrides?: Partial<CACDocumentMetadata>): CACDocumentMetadata {
  return {
    id: 'doc-123',
    identityRecordId: 'identity-123',
    documentType: CACDocumentType.CERTIFICATE_OF_INCORPORATION,
    filename: 'certificate.pdf',
    fileSize: 1024 * 1024,
    mimeType: 'application/pdf',
    storagePath: '/cac-documents/doc-123',
    uploadedAt: new Date(),
    uploaderId: 'user-123',
    encryptionMetadata: { algorithm: 'aes-256-gcm', keyVersion: 'v1', iv: 'test-iv', authTag: 'test-auth-tag' },
    status: DocumentStatus.UPLOADED,
    version: 1,
    isCurrent: true,
    ...overrides
  };
}

const renderPreview = (doc: CACDocumentMetadata) =>
  render(<CACDocumentPreview open onClose={vi.fn()} document={doc} ownerId="user-123" />);

const SIZES: Array<[string, number, number]> = [
  ['desktop', 1920, 1080],
  ['tablet', 768, 1024],
  ['mobile', 375, 667],
  ['minimum width', 320, 568],
];

describe('CAC document preview at different screen sizes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    URL.createObjectURL = vi.fn(() => 'blob:preview');
    URL.revokeObjectURL = vi.fn();
  });

  for (const [name, width, height] of SIZES) {
    it(`shows a PDF with its name and download button at ${name} (${width}px)`, async () => {
      setViewportSize(width, height);
      renderPreview(createMockDocument());

      expect(screen.getByRole('dialog')).toBeInTheDocument();
      expect(screen.getByText('certificate.pdf')).toBeInTheDocument();
      expect(await screen.findByTitle('certificate.pdf')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /download/i })).toBeInTheDocument();
    });

    it(`shows zoom controls for an image at ${name} (${width}px)`, async () => {
      setViewportSize(width, height);
      renderPreview(createMockDocument({ mimeType: 'image/jpeg', filename: 'certificate.jpg' }));

      expect(await screen.findByRole('button', { name: 'Zoom In' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Zoom Out' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /download/i })).toBeInTheDocument();
    });
  }

  it('stays open when the phone turns from portrait to landscape', async () => {
    setViewportSize(375, 667);
    const doc = createMockDocument();
    const { rerender } = renderPreview(doc);
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    setViewportSize(667, 375);
    rerender(<CACDocumentPreview open onClose={vi.fn()} document={doc} ownerId="user-123" />);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(await screen.findByTitle('certificate.pdf')).toBeInTheDocument();
  });
});
