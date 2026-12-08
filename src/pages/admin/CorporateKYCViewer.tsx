import React from 'react';
import { Answer, AnswerList, DocumentList, DocumentRow, SubmissionStatus, HeaderButton, SubmissionHeader, formatSubmittedDate } from '@/components/common/SubmissionView';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Separator } from '@/components/ui/separator';
import { Badge } from '@/components/ui/badge';
import { Download, FileText, Building2, Users, CreditCard, FileCheck } from 'lucide-react';
import jsPDF from 'jspdf';
import html2canvas from 'html2canvas';
import { downloadSubmissionDocument } from '@/services/secureDocumentService';

interface CorporateKYCViewerProps {
  data: any;
  onClose: () => void;
}

const CorporateKYCViewer: React.FC<CorporateKYCViewerProps> = ({ data, onClose }) => {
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
    
    return value;
  };

  // Helper function to format dates and timestamps
  const formatDate = (timestamp: any): string => {
    if (!timestamp) return 'N/A';
    
    try {
      let dateObj: Date;
      
      // Handle Firebase Timestamp objects
      if (timestamp.toDate && typeof timestamp.toDate === 'function') {
        dateObj = timestamp.toDate();
      } else if (typeof timestamp === 'string') {
        // If already formatted as DD/MM/YYYY, return as-is
        if (/^\d{2}\/\d{2}\/\d{4}$/.test(timestamp)) {
          return timestamp;
        }
        dateObj = new Date(timestamp);
      } else if (timestamp instanceof Date) {
        dateObj = timestamp;
      } else if (timestamp.seconds) {
        // Handle Firebase Timestamp-like objects with seconds property
        dateObj = new Date(timestamp.seconds * 1000);
      } else {
        return 'N/A';
      }

      const day = String(dateObj.getDate()).padStart(2, '0');
      const month = String(dateObj.getMonth() + 1).padStart(2, '0');
      const year = String(dateObj.getFullYear());
      
      return `${day}/${month}/${year}`;
    } catch (error) {
      return 'N/A';
    }
  };

  // Helper function to extract directors data (handles both legacy and new formats)
  const extractDirectorsData = (data: any) => {
    const directors: any[] = [];
    
    // Check if directors is an array (new format)
    if (data.directors && Array.isArray(data.directors)) {
      return data.directors;
    }
    
    // Check for old flat format (firstName, lastName, firstName2, lastName2, etc.)
    // Director 1 (no number suffix)
    if (data.firstName || data.lastName) {
      const director = {
        firstName: data.firstName || '',
        middleName: data.middleName || '',
        lastName: data.lastName || '',
        dob: data.dob || '',
        placeOfBirth: data.placeOfBirth || '',
        nationality: data.nationality || '',
        country: data.country || '',
        occupation: data.occupation || '',
        email: data.email || '',
        phoneNumber: data.phoneNumber || '',
        BVNNumber: data.BVNNumber || '',
        NINNumber: data.NINNumber || '',
        idType: data.idType || '',
        idNumber: data.idNumber || '',
        issuingBody: data.issuingBody || '',
        issuedDate: data.issuedDate || '',
        expiryDate: data.expiryDate || '',
        sourceOfIncome: data.sourceOfIncome || ''
      };
      directors.push(director);
    }
    
    // Director 2 (with "2" suffix)
    if (data.firstName2 || data.lastName2) {
      const director = {
        firstName: data.firstName2 || '',
        middleName: data.middleName2 || '',
        lastName: data.lastName2 || '',
        dob: data.dob2 || '',
        placeOfBirth: data.placeOfBirth2 || '',
        nationality: data.nationality2 || '',
        country: data.country2 || '',
        occupation: data.occupation2 || '',
        email: data.email2 || '',
        phoneNumber: data.phoneNumber2 || '',
        BVNNumber: data.BVNNumber2 || '',
        NINNumber: data.NINNumber2 || '',
        idType: data.idType2 || '',
        idNumber: data.idNumber2 || '',
        issuingBody: data.issuingBody2 || '',
        issuedDate: data.issuedDate2 || '',
        expiryDate: data.expiryDate2 || '',
        sourceOfIncome: data.sourceOfIncome2 || ''
      };
      directors.push(director);
    }
    
    return directors;
  };

  const directors = extractDirectorsData(data);
  const documentField = data.cacDocument ? 'cacDocument' : data.verificationDoc ? 'verificationDoc' : null;

  const downloadPDF = async () => {
    const element = document.getElementById('corporate-kyc-pdf-content');
    if (!element) return;

    try {
      const canvas = await html2canvas(element, {
        scale: 2,
        useCORS: true,
        allowTaint: true,
        backgroundColor: '#ffffff'
      });

      const imgData = canvas.toDataURL('image/png');
      const pdf = new jsPDF('p', 'mm', 'a4');
      
      // NEM Insurance Header
      pdf.setFontSize(20);
      pdf.setTextColor(128, 0, 32); // Burgundy color
      pdf.text('NEM INSURANCE PLC', 20, 25);
      
      pdf.setFontSize(10);
      pdf.setTextColor(0, 0, 0);
      pdf.text('Corporate Head Office: 10 Lokogoma Close, Zone 1, Federal Capital Territory, Abuja', 20, 35);
      pdf.text('Lagos Head Office: 100 NNL Building, Ralph Shodeinde Street, Central Business District, Lagos', 20, 42);
      
      // Burgundy line
      pdf.setDrawColor(128, 0, 32);
      pdf.setLineWidth(0.5);
      pdf.line(20, 50, 190, 50);
      
      // Title
      pdf.setFontSize(16);
      pdf.setTextColor(0, 0, 0);
      pdf.text('Corporate KYC Form', 20, 65);
      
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
      
      pdf.save(`Corporate_KYC_${data.insured || 'form'}.pdf`);
    } catch (error) {
      console.error('Error generating PDF:', error);
    }
  };

  return (
    <div className="space-y-6">
      <SubmissionHeader
        title="Corporate KYC"
        ticketId={data.ticketId}
        submittedAt={formatSubmittedDate(data.submittedAt || data.createdAt || data.timestamp)}
        status={data.status}
        meta={<span className="text-[13px] text-[#8a7d7a]">Record {data.id || 'not saved'}</span>}
        actions={
          <>
            <HeaderButton tone="primary" onClick={downloadPDF} icon={<Download className="h-4 w-4" aria-hidden />}>
              Download PDF
            </HeaderButton>
            <HeaderButton onClick={onClose}>Close</HeaderButton>
          </>
        }
      />

      <div id="corporate-kyc-pdf-content" className="space-y-6 bg-white">
        {/* Company Information */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <Building2 className="h-5 w-5 text-[#5b5150]" aria-hidden="true" />
              Company Information
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <AnswerList>
              <Answer label="Insured" value={formatValue(data.insured)} />
              <Answer label="Office Address" value={formatValue(data.officeAddress)} />
              <Answer label="Ownership of Company" value={formatValue(data.ownershipOfCompany)} />
              <Answer label="Name of Contact Person" value={formatValue(data.contactPerson)} />
              <Answer label="Website" value={formatValue(data.website)} />
              <Answer label="CAC/Incorporation Number" value={formatValue(data.cacNumber || data.incorporationNumber)} />
              <Answer label="Incorporation State" value={formatValue(data.incorporationState)} />
              <Answer label="Date of Incorporation" value={formatDate(data.dateOfIncorporationRegistration)} />
              {/* BVN and Tax ID moved to Corporate NFIU in March 2026; shown only on older submissions. */}
              {data.BVNNumber && (
                <Answer label="BVN Number" value={formatValue(data.BVNNumber)} />
              )}
              <Answer label="Contact Person Mobile" value={formatValue(data.contactPersonNo)} />
              {data.taxIDNo && (
                <Answer label="Tax ID Number" value={formatValue(data.taxIDNo)} />
              )}
              <Answer label="Email Address" value={formatValue(data.emailAddress)} />
              <Answer label="Nature of Business" value={formatValue(data.natureOfBusiness)} />
              <Answer label="Estimated Turnover" value={formatValue(data.estimatedTurnover)} />
            </AnswerList>
          </CardContent>
        </Card>

        {/* Directors Information */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <Users className="h-5 w-5 text-[#5b5150]" aria-hidden="true" />
              Directors Information
            </CardTitle>
          </CardHeader>
          <CardContent>
            {directors.length > 0 ? (
              <div className="space-y-6">
                {directors.map((director: any, index: number) => (
                  <div key={index}>
                    {index > 0 && <Separator className="my-4" />}
                    <h4 className="mb-3 text-[15px] font-semibold text-[#1f1a1a]">Director {index + 1}</h4>
                    <AnswerList>
                      <Answer label="First Name" value={formatValue(director.firstName)} />
                      <Answer label="Middle Name" value={formatValue(director.middleName)} />
                      <Answer label="Last Name" value={formatValue(director.lastName)} />
                      <Answer label="Date of Birth" value={formatDate(director.dob)} />
                      <Answer label="Place of Birth" value={formatValue(director.placeOfBirth)} />
                      <Answer label="Nationality" value={formatValue(director.nationality)} />
                      <Answer label="Country" value={formatValue(director.country)} />
                      <Answer label="Occupation" value={formatValue(director.occupation)} />
                      <Answer label="Email" value={formatValue(director.email)} />
                      <Answer label="Phone Number" value={formatValue(director.phoneNumber)} />
                      {director.BVNNumber && (
                        <Answer label="BVN Number" value={formatValue(director.BVNNumber)} />
                      )}
                      <Answer label="NIN Number" value={formatValue(director.NINNumber)} />
                      <Answer label="ID Type" value={formatValue(director.idType)} />
                      <Answer label="ID Number" value={formatValue(director.idNumber)} />
                      <Answer label="Issuing Body" value={formatValue(director.issuingBody)} />
                      <Answer label="Issued Date" value={formatDate(director.issuedDate)} />
                      <Answer label="Expiry Date" value={formatDate(director.expiryDate)} />
                      <Answer label="Source of Income" value={formatValue(director.sourceOfIncome)} />
                      {director.sourceOfIncome === 'Other' && (
                        <Answer label="Other Income Source" value={formatValue(director.sourceOfIncomeOther)} />
                      )}
                    </AnswerList>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-muted-foreground">No directors information available</p>
            )}
          </CardContent>
        </Card>

        {/* Verification Documents */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <FileCheck className="h-5 w-5 text-[#5b5150]" aria-hidden="true" />
              Verification Documents
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {data.companyNameVerificationDoc && (
              <Answer label="Document Type" value={formatValue(data.companyNameVerificationDoc)} />
            )}
            {/* The form saves the certificate as `cacDocument` (a private gs:// reference since the
                  backend upload change); `verificationDoc` is the pre-2026 field name. */}
            <DocumentList>
              <DocumentRow
                name="CAC Certificate"
                available={Boolean(documentField && data.id)}
                onDownload={() => {
                  if (!documentField) return;
                  downloadSubmissionDocument('corporate-kyc-form', data.id, documentField, 'CAC-certificate')
                    .catch((error: Error) => window.alert(error.message));
                }}
              />
            </DocumentList>
          </CardContent>
        </Card>

        {/* System Information */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <FileText className="h-5 w-5 text-[#5b5150]" aria-hidden="true" />
              System Information
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <AnswerList>
              <Answer label="Status" value={data.status ? <SubmissionStatus status={data.status} /> : null} />
              <Answer label="Submitted At" value={formatDate(data.submittedAt || data.createdAt || data.timestamp)} />
              <Answer label="Signature" value={formatValue(data.signature)} />
            </AnswerList>
          </CardContent>
        </Card>
      </div>
    </div>
  );
};

export default CorporateKYCViewer;
