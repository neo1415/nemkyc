import SubmissionStatusControls, { recordHasEmail } from '@/components/admin/SubmissionStatusControls';
import { LETTERHEAD } from '../../components/pdf/DynamicPDFGenerator';
import DecisionHistory from '@/components/admin/DecisionHistory';
import InfoRequestsSection, { type InfoRequestsSectionProps } from '@/components/admin/infoRequests/InfoRequestsSection';
import React, { useState, useEffect } from 'react';
import { formatDisplayDate } from '../../utils/dateFormatter';
import { useSubmissionDocument } from '@/hooks/useSubmissionDocument';
import { Answer, AnswerList, DocumentList, DocumentRow, SubmissionStatus, HeaderButton, SubmissionHeader, formatSubmittedDate, SubmissionSkeleton, SubmissionError, SubmissionNotFound, BackToListLink } from '@/components/common/SubmissionView';
import { useParams, useNavigate } from 'react-router-dom';
import { doc, getDoc } from 'firebase/firestore';
import { db } from '@/firebase/config';
import { useAuth } from '@/contexts/AuthContext';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Separator } from '@/components/ui/separator';
import { Download, FileText, Building, Users, CreditCard, FileCheck } from 'lucide-react';
import { toast } from '@/hooks/use-toast';
import jsPDF from 'jspdf';
import html2canvas from 'html2canvas';
import { BRAND, brandRgb } from '@/theme/brand';

interface FormData {
  id: string;
  [key: string]: any;
}

interface Director {
  title?: string;
  gender?: string;
  firstName?: string;
  middleName?: string;
  lastName?: string;
  dob?: any;
  placeOfBirth?: string;
  nationality?: string;
  country?: string;
  occupation?: string;
  email?: string;
  phoneNumber?: string;
  BVNNumber?: string;
  NINNumber?: string;
  employersName?: string;
  employersPhoneNumber?: string;
  employerPhone?: string;
  residentialAddress?: string;
  taxIDNumber?: string;
  taxIdNumber?: string;
  idType?: string;
  idNumber?: string;
  identificationNumber?: string;
  issuingBody?: string;
  issuedDate?: any;
  expiryDate?: any;
  sourceOfIncome?: string;
  incomeSource?: string;
  sourceOfIncomeOther?: string;
  incomeSourceOther?: string;
}

