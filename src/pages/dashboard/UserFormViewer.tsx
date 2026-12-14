import React, { useState, useEffect } from 'react';
import { submittedDate } from '../../utils/submissionStats';
import { useParams, useNavigate } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import { doc, getDoc } from 'firebase/firestore';
import { db } from '../../firebase/config';
import { Download, Loader2 } from 'lucide-react';
import { useToast } from '../../hooks/use-toast';
import {
  Answer,
  AnswerList,
  AnswerSection,
  BackToListLink,
  HeaderButton,
  NotAnswered,
  SubmissionError,
  SubmissionHeader,
  SubmissionNoPermission,
  SubmissionNotFound,
  SubmissionSkeleton,
  formatSubmittedDate,
} from '../../components/common/SubmissionView';
import ClaimProgress from '../../components/claims/ClaimProgress';
import ClaimTimeline from '../../components/claims/ClaimTimeline';
import OfferCard from '../../components/claims/OfferCard';
import OutstandingDocuments from '../../components/claims/OutstandingDocuments';
import ClaimEvidenceGallery from '../../components/claims/ClaimEvidenceGallery';
import { evidenceFilesOf } from '@/config/evidencePolicy';
import { resolveClaimBlock, type ClaimBlock } from '../../lib/claimLifecycle';
import { isClaimCollection } from '../../lib/submissionFamilies';
import { currentRejectionReason } from '../../lib/decisionReason';
import { downloadDynamicPDF } from '../../services/dynamicPdfService';
import { FORM_MAPPINGS, FormField } from '../../config/formMappings';
import { downloadSubmissionDocument, whyUnreadable } from '../../services/secureDocumentService';
import { formatDate as formatDateUtil } from '../../utils/dateFormatter';
import { toDateSafe } from '../../utils/toDateSafe';
import { otherAnswerKeys } from '../admin/otherAnswers';
import { isSerialNumberField } from '../../utils/serialNumberField';

interface FormFieldWithValue extends FormField {
  value: any;
  section: string;
}

const normalizeFieldKey = (key: string) => key.replace(/[^a-z0-9]/gi, '').toLowerCase();

const FIELD_ALIASES: Record<string, string[]> = {
  firstname: ['firstName', 'firstname', 'first_name', 'givenName'],
  lastname: ['lastName', 'lastname', 'last_name', 'surname'],
  middlename: ['middleName', 'middlename', 'middle_name'],
  email: ['email', 'emailAddress', 'email_address'],
  emailaddress: ['emailAddress', 'email', 'email_address'],
  phonenumber: ['phoneNumber', 'telephoneNumber', 'contactPersonNo', 'mobileNumber', 'gsmNumber'],
  telephonenumber: ['telephoneNumber', 'phoneNumber', 'contactPersonNo', 'mobileNumber'],
  nin: ['nin', 'NIN', 'ninNumber', 'NINNumber'],
  ninnumber: ['NINNumber', 'ninNumber', 'nin', 'NIN'],
  bvn: ['bvn', 'BVN', 'bvnNumber', 'BVNNumber'],
  bvnnumber: ['BVNNumber', 'bvnNumber', 'bvn', 'BVN'],
  companyname: ['companyName', 'insured', 'nameOfInsured', 'organizationName'],
  insured: ['insured', 'companyName', 'nameOfInsured', 'fullName'],
  incorporationnumber: ['incorporationNumber', 'cacNumber', 'rcNumber', 'registrationNumber'],
  cacnumber: ['cacNumber', 'incorporationNumber', 'rcNumber', 'registrationNumber'],
};

const resolveDashboardFieldValue = (data: Record<string, any>, fieldKey: string): any => {
  if (data[fieldKey] !== undefined && data[fieldKey] !== null) return data[fieldKey];

  const normalizedTarget = normalizeFieldKey(fieldKey);
  const candidates = FIELD_ALIASES[normalizedTarget] || [fieldKey];
  for (const candidate of candidates) {
    if (data[candidate] !== undefined && data[candidate] !== null) return data[candidate];
  }

  const matchingKey = Object.keys(data).find(key => normalizeFieldKey(key) === normalizedTarget);
  return matchingKey ? data[matchingKey] : undefined;
};

const isSubmissionOwner = (
  data: Record<string, any>,
  user: { uid?: string | null; email?: string | null } | null | undefined,
): boolean => {
  if (!user) return false;
  const ownerUids = [data.userUid, data.submittedByUid, data.userId, data.uid].filter(Boolean);
  if (user.uid && ownerUids.includes(user.uid)) return true;

  const userEmail = user.email?.trim().toLowerCase();
  const ownerEmails = [data.submittedBy, data.userEmail, data.email, data.emailAddress]
    .filter((value): value is string => typeof value === 'string')
    .map(value => value.trim().toLowerCase());
  return Boolean(userEmail && ownerEmails.includes(userEmail));
};

