import React, { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import { canAccessClaimCollection, isClaimCollection } from '../../config/claimAccessPolicy';
import { SUBMISSION_COLLECTIONS } from '../../config/submissionCatalog';
import { doc, getDoc, updateDoc } from 'firebase/firestore';
import { db } from '../../firebase/config';
import { Button, TextField, Dialog, DialogTitle, DialogContent, DialogActions, DialogContentText } from '@mui/material';
import { ArrowLeft, Download, Pencil, Save, X, ArrowRightCircle, AlertTriangle, CheckCircle2 } from 'lucide-react';
import ClaimTransitionDialog from '../../components/admin/ClaimTransitionDialog';
import {
  ClaimBlock,
  CUSTOMER_STAGES,
  LegacyStatus,
  STAGE_LABELS,
  STEPS,
  daysSinceNotification,
  resolveClaimBlock,
  stageIndex,
} from '../../lib/claimLifecycle';
import { useToast } from '../../hooks/use-toast';
import { downloadDynamicPDF } from '../../services/dynamicPdfService';
import { FORM_MAPPINGS, FormField } from '../../config/formMappings';
import { otherAnswerKeys } from './otherAnswers';
import { sendDecisionEmail } from '../../services/emailService';
import { downloadClaimDocument, downloadSubmissionDocument } from '../../services/secureDocumentService';
import CorporateKYCViewer from './CorporateKYCViewer';
import CorporateNFIUViewer from './CorporateNFIUViewer';
import IndividualKYCViewer from './IndividualKYCViewer';
import IndividualNFIUViewer from './IndividualNFIUViewer';
import IndividualCDDViewer from './IndividualCDDViewer';
import BrokersCDDViewer from './BrokersCDDViewer';
import AgentsCDDViewer from './AgentsCDDViewer';
import { StatusPill } from '@/components/common/States';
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
} from '@/components/common/SubmissionView';
import { isSerialNumberField } from '@/utils/serialNumberField';

interface FormFieldWithValue extends FormField {
  value: any;
  section: string;
  editable: boolean;
}

