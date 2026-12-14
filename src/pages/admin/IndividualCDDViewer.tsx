import React from 'react';
import { LETTERHEAD } from '../../components/pdf/DynamicPDFGenerator';
import { formatDisplayDate } from '../../utils/dateFormatter';
import { useSubmissionDocument } from '@/hooks/useSubmissionDocument';
import { Answer, AnswerList, DocumentList, DocumentRow, SubmissionStatus, HeaderButton, SubmissionHeader, formatSubmittedDate } from '@/components/common/SubmissionView';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Separator } from '@/components/ui/separator';
import { Badge } from '@/components/ui/badge';
import { Download, FileText, User, CreditCard, FileCheck } from 'lucide-react';
import jsPDF from 'jspdf';
import html2canvas from 'html2canvas';
import { BRAND, brandRgb } from '@/theme/brand';

interface IndividualCDDViewerProps {
  /** Processing / Approved / Rejected buttons from the page that opened this viewer. */
  statusControls?: React.ReactNode;
  data: any;
  /** Where the submission is stored, so its documents can be downloaded securely. */
  collection?: string;
  submissionId?: string;
  onClose: () => void;
}

const IndividualCDDViewer: React.FC<IndividualCDDViewerProps> = ({ data, onClose, collection, submissionId, statusControls }) => {
  const openDocument = useSubmissionDocument(collection, submissionId ?? data?.id, data);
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

  const downloadPDF = async () => {
    const element = document.getElementById('individual-cdd-pdf-content');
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
      pdf.text('Individual CDD Form', 20, 65);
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
      
      pdf.save(`Individual_CDD_${data.firstName || 'form'}_${data.lastName || ''}.pdf`);
    } catch (error) {
      console.error('Error generating PDF:', error);
    }
  };

  return (
    <div className="space-y-6">
      <SubmissionHeader
        title="Individual CDD"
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

      <div id="individual-cdd-pdf-content" className="space-y-6 bg-white">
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
              <Answer label="Last Name" value={formatValue(data.lastName)} />
              <Answer label="Contact Address" value={formatValue(data.contactAddress)} />
              <Answer label="Gender" value={formatValue(data.gender)} />
              <Answer label="Residence Country" value={formatValue(data.country)} />
              <Answer label="Date of Birth" value={formatValue(data.dateOfBirth)} />
              <Answer label="Place of Birth" value={formatValue(data.placeOfBirth)} />
              <Answer label="Email Address" value={formatValue(data.emailAddress)} />
              <Answer label="Mobile Number" value={formatValue(data.GSMno)} />
              <Answer label="Residential Address" value={formatValue(data.residentialAddress)} />
              <Answer label="Nationality" value={formatValue(data.nationality)} />
              <Answer label="Occupation" value={formatValue(data.occupation)} />
              <Answer label="Position" value={formatValue(data.position)} />
            </AnswerList>
          </CardContent>
        </Card>

        {/* Additional Information */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <FileText className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
              Additional Information
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <AnswerList>
              <Answer label="Business Type" value={formatValue(data.businessType)} />
              <Answer label="Business Type Other" value={formatValue(data.businessTypeOther)} />
              <Answer label="Employer's Email" value={formatValue(data.employersEmail)} />
              <Answer label="Employer's Name" value={formatValue(data.employersName)} />
              <Answer label="Employer's Telephone Number" value={formatValue(data.employersTelephoneNumber)} />
              <Answer label="Tax Identification Number" value={formatValue(data.taxidentificationNumber)} />
              <Answer label="Employer's Address" value={formatValue(data.employersAddress)} />
              <Answer label="BVN Number" value={formatValue(data.BVNNumber)} />
              <Answer label="NIN Number" value={formatValue(data.NINNumber)} />
              <Answer label="Identification Type" value={formatValue(data.identificationType)} />
              <Answer label="Identification Number" value={formatValue(data.identificationNumber)} />
              <Answer label="Issuing Country" value={formatValue(data.issuingCountry)} />
              <Answer label="Issued Date" value={formatValue(data.issuedDate)} />
              <Answer label="Expiry Date" value={formatValue(data.expiryDate)} />
            </AnswerList>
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
              <Answer label="Annual Income Range" value={formatValue(data.annualIncomeRange)} />
              <Answer label="Premium Payment Source" value={formatValue(data.premiumPaymentSource)} />
              <Answer label="Premium Payment Source Other" value={formatValue(data.premiumPaymentSourceOther)} />
            </AnswerList>
            
            <div className="mt-4">
              <h4 className="mb-3 text-[15px] font-semibold text-foreground">Document uploads</h4>
              <DocumentList>
                <DocumentRow name="Valid Means of Identification" available={Boolean(data.identification)} onDownload={() => openDocument(['identification'], "Valid Means of Identification")} />
              </DocumentList>
            </div>
          </CardContent>
        </Card>

        {/* Declaration & System Information */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <FileCheck className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
              Declaration & System Information
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <AnswerList>
              <Answer label="Status" value={data.status ? <SubmissionStatus status={data.status} /> : null} />
              <Answer label="Submitted At" value={formatValue(data.timestamp || data.createdAt)} />
              <Answer label="Digital Signature" value={formatValue(data.signature)} />
              <Answer label="Data Privacy Agreement" value={data.agreeToDataPrivacy ? 'Agreed' : 'Not Agreed'} />
            </AnswerList>
          </CardContent>
        </Card>
      </div>
    </div>
  );
};

export default IndividualCDDViewer;