const UserFormViewer: React.FC = () => {
  const { collection, id } = useParams<{ collection: string; id: string }>();
  const { user } = useAuth();
  const navigate = useNavigate();
  const { toast } = useToast();
  const [formData, setFormData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [loadState, setLoadState] = useState<'ok' | 'not-found' | 'error' | 'no-access'>('ok');
  const [organizedFields, setOrganizedFields] = useState<Record<string, FormFieldWithValue[]>>({});
  const [isGeneratingPDF, setIsGeneratingPDF] = useState(false);

  useEffect(() => {
    if (!user) {
      navigate('/signin');
      return;
    }
    if (collection && id) {
      fetchFormData();
    }
  }, [user, collection, id, navigate]);

  const fetchFormData = async () => {
    try {
      if (!collection || !id) return;
      setLoading(true);
      setLoadState('ok');

      const docRef = doc(db, collection, id);
      const docSnap = await getDoc(docRef);

      if (docSnap.exists()) {
        const data = {
          id: docSnap.id,
          collection,
          ...docSnap.data(),
          createdAt: docSnap.data().createdAt?.toDate?.() || docSnap.data().createdAt,
          updatedAt: docSnap.data().updatedAt?.toDate?.() || docSnap.data().updatedAt,
          status: docSnap.data().status || 'processing'
        };

        // Verify user owns this submission
        if (!isSubmissionOwner(data, user)) {
          setLoadState('no-access');
          return;
        }

        setFormData(data);

        // Organize fields using form mapping
        const mappingKey = getFormMappingKey(collection, data);
        const mapping = FORM_MAPPINGS[mappingKey];
        if (mapping) {
          const organized = organizeFieldsWithMapping(data, mapping);
          setOrganizedFields(organized);
        } else {
          const organized = organizeFieldsFallback(data);
          setOrganizedFields(organized);
        }
      } else {
        setLoadState('not-found');
      }
    } catch (error) {
      // Firestore refuses a document the account may not read: say so rather than "error".
      // A missing id is refused the same way, so ask the server which it is.
      if ((error as { code?: string } | null)?.code === 'permission-denied') {
        setLoadState((await whyUnreadable(collection as string, id as string)) === 'missing' ? 'not-found' : 'no-access');
        return;
      }
      console.error('Error fetching form data:', error);
      setLoadState('error');
      toast({
        title: 'Error',
        description: 'Failed to fetch form data',
        variant: 'destructive',
      });
    } finally {
      setLoading(false);
    }
  };

  const getFormMappingKey = (collectionName: string, formData?: any): string => {
    const collectionMappings: Record<string, string | ((data: any) => string)> = {
      'corporate-kyc': (data: any) => {
        if (data.naicomField || data.typeOfEntity === 'naicom') {
          return 'naicom-corporate-cdd';
        }
        return 'corporate-cdd';
      },
      'partners-kyc': (data: any) => {
        if (data.naicomField || data.typeOfEntity === 'naicom') {
          return 'naicom-partners-cdd';
        }
        return 'partners-cdd';
      },
      'partnersCDD': (data: any) => {
        if (data.naicomField || data.typeOfEntity === 'naicom') return 'naicom-partners-cdd';
        return 'partners-kyc';
      },
      // The KYC forms have their own field lists (same as the staff viewer). They used to be shown
      // with the CDD lists, so KYC answers were missing from the customer's own view.
      'Individual-kyc-form': 'Individual-kyc-form',
      'corporate-kyc-form': 'corporate-kyc-form',
      'individual-kyc': 'individual-cdd',
      'individual-nfiu-form': 'individual-nfiu-form',
      'corporate-nfiu-form': 'corporate-nfiu-form',
      'agents-kyc': 'agents-kyc',
      'agentsCDD': 'agents-kyc',
      'brokers-kyc': 'brokers-kyc',
      'motor-claims': 'motor-claims',
      'fire-claims': 'fire-special-perils-claims',
      'fire-special-perils-claims': 'fire-special-perils-claims',
      'professional-indemnity': 'professional-indemnity-claims',
      'professional-indemnity-claims': 'professional-indemnity-claims',
      'burglary-claims': 'burglary-claims',
      'all-risk-claims': 'all-risk-claims',
      'goods-in-transit-claims': 'goods-in-transit-claims',
      'money-insurance-claims': 'money-insurance-claims',
      'public-liability-claims': 'public-liability-claims',
      'employers-liability-claims': 'employers-liability-claims',
      'group-personal-accident-claims': 'group-personal-accident-claims',
      'fidelity-guarantee-claims': 'fidelity-guarantee-claims',
      'rent-assurance-claims': 'rent-assurance-claims',
      'contractors-plant-machinery-claims': 'contractors-claims',
      'contractors-claims': 'contractors-claims',
      'combined-gpa-employers-liability-claims': 'combined-gpa-employers-liability-claims'
    };

    const mappingKey = collectionMappings[collectionName];
    if (typeof mappingKey === 'function') {
      return mappingKey(formData || {});
    }
    return mappingKey || collectionName;
  };

  const shouldShowField = (field: FormField, watchedValues: any) => {
    if (!field.conditional) {
      return true;
    }

    const dependentValue = watchedValues[field.conditional.dependsOn];
    return dependentValue === field.conditional.value;
  };

  const organizeFieldsWithMapping = (data: any, mapping: any): Record<string, FormFieldWithValue[]> => {
    const organized: Record<string, FormFieldWithValue[]> = {};

    // Administrative fields to exclude from user view
    const adminFields = ['id', 'collection', 'formId', 'userUid', 'timestamp', 'sn', 'S/N', 'serialNumber', 'rowNumber'];

    mapping.sections.forEach((section: any) => {
      const sectionFields: FormFieldWithValue[] = [];

      section.fields.forEach((field: FormField) => {
        // Skip administrative fields
        if (adminFields.includes(field.key) ||
            isSerialNumberField(field)) {
          return;
        }

        // Check if field should be shown based on conditional logic
        if (shouldShowField(field, data)) {
          let value = resolveDashboardFieldValue(data, field.key);

          // Handle array normalization
          if (field.type === 'array' && value !== null && value !== undefined) {
            if (Array.isArray(value)) {
              // Already an array
            } else if (typeof value === 'object' && value !== null) {
              value = [value];
            } else {
              value = [];
            }
          }

          sectionFields.push({
            ...field,
            value: value !== undefined && value !== null && value !== '' ? value : 'N/A',
            section: section.title
          });
        }
      });

      if (sectionFields.length > 0) {
        organized[section.title] = sectionFields;
      }
    });

    // Never hide a saved answer from the person who sent it: list anything the mapping did not
    // show, as the staff viewer does (audit U-03).
    const shownKeys = Object.values(organized).flat().map((field) => field.key);
    const others = otherAnswerKeys(data, [...shownKeys, ...adminFields]).map((key) => ({
      key,
      label: formatFieldLabel(key),
      type: getFieldType(key, data[key]),
      value: data[key],
      section: 'Other answers',
    })) as FormFieldWithValue[];
    if (others.length > 0) organized['Other answers'] = others;

    return organized;
  };

  const organizeFieldsFallback = (data: any): Record<string, FormFieldWithValue[]> => {
    const organized: Record<string, FormFieldWithValue[]> = {
      'Form Data': []
    };

    // Administrative fields to exclude (the claim lifecycle block is rendered by the tracker above)
    const adminFields = ['id', 'collection', 'formId', 'userUid', 'timestamp', 'claim'];

    Object.entries(data).forEach(([key, value]) => {
      if (!adminFields.includes(key)) {
        organized['Form Data'].push({
          key,
          label: formatFieldLabel(key),
          type: getFieldType(key, value),
          value,
          section: 'Form Data'
        });
      }
    });

    return organized;
  };

  const formatFieldLabel = (key: string): string => {
    return key
      .replace(/([A-Z])/g, ' $1')
      .replace(/^./, str => str.toUpperCase())
      .replace(/\b\w/g, l => l.toUpperCase());
  };

  const getFieldType = (key: string, value: any): FormField['type'] => {
    if (Array.isArray(value)) return 'array';
    if (typeof value === 'object' && value !== null) return 'object';
    if (typeof value === 'boolean') return 'boolean';
    if (typeof value === 'number') return 'number';
    if (key.toLowerCase().includes('email')) return 'email';
    if (key.toLowerCase().includes('url') || key.toLowerCase().includes('link')) return 'url';
    if (key.toLowerCase().includes('date')) return 'date';
    if (key.toLowerCase().includes('amount') || key.toLowerCase().includes('value') || key.toLowerCase().includes('cost')) return 'currency';
    if (typeof value === 'string' && value.length > 100) return 'textarea';
    return 'text';
  };

  // Reads every stored format; "02/12/2026" is 2 December (audit F8), not 12 February.
  const formatDate = (date: any): string => {
    if (!date) return '';
    const parsed = toDateSafe(date);
    return parsed ? formatDateUtil(parsed) : String(date);
  };

  const handleDownloadFile = async (fieldKey: string, fileName: string) => {
    try {
      if (!collection || !id) {
        throw new Error('Submission details are unavailable');
      }
      await downloadSubmissionDocument(collection, id, fieldKey, fileName);
    } catch (error) {
      console.error('Error downloading file:', error);
      toast({
        title: 'Download Error',
        description: 'Failed to download file',
        variant: 'destructive',
      });
    }
  };

  const generatePDF = async () => {
    if (!formData || !collection) return;

    setIsGeneratingPDF(true);
    try {
      await downloadDynamicPDF(formData);

      toast({
        title: 'Success',
        description: 'PDF downloaded successfully',
      });
    } catch (error) {
      console.error('Error generating PDF:', error);
      toast({
        title: 'Error',
        description: 'Failed to generate PDF',
        variant: 'destructive',
      });
    } finally {
      setIsGeneratingPDF(false);
    }
  };

  const renderFieldValue = (field: FormFieldWithValue) => {
    const { key, value, type, label } = field;

    // Handle file fields
    if (type === 'file' || type === 'url' ||
        (typeof value === 'string' && (value.startsWith('gs://') || value.includes('firebasestorage.googleapis.com'))) ||
        key.toLowerCase().includes('url') || key.toLowerCase().includes('file')) {
      const fieldLabel = label.replace(/Url$/, '');

      if (!value || value === null || value === undefined || value === '') {
        return <NotAnswered>Not uploaded</NotAnswered>;
      }

      return (
        <button
          type="button"
          className="mt-1 inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-input bg-white px-4 text-sm font-semibold text-foreground hover:border-primary hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
          onClick={() => handleDownloadFile(key, `${fieldLabel}.pdf`)}
        >
          <Download className="h-4 w-4" aria-hidden="true" />
          Download {fieldLabel}
        </button>
      );
    }

    // Empty answers are shown, never hidden
    if (value === null || value === undefined || value === '') {
      return <NotAnswered />;
    }

    switch (type) {
      case 'boolean':
        return <span>{value ? 'Yes' : 'No'}</span>;

      case 'date':
        return <span>{formatDate(value)}</span>;

      case 'currency':
        return <span className="font-medium">₦{typeof value === 'number' ? value.toLocaleString('en-NG') : value}</span>;

      case 'email':
        return (
          <a href={`mailto:${value}`} className="break-all text-primary underline-offset-2 hover:underline">
            {value}
          </a>
        );

      case 'array':
        if (!Array.isArray(value) || value.length === 0) {
          return <NotAnswered />;
        }

        return (
          <div className="mt-1 flex flex-col gap-3">
            {value.map((item, index) => (
              <div key={index} className="rounded-xl border border-border bg-background p-4">
                <p className="mb-3 text-sm font-semibold text-foreground">
                  {label} {index + 1}
                </p>
                {typeof item === 'object' && item !== null ? (
                  <AnswerList>
                    {Object.entries(item).map(([itemKey, itemValue]) => (
                      <Answer
                        key={itemKey}
                        label={formatFieldLabel(itemKey)}
                        value={itemValue === null || itemValue === undefined || itemValue === '' ? null : String(itemValue)}
                      />
                    ))}
                  </AnswerList>
                ) : (
                  <span>{String(item)}</span>
                )}
              </div>
            ))}
          </div>
        );

      case 'object':
        if (typeof value !== 'object' || value === null) {
          return <span>{String(value)}</span>;
        }

        return (
          <AnswerList className="mt-1">
            {Object.entries(value).map(([objKey, objValue]) => (
              <Answer
                key={objKey}
                label={formatFieldLabel(objKey)}
                value={objValue === null || objValue === undefined || objValue === '' ? null : String(objValue)}
              />
            ))}
          </AnswerList>
        );

      default:
        return <span>{String(value)}</span>;
    }
  };

  if (!user) {
    return null;
  }

  const backToDashboard = <BackToListLink to="/dashboard" label="Back to your dashboard" />;
  const page = (content: React.ReactNode) => (
    <div className="min-h-screen bg-background text-foreground">
      <div className="mx-auto max-w-5xl space-y-6 px-4 pb-16 pt-8 sm:px-6 lg:px-8">{content}</div>
    </div>
  );

  if (loading) {
    return page(<SubmissionSkeleton label="Loading your submission" />);
  }

  if (loadState === 'no-access') {
    return page(
      <SubmissionNoPermission
        description="This submission belongs to a different account. Sign in with the account you used to send it, or go back to your dashboard."
        action={backToDashboard}
      />,
    );
  }

  if (loadState === 'error') {
    return page(<SubmissionError onRetry={fetchFormData} />);
  }

  if (!formData) {
    return page(
      <SubmissionNotFound
        description="We couldn’t find this submission. It may have been removed, or the link is wrong. Your dashboard lists everything you have sent."
        action={backToDashboard}
      />,
    );
  }

  const mappingKey = getFormMappingKey(collection || '', formData);
  const mapping = FORM_MAPPINGS[mappingKey];
  const formTitle = mapping?.title || collection?.replace(/[-_]/g, ' ').toUpperCase();
  const isClaim = isClaimCollection(collection);
  const rejectionReason = isClaim ? null : currentRejectionReason(formData);
  const claim: ClaimBlock | null = isClaim ? resolveClaimBlock(formData) : null;
  const applyClaimUpdate = (updated: ClaimBlock) => {
    setFormData((prev: any) => (prev ? { ...prev, claim: updated } : prev));
  };

  return page(
    <>
      <SubmissionHeader
        backTo="/dashboard"
        backLabel="Back to your dashboard"
        title={formTitle}
        ticketId={formData.ticketId}
        submittedAt={formatSubmittedDate(submittedDate(formData))}
        status={isClaim ? undefined : formData.status || 'pending'}
        actions={
          <HeaderButton
            tone="primary"
            className="min-h-[44px]"
            onClick={generatePDF}
            disabled={isGeneratingPDF}
            icon={isGeneratingPDF
              ? <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
              : <Download className="h-4 w-4" aria-hidden="true" />}
          >
            {isGeneratingPDF ? 'Preparing PDF…' : 'Download PDF'}
          </HeaderButton>
        }
      />
      {formData.ticketId && (
        <p className="-mt-3 text-sm text-muted-foreground">Quote your ticket number whenever you contact us about this.</p>
      )}
      {!isClaim && <span className="sr-only" data-testid="submission-status">Status: {String(formData.status || 'pending')}</span>}
      {rejectionReason && (
        <section role="status" data-testid="rejection-reason" className="rounded-2xl border border-destructive-line bg-destructive-soft px-5 py-4 sm:px-6">
          <h2 className="text-[15px] font-semibold text-destructive">Why this was not accepted</h2>
          <p className="mt-1 whitespace-pre-wrap break-words text-[15px] text-foreground">{rejectionReason}</p>
          <p className="mt-2 text-sm text-muted-foreground">If you have questions, or want to send a corrected form, contact us and quote your ticket number.</p>
        </section>
      )}

      {isClaim && claim && (
        <>
          <section className="rounded-2xl border border-border bg-white" data-testid="claim-tracker">
            <h2 className="border-b border-border px-5 py-4 text-lg font-semibold sm:px-6">Claim progress</h2>
            <div className="px-5 py-5 sm:px-6">
              <ClaimProgress doc={formData} />
            </div>
          </section>

          {collection && id && (
            <>
              <OfferCard collection={collection} id={id} claim={claim} onUpdated={applyClaimUpdate} />
              <OutstandingDocuments collection={collection} id={id} claim={claim} onUpdated={applyClaimUpdate} />
              <section className="rounded-2xl border border-border bg-white px-5 py-5 sm:px-6">
                <ClaimEvidenceGallery
                  collection={collection}
                  id={id}
                  files={evidenceFilesOf(formData)}
                  allowAdd
                  onAdded={files => setFormData((prev: typeof formData) => (prev ? { ...prev, evidenceFiles: files } : prev))}
                />
              </section>
            </>
          )}

          <ClaimTimeline claim={claim} />
        </>
      )}

      {/* What was sent */}
      <div className="space-y-6" data-testid="submission-details">
        {Object.keys(organizedFields).length === 0 && (
          <p className="rounded-2xl border border-border bg-white px-5 py-5 text-[15px] text-muted-foreground">
            There are no answers to show for this submission.
          </p>
        )}
        {Object.entries(organizedFields).map(([sectionTitle, fields]) => (
          <AnswerSection key={sectionTitle} title={sectionTitle}>
            <AnswerList>
              {fields.map((field) => (
                <Answer
                  key={field.key}
                  label={field.label}
                  wide={field.type === 'array' || field.type === 'object' || field.type === 'textarea'}
                >
                  {renderFieldValue(field)}
                </Answer>
              ))}
            </AnswerList>
          </AnswerSection>
        ))}
      </div>
    </>,
  );
};

export default UserFormViewer;
