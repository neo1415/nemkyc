import SubmissionStatusControls, { recordHasEmail } from '@/components/admin/SubmissionStatusControls';
import DecisionHistory from '@/components/admin/DecisionHistory';
import InfoRequestsSection, { type InfoRequestsSectionProps } from '@/components/admin/infoRequests/InfoRequestsSection';
import React, { useState, useEffect } from 'react';
import { Answer, AnswerList, BackToListLink, DocumentList, DocumentRow, HeaderButton, SubmissionError, SubmissionHeader, SubmissionNotFound, SubmissionSkeleton, formatSubmittedDate } from '@/components/common/SubmissionView';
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
import { ArrowLeft, Edit2, Save, X, Download, FileText, ExternalLink } from 'lucide-react';
import { toast } from '@/hooks/use-toast';
import { Loader2 } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import jsPDF from 'jspdf';
import html2canvas from 'html2canvas';
import { downloadSubmissionDocument } from '@/services/secureDocumentService';
import { formatDisplayDate } from '../../utils/dateFormatter';
import { CONTACTS } from '@/components/layout/siteLinks';
import { BRAND, brandRgb } from '@/theme/brand';

interface FormData {
  id: string;
  [key: string]: any;
}

const SOURCE_COLLECTIONS = ['agentsCDD', 'agents-kyc'];

