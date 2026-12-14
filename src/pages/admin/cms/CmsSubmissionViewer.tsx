/**
 * One answer to a form made in the Form CMS, for staff (/admin/form/:collection/:id) and for the
 * customer who sent it (/submission/:collection/:id). The questions come from the schema revision
 * the customer answered, so the record always reads as the form looked when it was filled in.
 *
 * Staff get the same Processing / Approved / Rejected buttons as other forms; the server saves the
 * status and emails the customer about a decision. Both get the PDF on the NEM letterhead.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Download, Loader2 } from 'lucide-react';
import { answerSummary, type AnswerRow, type Field, type FormSchema, allFields } from '@/formEngine';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/hooks/use-toast';
import { cmsAreaByCollection, cmsListPath, type CmsSubmissionRecord } from '@/config/cmsSubmissions';
import { formCmsApi, FormCmsError } from '@/services/formCmsApi';
import { downloadDynamicPDF } from '@/services/dynamicPdfService';
import { downloadSubmissionDocument } from '@/services/secureDocumentService';
import SubmissionStatusControls from '@/components/admin/SubmissionStatusControls';
import ClaimStatusPanel from '@/components/admin/ClaimStatusPanel';
import ClaimTransitionDialog from '@/components/admin/ClaimTransitionDialog';
import InfoRequestsSection, { type InfoRequestsSectionProps } from '@/components/admin/infoRequests/InfoRequestsSection';
import ClaimProgress from '@/components/claims/ClaimProgress';
import ClaimTimeline from '@/components/claims/ClaimTimeline';
import { STEPS, resolveClaimBlock, type ClaimBlock, type ClaimStep, type LegacyStatus } from '@/lib/claimLifecycle';
import {
  Answer,
  AnswerGroupTitle,
  AnswerList,
  AnswerSection,
  BackToListLink,
  DocumentList,
  DocumentRow,
  HeaderButton,
  SubmissionError,
  SubmissionHeader,
  SubmissionNoPermission,
  SubmissionNotFound,
  SubmissionSkeleton,
  formatSubmittedDate,
} from '@/components/common/SubmissionView';
import { buildCmsPdf, cmsPdfFileName } from './cmsSubmissionPdf';

type Load =
  | { phase: 'loading' }
  | { phase: 'not-found' }
  | { phase: 'no-access' }
  | { phase: 'error' }
  | { phase: 'ready'; record: CmsSubmissionRecord; schema: FormSchema };

type StoredFile = { name?: string; url?: string };

/** The uploaded files of a record, one row per file, in form order. */
export function cmsDocuments(schema: FormSchema, answers: Record<string, unknown>): { field: Field; file: StoredFile; index: number }[] {
  return allFields(schema)
    .filter(({ field, parent }) => !parent && (field.type === 'file' || field.type === 'files'))
    .flatMap(({ field }) => {
      const value = answers[field.key];
      const files = (Array.isArray(value) ? value : value ? [value] : []) as StoredFile[];
      return files.map((file, index) => ({ field, file, index }));
    });
}

const WIDE = new Set(['textarea', 'address', 'repeater', 'table', 'files', 'multiselect']);

function Rows({ rows, fieldsByKey }: { rows: AnswerRow[]; fieldsByKey: Map<string, Field> }) {
  return (
    <AnswerList>
      {rows.map((row) => (
        <Answer key={row.key} label={row.label} value={row.children ? undefined : row.value} wide={WIDE.has(fieldsByKey.get(row.key)?.type ?? '') || !!row.children}>
          {row.children && (
            row.children.length === 0 ? null : (
              <div className="mt-1 flex flex-col gap-3">
                {row.children.map((child, i) => (
                  <div key={i} className="rounded-xl border border-border bg-background p-4">
                    <AnswerGroupTitle>{row.label} {i + 1}</AnswerGroupTitle>
                    <Rows rows={child} fieldsByKey={fieldsByKey} />
                  </div>
                ))}
              </div>
            )
          )}
        </Answer>
      ))}
    </AnswerList>
  );
}

