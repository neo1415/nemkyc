import SubmissionStatusControls, { recordHasEmail } from '@/components/admin/SubmissionStatusControls';
import { LETTERHEAD } from '../../components/pdf/DynamicPDFGenerator';
import DecisionHistory from '@/components/admin/DecisionHistory';
import InfoRequestsSection, { type InfoRequestsSectionProps } from '@/components/admin/infoRequests/InfoRequestsSection';
import React, { useState, useEffect } from 'react';
import { useSubmissionDocument } from '@/hooks/useSubmissionDocument';
import { Answer, AnswerList, BackToListLink, DocumentList, DocumentRow, HeaderButton, SubmissionError, SubmissionHeader, SubmissionNotFound, SubmissionSkeleton, formatSubmittedDate, SubmissionStatus } from '@/components/common/SubmissionView';
import { useParams, useNavigate } from 'react-router-dom';
import { doc, getDoc, updateDoc } from 'firebase/firestore';
import { db } from '@/firebase/config';
import { useAuth } from '@/contexts/AuthContext';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Separator } from '@/components/ui/separator';
import { ArrowLeft, Edit2, Save, X, Download, FileText, ExternalLink, User, CreditCard, FileCheck } from 'lucide-react';
import { toast } from '@/hooks/use-toast';
import { Loader2 } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import jsPDF from 'jspdf';
import html2canvas from 'html2canvas';
import { downloadSubmissionDocument } from '@/services/secureDocumentService';
import { formatDisplayDate } from '../../utils/dateFormatter';
import { BRAND, brandRgb } from '@/theme/brand';

interface FormData {
  id: string;
  [key: string]: any;
}

const SOURCE_COLLECTIONS = ['partnersCDD', 'partners-kyc'];

