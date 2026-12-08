import React, { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import { canAccessClaimCollection, isClaimCollection } from '../../config/claimAccessPolicy';
import { SUBMISSION_COLLECTIONS } from '../../config/submissionCatalog';
import { doc, getDoc, updateDoc } from 'firebase/firestore';
import { db } from '../../firebase/config';
import { Alert, AlertTitle, Button, Typography, Box, Paper, Divider, Chip, TextField, Dialog, DialogTitle, DialogContent, DialogActions, DialogContentText } from '@mui/material';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import { Download, Edit, ArrowLeft, Save, X, ArrowRightCircle } from 'lucide-react';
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
import { sendStatusUpdateNotification } from '../../services/emailService';
import { downloadSubmissionDocument } from '../../services/secureDocumentService';
import CorporateKYCViewer from './CorporateKYCViewer';
import CorporateNFIUViewer from './CorporateNFIUViewer';
import IndividualKYCViewer from './IndividualKYCViewer';
import IndividualNFIUViewer from './IndividualNFIUViewer';
import IndividualCDDViewer from './IndividualCDDViewer';
import BrokersCDDViewer from './BrokersCDDViewer';
import AgentsCDDViewer from './AgentsCDDViewer';

const theme = createTheme({
  palette: {
    primary: {
      main: 'hsl(350, 50%, 30%)', // Burgundy from design system
    },
  },
});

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
  const [formData, setFormData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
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
      navigate('/unauthorized');
      return;
    }
    if (collection && id) {
      fetchFormData();
    }
  }, [user, isAdmin, collection, id, navigate]);

  const fetchFormData = async () => {
    try {
      if (!collection || !id) return;
      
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
        toast({
          title: 'Error',
          description: 'Form not found',
          variant: 'destructive',
        });
        navigate('/admin');
      }
    } catch (error) {
      console.error('Error fetching form data:', error);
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
        if (excludedFields.includes(field.key) ||
            field.key.toLowerCase().includes('sn') ||
            field.key.toLowerCase().includes('serial') ||
            field.label?.toLowerCase().includes('s/n') ||
            field.label?.toLowerCase().includes('serial')) {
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
        return dateObj.toLocaleDateString();
      } catch (e) {
        return 'N/A';
      }
    }
    
    // Handle Date objects
    if (date instanceof Date) {
      if (isNaN(date.getTime())) {
        return 'N/A';
      }
      return date.toLocaleDateString();
    }
    
    // Handle string dates
    if (typeof date === 'string') {
      const parsedDate = new Date(date);
      if (!isNaN(parsedDate.getTime())) {
        return parsedDate.toLocaleDateString();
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
      
      setFormData(prev => ({ ...prev, [fieldKey]: editValues[fieldKey] }));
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
      setFormData(prev => prev ? { ...prev, status: pendingStatus } : null);
      
      // Send email notification to the person who submitted the form
      console.log('📧 Starting email notification process...');
      console.log('📧 Submitted by:', formData?.submittedBy);
      console.log('📧 Form email field:', formData?.email);
      console.log('📝 Collection:', collection);
      console.log('📊 Status:', pendingStatus);
      
      // Use submittedBy first (the user who submitted), fallback to form email field
      const recipientEmail = formData?.submittedBy || formData?.email;
      
      if (recipientEmail) {
        try {
          const formType = collection?.replace(/[-_]/g, ' ').replace(/\b\w/g, l => l.toUpperCase()) || '';
          console.log('📝 Form type formatted:', formType);
          console.log('👤 User name:', formData.fullName || formData.firstName || formData.name);
          console.log('📧 Sending to:', recipientEmail);
          
          console.log('📤 Calling sendStatusUpdateNotification...');
          await sendStatusUpdateNotification(
            recipientEmail, 
            formType, 
            pendingStatus,
            formData.fullName || formData.firstName || formData.name
          );
          console.log('✅ Email notification sent successfully!');
        } catch (emailError) {
          console.error('❌ Error sending status email:', emailError);
          console.log('📧 Email error details:', JSON.stringify(emailError, null, 2));
          // Don't fail the status update if email fails
        }
      } else {
        console.log('⚠️ No submitter email found in form data');
        console.log('📋 Available form data keys:', Object.keys(formData));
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
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mt: 1 }}>
          <TextField
            fullWidth
            size="small"
            value={editValues[key] || ''}
            onChange={(e) => setEditValues(prev => ({ ...prev, [key]: e.target.value }))}
            multiline={type === 'textarea'}
            rows={type === 'textarea' ? 3 : 1}
            type={type === 'number' ? 'number' : 'text'}
          />
          <Button size="small" startIcon={<Save />} onClick={() => handleSaveField(key)}>
            Save
          </Button>
          <Button size="small" startIcon={<X />} onClick={() => handleCancelEdit(key)}>
            Cancel
          </Button>
        </Box>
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
        return <Typography variant="body2" color="text.secondary">N/A</Typography>;
      }
      
      return (
        <Box sx={{ mt: 1, display: 'flex', flexDirection: 'column', gap: 1 }}>
          {files.map((file, index) => (
            <Button
              key={index}
              size="small"
              variant="outlined"
              startIcon={<Download />}
              onClick={() => handleDownloadFile(`${singularKey}${index + 1}`, `${file.name}.pdf`)}
              sx={{ alignSelf: 'flex-start' }}
            >
              Download {file.name}
            </Button>
          ))}
        </Box>
      );
    }

    // Handle file fields - always show, even if empty
    if (type === 'file' || type === 'url' || 
        (typeof value === 'string' && (value.startsWith('gs://') || value.includes('firebasestorage.googleapis.com'))) ||
        key.toLowerCase().includes('url') || key.toLowerCase().includes('file')) {
      const fieldLabel = label.replace(/Url$/, '');
      
      if (!value || value === null || value === undefined || value === '') {
        return <Typography variant="body2" color="text.secondary">N/A</Typography>;
      }
      
      return (
        <Button
          size="small"
          variant="outlined"
          startIcon={<Download />}
          onClick={() => handleDownloadFile(key, `${fieldLabel}.pdf`)}
          sx={{ mt: 1 }}
        >
          Download {fieldLabel}
        </Button>
      );
    }

    // Handle empty values - show "N/A" instead of hiding
    if (value === null || value === undefined || value === '') {
      return <Typography variant="body2" color="text.secondary">N/A</Typography>;
    }

    switch (type) {
      case 'boolean':
        return (
          <Chip 
            label={value ? 'Yes' : 'No'} 
            color={value ? 'success' : 'default'} 
            size="small" 
          />
        );
      
      case 'date':
        return <Typography variant="body1">{formatDate(value)}</Typography>;
      
      case 'time':
        return <Typography variant="body1">{formatTime(value)}</Typography>;
      
      case 'currency':
        return (
          <Typography variant="body1" sx={{ fontWeight: 'medium' }}>
            ₦{typeof value === 'number' ? value.toLocaleString() : value}
          </Typography>
        );
      
      case 'email':
        return (
          <Typography variant="body1" component="a" href={`mailto:${value}`} sx={{ color: 'primary.main' }}>
            {value}
          </Typography>
        );
      
      case 'array':
        if (!Array.isArray(value) || value.length === 0) {
          return <Typography variant="body2" color="text.secondary">N/A</Typography>;
        }
        
        return (
          <Box sx={{ mt: 1, display: 'flex', flexDirection: 'column', gap: 2 }}>
            {value.map((item, index) => (
              <Paper 
                key={index} 
                elevation={2}
                sx={{ 
                  p: 3, 
                  backgroundColor: '#f8f9fa',
                  border: '1px solid #e9ecef',
                  borderRadius: 2
                }}
              >
                <Typography variant="subtitle2" sx={{ mb: 2, color: 'primary.main', fontWeight: 'bold' }}>
                  {label} {index + 1}
                </Typography>
                {typeof item === 'object' && item !== null ? (
                  <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))', gap: 2 }}>
                    {Object.entries(item).map(([itemKey, itemValue]) => (
                      <Box key={itemKey} sx={{ p: 1 }}>
                        <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 'bold', display: 'block', mb: 0.5 }}>
                          {formatFieldLabel(itemKey)}
                        </Typography>
                        <Typography variant="body2" sx={{ fontWeight: 'medium' }}>
                          {String(itemValue || 'N/A')}
                        </Typography>
                      </Box>
                    ))}
                  </Box>
                ) : (
                  <Typography variant="body2" sx={{ fontWeight: 'medium' }}>{String(item)}</Typography>
                )}
              </Paper>
            ))}
          </Box>
        );
      
      case 'object':
        if (typeof value !== 'object' || value === null) {
          return <Typography variant="body1">{String(value)}</Typography>;
        }
        
        return (
          <Box sx={{ mt: 1 }}>
            {Object.entries(value).map(([objKey, objValue]) => (
              <Box key={objKey} sx={{ mb: 1 }}>
                <Typography variant="caption" color="text.secondary">
                  {formatFieldLabel(objKey)}:
                </Typography>
                <Typography variant="body2" sx={{ ml: 1 }}>
                  {String(objValue)}
                </Typography>
              </Box>
            ))}
          </Box>
        );
      
      default:
        const displayValue = String(value);
        return (
          <Typography 
            variant="body1" 
            sx={{ 
              wordBreak: 'break-word',
              whiteSpace: type === 'textarea' ? 'pre-wrap' : 'normal'
            }}
          >
            {displayValue}
          </Typography>
        );
    }
  };

  if (!user || !isAdmin()) {
    return null;
  }

  if (loading) {
    return (
      <ThemeProvider theme={theme}>
        <Box sx={{ p: 3 }}>
          <Typography>Loading...</Typography>
        </Box>
      </ThemeProvider>
    );
  }

  if (!formData) {
    return (
      <ThemeProvider theme={theme}>
        <Box sx={{ p: 3 }}>
          <Typography>Form not found</Typography>
        </Box>
      </ThemeProvider>
    );
  }

  // Manual check flags (reviewRequired / <field>ReviewRequired). An unverified identity always sets
  // reviewRequired on the server; `identityCheck` is the server's own NIN/CAC decision (audit S-08).
  const identityCheck = formData.identityCheck && typeof formData.identityCheck === 'object' ? formData.identityCheck : null;
  const identityVerifiedNote = identityCheck?.status === 'verified' && formData.verified === true ? (
    <Alert severity="success" sx={{ mb: 3 }} data-testid="identity-verified-note">
      {identityCheck.type === 'CAC' ? 'RC number' : 'NIN'} and the details on this form match the registry
      {identityCheck.checkedAt ? ` (checked ${new Date(identityCheck.checkedAt).toLocaleDateString('en-GB')})` : ''}.
    </Alert>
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
    <Alert severity="warning" sx={{ mb: 3, border: '1px solid', borderColor: 'warning.main' }} data-testid="manual-review-alert">
      <AlertTitle sx={{ fontWeight: 'bold' }}>Needs manual check</AlertTitle>
      {reviewReasons.length > 0 && (
        <Box component="ul" sx={{ m: 0, pl: 2 }}>
          {reviewReasons.map((reason, index) => (
            <li key={index}><Typography variant="body2">{reason}</Typography></li>
          ))}
        </Box>
      )}
      {flaggedReviewFields.length > 0 && (
        <Typography variant="body2" sx={{ mt: reviewReasons.length ? 1 : 0 }}>
          Flagged fields: {flaggedReviewFields.map((key) => formatFieldLabel(key.replace(/ReviewRequired$/, ''))).join(', ')}
        </Typography>
      )}
      {reviewReasons.length === 0 && flaggedReviewFields.length === 0 && (
        <Typography variant="body2">The uploaded documents could not be verified automatically.</Typography>
      )}
    </Alert>
  ) : null;
  const reviewAlert = <>{identityVerifiedNote}{manualReviewAlert}</>;

  // Read-only claim lifecycle panel (claims only). Transitions go through ClaimTransitionDialog.
  const claimBlock = isClaim ? resolveClaimBlock(formData) : null;
  const claimDays = claimBlock ? daysSinceNotification(claimBlock) : null;
  const formatMillis = (value?: number | null) => (value ? new Date(value).toLocaleDateString() : 'N/A');
  const formatNaira = (value?: number | null) => (value === null || value === undefined ? 'N/A' : `₦${value.toLocaleString()}`);
  const waitingOnLabel = claimBlock
    ? claimBlock.waitingOn === 'customer' ? 'Customer' : claimBlock.waitingOn === 'nem' ? 'NEM' : '—'
    : '';
  const renderDetail = (label: string, value: React.ReactNode) => (
    <Box>
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>{label}</Typography>
      <Typography variant="body1" component="div" sx={{ fontWeight: 'medium' }}>{value}</Typography>
    </Box>
  );
  const claimPanel = claimBlock ? (
    <Paper elevation={2} sx={{ p: { xs: 2, sm: 3 }, mb: 3 }} data-testid="claim-lifecycle-panel">
      <Typography variant="h6" gutterBottom sx={{ fontSize: { xs: '1.1rem', sm: '1.25rem' } }}>
        Claim progress
      </Typography>
      <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', mb: 2 }}>
        {CUSTOMER_STAGES.map((stage, index) => {
          const currentIndex = stageIndex(claimBlock.stage);
          const active = claimBlock.stage === stage;
          const done = currentIndex > index;
          return (
            <Chip
              key={stage}
              size="small"
              label={`${index + 1}. ${STAGE_LABELS[stage]}`}
              color={active ? 'primary' : done ? 'success' : 'default'}
              variant={active || done ? 'filled' : 'outlined'}
            />
          );
        })}
        {claimBlock.stage === 'closed' && <Chip size="small" label="Closed" />}
        {claimBlock.stage === 'declined' && <Chip size="small" label="Declined" color="error" />}
      </Box>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, 1fr)' }, gap: 2, mb: 2 }}>
        {renderDetail('Current step', STEPS[claimBlock.step].label)}
        {renderDetail('Waiting on', waitingOnLabel)}
        {renderDetail(
          'Days since notification',
          claimDays === null ? 'N/A' : (
            <Box component="span" sx={{ color: claimDays > 45 ? 'error.main' : 'inherit', fontWeight: claimDays > 60 ? 700 : 500 }}>
              {claimDays}
            </Box>
          )
        )}
        {renderDetail('Target date', formatMillis(claimBlock.targetDate))}
      </Box>

      <Divider sx={{ my: 2 }} />
      <Typography variant="subtitle2" gutterBottom>Outstanding documents</Typography>
      {claimBlock.outstandingDocuments.length === 0 ? (
        <Typography variant="body2" color="text.secondary">None requested.</Typography>
      ) : (
        <Box component="ul" sx={{ m: 0, pl: 2 }}>
          {claimBlock.outstandingDocuments.map((document) => (
            <li key={document.key}>
              <Typography variant="body2">
                {document.label}{document.required ? ' (required)' : ''} —{' '}
                {document.receivedAt ? `received ${formatMillis(document.receivedAt)}` : 'awaiting customer'}
                {document.url && (
                  <> · <a href={document.url} target="_blank" rel="noreferrer">open</a></>
                )}
              </Typography>
            </li>
          ))}
        </Box>
      )}

      <Divider sx={{ my: 2 }} />
      <Typography variant="subtitle2" gutterBottom>Settlement offers</Typography>
      {claimBlock.offers.length === 0 ? (
        <Typography variant="body2" color="text.secondary">No offer issued yet.</Typography>
      ) : (
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
          {claimBlock.offers.map((offer) => (
            <Paper key={offer.version} variant="outlined" sx={{ p: 1.5 }}>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap', mb: 0.5 }}>
                <Typography variant="body2" sx={{ fontWeight: 'bold' }}>
                  Offer v{offer.version} · {formatNaira(offer.amount)}
                </Typography>
                <Chip
                  size="small"
                  label={offer.status}
                  color={offer.status === 'accepted' ? 'success' : offer.status === 'queried' ? 'warning' : offer.status === 'offered' ? 'primary' : 'default'}
                />
                <Typography variant="caption" color="text.secondary">issued {formatMillis(offer.issuedAt)}</Typography>
              </Box>
              {offer.basis && <Typography variant="body2">Basis: {offer.basis}</Typography>}
              {offer.excess !== null && offer.excess !== undefined && (
                <Typography variant="body2">Excess: {formatNaira(offer.excess)}</Typography>
              )}
              {offer.deductions?.length > 0 && (
                <Typography variant="body2">
                  Deductions: {offer.deductions.map((d) => `${d.label} ${formatNaira(d.amount)}`).join(', ')}
                </Typography>
              )}
              {offer.queryReason && <Typography variant="body2" color="warning.dark">Customer query: {offer.queryReason}</Typography>}
              {offer.dvUrl && (
                <Typography variant="body2"><a href={offer.dvUrl} target="_blank" rel="noreferrer">Discharge voucher</a></Typography>
              )}
            </Paper>
          ))}
        </Box>
      )}

      {(claimBlock.decision || claimBlock.payment) && <Divider sx={{ my: 2 }} />}
      {claimBlock.decision && (
        <Box sx={{ mb: claimBlock.payment ? 2 : 0 }}>
          <Typography variant="subtitle2" gutterBottom>Decision</Typography>
          <Typography variant="body2">
            <strong>{claimBlock.decision.outcome === 'decline' ? 'Declined' : 'Proceed'}</strong>
            {' · '}{formatMillis(claimBlock.decision.at)}
          </Typography>
          {claimBlock.decision.reason && <Typography variant="body2">{claimBlock.decision.reason}</Typography>}
        </Box>
      )}
      {claimBlock.payment && (
        <Box>
          <Typography variant="subtitle2" gutterBottom>Payment</Typography>
          <Typography variant="body2">
            Ref {claimBlock.payment.reference} · {formatNaira(claimBlock.payment.amount)} · paid {formatMillis(claimBlock.payment.paidAt)}
            {claimBlock.payment.confirmedAt ? ` · confirmed ${formatMillis(claimBlock.payment.confirmedAt)}` : ' · awaiting confirmation'}
          </Typography>
        </Box>
      )}
    </Paper>
  ) : null;

  // Use specialized viewers for specific form types
  if (collection === 'corporate-kyc-form') {
    return (
      <ThemeProvider theme={theme}>
        <Box sx={{ 
          p: { xs: 2, sm: 3 }, 
          maxWidth: '1200px', 
          mx: 'auto',
          width: '100%',
          minHeight: '100vh'
        }}>
          <Button
            startIcon={<ArrowLeft />}
            onClick={() => navigate(-1)}
            sx={{ mb: 3 }}
          >
            Back
          </Button>
          {reviewAlert}
          <CorporateKYCViewer
            data={formData} 
            onClose={() => navigate(-1)} 
          />
        </Box>
      </ThemeProvider>
    );
  }

  if (collection === 'corporate-nfiu-form') {
    return (
      <ThemeProvider theme={theme}>
        <Box sx={{ 
          p: { xs: 2, sm: 3 }, 
          maxWidth: '1200px', 
          mx: 'auto',
          width: '100%',
          minHeight: '100vh'
        }}>
          <Button
            startIcon={<ArrowLeft />}
            onClick={() => navigate(-1)}
            sx={{ mb: 3 }}
          >
            Back
          </Button>
          {reviewAlert}
          <CorporateNFIUViewer
            data={formData} 
            onClose={() => navigate(-1)} 
          />
        </Box>
      </ThemeProvider>
    );
  }

  if (collection === 'Individual-kyc-form') {
    return (
      <ThemeProvider theme={theme}>
        <Box sx={{ 
          p: { xs: 2, sm: 3 }, 
          maxWidth: '1200px', 
          mx: 'auto',
          width: '100%',
          minHeight: '100vh'
        }}>
          <Button
            startIcon={<ArrowLeft />}
            onClick={() => navigate(-1)}
            sx={{ mb: 3 }}
          >
            Back
          </Button>
          {reviewAlert}
          <IndividualKYCViewer
            data={formData} 
            onClose={() => navigate(-1)} 
          />
        </Box>
      </ThemeProvider>
    );
  }

  if (collection === 'individual-nfiu-form') {
    return (
      <ThemeProvider theme={theme}>
        <Box sx={{ 
          p: { xs: 2, sm: 3 }, 
          maxWidth: '1200px', 
          mx: 'auto',
          width: '100%',
          minHeight: '100vh'
        }}>
          <Button
            startIcon={<ArrowLeft />}
            onClick={() => navigate(-1)}
            sx={{ mb: 3 }}
          >
            Back
          </Button>
          {reviewAlert}
          <IndividualNFIUViewer
            data={formData} 
            onClose={() => navigate(-1)} 
          />
        </Box>
      </ThemeProvider>
    );
  }

  if (collection === 'individual-kyc') {
    return (
      <ThemeProvider theme={theme}>
        <Box sx={{ 
          p: { xs: 2, sm: 3 }, 
          maxWidth: '1200px', 
          mx: 'auto',
          width: '100%',
          minHeight: '100vh'
        }}>
          <Button
            startIcon={<ArrowLeft />}
            onClick={() => navigate(-1)}
            sx={{ mb: 3 }}
          >
            Back
          </Button>
          {reviewAlert}
          <IndividualCDDViewer
            data={formData} 
            onClose={() => navigate(-1)} 
          />
        </Box>
      </ThemeProvider>
    );
  }

  if (collection === 'brokers-kyc') {
    return (
      <ThemeProvider theme={theme}>
        <Box sx={{ 
          p: { xs: 2, sm: 3 }, 
          maxWidth: '1200px', 
          mx: 'auto',
          width: '100%',
          minHeight: '100vh'
        }}>
          <Button
            startIcon={<ArrowLeft />}
            onClick={() => navigate(-1)}
            sx={{ mb: 3 }}
          >
            Back
          </Button>
          {reviewAlert}
          <BrokersCDDViewer
            data={formData} 
          />
        </Box>
      </ThemeProvider>
    );
  }

  if (collection === 'agents-kyc') {
    return (
      <>
        {reviewAlert && (
          <ThemeProvider theme={theme}>
            <Box sx={{ px: { xs: 2, sm: 3 }, pt: 2, maxWidth: '1200px', mx: 'auto' }}>{reviewAlert}</Box>
          </ThemeProvider>
        )}
        <AgentsCDDViewer />
      </>
    );
  }

  const mapping = FORM_MAPPINGS[getFormMappingKey(collection || '', formData)];
  const formTitle = mapping?.title || collection?.replace(/[-_]/g, ' ').toUpperCase();

  return (
    <ThemeProvider theme={theme}>
      <Box sx={{ 
        p: { xs: 2, sm: 3 }, 
        maxWidth: '1200px', 
        mx: 'auto',
        width: '100%',
        minHeight: '100vh'
      }}>
        {reviewAlert}
        <Box sx={{
          display: 'flex',
          flexDirection: { xs: 'column', md: 'row' },
          alignItems: { xs: 'stretch', md: 'center' },
          mb: 3,
          gap: 2
        }}>
          <Button
            startIcon={<ArrowLeft />}
            onClick={() => navigate(-1)}
            sx={{ order: { xs: 1, md: 0 } }}
          >
            Back
          </Button>
          <Typography 
            variant="h4" 
            sx={{ 
              flexGrow: 1,
              fontSize: { xs: '1.5rem', md: '2rem' },
              order: { xs: 0, md: 1 }
            }}
          >
            {formTitle}
          </Typography>
          <Box sx={{ 
            display: 'flex', 
            flexDirection: { xs: 'column', sm: 'row' },
            gap: 1,
            order: { xs: 2, md: 2 }
          }}>
            <Button
              variant="contained"
              startIcon={<Download />}
              onClick={generatePDF}
              disabled={isGeneratingPDF}
              fullWidth={true}
              sx={{ 
                minWidth: { xs: 'auto', sm: 'unset' }
              }}
            >
              {isGeneratingPDF ? 'Generating...' : 'Download PDF'}
            </Button>
            {isClaim && (
              <Button
                variant="outlined"
                color="primary"
                startIcon={<ArrowRightCircle />}
                onClick={() => setTransitionOpen(true)}
                fullWidth={true}
              >
                Move claim
              </Button>
            )}
            {!isClaim && (
              <Box sx={{
                display: 'flex',
                flexDirection: { xs: 'column', sm: 'row' },
                gap: 1
              }}>
                <Button
                  onClick={() => handleStatusUpdate('processing')}
                  variant={status === 'processing' ? 'contained' : 'outlined'}
                  size="small"
                  color="warning"
                  fullWidth={true}
                >
                  Processing
                </Button>
                <Button 
                  onClick={() => handleStatusUpdate('approved')}
                  variant={status === 'approved' ? 'contained' : 'outlined'}
                  size="small"
                  color="success"
                  fullWidth={true}
                >
                  Approved
                </Button>
                <Button 
                  onClick={() => handleStatusUpdate('rejected')}
                  variant={status === 'rejected' ? 'contained' : 'outlined'}
                  size="small"
                  color="error"
                  fullWidth={true}
                >
                  Rejected
                </Button>
              </Box>
            )}
          </Box>
        </Box>

        {claimPanel}

        <Paper elevation={2} sx={{ p: { xs: 2, sm: 3 } }}>
          <Box sx={{ mb: 3 }}>
            <Typography variant="h6" gutterBottom sx={{ fontSize: { xs: '1.1rem', sm: '1.25rem' } }}>
              Form Details
            </Typography>
            
            {/* Ticket ID Display - Prominent */}
            {formData.ticketId && (
              <Box sx={{ 
                mb: 2, 
                p: 2, 
                bgcolor: 'primary.main', 
                borderRadius: 1,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center'
              }}>
                <Typography 
                  variant="caption" 
                  sx={{ 
                    color: 'white', 
                    opacity: 0.9,
                    fontSize: { xs: '0.7rem', sm: '0.75rem' }
                  }}
                >
                  Ticket ID
                </Typography>
                <Typography 
                  variant="h5" 
                  sx={{ 
                    color: 'white', 
                    fontWeight: 'bold',
                    letterSpacing: 1,
                    fontSize: { xs: '1.25rem', sm: '1.5rem' }
                  }}
                >
                  {formData.ticketId}
                </Typography>
              </Box>
            )}
            
            <Box sx={{ display: 'flex', gap: 1, mb: 2, flexWrap: 'wrap' }}>
              <Chip 
                label={`ID: ${formData.id}`} 
                size="small" 
                sx={{ fontSize: { xs: '0.7rem', sm: '0.75rem' } }}
              />
              <Chip
                label={`Status: ${status || 'pending'}`}
                size="small"
                color={status === 'approved' ? 'success' : status === 'rejected' ? 'error' : 'default'}
                sx={{ fontSize: { xs: '0.7rem', sm: '0.75rem' } }}
              />
              {claimBlock && (
                <Chip
                  label={`Stage: ${STAGE_LABELS[claimBlock.stage]} · ${STEPS[claimBlock.step].label}`}
                  size="small"
                  color="primary"
                  sx={{ fontSize: { xs: '0.7rem', sm: '0.75rem' } }}
                />
              )}
              {formData.createdAt && (
                <Chip 
                  label={`Submitted: ${formatDate(formData.createdAt)}`} 
                  size="small" 
                  sx={{ fontSize: { xs: '0.7rem', sm: '0.75rem' } }}
                />
              )}
            </Box>
          </Box>

          <Divider sx={{ mb: 3 }} />

          {Object.entries(organizedFields).map(([sectionTitle, fields]) => (
            <Paper key={sectionTitle} elevation={1} sx={{ 
              mb: { xs: 2, sm: 3 }, 
              p: { xs: 2, sm: 3 }, 
              bgcolor: 'grey.50' 
            }}>
              <Typography 
                variant="h6" 
                gutterBottom 
                sx={{ 
                  color: 'primary.main', 
                  mb: 2,
                  fontSize: { xs: '1rem', sm: '1.25rem' }
                }}
              >
                {sectionTitle}
              </Typography>
              <Box sx={{ 
                display: 'grid', 
                gap: { xs: 2, sm: 3 },
                gridTemplateColumns: { xs: '1fr', md: 'repeat(auto-fit, minmax(300px, 1fr))' }
              }}>
                {fields.map((field) => (
                  <Box key={field.key} sx={{ width: '100%' }}>
                    <Box sx={{ 
                      display: 'flex', 
                      flexDirection: { xs: 'column', sm: 'row' },
                      alignItems: { xs: 'start', sm: 'center' }, 
                      mb: 1,
                      gap: { xs: 1, sm: 0 }
                    }}>
                      <Typography 
                        variant="subtitle2" 
                        color="text.secondary" 
                        sx={{ 
                          flexGrow: 1, 
                          fontWeight: 'medium',
                          fontSize: { xs: '0.8rem', sm: '0.875rem' }
                        }}
                      >
                        {field.label}
                      </Typography>
                      {field.editable && !editingFields[field.key] && (
                        <Button
                          size="small"
                          startIcon={<Edit />}
                          onClick={() => handleEditField(field.key)}
                          sx={{ 
                            ml: { xs: 0, sm: 1 },
                            fontSize: { xs: '0.7rem', sm: '0.75rem' }
                          }}
                        >
                          Edit
                        </Button>
                      )}
                    </Box>
                    <Box sx={{ 
                      width: '100%',
                      overflow: 'hidden',
                      wordBreak: 'break-word'
                    }}>
                      {renderFieldValue(field)}
                    </Box>
                  </Box>
                ))}
              </Box>
            </Paper>
          ))}
        </Paper>
        
        <Dialog open={showStatusModal} onClose={() => setShowStatusModal(false)}>
          <DialogTitle>Confirm Status Update</DialogTitle>
          <DialogContent>
            <DialogContentText>
              Are you sure you want to update the status to "{pendingStatus}"? 
              {formData?.email && ' An email notification will be sent to the user.'}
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
              Confirm Update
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
      </Box>
    </ThemeProvider>
  );
};

export default FormViewer;