const CorporateCDDViewer: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user, isAdmin } = useAuth();
  const [formData, setFormData] = useState<FormData | null>(null);
  const openDocument = useSubmissionDocument('corporate-kyc', id, formData as Record<string, unknown> | null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    if (!user || !isAdmin()) {
      navigate('/unauthorized');
      return;
    }
    
    fetchFormData();
  }, [user, isAdmin, navigate, id]);

  const fetchFormData = async () => {
    if (!id) return;
    
    try {
      setLoading(true);
      setLoadError(false);
      const docRef = doc(db, 'corporate-kyc', id);
      const docSnap = await getDoc(docRef);
      
      if (docSnap.exists()) {
        setFormData({ id: docSnap.id, ...docSnap.data() });
      } else {
        setFormData(null);
      }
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

  // Helper function to format values
  const formatValue = (value: any, isFile: boolean = false) => {
    if (!value || value === '') {
      return isFile ? 'Document not uploaded' : 'N/A';
    }
    
    // Handle Firebase Timestamp objects
    if (value && typeof value === 'object' && typeof value.seconds === 'number') { // 0 ns is a valid Timestamp (audit F12)
      return formatDisplayDate(value);
    }
    
    // Handle regular Date objects
    if (value instanceof Date) {
      return formatDisplayDate(value);
    }
    
    // Handle date strings
    if (typeof value === 'string' && value.match(/^(\d{4}-\d{2}-\d{2}|[A-Z][a-z]{2} [A-Z][a-z]{2} \d{2} \d{4} )/)) {
      const date = new Date(value);
      if (!isNaN(date.getTime())) {
        return formatDisplayDate(date);
      }
    }
    
    return value;
  };

  // Helper function to extract directors data
  const extractDirectorsData = () => {
    if (!formData) return [];
    
    const directors: Director[] = [];
    
    // Check if directors is an array (new format)
    if (formData.directors && Array.isArray(formData.directors)) {
      directors.push(...formData.directors);
    }
    
    // Check for old flat format (firstName, lastName, firstName2, lastName2, etc.)
    if (directors.length === 0) {
      // Director 1 (no number suffix)
      if (formData.firstName || formData.lastName) {
        const director: Director = {
          firstName: formData.firstName || '',
          middleName: formData.middleName || '',
          lastName: formData.lastName || '',
          dob: formData.dob || '',
          placeOfBirth: formData.placeOfBirth || '',
          nationality: formData.nationality || '',
          country: formData.country || '',
          occupation: formData.occupation || '',
          email: formData.email || '',
          phoneNumber: formData.phoneNumber || '',
          BVNNumber: formData.BVNNumber || '',
          employersName: formData.employersName || '',
          employersPhoneNumber: formData.employersPhoneNumber || '',
          residentialAddress: formData.residentialAddress || '',
          taxIDNumber: formData.taxIDNumber || '',
          idType: formData.idType || '',
          idNumber: formData.idNumber || '',
          issuingBody: formData.issuingBody || '',
          issuedDate: formData.issuedDate || '',
          expiryDate: formData.expiryDate || '',
          sourceOfIncome: formData.sourceOfIncome || ''
        };
        directors.push(director);
      }
      
      // Director 2 (with "2" suffix)
      if (formData.firstName2 || formData.lastName2) {
        const director: Director = {
          firstName: formData.firstName2 || '',
          middleName: formData.middleName2 || '',
          lastName: formData.lastName2 || '',
          dob: formData.dob2 || '',
          placeOfBirth: formData.placeOfBirth2 || '',
          nationality: formData.nationality2 || '',
          country: formData.country2 || '',
          occupation: formData.occupation2 || '',
          email: formData.email2 || '',
          phoneNumber: formData.phoneNumber2 || '',
          BVNNumber: formData.BVNNumber2 || '',
          employersName: formData.employersName2 || '',
          employersPhoneNumber: formData.employersPhoneNumber2 || '',
          residentialAddress: formData.residentialAddress2 || '',
          taxIDNumber: formData.taxIDNumber2 || '',
          idType: formData.idType2 || '',
          idNumber: formData.idNumber2 || '',
          issuingBody: formData.issuingBody2 || '',
          issuedDate: formData.issuedDate2 || '',
          expiryDate: formData.expiryDate2 || '',
          sourceOfIncome: formData.sourceOfIncome2 || ''
        };
        directors.push(director);
      }
    }
    
    return directors;
  };

  // Helper function to check if it's NAICOM form
  const isNaicomForm = (data: any) => {
    return !!(data.cacForm || data.naicomLicense || data.naicomLicenseCertificate);
  };

  const downloadPDF = async () => {
    const element = document.getElementById('corporate-cdd-pdf-content');
    if (!element) return;

    try {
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
      const title = isNaicomForm(formData) ? 'NAICOM Corporate CDD Form' : 'Corporate CDD Form';
      pdf.text(title, 20, 65);
      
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
      
      const companyName = formData?.companyName || 'Corporate';
      const formType = isNaicomForm(formData) ? 'NAICOM_CDD' : 'CDD';
      pdf.save(`${companyName}_${formType}_Form.pdf`);
    } catch (error) {
      console.error('Error generating PDF:', error);
    }
  };

  if (loading) {
    return <SubmissionSkeleton />;
  }

  if (loadError) {
    return <SubmissionError onRetry={fetchFormData} />;
  }

  if (!formData) {
    return <SubmissionNotFound action={<BackToListLink to="/admin/cdd/corporate" label="Back to Corporate CDD" />} />;
  }

  const directors = extractDirectorsData();
  const isNaicom = isNaicomForm(formData);

  return (
    <div className="space-y-6">
      <SubmissionHeader
        title={isNaicom ? 'NAICOM Corporate CDD' : 'Corporate CDD'}
        ticketId={formData.ticketId}
        submittedAt={formatSubmittedDate(formData.submittedAt || formData.createdAt || formData.timestamp)}
        status={formData.status}
        meta={<span className="text-[13px] text-subtle">Record {formData.id || 'not saved'}</span>}
        actions={
          <>
            <HeaderButton tone="primary" onClick={downloadPDF} icon={<Download className="h-4 w-4" aria-hidden />}>
              Download PDF
            </HeaderButton>
            <SubmissionStatusControls
              collection={'corporate-kyc'}
              id={formData.id}
              status={formData.status}
              hasEmail={recordHasEmail(formData)}
              onChange={(next, saved) => setFormData((prev) => (prev ? { ...prev, status: next, ...(saved ? { decision: saved.decision, decisionHistory: saved.decisionHistory } : {}) } as typeof prev : prev))}
            />
            <HeaderButton onClick={() => navigate('/admin')}>Close</HeaderButton>
          </>
        }
      />

      <DecisionHistory record={formData as unknown as Record<string, unknown>} />

      <div id="corporate-cdd-pdf-content" className="space-y-6 bg-white">
        {/* Company Information */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <Building className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
              Company Information
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <AnswerList>
              <Answer label="Company Name" value={formatValue(formData.companyName)} />
              <Answer label="Incorporation Number" value={formatValue(formData.incorporationNumber)} />
              <Answer label="Incorporation State" value={formatValue(formData.incorporationState)} />
              <Answer label="Date of Incorporation" value={formatValue(formData.dateOfIncorporationRegistration)} />
              <Answer label="CAC Number" value={formatValue(formData.cacNumber)} />
              <Answer label="Company Type" value={formatValue(formData.companyLegalForm)} />
              <Answer label="Email Address" value={formatValue(formData.emailAddress)} />
              <Answer label="Website" value={formatValue(formData.website)} />
              <Answer label="Tax ID Number" value={formatValue(formData.taxIdentificationNumber)} />
              <Answer label="Telephone Number" value={formatValue(formData.telephoneNumber)} />
              <Answer label="Registered Address" value={formatValue(formData.registeredCompanyAddress)} />
              <Answer label="Nature of Business" value={formatValue(formData.natureOfBusiness)} />
            </AnswerList>
          </CardContent>
        </Card>

        {/* Directors Information */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <Users className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
              Directors Information
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {directors.length > 0 ? (
              directors.map((director: Director, index: number) => (
                <div key={index} className="border rounded-lg p-4 space-y-3">
                  <h4 className="font-semibold text-base text-primary mb-3">
                    Director {index + 1}
                  </h4>
                  <AnswerList>
                    <Answer label="First Name" value={formatValue(director.firstName)} />
                    <Answer label="Middle Name" value={formatValue(director.middleName)} />
                    <Answer label="Last Name" value={formatValue(director.lastName)} />
                    <Answer label="Date of Birth" value={formatValue(director.dob)} />
                    <Answer label="Place of Birth" value={formatValue(director.placeOfBirth)} />
                    <Answer label="Nationality" value={formatValue(director.nationality || director.country)} />
                    <Answer label="Email" value={formatValue(director.email)} />
                    <Answer label="Phone Number" value={formatValue(director.phoneNumber)} />
                    <Answer label="Occupation" value={formatValue(director.occupation)} />
                    <Answer label="BVN Number" value={formatValue(director.BVNNumber)} />
                    <Answer label="NIN Number" value={formatValue(director.NINNumber)} />
                    <Answer label="Tax ID Number" value={formatValue(director.taxIDNumber || director.taxIdNumber)} />
                    <Answer label="ID Type" value={formatValue(director.idType)} />
                    <Answer label="Identification Number" value={formatValue(director.identificationNumber || director.idNumber)} />
                    <Answer label="Issuing Body" value={formatValue(director.issuingBody)} />
                    <Answer label="Issued Date" value={formatValue(director.issuedDate)} />
                    <Answer label="Expiry Date" value={formatValue(director.expiryDate)} />
                    <Answer label="Residential Address" value={formatValue(director.residentialAddress)} />
                    <Answer label="Employer Name" value={formatValue(director.employersName)} />
                    <Answer label="Employer Phone" value={formatValue(director.employersPhoneNumber || director.employerPhone)} />
                    <Answer label="Source of Income" value={formatValue(director.sourceOfIncome || director.incomeSource)} />
                  </AnswerList>
                </div>
              ))
            ) : (
              <div className="text-center py-8 text-muted-foreground">
                No directors information available
              </div>
            )}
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
            <div className="space-y-6">
              {/* Local Account Details */}
              <div>
                <h4 className="mb-3 text-[15px] font-semibold text-foreground">Local Account Details</h4>
                <AnswerList>
                  <Answer label="Bank Name" value={formatValue(formData.bankName || formData.localBankName)} />
                  <Answer label="Account Number" value={formatValue(formData.accountNumber || formData.localAccountNumber)} />
                  <Answer label="Bank Branch" value={formatValue(formData.bankBranch || formData.localBankBranch)} />
                  <Answer label="Account Opening Date" value={formatValue(formData.accountOpeningDate || formData.localAccountOpeningDate)} />
                </AnswerList>
              </div>

              <Separator />

              {/* Foreign Account Details */}
              <div>
                <h4 className="mb-3 text-[15px] font-semibold text-foreground">Foreign Account Details</h4>
                <AnswerList>
                  <Answer label="Bank Name" value={formatValue(formData.bankName2 || formData.foreignBankName)} />
                  <Answer label="Account Number" value={formatValue(formData.accountNumber2 || formData.foreignAccountNumber)} />
                  <Answer label="Bank Branch" value={formatValue(formData.bankBranch2 || formData.foreignBankBranch)} />
                  <Answer label="Account Opening Date" value={formatValue(formData.accountOpeningDate2 || formData.foreignAccountOpeningDate)} />
                </AnswerList>
              </div>
            </div>
            
            <div className="mt-6">
              <h4 className="mb-3 text-[15px] font-semibold text-foreground">Document uploads</h4>
              <DocumentList>
                <DocumentRow name="CAC Certificate" available={Boolean(formData.cac || formData.identificationDocument)} onDownload={() => openDocument(['cac', 'identificationDocument'], "CAC Certificate")} />
                
                <DocumentRow name="Identification Document" available={Boolean(formData.identification)} onDownload={() => openDocument(['identification'], "Identification Document")} />

                <DocumentRow name="NAICOM License Certificate" available={Boolean(formData.cacForm || formData.naicomLicense || formData.naicomLicenseCertificate)} onDownload={() => openDocument(['cacForm', 'naicomLicense', 'naicomLicenseCertificate'], "NAICOM License Certificate")} />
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
              <Answer label="Submitted At" value={formatValue(formData.timestamp || formData.createdAt)} />
              <Answer label="Form Type" value={isNaicom ? 'NAICOM Corporate CDD' : 'Corporate CDD'} />
              <Answer label="User Email" value={formatValue(formData.userEmail)} />
            </AnswerList>
          </CardContent>
        </Card>
      </div>
      {id && <InfoRequestsSection collection={'corporate-kyc'} id={id} record={formData as InfoRequestsSectionProps['record']} onChanged={fetchFormData} />}
    </div>
  );
};

export default CorporateCDDViewer;