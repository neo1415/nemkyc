/**
 * Customer page for a stand-alone Form CMS form (one made in the CMS, for example imported from a
 * paper form): /forms/:formId. Draws the published schema and sends the answers to
 * POST /api/form-cms/public/:formId/submit, which checks them against the same schema.
 */
import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import type { Answers, Field, FormSchema } from '@/formEngine';
import { FormRenderer, type UploadedFile } from '@/formEngine/react';
import { LoadingState } from '@/components/common/States';
import { formCmsApi } from '@/services/formCmsApi';
import { uploadFile } from '@/services/fileService';
import SuccessModal from '@/components/common/SuccessModal';
import { auth } from '@/firebase/config';

type State =
  | { phase: 'loading' }
  | { phase: 'missing' }
  | { phase: 'ready'; schema: FormSchema }
  | { phase: 'sent'; schema: FormSchema; ticketId: string; signedIn: boolean };

export default function CmsPublicForm() {
  const { formId = '' } = useParams();
  const [state, setState] = useState<State>({ phase: 'loading' });
  const [error, setError] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setState({ phase: 'loading' });
    formCmsApi.publicSchema(formId)
      .then(r => { if (!cancelled) setState({ phase: 'ready', schema: r.schema }); })
      .catch(() => { if (!cancelled) setState({ phase: 'missing' }); });
    return () => { cancelled = true; };
  }, [formId]);

  if (state.phase === 'loading') return <div className="mx-auto max-w-[680px] px-4 py-10"><LoadingState label="Loading the form…" /></div>;
  if (state.phase === 'missing') {
    return (
      <main className="mx-auto max-w-[680px] px-4 py-16">
        <h1 className="text-2xl font-semibold text-foreground">This form isn't available</h1>
        <p className="mt-2 text-muted-foreground">Check the link you were given, or contact NEM Insurance for help.</p>
      </main>
    );
  }
  if (state.phase === 'sent') {
    return (
      <main className="mx-auto max-w-[680px] px-4 py-16" role="status">
        <h1 className="text-2xl font-semibold text-foreground">Thank you. Your form has been sent.</h1>
        <p className="mt-2 text-muted-foreground">Your reference is <b className="font-mono" data-testid="cms-ticket-id">{state.ticketId}</b>. Keep it in case you need to contact us about this form.</p>
        <SuccessModal
          isOpen={modalOpen}
          onClose={() => setModalOpen(false)}
          formType={state.schema.title}
          message={state.signedIn
            ? 'We have your answers. You can follow this form, and see our decision, in your account.'
            : 'We have your answers. Our team will review them and contact you if anything else is needed.'}
          ticketId={state.ticketId}
          referenceNote={state.signedIn ? undefined : 'Please keep it for your records and quote it if you contact us.'}
        />
      </main>
    );
  }

  const { schema } = state;
  const upload = async (field: Field, file: File): Promise<UploadedFile> => {
    const url = await uploadFile(file, `cms-forms/${formId}/${field.key}`);
    return { name: file.name, size: file.size, type: file.type, url };
  };
  const submit = async (answers: Answers) => {
    setError(null);
    try {
      const r = await formCmsApi.submitPublic(formId, answers);
      setState({ phase: 'sent', schema, ticketId: r.ticketId, signedIn: Boolean(auth.currentUser) });
      setModalOpen(true);
      window.scrollTo({ top: 0 });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'We couldn\'t send the form. Please try again.');
    }
  };

  return (
    <main className="mx-auto max-w-6xl px-4 pb-16 pt-8 sm:px-6 lg:px-8">
      <div className="mx-auto mb-6 max-w-[680px]">
        <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-[28px]">{schema.title}</h1>
        <p className="mt-1 text-[15px] text-muted-foreground">Please fill out this form completely and accurately. Questions not marked optional must be answered.</p>
      </div>
      {error && <p role="alert" className="mx-auto mb-4 max-w-[680px] rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">{error}</p>}
      <FormRenderer schema={schema} uploadFile={upload} onSubmit={submit} submitLabel="Send form" />
    </main>
  );
}
