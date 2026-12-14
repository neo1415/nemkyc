/**
 * Development-only preview of migrated CMS forms: /dev/forms and /dev/forms/:formId.
 * Nothing is submitted anywhere; the submit handler only shows the answers that would be stored.
 */
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { Answers, FormRevision } from '@/formEngine';
import { FormRenderer, type SaveStatus } from '@/formEngine/react';
import seedIndex from '@/formEngine/seed/index.json';

const seeds = import.meta.glob<{ default: FormRevision }>('../../formEngine/seed/*.json');

export default function FormPreview() {
  const { formId } = useParams();
  const [rev, setRev] = useState<FormRevision | null>(null);
  const [submitted, setSubmitted] = useState<Answers | null>(null);
  const [save, setSave] = useState<SaveStatus>('idle');

  useEffect(() => {
    setRev(null);
    setSubmitted(null);
    const load = formId && seeds[`../../formEngine/seed/${formId}.json`];
    if (load) load().then(m => setRev(m.default));
  }, [formId]);

  if (!formId) {
    return (
      <main className="mx-auto max-w-3xl p-6">
        <h1 className="text-2xl font-semibold">Migrated forms (preview)</h1>
        <p className="mt-1 text-muted-foreground">Generated from the legacy inventory. Nothing here is sent anywhere.</p>
        <ul className="mt-6 divide-y rounded-xl border bg-white">
          {seedIndex.map(f => (
            <li key={f.id}><Link className="flex justify-between px-4 py-3 hover:bg-muted/50" to={`/dev/forms/${f.id}`}>
              <span className="font-medium">{f.title}</span><span className="text-sm text-muted-foreground">{f.category} · {f.fields} fields</span>
            </Link></li>
          ))}
        </ul>
      </main>
    );
  }
  if (!rev) return <main className="p-6 text-muted-foreground">Loading…</main>;

  return (
    <main className="min-h-screen bg-background px-4 py-8 sm:py-12">
      <div className="mx-auto mb-6 max-w-[680px]">
        <Link to="/dev/forms" className="text-sm font-semibold text-primary">← All forms</Link>
        <p className="mt-3 text-sm font-semibold uppercase tracking-wide text-primary">{rev.schema.category}</p>
        <h1 className="text-3xl font-semibold">{rev.schema.title}</h1>
      </div>
      {submitted ? (
        <pre className="mx-auto max-w-[680px] overflow-auto rounded-xl bg-white p-4 text-xs">{JSON.stringify(submitted, null, 2)}</pre>
      ) : (
        <FormRenderer schema={rev.schema} saveStatus={save}
          onChange={() => { setSave('saving'); setTimeout(() => setSave('saved'), 300); }}
          onSubmit={async a => setSubmitted(a)} submitLabel="Preview what would be stored" />
      )}
    </main>
  );
}