const AgentsCDDViewer: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user, isAdmin } = useAuth();
  const [formData, setFormData] = useState<FormData | null>(null);
  const [loading, setLoading] = useState(true);
  const [sourceCollection, setSourceCollection] = useState<string>(SOURCE_COLLECTIONS[0]);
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
      // New submissions are saved in 'agentsCDD'; older ones may still be in 'agents-kyc'.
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

  const handleDownloadPDF = async () => {
    if (!formData) return;
    
    try {
      setIsGeneratingPDF(true);
      
      // Use the same approach as Individual CDD - direct HTML to PDF conversion
      const element = document.getElementById('agents-cdd-pdf-content');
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
      pdf.text('NEM INSURANCE PLC', 20, 25);
      
      pdf.setFontSize(10);
      pdf.setTextColor(0, 0, 0);
      pdf.text(CONTACTS.address, 20, 35);
      
      // Burgundy line
      pdf.setDrawColor(...brandRgb('primary'));
      pdf.setLineWidth(0.5);
      pdf.line(20, 50, 190, 50);
      
      // Title
      pdf.setFontSize(16);
      pdf.setTextColor(0, 0, 0);
      pdf.text('AGENTS CDD FORM', 20, 65);
      if (formData.ticketId) pdf.text(`Ticket ${formData.ticketId}`, 190, 65, { align: 'right' });
      pdf.text(`Agent: ${formatValue(formData.agentsName)}`, 20, 75);
      
      // Add the form content
      const imgWidth = 170;
      const imgHeight = (canvas.height * imgWidth) / canvas.width;
      
      let yPosition = 85;
      
      if (imgHeight > 210) {
        // If content is too long, split across pages
        const pageHeight = 210;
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
      
      const filename = `agents-cdd-${formatValue(formData.agentsName).replace(/\s+/g, '-')}-${new Date().toISOString().split('T')[0]}.pdf`;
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
    return <SubmissionNotFound action={<BackToListLink to="/admin/cdd/agents" label="Back to Agents CDD" />} />;
  }

  return (
    <div className="space-y-6">
      <SubmissionHeader
        onBack={() => navigate('/admin')}
        backLabel="Back to dashboard"
        title="Agents CDD"
        ticketId={formData.ticketId}
        submittedAt={formatSubmittedDate(formData.timestamp || formData.submittedAt || formData.createdAt)}
        status={formData.status}
        meta={<span className="text-[13px] text-subtle">Agent: {formatValue(formData.agentsName)}</span>}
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

      {/* Read-only copy used only to draw the PDF. Kept off-screen so the page shows each answer once. */}
      <div aria-hidden="true" className="pointer-events-none fixed left-[-10000px] top-0 w-[1000px]">
      <div id="agents-cdd-pdf-content" className="space-y-6 bg-white">
        {/* Personal Information */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <FileText className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
              Personal Information
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <AnswerList>
              <Answer label="First Name" value={formatValue(formData.firstName)} />
              <Answer label="Middle Name" value={formatValue(formData.middleName)} />
              <Answer label="Last Name" value={formatValue(formData.lastName)} />
              <Answer label="Residential Address" value={formatValue(formData.residentialAddress)} />
              <Answer label="Gender" value={formatValue(formData.gender)} />
              <Answer label="Position/Role" value={formatValue(formData.position)} />
              <Answer label="Date of Birth" value={formatDate(formData.dateOfBirth)} />
              <Answer label="Place of Birth" value={formatValue(formData.placeOfBirth)} />
              <Answer label="Source of Income" value={formatValue(formData.sourceOfIncome)} />
              <Answer label="Other Source of Income" value={formatValue(formData.sourceOfIncomeOther)} />
              <Answer label="Nationality" value={formatValue(formData.nationality)} />
              <Answer label="Phone Number" value={formatValue(formData.GSMno)} />
              <Answer label="BVN" value={formatValue(formData.BVNNumber)} />
              <Answer label="NIN" value={formatValue(formData.NINNumber)} />
              <Answer label="Tax ID Number" value={formatValue(formData.taxIDNumber)} />
              <Answer label="Occupation" value={formatValue(formData.occupation)} />
              <Answer label="Email" value={formatValue(formData.emailAddress)} />
              <Answer label="ID Type" value={formatValue(formData.idType)} />
              <Answer label="Identification Number" value={formatValue(formData.idNumber)} />
              <Answer label="Issued Date" value={formatDate(formData.issuedDate)} />
              <Answer label="Expiry Date" value={formatDate(formData.expiryDate)} />
              <Answer label="Issuing Body" value={formatValue(formData.issuingBody)} />
            </AnswerList>
          </CardContent>
        </Card>

        {/* Additional Information */}
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Additional Information</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <AnswerList>
              <Answer label="Agent Name" value={formatValue(formData.agentsName)} />
              <Answer label="Agents Office Address" value={formatValue(formData.agentsAddress)} />
              <Answer label="NAICOM License Number" value={formatValue(formData.naicomNo)} />
              <Answer label="License Issued Date" value={formatDate(formData.lisenceIssuedDate)} />
              <Answer label="License Expiry Date" value={formatDate(formData.lisenceExpiryDate)} />
              <Answer label="Email Address" value={formatValue(formData.agentsEmail)} />
              <Answer label="Website" value={formatValue(formData.website)} />
              <Answer label="Mobile Number" value={formatValue(formData.mobileNo)} />
              <Answer label="Tax ID Number" value={formatValue(formData.taxIDNo)} />
              <Answer label="ARIAN Membership Number" value={formatValue(formData.arian)} />
              <Answer wide label="List of Agents Approved Principals" value={formatValue(formData.listOfAgents)} />
            </AnswerList>
          </CardContent>
        </Card>

        {/* Account Details & Files */}
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Account Details & Files</CardTitle>
          </CardHeader>
          <CardContent className="space-y-6">
            <div>
              <h4 className="mb-3 text-[15px] font-semibold text-foreground">Local Account Details</h4>
              <AnswerList>
                <Answer label="Account Number" value={formatValue(formData.accountNumber)} />
                <Answer label="Bank Name" value={formatValue(formData.bankName)} />
                <Answer label="Bank Branch" value={formatValue(formData.bankBranch)} />
                <Answer label="Account Opening Date" value={formatDate(formData.accountOpeningDate)} />
              </AnswerList>
            </div>
            
            <Separator />
            
            <div>
              <h4 className="mb-3 text-[15px] font-semibold text-foreground">Foreign Account Details</h4>
              <AnswerList>
                <Answer label="Account Number" value={formatValue(formData.accountNumber2)} />
                <Answer label="Bank Name" value={formatValue(formData.bankName2)} />
                <Answer label="Bank Branch" value={formatValue(formData.bankBranch2)} />
                <Answer label="Account Opening Date" value={formatDate(formData.accountOpeningDate2)} />
              </AnswerList>
            </div>
            
            <Separator />
            
            <div>
              <h4 className="mb-3 text-[15px] font-semibold text-foreground">Document Uploads</h4>
              <AnswerList>
                <Answer label="Agent ID Document" value={formatValue(formData.agentId, true)} />
                <Answer label="NAICOM Certificate" value={formatValue(formData.naicomCertificate, true)} />
              </AnswerList>
            </div>
          </CardContent>
        </Card>
      </div>
      </div>

      {/* Editable answers shown on screen */}
      <div className="space-y-4 lg:space-y-6">
        {/* Personal Information */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <FileText className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
              Personal Information
            </CardTitle>
          </CardHeader>
          <CardContent>
            <AnswerList>
            {renderEditableField("First Name", "firstName", formData.firstName)}
            {renderEditableField("Middle Name", "middleName", formData.middleName)}
            {renderEditableField("Last Name", "lastName", formData.lastName)}
            {renderEditableField("Residential Address", "residentialAddress", formData.residentialAddress, 'textarea')}
            {renderEditableField("Gender", "gender", formData.gender)}
            {renderEditableField("Position/Role", "position", formData.position)}
            {renderEditableField("Date of Birth", "dateOfBirth", formData.dateOfBirth, 'date')}
            {renderEditableField("Place of Birth", "placeOfBirth", formData.placeOfBirth)}
            {renderEditableField("Source of Income", "sourceOfIncome", formData.sourceOfIncome)}
            {renderEditableField("Other Source of Income", "sourceOfIncomeOther", formData.sourceOfIncomeOther)}
            {renderEditableField("Nationality", "nationality", formData.nationality)}
            {renderEditableField("Phone Number", "GSMno", formData.GSMno)}
            {renderEditableField("BVN", "BVNNumber", formData.BVNNumber)}
            {renderEditableField("NIN", "NINNumber", formData.NINNumber)}
            {renderEditableField("Tax ID Number", "taxIDNumber", formData.taxIDNumber)}
            {renderEditableField("Occupation", "occupation", formData.occupation)}
            {renderEditableField("Email", "emailAddress", formData.emailAddress)}
            {renderEditableField("ID Type", "idType", formData.idType)}
            {renderEditableField("Identification Number", "idNumber", formData.idNumber)}
            {renderEditableField("Issued Date", "issuedDate", formData.issuedDate, 'date')}
            {renderEditableField("Expiry Date", "expiryDate", formData.expiryDate, 'date')}
            {renderEditableField("Issuing Body", "issuingBody", formData.issuingBody)}
            </AnswerList>
          </CardContent>
        </Card>

        {/* Additional Information */}
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Additional Information</CardTitle>
          </CardHeader>
          <CardContent>
            <AnswerList>
            {renderEditableField("Agent Name", "agentsName", formData.agentsName)}
            {renderEditableField("Agents Office Address", "agentsAddress", formData.agentsAddress, 'textarea')}
            {renderEditableField("NAICOM License Number", "naicomNo", formData.naicomNo)}
            {renderEditableField("License Issued Date", "lisenceIssuedDate", formData.lisenceIssuedDate, 'date')}
            {renderEditableField("License Expiry Date", "lisenceExpiryDate", formData.lisenceExpiryDate, 'date')}
            {renderEditableField("Email Address", "agentsEmail", formData.agentsEmail)}
            {renderEditableField("Website", "website", formData.website)}
            {renderEditableField("Mobile Number", "mobileNo", formData.mobileNo)}
            {renderEditableField("Tax ID Number", "taxIDNo", formData.taxIDNo)}
            {renderEditableField("ARIAN Membership Number", "arian", formData.arian)}
            {renderEditableField("List of Agents Approved Principals", "listOfAgents", formData.listOfAgents, 'textarea')}
            </AnswerList>
          </CardContent>
        </Card>

        {/* Account Details & Files */}
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Account Details & Files</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div>
              <h4 className="mb-3 text-[15px] font-semibold text-foreground">Local Account Details</h4>
              <AnswerList>
                {renderEditableField("Account Number", "accountNumber", formData.accountNumber)}
                {renderEditableField("Bank Name", "bankName", formData.bankName)}
                {renderEditableField("Bank Branch", "bankBranch", formData.bankBranch)}
                {renderEditableField("Account Opening Date", "accountOpeningDate", formData.accountOpeningDate, 'date')}
              </AnswerList>
            </div>
            
            <Separator />
            
            <div>
              <h4 className="mb-3 text-[15px] font-semibold text-foreground">Foreign Account Details</h4>
              <AnswerList>
                {renderEditableField("Account Number", "accountNumber2", formData.accountNumber2)}
                {renderEditableField("Bank Name", "bankName2", formData.bankName2)}
                {renderEditableField("Bank Branch", "bankBranch2", formData.bankBranch2)}
                {renderEditableField("Account Opening Date", "accountOpeningDate2", formData.accountOpeningDate2, 'date')}
              </AnswerList>
            </div>
            
            <Separator />
            
            <div>
              <h4 className="mb-3 text-[15px] font-semibold text-foreground">Document Uploads</h4>
              <DocumentList>
                {renderFileField("Agent ID Document", 'agentId', formData.agentId)}
                {renderFileField("NAICOM Certificate", 'naicomCertificate', formData.naicomCertificate)}
              </DocumentList>
            </div>
          </CardContent>
        </Card>

        {/* System Information */}
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">System Information</CardTitle>
          </CardHeader>
          <CardContent>
            <AnswerList>
            <Answer label="Form Type" value={formatValue(formData.formType)} />
            {renderEditableField("Digital Signature", "signature", formData.signature)}
            <Answer label="Submitted At" value={formatDate(formData.timestamp)} />
            {formData.updatedAt && (
              <Answer label="Last Updated" value={formatDate(formData.updatedAt)} />
            )}
            </AnswerList>
          </CardContent>
        </Card>
      </div>
      {id && <InfoRequestsSection collection={sourceCollection} id={id} record={formData as InfoRequestsSectionProps['record']} onChanged={fetchFormData} />}
    </div>
  );
};

export default AgentsCDDViewer;
