import { useCallback } from 'react';
import { toast } from '@/hooks/use-toast';
import { downloadSubmissionDocument } from '@/services/secureDocumentService';

/**
 * Downloads a document attached to a submission through the backend, which checks the viewer's
 * access and streams the file. Stored values are often `gs://` paths that a browser cannot open,
 * so viewers must never link to them directly.
 *
 * `fieldKeys` lists the answer keys that may hold the file, in order; the first one with a value
 * is used (older submissions stored the same document under different keys).
 */
export function useSubmissionDocument(
  collection: string | undefined,
  submissionId: string | undefined,
  data: Record<string, unknown> | null | undefined,
) {
  return useCallback(
    (fieldKeys: string[], name: string) => {
      const key = fieldKeys.find((candidate) => Boolean(data?.[candidate]));
      if (!collection || !submissionId || !key) {
        toast({ title: 'This document isn’t available', variant: 'destructive' });
        return;
      }
      downloadSubmissionDocument(collection, submissionId, key, name).catch(() =>
        toast({ title: 'The document didn’t download', description: 'Try again. If it keeps failing, the file may be missing.', variant: 'destructive' }),
      );
    },
    [collection, submissionId, data],
  );
}
