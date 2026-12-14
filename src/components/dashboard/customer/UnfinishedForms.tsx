import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { CLOUD_DRAFT_KEEP_DAYS, listCloudDrafts, type CloudDraftSummary } from '@/services/cloudDrafts';
import { describeSavedAt } from '@/utils/formDraft';

/**
 * The signed-in customer's unfinished forms, saved in their account as they type
 * (services/cloudDrafts.ts; the answers are encrypted by the backend). "Continue" opens the form
 * with the answers filled in, on any device; "Discard" deletes the saved answers after a second
 * press. Drafts are deleted 30 days after the last save, and the list says so.
 */
export default function UnfinishedForms() {
  const { firebaseUser, clearFormDraft } = useAuth();
  const uid = firebaseUser && !firebaseUser.isAnonymous ? firebaseUser.uid : null;
  const [drafts, setDrafts] = useState<CloudDraftSummary[]>([]);
  const [keptForDays, setKeptForDays] = useState(CLOUD_DRAFT_KEEP_DAYS);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!uid) return;
    let live = true;
    listCloudDrafts()
      .then(result => {
        if (!live) return;
        setDrafts(result.drafts);
        setKeptForDays(result.keptForDays);
        setNow(Date.now());
      })
      // Not being able to list drafts must not get in the way of the rest of the page.
      .catch(error => console.warn('Could not load your unfinished forms', error));
    return () => { live = false; };
  }, [uid]);

  if (!uid || drafts.length === 0) return null;

  const discard = (draftKey: string) => {
    clearFormDraft(draftKey);
    setDrafts(rows => rows.filter(row => row.draftKey !== draftKey));
    setConfirming(null);
  };

  return (
    <section aria-labelledby="drafts-heading" data-testid="unfinished-forms">
      <h2 id="drafts-heading" className="text-xl font-semibold">Unfinished forms</h2>
      <p className="mt-1 text-[15px] text-muted-foreground">
        Saved to your account as you typed. Carry on here or on another device.{' '}
        <span data-testid="drafts-retention">Unfinished forms are kept for {keptForDays} days.</span>
      </p>
      <ul className="mt-4 divide-y divide-border overflow-hidden rounded-2xl border border-border bg-white">
        {drafts.map(draft => {
          const asking = confirming === draft.draftKey;
          const headingId = `draft-${draft.draftKey}`;
          return (
            <li key={draft.draftKey} data-testid="draft-row" className="flex flex-col gap-4 px-5 py-4 sm:flex-row sm:items-center sm:gap-6">
              <div className="min-w-0 flex-1">
                <p id={headingId} className="font-semibold">{draft.title}</p>
                <p className="mt-0.5 text-sm text-muted-foreground">
                  Last saved {describeSavedAt(draft.savedAt, Math.max(now, draft.savedAt))}
                  {draft.steps > 0 && draft.step > 0 && <> · Step {Math.min(draft.step, draft.steps)} of {draft.steps}</>}
                </p>
                {draft.steps > 0 && draft.step > 0 && (
                  <div className="mt-2 h-1.5 w-full max-w-xs overflow-hidden rounded-full bg-border" aria-hidden>
                    <div className="h-full rounded-full bg-primary" style={{ width: `${Math.round((Math.min(draft.step, draft.steps) / draft.steps) * 100)}%` }} />
                  </div>
                )}
                {draft.hadFiles && <p className="mt-2 text-sm text-warning">Files are not saved. You will need to add them again.</p>}
              </div>
              {asking ? (
                <div role="group" aria-label={`Discard ${draft.title}?`} className="flex flex-col gap-2 sm:items-end">
                  <p className="text-sm text-foreground">Delete these answers? This cannot be undone.</p>
                  <div className="flex gap-2">
                    <button type="button" onClick={() => discard(draft.draftKey)} data-testid="draft-discard-confirm"
                      className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-destructive px-4 font-semibold text-white hover:bg-destructive/90">
                      Discard
                    </button>
                    <button type="button" onClick={() => setConfirming(null)}
                      className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-input bg-white px-4 font-semibold hover:border-primary hover:text-primary">
                      Keep
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex shrink-0 gap-2">
                  <Link to={draft.path} state={{ resumeDraft: draft.draftKey }} aria-describedby={headingId} data-testid="draft-continue"
                    className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-primary px-4 font-semibold text-white hover:bg-primary/90">
                    Continue <ArrowRight className="h-4 w-4" aria-hidden />
                  </Link>
                  <button type="button" onClick={() => setConfirming(draft.draftKey)} aria-describedby={headingId} data-testid="draft-discard"
                    className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-input bg-white px-4 font-semibold hover:border-destructive hover:text-destructive">
                    Discard
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
