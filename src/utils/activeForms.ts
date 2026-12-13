/**
 * Forms open on this page that save drafts (useFormDraft registers itself). Before a sign-out for
 * being away, everything typed is written to the device first, and the form is remembered so
 * signing back in can open it again with the answers.
 */
type Flush = () => Promise<void>;
const open = new Map<string, Flush>();

export function registerActiveForm(formType: string, flush: Flush): () => void {
  open.set(formType, flush);
  return () => {
    if (open.get(formType) === flush) open.delete(formType);
  };
}

/** Saves every open form now. Returns the form type of the most recently opened one, if any. */
export async function saveActiveForms(): Promise<string | undefined> {
  const entries = [...open.entries()];
  await Promise.all(entries.map(([, flush]) => flush().catch(() => undefined)));
  return entries.length ? entries[entries.length - 1][0] : undefined;
}
