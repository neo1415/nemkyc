/**
 * Claim photos and videos. Mirrors apps/backend/server-utils/claimEvidence.cjs: a file that passes
 * here is one the backend accepts (the backend still checks the file's bytes itself).
 */

export const EVIDENCE_MAX_MB = 50;
export const EVIDENCE_MAX_BYTES = EVIDENCE_MAX_MB * 1024 * 1024;
/** With the claim form. */
export const EVIDENCE_MAX_PER_SUBMISSION = 10;
/** On one claim in all, including any added later. */
export const EVIDENCE_MAX_PER_CLAIM = 20;

const TYPES_BY_EXTENSION: Record<string, string> = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.heic': 'image/heic', '.heif': 'image/heic',
  '.webp': 'image/webp', '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm',
};
const ACCEPTED_TYPES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/heic', 'image/heif', 'image/webp', 'video/mp4', 'video/quicktime', 'video/webm', 'video/x-m4v']);

/** Value for `<input type="file" accept>`. */
export const EVIDENCE_ACCEPT = [...Object.keys(TYPES_BY_EXTENSION), 'image/*', 'video/*'].join(',');

export const EVIDENCE_LIMIT_TEXT = 'Photos (JPG, PNG, HEIC or WebP) and videos (MP4, MOV or WebM), up to 50 MB each.';

const extensionOf = (name: string) => {
  const dot = name.lastIndexOf('.');
  return dot === -1 ? '' : name.slice(dot).toLowerCase();
};

/** A file the customer picked, before it is sent. */
export function checkEvidenceFile(file: Pick<File, 'name' | 'size' | 'type'>): { ok: true } | { ok: false; reason: string } {
  const extensionType = TYPES_BY_EXTENSION[extensionOf(file.name)];
  const declared = (file.type || '').toLowerCase();
  // Phones often give HEIC and MOV files no type; the name decides then.
  if (!extensionType && !ACCEPTED_TYPES.has(declared)) {
    return { ok: false, reason: `${file.name} is not a photo or video we can accept. ${EVIDENCE_LIMIT_TEXT}` };
  }
  if (file.size <= 0) return { ok: false, reason: `${file.name} is empty.` };
  if (file.size > EVIDENCE_MAX_BYTES) {
    return { ok: false, reason: `${file.name} is larger than ${EVIDENCE_MAX_MB} MB. Please choose a shorter video or a smaller photo.` };
  }
  return { ok: true };
}

/** "4.2 MB", "820 KB". */
export function formatFileSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** What the upload returned, as kept in the form until it is submitted. */
export interface EvidenceUpload {
  url: string;
  name: string;
  contentType: string;
  size: number;
}

/** One photo or video as stored on the claim (written by the server). */
export interface ClaimEvidenceFile extends EvidenceUpload {
  key: string;
  addedAt: string;
  addedBy: 'customer' | 'staff';
}

export const isVideo = (contentType: string) => contentType.startsWith('video/');

/** The stored list on a claim record, ignoring anything malformed. */
export function evidenceFilesOf(record: Record<string, unknown> | null | undefined): ClaimEvidenceFile[] {
  const list = record?.evidenceFiles;
  if (!Array.isArray(list)) return [];
  return list.filter((f): f is ClaimEvidenceFile =>
    Boolean(f) && typeof f === 'object' && typeof f.key === 'string' && /^ev-[0-9a-f]{8}$/.test(f.key)
    && typeof f.name === 'string' && typeof f.contentType === 'string');
}

/** Keeps only well-formed upload references (e.g. from a saved draft). */
export function evidenceUploadsOf(value: unknown): EvidenceUpload[] {
  if (!Array.isArray(value)) return [];
  return value.filter((f): f is EvidenceUpload =>
    Boolean(f) && typeof f === 'object' && typeof f.url === 'string' && f.url.startsWith('gs://')
    && typeof f.name === 'string' && typeof f.contentType === 'string' && typeof f.size === 'number').slice(0, EVIDENCE_MAX_PER_SUBMISSION);
}
