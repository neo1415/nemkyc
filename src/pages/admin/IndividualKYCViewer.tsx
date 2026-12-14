import React from 'react';
import { LETTERHEAD } from '../../components/pdf/DynamicPDFGenerator';
import { formatDisplayDate } from '../../utils/dateFormatter';
import { Answer, AnswerList, DocumentList, DocumentRow, SubmissionStatus, HeaderButton, SubmissionHeader, formatSubmittedDate } from '@/components/common/SubmissionView';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Separator } from '@/components/ui/separator';
import { Badge } from '@/components/ui/badge';
import { Download, FileText, User, CreditCard, FileCheck } from 'lucide-react';
import jsPDF from 'jspdf';
import html2canvas from 'html2canvas';
import { downloadSubmissionDocument } from '@/services/secureDocumentService';
import { BRAND, brandRgb } from '@/theme/brand';

interface IndividualKYCViewerProps {
  /** Processing / Approved / Rejected buttons from the page that opened this viewer. */
  statusControls?: React.ReactNode;
  data: any;
  onClose: () => void;
}

const IndividualKYCViewer: React.FC<IndividualKYCViewerProps> = ({ data, onClose, statusControls }) => {
  const openDocument = (field: string, fileName: string) =>
    downloadSubmissionDocument('Individual-kyc-form', data.id, field, fileName)
      .catch((error: Error) => window.alert(error.message));

  // Helper function to format values
  const formatValue = (value: any, isFile: boolean = false) => {
    if (!value || value === '' || value === null || value === undefined) {
      return isFile ? 'Document not uploaded' : 'N/A';
    }
    
    // For file fields, check if it's a valid URL
    if (isFile && typeof value === 'string') {
      if (value.startsWith('http') || value.startsWith('https')) {
        return 'Document uploaded';
      } else {
        return 'Document not uploaded';
      }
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

  const downloadPDF = async () => {
    const element = document.getElementById('individual-kyc-pdf-content');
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
      pdf.text('Individual KYC Form', 20, 65);
      if (data.ticketId) pdf.text(`Ticket ${data.ticketId}`, 190, 65, { align: 'right' });
      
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
      
      pdf.save(`Individual_KYC_${data.firstName || 'form'}_${data.lastName || ''}.pdf`);
    } catch (error) {
      console.error('Error generating PDF:', error);
    }
  };

  return (
    <div className="space-y-6">
      <SubmissionHeader
        title="Individual KYC"
        ticketId={data.ticketId}
        submittedAt={formatSubmittedDate(data.submittedAt || data.createdAt || data.timestamp)}
        status={data.status}
        meta={<span className="text-[13px] text-subtle">Record {data.id || 'not saved'}</span>}
        actions={
          <>
            <HeaderButton tone="primary" onClick={downloadPDF} icon={<Download className="h-4 w-4" aria-hidden />}>
              Download PDF
            </HeaderButton>
            <HeaderButton onClick={onClose}>Close</HeaderButton>
            {statusControls}
          </>
        }
      />

      <div id="individual-kyc-pdf-content" className="space-y-6 bg-white">
        {/* Personal Information */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <User className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
              Personal Information
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <AnswerList>
              <Answer label="Title" value={formatValue(data.title)} />
              <Answer label="First Name" value={formatValue(data.firstName)} />
              <Answer label="Middle Name" value={formatValue(data.middleName)} />
              <Answer label="Last Name" value={formatValue(data.lastName)} />
              <Answer label="Date of Birth" value={formatValue(data.dateOfBirth)} />
              <Answer label="Gender" value={formatValue(data.gender)} />
              <Answer label="Mother's Maiden Name" value={formatValue(data.mothersMaidenName)} />
              <Answer label="Nationality" value={formatValue(data.nationality)} />
              <Answer label="Country" value={formatValue(data.country)} />
              <Answer label="State" value={formatValue(data.state)} />
              <Answer label="City" value={formatValue(data.city)} />
              <Answer label="Email Address" value={formatValue(data.emailAddress)} />
              <Answer label="GSM Number" value={formatValue(data.GSMno)} />
              <Answer label="Residential Address" value={formatValue(data.residentialAddress)} />
              <Answer label="Contact Address" value={formatValue(data.contactAddress)} />
              <Answer label="Occupation" value={formatValue(data.occupation)} />
              <Answer label="Office Location" value={formatValue(data.officeLocation)} />
              <Answer label="Employer Name" value={formatValue(data.employersName)} />
              <Answer label="Employer Address" value={formatValue(data.employersAddress)} />
              <Answer label="Employer Telephone" value={formatValue(data.employersTelephoneNumber)} />
              <Answer label="Tax ID Number" value={formatValue(data.taxIDNo)} />
              <Answer label="Source of Income" value={formatValue(data.sourceOfIncome)} />
              {data.sourceOfIncomeOther && <Answer label="Source of Income (other)" value={formatValue(data.sourceOfIncomeOther)} />}
              <Answer label="Annual Income Range" value={formatValue(data.annualIncomeRange)} />
              <Answer label="Premium Payment Source" value={formatValue(data.premiumPaymentSource)} />
              {data.premiumPaymentSourceOther && <Answer label="Premium Payment Source (other)" value={formatValue(data.premiumPaymentSourceOther)} />}
              <Answer label="BVN" value={formatValue(data.BVN)} />
              <Answer label="NIN" value={formatValue(data.NIN)} />
              <Answer label="Identification Type" value={formatValue(data.identificationType)} />
              <Answer label="ID Number" value={formatValue(data.idNumber)} />
              <Answer label="Issuing Country" value={formatValue(data.issuingCountry)} />
              <Answer label="Issued Date" value={formatValue(data.issuedDate)} />
              <Answer label="Expiry Date" value={formatValue(data.expiryDate)} />
            </AnswerList>
          </CardContent>
        </Card>

        {/* Account Details */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <CreditCard className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
              Account Details
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-4">
              <div>
                <h4 className="mb-3 text-[15px] font-semibold text-foreground">Local Account Details</h4>
                <AnswerList>
                  <Answer label="Bank Name" value={formatValue(data.bankName)} />
                  <Answer label="Account Number" value={formatValue(data.accountNumber)} />
                  <Answer label="Bank Branch" value={formatValue(data.bankBranch)} />
                  <Answer label="Account Opening Date" value={formatValue(data.accountOpeningDate)} />
                </AnswerList>
              </div>
              
              <div>
                <h4 className="mb-3 text-[15px] font-semibold text-foreground">Foreign Account Details</h4>
                <AnswerList>
                  <Answer label="Bank Name" value={formatValue(data.bankName2)} />
                  <Answer label="Account Number" value={formatValue(data.accountNumber2)} />
                  <Answer label="Bank Branch" value={formatValue(data.bankBranch2)} />
                  <Answer label="Account Opening Date" value={formatValue(data.accountOpeningDate2)} />
                </AnswerList>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Document Uploads */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <FileText className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
              Document Uploads
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <DocumentList>
              {/* Stored values are private gs:// references; open them through the authenticated
                    download route rather than as links. */}
              <DocumentRow name="NIN Document" available={Boolean(data.identityDocument && data.id)} onDownload={() => openDocument('identityDocument', 'NIN-document')} />
              <DocumentRow name="Additional Identification Document" available={Boolean(data.identification && data.id)} onDownload={() => openDocument('identification', 'identification-document')} />
            </DocumentList>
          </CardContent>
        </Card>

        {/* System Information */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <FileText className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
              System Information
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <AnswerList>
              <Answer label="Status" value={data.status ? <SubmissionStatus status={data.status} /> : null} />
              <Answer label="Submitted At" value={formatValue(data.timestamp || data.createdAt)} />
              <Answer label="Signature" value={formatValue(data.signature ?? data.signature1)} />
            </AnswerList>
          </CardContent>
        </Card>
      </div>
    </div>
  );
};

export default IndividualKYCViewer;