import React, { useState } from 'react';
import { LETTERHEAD } from '../../components/pdf/DynamicPDFGenerator';
import { useSubmissionDocument } from '@/hooks/useSubmissionDocument';
import { Answer, AnswerList, DocumentList, DocumentRow, SubmissionStatus, HeaderButton, SubmissionHeader, formatSubmittedDate } from '@/components/common/SubmissionView';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Separator } from '@/components/ui/separator';
import { Calendar, Download, FileText, User, Building, CreditCard } from 'lucide-react';
import jsPDF from 'jspdf';
import html2canvas from 'html2canvas';
import { formatDisplayDate } from '../../utils/dateFormatter';
import { BRAND, brandRgb } from '@/theme/brand';

interface BrokersCDDViewerProps {
  /** Processing / Approved / Rejected buttons from the page that opened this viewer. */
  statusControls?: React.ReactNode;
  data: any;
  /** Where the submission is stored, so its documents can be downloaded securely. */
  collection?: string;
  submissionId?: string;
}

const BrokersCDDViewer: React.FC<BrokersCDDViewerProps> = ({ data, collection, submissionId, statusControls }) => {
  const openDocument = useSubmissionDocument(collection, submissionId ?? data?.id, data);
  const [isGeneratingPDF, setIsGeneratingPDF] = useState(false);

  // Helper functions for data extraction and formatting
  const extractDirectorsData = (data: any) => {
    if (data.directors && Array.isArray(data.directors)) {
      return data.directors; // New format
    }
    
    // Extract legacy format
    const directors = [];
    if (data.firstName) {
      directors.push({
        title: data.title || '',
        gender: data.gender || '',
        firstName: data.firstName || '',
        middleName: data.middleName || '',
        lastName: data.lastName || '',
        dob: data.dob || '',
        placeOfBirth: data.placeOfBirth || '',
        nationality: data.nationality || '',
        residenceCountry: data.residenceCountry || '',
        occupation: data.occupation || '',
        email: data.email || '',
        phoneNumber: data.phoneNumber || '',
        BVNNumber: data.BVNNumber || '',
        NINNumber: data.NINNumber || '',
        employersName: data.employersName || '',
        address: data.address || '',
        taxIDNumber: data.taxIDNumber || '',
        intPassNo: data.intPassNo || '',
        passIssuedCountry: data.passIssuedCountry || '',
        idType: data.idType || '',
        idNumber: data.idNumber || '',
        issuedBy: data.issuedBy || '',
        issuedDate: data.issuedDate || '',
        expiryDate: data.expiryDate || '',
        sourceOfIncome: data.sourceOfIncome || '',
        sourceOfIncomeOther: data.sourceOfIncomeOther || ''
      });
    }
    
    return directors;
  };

  const formatValue = (value: any, isFile: boolean = false) => {
    if (!value || value === '') {
      return isFile ? 'Document not uploaded' : 'N/A';
    }
    return value;
  };

  const formatDate = (date: unknown): string => formatDisplayDate(date, 'N/A');

  const directors = extractDirectorsData(data);

  const generatePDF = async () => {
    const element = document.getElementById('brokers-cdd-pdf-content');
    if (!element) return;

    setIsGeneratingPDF(true);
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
      pdf.text('Brokers CDD Form', 20, 65);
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
      
      pdf.save(`Brokers_CDD_${data.companyName || 'form'}.pdf`);
    } catch (error) {
      console.error('Error generating PDF:', error);
    } finally {
      setIsGeneratingPDF(false);
    }
  };

  return (
    <div className="space-y-6">
      <SubmissionHeader
        title="Brokers CDD"
        ticketId={data.ticketId}
        submittedAt={formatSubmittedDate(data.submittedAt || data.createdAt || data.timestamp)}
        status={data.status}
        meta={<span className="text-[13px] text-subtle">Record {data.id || 'not saved'}</span>}
        actions={
          <>
            <HeaderButton tone="primary" onClick={generatePDF} disabled={isGeneratingPDF} icon={<Download className="h-4 w-4" aria-hidden />}>
              {isGeneratingPDF ? 'Generating…' : 'Download PDF'}
            </HeaderButton>
            {statusControls}
          </>
        }
      />

      <div id="brokers-cdd-pdf-content" className="space-y-6 bg-white">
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
            <Answer label="Company Name" value={formatValue(data.companyName)} />
            <Answer label="Email Address" value={formatValue(data.emailAddress)} />
          </AnswerList>

          <Answer label="Company Address" value={formatValue(data.companyAddress)} />

          <AnswerList>
            <Answer label="City" value={formatValue(data.city)} />
            <Answer label="State" value={formatValue(data.state)} />
            <Answer label="Country" value={formatValue(data.country)} />
            <Answer label="Website" value={formatValue(data.website)} />
            <Answer label="Telephone Number" value={formatValue(data.telephoneNumber)} />
            <Answer label="Incorporation/RC Number" value={formatValue(data.incorporationNumber)} />
            <Answer label="Registration Number" value={formatValue(data.registrationNumber)} />
            <Answer label="Incorporation State" value={formatValue(data.incorporationState)} />
            <Answer label="Company Type" value={formatValue(data.companyLegalForm)} />
            {data.companyLegalForm === 'other' && (
              <Answer label="Company Type (specified)" value={formatValue(data.companyLegalFormOther)} />
            )}
            <Answer label="Date of Incorporation/Registration" value={formatDate(data.dateOfIncorporationRegistration)} />
          </AnswerList>

          <Answer label="Business Type/Occupation" value={formatValue(data.natureOfBusiness)} />

          <Answer label="Tax Number" value={formatValue(data.taxIdentificationNumber)} />
        </CardContent>
      </Card>

      {/* Directors Information */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <User className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
            Directors Information
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-6">
          {directors.length > 0 ? (
            directors.map((director: any, index: number) => (
              <div key={index} className="space-y-4">
                {index > 0 && <Separator className="my-6" />}
                <h4 className="mb-3 text-[15px] font-semibold text-foreground">Director {index + 1}</h4>
                
                <AnswerList>
                  <Answer label="Title" value={formatValue(director.title)} />
                  <Answer label="Gender" value={formatValue(director.gender)} />
                  <Answer label="First Name" value={formatValue(director.firstName)} />
                  <Answer label="Middle Name" value={formatValue(director.middleName)} />
                  <Answer label="Last Name" value={formatValue(director.lastName)} />
                  <Answer label="Date of Birth" value={formatDate(director.dob)} />
                  <Answer label="Place of Birth" value={formatValue(director.placeOfBirth)} />
                  <Answer label="Nationality" value={formatValue(director.nationality)} />
                  <Answer label="Residence Country" value={formatValue(director.residenceCountry)} />
                  <Answer label="Occupation" value={formatValue(director.occupation)} />
                  <Answer label="Email" value={formatValue(director.email)} />
                  <Answer label="Phone Number" value={formatValue(director.phoneNumber)} />
                  <Answer label="BVN" value={formatValue(director.BVNNumber)} />
                  <Answer label="NIN" value={formatValue(director.NINNumber)} />
                </AnswerList>

                <Answer label="Address" value={formatValue(director.address)} />

                <AnswerList>
                  <Answer label="Employer's Name" value={formatValue(director.employersName)} />
                  <Answer label="Tax ID Number" value={formatValue(director.taxIDNumber)} />
                  <Answer label="International Passport Number" value={formatValue(director.intPassNo)} />
                </AnswerList>

                <Answer label="Passport Issued Country" value={formatValue(director.passIssuedCountry)} />

                <AnswerList>
                  <Answer label="ID Type" value={formatValue(director.idType)} />
                  <Answer label="Identification Number" value={formatValue(director.idNumber)} />
                  <Answer label="Issued By" value={formatValue(director.issuedBy)} />
                  <Answer label="Issued Date" value={formatDate(director.issuedDate)} />
                  <Answer label="Expiry Date" value={formatDate(director.expiryDate)} />
                </AnswerList>

                <Answer label="Source of Income" value={formatValue(director.sourceOfIncome)} />
                {director.sourceOfIncome === 'other' && (
                  <Answer label="Source of Income (specified)" value={formatValue(director.sourceOfIncomeOther)} />
                )}
              </div>
            ))
          ) : (
            <p className="text-muted-foreground">No directors information available</p>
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
        <CardContent className="space-y-6">
          {/* Local Account Details */}
          <div>
            <h4 className="mb-3 text-[15px] font-semibold text-foreground">Local Account Details</h4>
            <AnswerList>
              <Answer label="Local Bank Name" value={formatValue(data.localBankName)} />
              <Answer label="Bank Branch" value={formatValue(data.bankBranch)} />
              <Answer label="Current Account Number" value={formatValue(data.currentAccountNumber)} />
            </AnswerList>
            <Answer className="mt-4" label="Account Opening Date" value={formatDate(data.accountOpeningDate)} />
          </div>

          <Separator />

          {/* Domicilliary Account Details */}
          <div>
            <h4 className="mb-3 text-[15px] font-semibold text-foreground">Domicilliary Account Details</h4>
            <AnswerList>
              <Answer label="Domicilliary Account Number" value={formatValue(data.domAccountNumber2)} />
              <Answer label="Foreign Bank Name" value={formatValue(data.foreignBankName2)} />
              <Answer label="Bank Branch Name" value={formatValue(data.bankBranchName2)} />
              <Answer label="Currency" value={formatValue(data.currency)} />
            </AnswerList>
            <Answer className="mt-4" label="Account Opening Date" value={formatDate(data.accountOpeningDate2)} />
          </div>

          <Separator />

          {/* Document Uploads */}
          <div>
            <h4 className="mb-3 text-[15px] font-semibold text-foreground">Document uploads</h4>
            <DocumentList>
              <DocumentRow name="Certificate of Incorporation" available={Boolean(data.Incorporation)} onDownload={() => openDocument(['Incorporation'], "Certificate of Incorporation")} />
              <DocumentRow name="Director 1 Identification" available={Boolean(data.identification)} onDownload={() => openDocument(['identification'], "Director 1 Identification")} />
              <DocumentRow name="Director 2 Identification" available={Boolean(data.identification2)} onDownload={() => openDocument(['identification2'], "Director 2 Identification")} />
              <DocumentRow name="NAICOM Form" available={Boolean(data.NAICOMForm)} onDownload={() => openDocument(['NAICOMForm'], "NAICOM Form")} />
            </DocumentList>
          </div>
        </CardContent>
      </Card>

      {/* System Information */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <Calendar className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
            System Information
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <AnswerList>
            <Answer label="Submission Date" value={formatDate(data.timestamp)} />
            <Answer label="Status" value={data.status ? <SubmissionStatus status={data.status} /> : null} />
          </AnswerList>
          <Answer label="Signature" value={formatValue(data.signature)} />
        </CardContent>
      </Card>
      </div>
    </div>
  );
};

export default BrokersCDDViewer;