const PartnersCDDViewer: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user, isAdmin } = useAuth();
  const [formData, setFormData] = useState<FormData | null>(null);
  const [loading, setLoading] = useState(true);
  const [sourceCollection, setSourceCollection] = useState<string>(SOURCE_COLLECTIONS[0]);
  const openDocument = useSubmissionDocument(sourceCollection, id, formData as Record<string, unknown> | null);
  const [loadError, setLoadError] = useState(false);
  const [editingField, setEditingField] = useState<string | null>(null);
  const [editValue, setEditValue] = useState<string>('');
  const [isUpdating, setIsUpdating] = useState(false);
  const [isGeneratingPDF, setIsGeneratingPDF] = useState(false);

  useEffect(() => {
    if (!user || !isAdmin()) {
      navigate('/unauthorized');
      return;
    }
    
    fetchFormData();
  }, [user, isAdmin, navigate, id]);

  const fetchFormData = async () => {
    if (!id) {
      setLoading(false);
      return;
    }

    try {
      setLoading(true);
      setLoadError(false);
      // New submissions are saved in 'partnersCDD'; older ones may still be in 'partners-kyc'.
      let found = false;
      for (const name of SOURCE_COLLECTIONS) {
        let docSnap;
        try {
          docSnap = await getDoc(doc(db, name, id));
        } catch (error) {
          // The older collection may not be readable at all; only the current one must work.
          if (name === SOURCE_COLLECTIONS[0]) throw error;
          continue;
        }
        if (docSnap.exists()) {
          setSourceCollection(name);
          setFormData({ id: docSnap.id, ...docSnap.data() });
          found = true;
          break;
        }
      }
      if (!found) setFormData(null);
    } catch (error) {
      console.error('Error fetching form data:', error);
      setLoadError(true);
      toast({
        title: "Error",
        description: "Failed to fetch form data",
        variant: "destructive"
      });
    } finally {
      setLoading(false);
    }
  };

  const handleEdit = (fieldName: string, currentValue: string) => {
    setEditingField(fieldName);
    setEditValue(currentValue || '');
  };

  const handleSave = async (fieldName: string) => {
    if (!id || !formData) return;
    
    try {
      setIsUpdating(true);
      const docRef = doc(db, sourceCollection, id);
      await updateDoc(docRef, {
        [fieldName]: editValue,
        updatedAt: new Date()
      });
      
      setFormData(prev => prev ? { ...prev, [fieldName]: editValue } : null);
      setEditingField(null);
      
      toast({
        title: "Success",
        description: "Field updated successfully"
      });
    } catch (error) {
      console.error('Error updating field:', error);
      toast({
        title: "Error",
        description: "Failed to update field",
        variant: "destructive"
      });
    } finally {
      setIsUpdating(false);
    }
  };

  const handleCancel = () => {
    setEditingField(null);
    setEditValue('');
  };

  const formatValue = (value: any, isFile: boolean = false) => {
    if (!value || value === '') {
      return isFile ? 'Document not uploaded' : 'N/A';
    }
    return value;
  };

  const formatDate = (value: unknown): string => formatDisplayDate(value, 'N/A');

  // Helper function to extract directors/partners data (supports both legacy and new formats)
  const extractDirectorsData = (data: any) => {
    if (data.directors && Array.isArray(data.directors)) {
      return data.directors; // New format
    }
    
    // Extract legacy format
    const directors = [];
    if (data.firstName || data.firstName1) {
      directors.push({
        title: data.title || data.title1 || '',
        gender: data.gender || data.gender1 || '',
        firstName: data.firstName || data.firstName1 || '',
        middleName: data.middleName || data.middleName1 || '',
        lastName: data.lastName || data.lastName1 || '',
        dateOfBirth: data.dateOfBirth || data.dateOfBirth1 || '',
        placeOfBirth: data.placeOfBirth || data.placeOfBirth1 || '',
        nationality: data.nationality || data.nationality1 || '',
        country: data.country || data.country1 || '',
        occupation: data.occupation || data.occupation1 || '',
        email: data.directorEmail || data.directorEmail1 || data.email1 || '',
        phoneNumber: data.phoneNumber || data.phoneNumber1 || '',
        BVNNumber: data.directorBvn || data.directorBvn1 || data.bvn1 || '',
        NINNumber: data.NINNumber || data.NINNumber1 || '',
        employerName: data.employerName || data.employerName1 || '',
        employerPhone: data.employerPhone || data.employerPhone1 || '',
        residentialAddress: data.residentialAddress || data.residentialAddress1 || '',
        taxIDNumber: data.taxIdNumber || data.taxIdNumber1 || '',
        idType: data.idType || data.idType1 || '',
        idNumber: data.identificationNumber || data.identificationNumber1 || '',
        issuingBody: data.issuingBody || data.issuingBody1 || '',
        issuedDate: data.issuedDate || data.issuedDate1 || '',
        expiryDate: data.expiryDate || data.expiryDate1 || '',
        sourceOfIncome: data.incomeSource || data.incomeSource1 || '',
        sourceOfIncomeOther: data.incomeSourceOther || data.incomeSourceOther1 || ''
      });
    }
    
    if (data.firstName2) {
      directors.push({
        title: data.title2 || '',
        gender: data.gender2 || '',
        firstName: data.firstName2 || '',
        middleName: data.middleName2 || '',
        lastName: data.lastName2 || '',
        dateOfBirth: data.dateOfBirth2 || '',
        placeOfBirth: data.placeOfBirth2 || '',
        nationality: data.nationality2 || '',
        country: data.country2 || '',
        occupation: data.occupation2 || '',
        email: data.directorEmail2 || data.email2 || '',
        phoneNumber: data.phoneNumber2 || '',
        BVNNumber: data.directorBvn2 || data.bvn2 || '',
        NINNumber: data.NINNumber2 || '',
        employerName: data.employerName2 || '',
        employerPhone: data.employerPhone2 || '',
        residentialAddress: data.residentialAddress2 || '',
        taxIDNumber: data.taxIdNumber2 || '',
        idType: data.idType2 || '',
        idNumber: data.identificationNumber2 || '',
        issuingBody: data.issuingBody2 || '',
        issuedDate: data.issuedDate2 || '',
        expiryDate: data.expiryDate2 || '',
        sourceOfIncome: data.incomeSource2 || '',
        sourceOfIncomeOther: data.incomeSourceOther2 || ''
      });
    }
    
    return directors;
  };

  // Check if this is a NAICOM form
  const isNaicomForm = (data: any) => {
    return data.naicomLicenseCertificate && data.naicomLicenseCertificate.trim() !== '';
  };

  const handleDownloadPDF = async () => {
    if (!formData) return;
    
    try {
      setIsGeneratingPDF(true);
      
      // Use the same approach as Individual CDD - direct HTML to PDF conversion
      const element = document.getElementById('partners-cdd-pdf-content');
      if (!element) {
        throw new Error('PDF content element not found');
      }

      const canvas = await html2canvas(element, {
        scale: 2,
        useCORS: true,
        allowTaint: true,
        backgroundColor: BRAND.white
      });

      const imgData = canvas.toDataURL('image/png');
      const pdf = new jsPDF('p', 'mm', 'a4');
      
      // NEM Insurance Header
      pdf.setFontSize(20);
      pdf.setTextColor(...brandRgb('primary'));
      pdf.text(LETTERHEAD.company, 20, 25);
      
      pdf.setFontSize(10);
      pdf.setTextColor(0, 0, 0);
      pdf.text(LETTERHEAD.address, 20, 35);
      pdf.text(LETTERHEAD.contact, 20, 42);
      
      // Burgundy line
      pdf.setDrawColor(...brandRgb('primary'));
      pdf.setLineWidth(0.5);
      pdf.line(20, 50, 190, 50);
      
      // Title
      pdf.setFontSize(16);
      pdf.setTextColor(0, 0, 0);
      const formType = isNaicomForm(formData) ? 'NAICOM Partners CDD' : 'Partners CDD';
      pdf.text(`${formType} Form`, 20, 65);
      if (formData.ticketId) pdf.text(`Ticket ${formData.ticketId}`, 190, 65, { align: 'right' });
      
      // Add the form content
      const imgWidth = 170;
      const imgHeight = (canvas.height * imgWidth) / canvas.width;
      
      let yPosition = 75;
      
      if (imgHeight > 220) {
        // If content is too long, split across pages
        const pageHeight = 220;
        let remainingHeight = imgHeight;
        let currentY = 0;
        
        while (remainingHeight > 0) {
          const heightToAdd = Math.min(pageHeight, remainingHeight);
          
          const tempCanvas = document.createElement('canvas');
          const tempCtx = tempCanvas.getContext('2d');
          tempCanvas.width = canvas.width;
          tempCanvas.height = (heightToAdd * canvas.width) / imgWidth;
          
          tempCtx?.drawImage(
            canvas,
            0,
            (currentY * canvas.width) / imgWidth,
            canvas.width,
            tempCanvas.height,
            0,
            0,
            canvas.width,
            tempCanvas.height
          );
          
          const tempImgData = tempCanvas.toDataURL('image/png');
          
          if (currentY > 0) {
            pdf.addPage();
            yPosition = 20;
          }
          
          pdf.addImage(tempImgData, 'PNG', 20, yPosition, imgWidth, heightToAdd);
          
          currentY += heightToAdd;
          remainingHeight -= heightToAdd;
        }
      } else {
        pdf.addImage(imgData, 'PNG', 20, yPosition, imgWidth, imgHeight);
      }
      
      const filename = `partners-cdd-${formatValue(formData.companyName).replace(/\s+/g, '-')}-${new Date().toISOString().split('T')[0]}.pdf`;
      pdf.save(filename);
      
      toast({
        title: "Success",
        description: "PDF downloaded successfully"
      });
    } catch (error) {
      console.error('Error generating PDF:', error);
      toast({
        title: "Error",
        description: "Failed to generate PDF",
        variant: "destructive"
      });
    } finally {
      setIsGeneratingPDF(false);
    }
  };

  const renderEditableField = (label: string, fieldName: string, value: any, type: 'text' | 'textarea' | 'date' = 'text') => {
    const isEditing = editingField === fieldName;
    const displayValue = formatValue(value);

    return (
      <Answer
        wide={isEditing || type === 'textarea'}
        label={
          <span className="flex items-center justify-between gap-2">
            <span>{label}</span>
            {!isEditing && (
              <button
                type="button"
                onClick={() => handleEdit(fieldName, value || '')}
                aria-label={`Edit ${label}`}
                className="inline-flex min-h-[32px] items-center gap-1 rounded-md px-2 text-[13px] font-semibold text-muted-foreground hover:bg-accent hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
              >
                <Edit2 className="h-3.5 w-3.5" aria-hidden />
                Edit
              </button>
            )}
          </span>
        }
      >
        {isEditing ? (
          <div className="mt-1 space-y-2">
            {type === 'textarea' ? (
              <Textarea
                value={editValue}
                onChange={(e) => setEditValue(e.target.value)}
                aria-label={label}
                className="w-full"
              />
            ) : (
              <Input
                type={type}
                value={editValue}
                onChange={(e) => setEditValue(e.target.value)}
                aria-label={label}
                className="w-full"
              />
            )}
            <div className="flex gap-2">
              <Button size="sm" onClick={() => handleSave(fieldName)} disabled={isUpdating}>
                {isUpdating ? <Loader2 className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" aria-hidden /> : <Save className="h-3.5 w-3.5" aria-hidden />}
                Save
              </Button>
              <Button size="sm" variant="outline" onClick={handleCancel}>
                <X className="h-3.5 w-3.5" aria-hidden />
                Cancel
              </Button>
            </div>
          </div>
        ) : (
          type === 'date' ? formatDate(value) : displayValue
        )}
      </Answer>
    );
  };

  const renderFileField = (label: string, fieldKey: string, fileUrl: string) => (
    <DocumentRow
      name={label}
      available={Boolean(fileUrl)}
      onDownload={() => id && downloadSubmissionDocument(sourceCollection, id, fieldKey, `${label}.pdf`)
              .catch(() => toast({ title: 'Download Error', description: 'Failed to download file', variant: 'destructive' }))}
    />
  );

  if (loading) {
    return <SubmissionSkeleton />;
  }

  if (loadError) {
    return <SubmissionError onRetry={fetchFormData} />;
  }

  if (!formData) {
    return <SubmissionNotFound action={<BackToListLink to="/admin/cdd/partners" label="Back to Partners CDD" />} />;
  }

  const directors = extractDirectorsData(formData);
  const formType = isNaicomForm(formData) ? 'NAICOM Partners CDD' : 'Partners CDD';

  return (
    <div className="space-y-6">
      <SubmissionHeader
        onBack={() => navigate('/admin')}
        backLabel="Back to dashboard"
        title={formType}
        ticketId={formData.ticketId}
        submittedAt={formatSubmittedDate(formData.timestamp || formData.submittedAt || formData.createdAt)}
        status={formData.status}
        meta={<span className="text-[13px] text-subtle">Company: {formatValue(formData.companyName)}</span>}
        actions={
          <>
            <HeaderButton
              tone="primary"
              onClick={handleDownloadPDF}
              disabled={isGeneratingPDF}
              icon={isGeneratingPDF ? <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden /> : <Download className="h-4 w-4" aria-hidden />}
            >
              {isGeneratingPDF ? 'Generating…' : 'Download PDF'}
            </HeaderButton>
            <SubmissionStatusControls
              collection={sourceCollection}
              id={formData.id}
              status={formData.status}
              hasEmail={recordHasEmail(formData)}
              onChange={(next, saved) => setFormData((prev) => (prev ? { ...prev, status: next, ...(saved ? { decision: saved.decision, decisionHistory: saved.decisionHistory } : {}) } as typeof prev : prev))}
            />
          </>
        }
      />

      <DecisionHistory record={formData as unknown as Record<string, unknown>} />

      {/* PDF Content Wrapper */}
      <div id="partners-cdd-pdf-content" className="space-y-6 bg-white">
        {/* Company Information */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <FileText className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
              Company Information
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <AnswerList>
              <Answer label="Company Name" value={formatValue(formData.companyName)} />
              <Answer label="Incorporation Number" value={formatValue(formData.incorporationNumber)} />
              <Answer label="Incorporation State" value={formatValue(formData.incorporationState)} />
              <Answer label="Date of Incorporation" value={formatDate(formData.dateOfIncorporationRegistration)} />
              <Answer label="Company Type" value={formatValue(formData.companyLegalForm)} />
              <Answer label="Email Address" value={formatValue(formData.emailAddress)} />
              <Answer label="Website" value={formatValue(formData.website)} />
              <Answer label="Tax ID Number" value={formatValue(formData.taxIdentificationNumber)} />
              <Answer label="Telephone Number" value={formatValue(formData.telephoneNumber)} />
              <Answer label="Registered Address" value={formatValue(formData.registeredCompanyAddress)} />
              <Answer label="Nature of Business" value={formatValue(formData.natureOfBusiness)} />
              
              {/* NAICOM-specific fields */}
              {isNaicomForm(formData) && (
                <>
                  <Answer label="NAICOM License Number" value={formatValue(formData.naicomLicenseNumber)} />
                  <Answer label="License Issue Date" value={formatDate(formData.licenseIssueDate)} />
                  <Answer label="License Expiry Date" value={formatDate(formData.licenseExpiryDate)} />
                  <Answer label="ARIAN Membership Number" value={formatValue(formData.arianMembershipNumber)} />
                  <Answer label="Insurance License Type" value={formatValue(formData.insuranceLicenseType)} />
                </>
              )}
            </AnswerList>
          </CardContent>
        </Card>

        {/* Directors Information */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <User className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
              Directors/Partners Information
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-6">
            {directors.map((director: any, index: number) => (
              <div key={index} className="border rounded p-4">
                <h4 className="font-semibold mb-3">Director/Partner {index + 1}</h4>
                <AnswerList>
                  <Answer label="First Name" value={formatValue(director.firstName)} />
                  <Answer label="Middle Name" value={formatValue(director.middleName)} />
                  <Answer label="Last Name" value={formatValue(director.lastName)} />
                  <Answer label="Email" value={formatValue(director.email)} />
                  <Answer label="Phone Number" value={formatValue(director.phoneNumber)} />
                  <Answer label="Date of Birth" value={formatDate(director.dateOfBirth)} />
                  <Answer label="Place of Birth" value={formatValue(director.placeOfBirth)} />
                  <Answer label="Nationality" value={formatValue(director.nationality)} />
                  <Answer label="Occupation" value={formatValue(director.occupation)} />
                  <Answer label="Residential Address" value={formatValue(director.residentialAddress)} />
                  <Answer label="BVN Number" value={formatValue(director.BVNNumber)} />
                  <Answer label="NIN Number" value={formatValue(director.NINNumber)} />
                  <Answer label="Tax ID Number" value={formatValue(director.taxIDNumber)} />
                  <Answer label="ID Type" value={formatValue(director.idType)} />
                  <Answer label="ID Number" value={formatValue(director.idNumber)} />
                  <Answer label="Issuing Body" value={formatValue(director.issuingBody)} />
                  <Answer label="Issued Date" value={formatDate(director.issuedDate)} />
                  <Answer label="Expiry Date" value={formatDate(director.expiryDate)} />
                  <Answer label="Source of Income" value={formatValue(director.sourceOfIncome)} />
                </AnswerList>
              </div>
            ))}
          </CardContent>
        </Card>

        {/* Account Details & Files */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <CreditCard className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
              Account Details & Files
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <AnswerList>
              <Answer label="Local Bank Name" value={formatValue(formData.localBankName)} />
              <Answer label="Local Account Number" value={formatValue(formData.localAccountNumber)} />
              <Answer label="Local Bank Branch" value={formatValue(formData.localBankBranch)} />
              <Answer label="Local Account Opening Date" value={formatDate(formData.localAccountOpeningDate)} />
              <Answer label="Foreign Bank Name" value={formatValue(formData.foreignBankName)} />
              <Answer label="Foreign Account Number" value={formatValue(formData.foreignAccountNumber)} />
              <Answer label="Foreign Bank Branch" value={formatValue(formData.foreignBankBranch)} />
              <Answer label="Foreign Account Opening Date" value={formatDate(formData.foreignAccountOpeningDate)} />
            </AnswerList>
            
            <div className="mt-4">
              <h4 className="mb-3 text-[15px] font-semibold text-foreground">Document uploads</h4>
              <DocumentList>
                <DocumentRow name="CAC Form" available={Boolean(formData.cacForm)} onDownload={() => openDocument(['cacForm'], "CAC Form")} />
                <DocumentRow name="Incorporation Certificate" available={Boolean(formData.incorporationCertificate)} onDownload={() => openDocument(['incorporationCertificate'], "Incorporation Certificate")} />
                <DocumentRow name="Memorandum of Association" available={Boolean(formData.memorandumOfAssociation)} onDownload={() => openDocument(['memorandumOfAssociation'], "Memorandum of Association")} />
                <DocumentRow name="Article of Association" available={Boolean(formData.articleOfAssociation)} onDownload={() => openDocument(['articleOfAssociation'], "Article of Association")} />
                {/* NAICOM-specific documents */}
                {isNaicomForm(formData) && (
                  <DocumentRow name="NAICOM License Certificate" available={Boolean(formData.naicomLicenseCertificate)} onDownload={() => openDocument(['naicomLicenseCertificate'], "NAICOM License Certificate")} />
                )}
              </DocumentList>
            </div>
          </CardContent>
        </Card>

        {/* System Information */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <FileCheck className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
              System Information
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <AnswerList>
              <Answer label="Status" value={formData.status ? <SubmissionStatus status={formData.status} /> : null} />
              <Answer label="Submitted At" value={formatDate(formData.timestamp || formData.createdAt)} />
              <Answer label="Digital Signature" value={formatValue(formData.signature)} />
              <Answer label="Data Privacy Agreement" value={formData.agreeToDataPrivacy ? 'Agreed' : 'Not Agreed'} />
            </AnswerList>
          </CardContent>
        </Card>
      </div>
      {id && <InfoRequestsSection collection={sourceCollection} id={id} record={formData as InfoRequestsSectionProps['record']} onChanged={fetchFormData} />}
    </div>
  );
};

export default PartnersCDDViewer;
