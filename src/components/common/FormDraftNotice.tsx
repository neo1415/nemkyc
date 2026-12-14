import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '../ui/button';
import type { FormDraftView } from '@/hooks/useFormDraft';
import { describeSavedAt, formatDraftDate } from '@/utils/formDraft';

/** Shown instead of the form when an unfinished one is saved on this device or in the account. */
export function DraftBanner({ draft }: { draft: FormDraftView }) {
  if (draft.phase === 'checking') {
    return (
      <p role="status" aria-live="polite" className="flex items-center justify-center gap-2 py-10 text-[15px] text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin text-primary motion-reduce:animate-none" aria-hidden />
        Checking for a saved form…
      </p>
    );
  }
  if (draft.phase !== 'found' || !draft.found) return null;

  const { savedAt, hadFiles } = draft.found;
  return (
    <section aria-labelledby="draft-banner-title" className="mx-auto w-full max-w-3xl rounded-2xl border border-border bg-white p-5 sm:p-6">
      <h2 id="draft-banner-title" className="text-lg font-semibold text-foreground">
        {savedAt ? `You have an unfinished form from ${formatDraftDate(savedAt)}` : 'You have an unfinished form'}
      </h2>
      <p className="mt-1 text-[15px] text-muted-foreground">
        {draft.savedToAccount ? 'It is saved to your account.' : 'It is saved on this device.'} Continue where you stopped, or start again with an empty form.
      </p>
      {hadFiles && (
        <p className="mt-3 rounded-xl bg-warning-soft px-3 py-2 text-sm text-warning">
          Files are not saved. You will need to add them again.
        </p>
      )}
      <div className="mt-5 flex flex-col gap-2 sm:flex-row">
        <Button type="button" size="lg" onClick={draft.continueDraft}>Continue</Button>
        <Button type="button" size="lg" variant="outline" onClick={draft.startAgain}>Start again</Button>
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
      <p role="status" className="text-[13px] text-warning">
        {draft.savedToAccount
          ? 'Could not save your answers. Keep this page open until you submit.'
          : 'Could not save on this device. Keep this page open until you submit.'}
      </p>
    );
  }
  if (!draft.savedAt) return null;
  return (
    <p className="text-[13px] text-muted-foreground">
      {draft.savedToAccount ? 'Saved to your account' : 'Saved on this device'} · {describeSavedAt(draft.savedAt, Math.max(now, draft.savedAt))}
    </p>
  );
}