export default function CmsSubmissionViewer({ mode }: { mode: 'staff' | 'customer' }) {
  const { collection = '', id = '' } = useParams<{ collection: string; id: string }>();
  const { user } = useAuth();
  const { toast } = useToast();
  const [load, setLoad] = useState<Load>({ phase: 'loading' });
  const [busyPdf, setBusyPdf] = useState(false);
  const [busyDoc, setBusyDoc] = useState<string | null>(null);
  const [transition, setTransition] = useState<{ open: boolean; step?: ClaimStep }>({ open: false });
  const area = cmsAreaByCollection(collection);

  const fetchRecord = useCallback(async () => {
    setLoad({ phase: 'loading' });
    try {
      const record = await formCmsApi.submission(collection, id);
      const { schema } = await formCmsApi.revisionSchema(record.formId, record.cmsRevision);
      setLoad({ phase: 'ready', record, schema });
    } catch (e) {
      const status = e instanceof FormCmsError ? e.status : 0;
      setLoad({ phase: status === 404 ? 'not-found' : status === 403 ? 'no-access' : 'error' });
    }
  }, [collection, id]);

  const uid = user?.uid;
  useEffect(() => {
    if (uid && collection && id) void fetchRecord();
  }, [uid, collection, id, fetchRecord]);

  const staff = mode === 'staff';
  const backTo = staff ? (area ? cmsListPath(area.area) : '/admin') : '/dashboard';
  const backLabel = staff ? 'Back to the list' : 'Back to your dashboard';
  const page = (content: React.ReactNode) => staff ? <div className="space-y-6">{content}</div> : (
    <div className="min-h-screen bg-background text-foreground">
      <div className="mx-auto max-w-5xl space-y-6 px-4 pb-16 pt-8 sm:px-6 lg:px-8">{content}</div>
    </div>
  );
  const back = <BackToListLink to={backTo} label={backLabel} />;

  if (!user) return null;
  if (load.phase === 'loading') return page(<SubmissionSkeleton label={staff ? 'Loading submission' : 'Loading your submission'} />);
  if (load.phase === 'no-access') {
    return page(<SubmissionNoPermission action={back} description={staff ? undefined : 'This submission belongs to a different account. Sign in with the account you used to send it, or go back to your dashboard.'} />);
  }
  if (load.phase === 'not-found') return page(<SubmissionNotFound action={back} />);
  if (load.phase === 'error') return page(<SubmissionError onRetry={fetchRecord} />);

  const { record, schema } = load;
  const answers = record.answers ?? {};
  const sections = answerSummary(schema, answers);
  const fieldsByKey = new Map(allFields(schema).map(({ field }) => [field.key, field]));
  const documents = cmsDocuments(schema, answers);
  const title = record.formTitle || schema.title;
  // Claim forms made in the CMS move through the same claim steps as every other claim.
  const claim: ClaimBlock | null = area?.area === 'claims' ? resolveClaimBlock(record) : null;

  const claimUpdated = (next: ClaimBlock, status: LegacyStatus, emailSent?: boolean | null) => {
    setLoad((prev) => (prev.phase === 'ready' ? { ...prev, record: { ...prev.record, claim: next, status } } : prev));
    toast(emailSent === false
      ? { title: 'Status saved, but the customer was not emailed', description: `${STEPS[next.step].label}. The email did not send. The customer still sees the change on their dashboard.`, variant: 'destructive' }
      : { title: 'Claim status changed', description: STEPS[next.step].label });
  };

  const downloadPdf = async () => {
    setBusyPdf(true);
    try {
      const { data, blueprint } = buildCmsPdf(schema, record, collection);
      await downloadDynamicPDF(data, cmsPdfFileName(record, schema), blueprint);
    } catch (error) {
      console.error('PDF download failed:', error);
      toast({ title: 'The PDF was not made', description: 'Try again. If it keeps failing, tell the IT team.', variant: 'destructive' });
    } finally {
      setBusyPdf(false);
    }
  };

  const downloadDocument = async (fieldKey: string, index: number, name: string) => {
    const tag = `${fieldKey}:${index}`;
    setBusyDoc(tag);
    try {
      await downloadSubmissionDocument(collection, id, fieldKey, name, index);
    } catch (error) {
      console.error('Document download failed:', error);
      toast({ title: 'The document did not download', description: 'Try again. If it keeps failing, tell the IT team.', variant: 'destructive' });
    } finally {
      setBusyDoc(null);
    }
  };

  const pdfButton = (
    <HeaderButton
      tone="primary"
      onClick={downloadPdf}
      disabled={busyPdf}
      icon={busyPdf ? <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden /> : <Download className="h-4 w-4" aria-hidden />}
    >
      {busyPdf ? 'Preparing PDF…' : 'Download PDF'}
    </HeaderButton>
  );

  return page(
    <>
      <SubmissionHeader
        backTo={backTo}
        backLabel={backLabel}
        title={title}
        ticketId={record.ticketId}
        submittedAt={formatSubmittedDate(record.submittedAt ?? record.createdAt ?? record.timestamp)}
        status={record.status || 'pending'}
        claim={claim}
        actions={pdfButton}
      />
      <span className="sr-only" data-testid="submission-status">Status: {String(record.status || 'pending')}</span>
      {!staff && record.ticketId && (
        <p className="-mt-3 text-sm text-muted-foreground">Quote your ticket number whenever you contact us about this.</p>
      )}

      {staff && claim && (
        <ClaimStatusPanel claim={claim} onChangeStatus={(step) => setTransition({ open: true, step })} />
      )}

      {!staff && claim && (
        <>
          <section className="rounded-2xl border border-border bg-white" data-testid="claim-tracker">
            <h2 className="border-b border-border px-5 py-4 text-lg font-semibold sm:px-6">Claim progress</h2>
            <div className="px-5 py-5 sm:px-6">
              <ClaimProgress doc={record as Parameters<typeof ClaimProgress>[0]['doc']} />
            </div>
          </section>
          <ClaimTimeline claim={claim} />
        </>
      )}

      {staff && !claim && (
        <AnswerSection title="Status" description={record.email || record.submittedBy ? 'Approving or rejecting emails the customer.' : 'No email address was given, so the customer is not emailed.'}>
          <SubmissionStatusControls
            collection={collection}
            id={id}
            status={record.status}
            area={area?.staffArea}
            hasEmail={Boolean(record.email || record.submittedBy)}
            save={async (next, reason) => {
              const r = await formCmsApi.setSubmissionStatus(collection, id, next, reason);
              return { emailSent: r.emailSent ?? null };
            }}
            onChange={(next) => setLoad((prev) => (prev.phase === 'ready' ? { ...prev, record: { ...prev.record, status: next } } : prev))}
          />
        </AnswerSection>
      )}

      <div className="space-y-6" data-testid="submission-details">
        {sections.map((section) => (
          <AnswerSection key={section.id} title={section.title || 'Answers'}>
            {section.rows.length ? <Rows rows={section.rows} fieldsByKey={fieldsByKey} /> : <p className="text-[15px] text-muted-foreground">No questions in this part applied.</p>}
          </AnswerSection>
        ))}
      </div>

      {documents.length > 0 && (
        <AnswerSection title="Documents">
          <DocumentList>
            {documents.map(({ field, file, index }) => (
              <DocumentRow
                key={`${field.key}:${index}`}
                name={file.name || field.label}
                detail={field.label}
                available={Boolean(file.url)}
                busy={busyDoc === `${field.key}:${index}`}
                onDownload={() => downloadDocument(field.key, index, file.name || field.key)}
              />
            ))}
          </DocumentList>
        </AnswerSection>
      )}

      {staff && (
        <InfoRequestsSection collection={collection} id={id} record={record as InfoRequestsSectionProps['record']} onChanged={fetchRecord} />
      )}

      {staff && claim && (
        <ClaimTransitionDialog
          open={transition.open}
          onClose={() => setTransition({ open: false })}
          collection={collection}
          id={id}
          doc={record}
          initialStep={transition.step}
          onUpdated={claimUpdated}
        />
      )}

      {staff && (
        <p className="text-sm text-muted-foreground">
          From the form “{schema.title}” (version {record.cmsRevision}){record.submittedBy ? `, sent by ${record.submittedBy}` : ', sent without signing in'}.
        </p>
      )}
    </>,
  );
}