const FormViewer: React.FC = () => {
  const { collection, id } = useParams<{ collection: string; id: string }>();
  const { user, isAdmin } = useAuth();
  const navigate = useNavigate();
  const { toast } = useToast();
  const openClaimDocument = (key: string, label: string) => {
    if (!collection || !id) return;
    downloadClaimDocument(collection, id, key, label).catch(() =>
      toast({ title: 'The document didn’t download', description: 'Try again. If it keeps failing, the file may be missing.', variant: 'destructive' }),
    );
  };
  const [formData, setFormData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [loadState, setLoadState] = useState<'ok' | 'not-found' | 'error' | 'no-access'>('ok');
  const [organizedFields, setOrganizedFields] = useState<Record<string, FormFieldWithValue[]>>({});
  const [editingFields, setEditingFields] = useState<Record<string, boolean>>({});
  const [editValues, setEditValues] = useState<Record<string, any>>({});
  const [isGeneratingPDF, setIsGeneratingPDF] = useState(false);
  const [status, setStatus] = useState<string>('processing');
  const [showStatusModal, setShowStatusModal] = useState(false);
  const [pendingStatus, setPendingStatus] = useState<string>('');
  const [transitionOpen, setTransitionOpen] = useState(false);

  const isClaim = Boolean(collection) && (
    SUBMISSION_COLLECTIONS.some((entry) => entry.collection === collection && entry.category === 'claim') ||
    isClaimCollection(collection as string)
  );

  const handleClaimUpdated = (claim: ClaimBlock, newStatus: LegacyStatus) => {
    setFormData((prev: any) => (prev ? { ...prev, claim, status: newStatus } : prev));
    setStatus(newStatus);
    toast({ title: 'Claim moved', description: STEPS[claim.step].label });
  };

  useEffect(() => {
    if (!user || !isAdmin()) {
      navigate('/unauthorized');
      return;
    }
    if (collection && !canAccessClaimCollection(user, collection)) {
      setLoadState('no-access');
      setLoading(false);
      return;
    }
    if (collection && id) {
      fetchFormData();
    }
  }, [user, isAdmin, collection, id, navigate]);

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
        
        setFormData(data);
        setStatus(data.status || 'processing');
        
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

  // Collection to form mapping (same as AdminUnifiedTable)
  const getFormMappingKey = (collectionName: string, formData?: any): string => {
    const collectionMappings: Record<string, string | ((data: any) => string)> = {
      // The 'corporate-kyc' and 'individual-kyc' collections hold the Corporate and Individual CDD
      // forms (the KYC forms use 'corporate-kyc-form' and 'Individual-kyc-form'), so use the CDD
      // layouts, as AdminUnifiedTable does. The KYC layouts hid most CDD answers.
      'corporate-kyc': (data: any) => {
        if (data.naicomField || data.typeOfEntity === 'naicom') {
          return 'naicom-corporate-cdd';
        }
        return 'corporate-cdd';
      },
      'individual-kyc': 'individual-cdd',
      'partners-kyc': (data: any) => {
        // Check if it's NAICOM partners form
        if (data.naicomField || data.typeOfEntity === 'naicom') {
          return 'naicom-partners-cdd';
        }
        return 'partners-cdd';
      },
      'partnersCDD': (data: any) => {
        if (data.naicomField || data.typeOfEntity === 'naicom') return 'naicom-partners-cdd';
        return 'partners-kyc';
      },
      'agentsCDD': 'agents-kyc',
      'formSubmissions': (data: any) => {
        // Detect NFIU forms from legacy formSubmissions collection
        const formType = data.formType?.toLowerCase() || '';
        const formVariant = data.formVariant?.toLowerCase() || '';
        
        // Check for Corporate NFIU
        if (
          (formType.includes('corporate') && formType.includes('nfiu')) ||
          (formVariant === 'corporate' && formType.includes('nfiu')) ||
          (data.incorporationNumber && data.insured && !data.firstName)
        ) {
          return 'corporate-nfiu-form';
        }
        
        // Check for Individual NFIU
        if (
          (formType.includes('individual') && formType.includes('nfiu')) ||
          (formVariant === 'individual' && formType.includes('nfiu')) ||
          (data.firstName && data.lastName && data.NIN && !data.incorporationNumber)
        ) {
          return 'individual-nfiu-form';
        }
        
        // Fallback to generic formSubmissions
        return 'formSubmissions';
      },
      'Individual-kyc-form': 'Individual-kyc-form',
      'corporate-kyc-form': 'corporate-kyc-form',
      'corporate-nfiu-form': 'corporate-nfiu-form',
      'individual-nfiu-form': 'individual-nfiu-form',
      'motor-claims': 'motor-claims',
      'fire-claims': 'fire-special-perils-claims',
      'professional-indemnity': 'professional-indemnity-claims',
      'burglary-claims': 'burglary-claims',
      'all-risk-claims': 'all-risk-claims',
      'goods-in-transit-claims': 'goods-in-transit-claims',
      'money-insurance-claims': 'money-insurance-claims',
      'public-liability-claims': 'public-liability-claims',
      'employers-liability-claims': 'employers-liability-claims',
      'group-personal-accident-claims': 'group-personal-accident-claims',
      'fidelity-guarantee-claims': 'fidelity-guarantee-claims',
      'rent-assurance-claims': 'rent-assurance-claims',
      'contractors-plant-machinery-claims': 'contractors-plant-machinery-claims',
      'combined-gpa-employers-liability-claims': 'combined-gpa-employers-liability-claims',
      // NEM Smart Protection Claims
      'smart-motorist-protection-claims': 'smart-motorist-protection-claims',
      'smart-students-protection-claims': 'smart-students-protection-claims',
      'smart-traveller-protection-claims': 'smart-traveller-protection-claims',
      'smart-artisan-protection-claims': 'smart-artisan-protection-claims',
      'smart-generation-z-protection-claims': 'smart-generation-z-protection-claims',
      'nem-home-protection-claims': 'nem-home-protection-claims',
      // NEM Agricultural Claims
      'livestock-claims': 'livestock-claims',
      'farm-property-produce-claims': 'farm-property-produce-claims',
      'poultry-claims': 'poultry-claims',
      'fishery-fish-farm-claims': 'fishery-fish-farm-claims',
      'yield-index-claims': 'yield-index-claims',
      'multi-perils-crop-claims': 'multi-perils-crop-claims'
    };

    const mappingKey = collectionMappings[collectionName];
    if (typeof mappingKey === 'function') {
      return mappingKey(formData || {});
    }
    return mappingKey || collectionName;
  };

  const shouldShowField = (field: FormField, watchedValues: any) => {
    if (!field.conditional) {
      // Check if this is a flat director field and we have a directors array
      const flatDirectorFieldPatterns = [
        'firstName', 'firstName2', 'middleName', 'middleName2', 'lastName', 'lastName2',
        'email', 'email2', 'phoneNumber', 'phoneNumber2', 'dob', 'dob2',
        'nationality', 'nationality2', 'occupation', 'occupation2', 'residentialAddress', 'residentialAddress2',
        'idType', 'idType2', 'idNumber', 'idNumber2', 'issuedDate', 'issuedDate2',
        'expiryDate', 'expiryDate2', 'issuingBody', 'issuingBody2', 'placeOfBirth', 'placeOfBirth2',
        'employersName', 'employersName2', 'employersPhoneNumber', 'employersPhoneNumber2',
        'sourceOfIncome', 'sourceOfIncome2', 'taxIDNumber', 'taxIDNumber2', 'BVNNumber', 'BVNNumber2'
      ];
      
      // If we have a directors array and this field is a flat director field, don't show it
      if (watchedValues.directors && Array.isArray(watchedValues.directors) && flatDirectorFieldPatterns.includes(field.key)) {
        return false;
      }
      
      return true;
    }
    
    const dependentValue = watchedValues[field.conditional.dependsOn];
    return dependentValue === field.conditional.value;
  };

  const organizeFieldsWithMapping = (data: any, mapping: any): Record<string, FormFieldWithValue[]> => {
    const organized: Record<string, FormFieldWithValue[]> = {};
    
    // Known director field keys for flat structure detection
    const directorFieldKeys = [
      'firstName', 'firstName2', 'middleName', 'middleName2', 'lastName', 'lastName2',
      'email', 'email2', 'phoneNumber', 'phoneNumber2', 'dob', 'dob2',
      'nationality', 'nationality2', 'occupation', 'occupation2', 'residentialAddress', 'residentialAddress2',
      'idType', 'idType2', 'idNumber', 'idNumber2', 'issuedDate', 'issuedDate2',
      'expiryDate', 'expiryDate2', 'issuingBody', 'issuingBody2', 'placeOfBirth', 'placeOfBirth2',
      'employersName', 'employersName2', 'employersPhoneNumber', 'employersPhoneNumber2',
      'sourceOfIncome', 'sourceOfIncome2', 'taxIDNumber', 'taxIDNumber2', 'BVNNumber', 'BVNNumber2'
    ];
    
    // Check if we have a flat director structure and need to synthesize the directors array
    const hasDirectorsArray = data.directors && Array.isArray(data.directors);
    const hasFlatDirectorFields = directorFieldKeys.some(key => data[key] !== undefined && data[key] !== '');
    
    let processedData = { ...data };
    
    // NFIU Corporate Form Backward Compatibility
    // Handle old submissions with separate natureOfBusiness and businessOccupation fields
    if (collection === 'corporate-nfiu-form') {
      // If businessTypeOccupation doesn't exist but old fields do, concatenate them
      if (!processedData.businessTypeOccupation && 
          (processedData.natureOfBusiness || processedData.businessOccupation)) {
        const parts = [];
        if (processedData.natureOfBusiness) parts.push(processedData.natureOfBusiness);
        if (processedData.businessOccupation) parts.push(processedData.businessOccupation);
        processedData.businessTypeOccupation = parts.join(' - ');
      }
    }
    
    // If we don't have a directors array but have flat director fields, synthesize directors
    if (!hasDirectorsArray && hasFlatDirectorFields) {
      const director1: any = {};
      const director2: any = {};
      
      // Extract director 1 data (fields without '2' suffix)
      const director1Fields = ['firstName', 'middleName', 'lastName', 'email', 'phoneNumber', 'dob', 
                              'nationality', 'occupation', 'residentialAddress', 'idType', 'idNumber', 
                              'issuedDate', 'expiryDate', 'issuingBody', 'placeOfBirth', 'employersName', 
                              'employersPhoneNumber', 'sourceOfIncome', 'taxIDNumber', 'BVNNumber'];
      
      director1Fields.forEach(field => {
        if (data[field] !== undefined && data[field] !== '') {
          director1[field] = data[field];
        }
      });
      
      // Extract director 2 data (fields with '2' suffix)
      const director2Fields = ['firstName2', 'middleName2', 'lastName2', 'email2', 'phoneNumber2', 'dob2',
                              'nationality2', 'occupation2', 'residentialAddress2', 'idType2', 'idNumber2',
                              'issuedDate2', 'expiryDate2', 'issuingBody2', 'placeOfBirth2', 'employersName2',
                              'employersPhoneNumber2', 'sourceOfIncome2', 'taxIDNumber2', 'BVNNumber2'];
      
      director2Fields.forEach(field => {
        const baseField = field.replace('2', '');
        if (data[field] !== undefined && data[field] !== '') {
          director2[baseField] = data[field];
        }
      });
      
      // Only add directors if they have meaningful data
      const directors = [];
      if (Object.keys(director1).length > 0) {
        directors.push(director1);
      }
      if (Object.keys(director2).length > 0) {
        directors.push(director2);
      }
      
      if (directors.length > 0) {
        processedData.directors = directors;
        
        // Remove flat director fields from processedData to avoid duplication
        const allDirectorFields = [...director1Fields, ...director2Fields];
        allDirectorFields.forEach(field => {
          delete processedData[field];
        });
      }
    }
    
    mapping.sections.forEach((section: any) => {
      const sectionFields: FormFieldWithValue[] = [];
      
      section.fields.forEach((field: FormField) => {
        // Skip system/technical fields, file uploads, and S/N fields in FormViewer
        const excludedFields = ['formId', 'id', 'collection', 'timestamp', 'sn', 'S/N', 'serialNumber', 'rowNumber'];
        if (excludedFields.includes(field.key) || isSerialNumberField(field)) {
          return;
        }
        
        // Check if field should be shown based on conditional logic
        if (shouldShowField(field, processedData)) {
          let value = processedData[field.key];
          
          // Handle array normalization for directors field and other array fields
          if (field.type === 'array' && field.key === 'directors') {
            if (Array.isArray(value)) {
              // Already an array, keep as-is
            } else if (typeof value === 'object' && value !== null) {
              // Single object, convert to array
              value = [value];
            } else {
              // No directors data, treat as empty array
              value = [];
            }
          } else if (field.type === 'array' && value !== null && value !== undefined) {
            if (Array.isArray(value)) {
              // Already an array, keep as-is
            } else if (typeof value === 'object' && value !== null) {
              // Single object, convert to array
              value = [value];
            } else {
              // Non-object (string, null, etc.), treat as empty array
              value = [];
            }
          }
          
          // Always show all fields defined in formMappings, even if empty (use N/A for empty)
          sectionFields.push({
            ...field,
            value: value !== undefined && value !== null && value !== '' ? value : 'N/A',
            section: section.title,
            editable: field.editable !== false
          });
        }
      });
      
      // Only show sections that have fields (after filtering)
      if (sectionFields.length > 0) {
        organized[section.title] = sectionFields;
      }
    });

    // Never hide a saved answer: list anything the mapping did not show.
    const shownKeys = Object.values(organized).flat().map(f => f.key);
    const others = otherAnswerKeys(processedData, shownKeys).map(key => ({
      key,
      label: formatFieldLabel(key),
      type: getFieldType(key, processedData[key]),
      value: processedData[key],
      section: 'Other answers',
      editable: false,
    }));
    if (others.length > 0) organized['Other answers'] = others;

    return organized;
  };

  const organizeFieldsFallback = (data: any): Record<string, FormFieldWithValue[]> => {
    const organized: Record<string, FormFieldWithValue[]> = {
      'Form Data': []
    };
    
    Object.entries(data).forEach(([key, value]) => {
      if (!['id', 'collection'].includes(key)) {
        organized['Form Data'].push({
          key,
          label: formatFieldLabel(key),
          type: getFieldType(key, value),
          value,
          section: 'Form Data',
          editable: !['createdAt', 'updatedAt', 'submittedAt', 'timestamp'].includes(key)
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
    if (key.toLowerCase().includes('time')) return 'time';
    if (key.toLowerCase().includes('date')) return 'date';
    if (key.toLowerCase().includes('amount') || key.toLowerCase().includes('value') || key.toLowerCase().includes('cost')) return 'currency';
    if (typeof value === 'string' && value.length > 100) return 'textarea';
    return 'text';
  };

  const formatDate = (date: any): string => {
    if (!date) return 'N/A';
    
    // Handle Firestore Timestamp objects
    if (date.toDate && typeof date.toDate === 'function') {
      try {
        const dateObj = date.toDate();
        if (isNaN(dateObj.getTime())) {
          return 'N/A';
        }
        return dateObj.toLocaleDateString('en-GB');
      } catch (e) {
        return 'N/A';
      }
    }
    
    // Handle Date objects
    if (date instanceof Date) {
      if (isNaN(date.getTime())) {
        return 'N/A';
      }
      return date.toLocaleDateString('en-GB');
    }
    
    // Handle string dates
    if (typeof date === 'string') {
      const parsedDate = new Date(date);
      if (!isNaN(parsedDate.getTime())) {
        return parsedDate.toLocaleDateString('en-GB');
      }
      return 'N/A';
    }
    
    return String(date);
  };

  const formatTime = (time: any): string => {
    if (!time) return 'N/A';
    
    // Handle HH:MM format strings
    if (typeof time === 'string') {
      if (/^\d{2}:\d{2}$/.test(time)) return time;
      
      // Try to parse as ISO date string
      try {
        const date = new Date(time);
        if (!isNaN(date.getTime())) {
          return date.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
        }
      } catch (e) {
        return time;
      }
    }
    
    // Handle Date objects
    if (time instanceof Date) {
      if (isNaN(time.getTime())) {
        return 'N/A';
      }
      try {
        return time.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
      } catch (e) {
        return 'N/A';
      }
    }
    
    // Handle Firestore Timestamp objects
    if (time && typeof time === 'object' && typeof time.toDate === 'function') {
      try {
        const dateObj = time.toDate();
        if (isNaN(dateObj.getTime())) {
          return 'N/A';
        }
        return dateObj.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
      } catch (e) {
        return 'N/A';
      }
    }
    
    return String(time);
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

  const handleEditField = (fieldKey: string) => {
    setEditingFields(prev => ({ ...prev, [fieldKey]: true }));
    setEditValues(prev => ({ ...prev, [fieldKey]: formData[fieldKey] }));
  };

  const handleSaveField = async (fieldKey: string) => {
    try {
      if (!collection || !id) return;
      
      const docRef = doc(db, collection, id);
      await updateDoc(docRef, {
        [fieldKey]: editValues[fieldKey],
        updatedAt: new Date()
      });
      
      setFormData((prev: any) => ({ ...prev, [fieldKey]: editValues[fieldKey] }));
      setEditingFields(prev => ({ ...prev, [fieldKey]: false }));
      
      // Update organized fields
      const updatedOrganized = { ...organizedFields };
      Object.keys(updatedOrganized).forEach(sectionKey => {
        updatedOrganized[sectionKey] = updatedOrganized[sectionKey].map(field => 
          field.key === fieldKey ? { ...field, value: editValues[fieldKey] } : field
        );
      });
      setOrganizedFields(updatedOrganized);
      
      toast({
        title: 'Success',
        description: 'Field updated successfully',
      });
    } catch (error) {
      console.error('Error updating field:', error);
      toast({
        title: 'Error',
        description: 'Failed to update field',
        variant: 'destructive',
      });
    }
  };

  const handleCancelEdit = (fieldKey: string) => {
    setEditingFields(prev => ({ ...prev, [fieldKey]: false }));
    setEditValues(prev => {
      const newValues = { ...prev };
      delete newValues[fieldKey];
      return newValues;
    });
  };

  const handleStatusUpdate = async (newStatus: string) => {
    setPendingStatus(newStatus);
    setShowStatusModal(true);
  };

  const confirmStatusUpdate = async () => {
    if (!formData || !collection || !id || !pendingStatus) return;

    try {
      const docRef = doc(db, collection, id);
      await updateDoc(docRef, {
        status: pendingStatus,
        updatedAt: new Date()
      });
      
      setStatus(pendingStatus);
      setFormData((prev: any) => prev ? { ...prev, status: pendingStatus } : null);
      
      // Tell the customer. The server finds their email on the saved submission (audit S-20).
      if (pendingStatus === 'approved' || pendingStatus === 'rejected') {
        try {
          await sendDecisionEmail(collection, id, pendingStatus);
        } catch (emailError) {
          // The status is saved either way; say the email did not go.
          console.error('Decision email not sent:', emailError);
          toast({ title: 'Status saved, but the customer was not emailed', description: String((emailError as Error).message || emailError), variant: 'destructive' });
        }
      }
      
      toast({
        title: 'Success',
        description: `Status updated to ${pendingStatus}`,
      });
      
      setShowStatusModal(false);
      setPendingStatus('');
    } catch (error) {
      console.error('Error updating status:', error);
      toast({
        title: 'Error',
        description: 'Error updating status',
        variant: 'destructive',
      });
    }
  };

  const generatePDF = async () => {
    if (!formData || !collection) return;
    
    setIsGeneratingPDF(true);
    try {
      const mappingKey = getFormMappingKey(collection, formData);
      const mapping = FORM_MAPPINGS[mappingKey];
      const formTitle = mapping?.title || collection.replace(/[-_]/g, ' ').toUpperCase();
      
      // Filter out file URLs and prepare clean data for PDF
      const cleanData = Object.fromEntries(
        Object.entries(formData).filter(([key, value]) => {
          return !key.toLowerCase().includes('url') && 
                 !key.toLowerCase().includes('file') &&
                 !['id', 'collection', 'timestamp'].includes(key);
        })
      );
      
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
    const { key, value, type, label, editable } = field;
    const isEditing = editingFields[key];

    if (isEditing && editable) {
      return (
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <TextField
            fullWidth
            size="small"
            value={editValues[key] || ''}
            onChange={(e) => setEditValues(prev => ({ ...prev, [key]: e.target.value }))}
            multiline={type === 'textarea'}
            rows={type === 'textarea' ? 3 : 1}
            type={type === 'number' ? 'number' : 'text'}
          />
          <Button size="small" variant="contained" startIcon={<Save size={16} />} onClick={() => handleSaveField(key)}>
            Save
          </Button>
          <Button size="small" startIcon={<X size={16} />} onClick={() => handleCancelEdit(key)}>
            Cancel
          </Button>
        </div>
      );
    }

    // Handle dynamic file upload arrays (like picturesOfLoss, additionalDocuments)
    if (type === 'array' && (key === 'picturesOfLoss' || key === 'additionalDocuments')) {
      const singularKey = key === 'picturesOfLoss' ? 'pictureOfLoss' : 'additionalDocument';
      const files = [];
      
      // Look for numbered individual fields like pictureOfLoss1, pictureOfLoss2, etc.
      let index = 1;
      while (formData[`${singularKey}${index}`]) {
        files.push({
          url: formData[`${singularKey}${index}`],
          name: `${label} ${index}`
        });
        index++;
      }
      
      if (files.length === 0) {
        return <NotAnswered>Not uploaded</NotAnswered>;
      }
      
      return (
        <div className="mt-1 flex flex-col items-start gap-2">
          {files.map((file, index) => (
            <button
              key={index}
              type="button"
              onClick={() => handleDownloadFile(`${singularKey}${index + 1}`, `${file.name}.pdf`)}
              className={fileButtonClass}
            >
              <Download className="h-4 w-4" aria-hidden />
              Download {file.name}
            </button>
          ))}
        </div>
      );
    }

    // Handle file fields - always show, even if empty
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
          onClick={() => handleDownloadFile(key, `${fieldLabel}.pdf`)}
          className={fileButtonClass}
        >
          <Download className="h-4 w-4" aria-hidden />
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
      
      case 'time':
        return <span>{formatTime(value)}</span>;
      
      case 'currency':
        return <span className="font-medium">₦{typeof value === 'number' ? value.toLocaleString('en-NG') : value}</span>;
      
      case 'email':
        return (
          <a href={`mailto:${value}`} className="text-primary underline-offset-2 hover:underline">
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
              <div key={index} className="rounded-xl border border-[#ece3df] bg-[#fbf8f6] p-4">
                <p className="mb-3 text-sm font-semibold text-[#1f1a1a]">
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

  const fileButtonClass =
    'mt-1 inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-[#d9cfcb] bg-white px-3 text-sm font-semibold text-[#1f1a1a] hover:border-primary hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40';

  if (!user || !isAdmin()) {
    return null;
  }

  if (loadState === 'no-access') {
    return <SubmissionNoPermission action={<BackToListLink to="/admin" label="Back to the dashboard" />} />;
  }

  if (loading) {
    return <SubmissionSkeleton />;
  }

  if (loadState === 'error') {
    return <SubmissionError onRetry={fetchFormData} />;
  }

  if (!formData) {
    return <SubmissionNotFound action={<BackToListLink to="/admin" label="Back to the dashboard" />} />;
  }

  // Manual check flags (reviewRequired / <field>ReviewRequired). An unverified identity always sets
  // reviewRequired on the server; `identityCheck` is the server's own NIN/CAC decision (audit S-08).
  const identityCheck = formData.identityCheck && typeof formData.identityCheck === 'object' ? formData.identityCheck : null;
  const identityVerifiedNote = identityCheck?.status === 'verified' && formData.verified === true ? (
    <div role="status" className="flex items-start gap-3 rounded-2xl border border-[#abefc6] bg-[#ecfdf3] px-4 py-3 text-[15px] text-[#1f1a1a]" data-testid="identity-verified-note">
      <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-[#067647]" aria-hidden />
      <p>
        {identityCheck.type === 'CAC' ? 'RC number' : 'NIN'} and the details on this form match the registry
        {identityCheck.checkedAt ? ` (checked ${new Date(identityCheck.checkedAt).toLocaleDateString('en-GB')})` : ''}.
      </p>
    </div>
  ) : null;
  const reviewReasons: string[] = Array.isArray(formData.reviewReasons)
    ? formData.reviewReasons.map((reason: unknown) => String(reason))
    : formData.reviewReasons
      ? [String(formData.reviewReasons)]
      : [];
  const flaggedReviewFields = Object.keys(formData).filter(
    (key) => key !== 'reviewRequired' && /ReviewRequired$/.test(key) && Boolean(formData[key])
  );
  const needsManualReview = Boolean(formData.reviewRequired) || flaggedReviewFields.length > 0;
  const manualReviewAlert = needsManualReview ? (
    <div role="alert" className="flex items-start gap-3 rounded-2xl border border-[#fedf89] bg-[#fffaeb] px-4 py-3 text-[15px] text-[#1f1a1a]" data-testid="manual-review-alert">
      <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-[#b54708]" aria-hidden />
      <div className="min-w-0 space-y-1">
        <p className="font-semibold">Needs manual check</p>
        {reviewReasons.length > 0 && (
          <ul className="list-disc space-y-0.5 pl-5 text-sm">
            {reviewReasons.map((reason, index) => (
              <li key={index}>{reason}</li>
            ))}
          </ul>
        )}
        {flaggedReviewFields.length > 0 && (
          <p className="text-sm">
            Flagged fields: {flaggedReviewFields.map((key) => formatFieldLabel(key.replace(/ReviewRequired$/, ''))).join(', ')}
          </p>
        )}
        {reviewReasons.length === 0 && flaggedReviewFields.length === 0 && (
          <p className="text-sm">The uploaded documents could not be verified automatically.</p>
        )}
      </div>
    </div>
  ) : null;
  const reviewAlert = identityVerifiedNote || manualReviewAlert ? (
    <div className="space-y-3">{identityVerifiedNote}{manualReviewAlert}</div>
  ) : null;

  // Read-only claim lifecycle panel (claims only). Transitions go through ClaimTransitionDialog.
  const claimBlock = isClaim ? resolveClaimBlock(formData) : null;
  const claimDays = claimBlock ? daysSinceNotification(claimBlock) : null;
  const formatMillis = (value?: number | null) => (value ? new Date(value).toLocaleDateString('en-GB') : 'N/A');
  const formatNaira = (value?: number | null) => (value === null || value === undefined ? 'N/A' : `₦${value.toLocaleString()}`);
  const waitingOnLabel = claimBlock
    ? claimBlock.waitingOn === 'customer' ? 'Customer' : claimBlock.waitingOn === 'nem' ? 'NEM' : '—'
    : '';
  const offerTone = (offerStatus: string) =>
    offerStatus === 'accepted' ? 'success' : offerStatus === 'queried' ? 'warning' : offerStatus === 'offered' ? 'info' : 'neutral';
  const claimPanel = claimBlock ? (
    <AnswerSection title="Claim progress" className="scroll-mt-4" id="claim-progress">
      <div data-testid="claim-lifecycle-panel" className="space-y-5">
        <ol className="flex flex-wrap gap-2" aria-label="Claim stages">
          {CUSTOMER_STAGES.map((stage, index) => {
            const currentIndex = stageIndex(claimBlock.stage);
            const active = claimBlock.stage === stage;
            const done = currentIndex > index;
            return (
              <li key={stage} aria-current={active ? 'step' : undefined}>
                <StatusPill tone={active ? 'info' : done ? 'success' : 'neutral'}>
                  {`${index + 1}. ${STAGE_LABELS[stage]}`}
                </StatusPill>
              </li>
            );
          })}
          {claimBlock.stage === 'closed' && <li><StatusPill>Closed</StatusPill></li>}
          {claimBlock.stage === 'declined' && <li><StatusPill tone="danger">Declined</StatusPill></li>}
        </ol>

        <AnswerList className="lg:grid-cols-4">
          <Answer label="Current step" value={STEPS[claimBlock.step].label} />
          <Answer label="Waiting on" value={waitingOnLabel} />
          <Answer
            label="Days since notification"
            value={claimDays === null ? null : (
              <span className={claimDays > 45 ? 'text-[#b42318]' : undefined} style={{ fontWeight: claimDays > 60 ? 700 : 500 }}>
                {claimDays}
              </span>
            )}
          />
          <Answer label="Target date" value={formatMillis(claimBlock.targetDate)} />
        </AnswerList>

        <div className="border-t border-[#ece3df] pt-4">
          <h3 className="mb-2 text-[15px] font-semibold">Outstanding documents</h3>
          {claimBlock.outstandingDocuments.length === 0 ? (
            <p className="text-sm text-[#5b5150]">None requested.</p>
          ) : (
            <ul className="list-disc space-y-1 pl-5 text-sm">
              {claimBlock.outstandingDocuments.map((document) => (
                <li key={document.key}>
                  {document.label}{document.required ? ' (required)' : ''} —{' '}
                  {document.receivedAt ? `received ${formatMillis(document.receivedAt)}` : 'awaiting customer'}
                  {document.url && (
                    <> · <button type="button" onClick={() => openClaimDocument(document.key, document.label)} className="font-medium text-primary underline-offset-2 hover:underline">Download</button></>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="border-t border-[#ece3df] pt-4">
          <h3 className="mb-2 text-[15px] font-semibold">Settlement offers</h3>
          {claimBlock.offers.length === 0 ? (
            <p className="text-sm text-[#5b5150]">No offer issued yet.</p>
          ) : (
            <div className="flex flex-col gap-2">
              {claimBlock.offers.map((offer) => (
                <div key={offer.version} className="rounded-xl border border-[#ece3df] p-3 text-sm">
                  <div className="mb-1 flex flex-wrap items-center gap-2">
                    <span className="font-semibold">
                      Offer v{offer.version} · {formatNaira(offer.amount)}
                    </span>
                    <StatusPill tone={offerTone(offer.status)}>{offer.status}</StatusPill>
                    <span className="text-[13px] text-[#5b5150]">issued {formatMillis(offer.issuedAt)}</span>
                  </div>
                  {offer.basis && <p>Basis: {offer.basis}</p>}
                  {offer.excess !== null && offer.excess !== undefined && (
                    <p>Excess: {formatNaira(offer.excess)}</p>
                  )}
                  {offer.deductions?.length > 0 && (
                    <p>
                      Deductions: {offer.deductions.map((d) => `${d.label} ${formatNaira(d.amount)}`).join(', ')}
                    </p>
                  )}
                  {offer.queryReason && <p className="text-[#b54708]">Customer query: {offer.queryReason}</p>}
                  {offer.dvUrl && (
                    <p><button type="button" onClick={() => openClaimDocument(`dv-${offer.version}`, 'Discharge voucher')} className="font-medium text-primary underline-offset-2 hover:underline">Download discharge voucher</button></p>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {claimBlock.decision && (
          <div className="border-t border-[#ece3df] pt-4 text-sm">
            <h3 className="mb-2 text-[15px] font-semibold">Decision</h3>
            <p>
              <strong>{claimBlock.decision.outcome === 'decline' ? 'Declined' : 'Proceed'}</strong>
              {' · '}{formatMillis(claimBlock.decision.at)}
            </p>
            {claimBlock.decision.reason && <p>{claimBlock.decision.reason}</p>}
          </div>
        )}
        {claimBlock.payment && (
          <div className="border-t border-[#ece3df] pt-4 text-sm">
            <h3 className="mb-2 text-[15px] font-semibold">Payment</h3>
            <p>
              Ref {claimBlock.payment.reference} · {formatNaira(claimBlock.payment.amount)} · paid {formatMillis(claimBlock.payment.paidAt)}
              {claimBlock.payment.confirmedAt ? ` · confirmed ${formatMillis(claimBlock.payment.confirmedAt)}` : ' · awaiting confirmation'}
            </p>
          </div>
        )}
      </div>
    </AnswerSection>
  ) : null;

  // Use specialized viewers for specific form types
  if (collection === 'corporate-kyc-form') {
    return (
      <div className="space-y-6">
        <BackButton onClick={() => navigate(-1)} />
        {reviewAlert}
        <CorporateKYCViewer
          data={formData}
          onClose={() => navigate(-1)}
        />
      </div>
    );
  }

  if (collection === 'corporate-nfiu-form') {
    return (
      <div className="space-y-6">
        <BackButton onClick={() => navigate(-1)} />
        {reviewAlert}
        <CorporateNFIUViewer
          data={formData}
          onClose={() => navigate(-1)}
        />
      </div>
    );
  }

  if (collection === 'Individual-kyc-form') {
    return (
      <div className="space-y-6">
        <BackButton onClick={() => navigate(-1)} />
        {reviewAlert}
        <IndividualKYCViewer
          data={formData}
          onClose={() => navigate(-1)}
        />
      </div>
    );
  }

  if (collection === 'individual-nfiu-form') {
    return (
      <div className="space-y-6">
        <BackButton onClick={() => navigate(-1)} />
        {reviewAlert}
        <IndividualNFIUViewer
          data={formData}
          collection={collection}
          submissionId={id}
          onClose={() => navigate(-1)}
        />
      </div>
    );
  }

  if (collection === 'individual-kyc') {
    return (
      <div className="space-y-6">
        <BackButton onClick={() => navigate(-1)} />
        {reviewAlert}
        <IndividualCDDViewer
          data={formData}
          collection={collection}
          submissionId={id}
          onClose={() => navigate(-1)}
        />
      </div>
    );
  }

  if (collection === 'brokers-kyc') {
    return (
      <div className="space-y-6">
        <BackButton onClick={() => navigate(-1)} />
        {reviewAlert}
        <BrokersCDDViewer
          data={formData}
          collection={collection}
          submissionId={id}
        />
      </div>
    );
  }

  if (collection === 'agents-kyc') {
    return (
      <div className="space-y-6">
        {reviewAlert}
        <AgentsCDDViewer />
      </div>
    );
  }

  const mapping = FORM_MAPPINGS[getFormMappingKey(collection || '', formData)];
  const formTitle = mapping?.title || collection?.replace(/[-_]/g, ' ').toUpperCase();

  const statusOptions: { value: string; label: string; tone: 'warning' | 'success' | 'danger' }[] = [
    { value: 'processing', label: 'Processing', tone: 'warning' },
    { value: 'approved', label: 'Approved', tone: 'success' },
    { value: 'rejected', label: 'Rejected', tone: 'danger' },
  ];
  const selectedStatusClass = {
    warning: 'bg-[#fffaeb]',
    success: 'bg-[#ecfdf3]',
    danger: 'bg-[#fef3f2]',
  } as const;

  return (
    <div className="space-y-6">
      <SubmissionHeader
        onBack={() => navigate(-1)}
        title={formTitle}
        ticketId={formData.ticketId}
        submittedAt={formatSubmittedDate(formData.createdAt)}
        status={status || 'pending'}
        meta={
          <>
            {claimBlock && (
              <StatusPill tone="info">{`${STAGE_LABELS[claimBlock.stage]} · ${STEPS[claimBlock.step].label}`}</StatusPill>
            )}
            <span className="text-[13px] text-[#8a7d7a]">Record {formData.id}</span>
          </>
        }
        actions={
          <>
            <HeaderButton
              tone="primary"
              onClick={generatePDF}
              disabled={isGeneratingPDF}
              icon={<Download className="h-4 w-4" aria-hidden />}
            >
              {isGeneratingPDF ? 'Generating…' : 'Download PDF'}
            </HeaderButton>
            {isClaim && (
              <HeaderButton
                onClick={() => setTransitionOpen(true)}
                icon={<ArrowRightCircle className="h-4 w-4" aria-hidden />}
              >
                Move claim
              </HeaderButton>
            )}
            {!isClaim && (
              <div role="group" aria-label="Set status" className="flex flex-wrap gap-2">
                {statusOptions.map((option) => (
                  <HeaderButton
                    key={option.value}
                    tone={status === option.value ? option.tone : 'secondary'}
                    aria-pressed={status === option.value}
                    onClick={() => handleStatusUpdate(option.value)}
                    className={status === option.value ? selectedStatusClass[option.tone] : undefined}
                  >
                    {option.label}
                  </HeaderButton>
                ))}
              </div>
            )}
          </>
        }
      />

      {reviewAlert}

      {claimPanel}

      {Object.keys(organizedFields).length === 0 && (
        <AnswerSection title="Answers">
          <p className="text-[15px] text-[#5b5150]">This submission has no answers to show.</p>
        </AnswerSection>
      )}

      {Object.entries(organizedFields).map(([sectionTitle, fields]) => (
        <AnswerSection key={sectionTitle} title={sectionTitle}>
          <AnswerList>
            {fields.map((field) => {
              const long = field.type === 'array' || field.type === 'object' || field.type === 'textarea';
              return (
                <Answer
                  key={field.key}
                  wide={long || Boolean(editingFields[field.key])}
                  label={
                    <span className="flex items-center justify-between gap-2">
                      <span>{field.label}</span>
                      {field.editable && !editingFields[field.key] && (
                        <button
                          type="button"
                          onClick={() => handleEditField(field.key)}
                          aria-label={`Edit ${field.label}`}
                          className="inline-flex min-h-[32px] items-center gap-1 rounded-md px-2 text-[13px] font-semibold text-[#5b5150] hover:bg-[#f6efec] hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
                        >
                          <Pencil className="h-3.5 w-3.5" aria-hidden />
                          Edit
                        </button>
                      )}
                    </span>
                  }
                >
                  {renderFieldValue(field)}
                </Answer>
              );
            })}
          </AnswerList>
        </AnswerSection>
      ))}

      <Dialog open={showStatusModal} onClose={() => setShowStatusModal(false)}>
        <DialogTitle>Change status to “{pendingStatus}”?</DialogTitle>
        <DialogContent>
          <DialogContentText>
            The submission will show as {pendingStatus}.
            {formData?.email && ' The customer will get an email about it.'}
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button
            onClick={() => {
              setShowStatusModal(false);
              setPendingStatus('');
            }}
          >
            Cancel
          </Button>
          <Button onClick={confirmStatusUpdate} variant="contained">
            Change status
          </Button>
        </DialogActions>
      </Dialog>

      {isClaim && collection && id && (
        <ClaimTransitionDialog
          open={transitionOpen}
          onClose={() => setTransitionOpen(false)}
          collection={collection}
          id={id}
          doc={formData}
          onUpdated={handleClaimUpdated}
        />
      )}
    </div>
  );
};

/** Back to wherever the person came from (the list they opened this from). */
const BackButton: React.FC<{ onClick: () => void }> = ({ onClick }) => (
  <button
    type="button"
    onClick={onClick}
    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg px-1 text-sm font-medium text-[#5b5150] hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
  >
    <ArrowLeft className="h-4 w-4" aria-hidden />
    Back
  </button>
);

export default FormViewer;
