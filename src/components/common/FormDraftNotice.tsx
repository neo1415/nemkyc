import { useEffect, useState } from 'react';
import { Button } from '../ui/button';
import type { FormDraftView } from '@/hooks/useFormDraft';
import { describeSavedAt, formatDraftDate } from '@/utils/formDraft';

/** Shown instead of the form when an unfinished one is saved on this device. */
export function DraftBanner({ draft }: { draft: FormDraftView }) {
  if (draft.phase === 'checking') {
    return <p className="py-8 text-center text-sm text-muted-foreground">Checking for a saved form…</p>;
  }
  if (draft.phase !== 'found' || !draft.found) return null;

  const { savedAt, hadFiles } = draft.found;
  return (
    <section aria-labelledby="draft-banner-title" className="rounded-md border border-border bg-muted/40 p-4 sm:p-5">
      <h2 id="draft-banner-title" className="text-base font-semibold text-foreground">
        {savedAt ? `You have an unfinished form from ${formatDraftDate(savedAt)}` : 'You have an unfinished form'}
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        It is saved on this device. Continue where you stopped, or start again with an empty form.
      </p>
      {hadFiles && (
        <p className="mt-2 text-sm text-foreground">
          Files are not saved. You will need to add them again.
        </p>
      )}
      <div className="mt-4 flex flex-col gap-2 sm:flex-row">
        <Button type="button" onClick={draft.continueDraft}>Continue</Button>
        <Button type="button" variant="outline" onClick={draft.startAgain}>Start again</Button>
      </div>
    </section>
  );
}

/** The quiet line next to the form buttons: "Saved on this device · 2 min ago". */
export function DraftSavedStatus({ draft }: { draft: FormDraftView }) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    setNow(Date.now());
    if (!draft.savedAt) return;
    const id = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(id);
  }, [draft.savedAt]);

  if (draft.saveFailed) {
    return (
      <p role="status" className="text-xs text-amber-700">
        Could not save on this device. Keep this page open until you submit.
      </p>
    );
  }
  if (!draft.savedAt) return null;
  return (
    <p className="text-xs text-muted-foreground">
      Saved on this device · {describeSavedAt(draft.savedAt, Math.max(now, draft.savedAt))}
    </p>
  );
}
