import React, { useEffect } from 'react';
import { useForm, FormProvider, useFormContext } from 'react-hook-form';
import { yupResolver } from '@hookform/resolvers/yup';
import * as yup from 'yup';
import { get } from 'lodash';
import { createFromDateValidation, createPhoneValidation } from '@/utils/validation';
import { useToast } from '@/hooks/use-toast';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Fish, Info } from 'lucide-react';
import { cn } from '@/lib/utils';
import MultiStepForm from '@/components/common/MultiStepForm';
import { useFormDraft } from '@/hooks/useFormDraft';
import { useEnhancedFormSubmit } from '@/hooks/useEnhancedFormSubmit';
import { useAuthRequiredSubmit } from '@/hooks/useAuthRequiredSubmit';
import FormLoadingModal from '@/components/common/FormLoadingModal';
import FormSummaryDialog from '@/components/common/FormSummaryDialog';
import SuccessModal from '@/components/common/SuccessModal';
import DatePicker from '@/components/common/DatePicker';
import { format } from 'date-fns';
import { FormField, FormTextarea as SharedFormTextarea, FormDatePicker } from '@/components/forms/LegacyFields';

// Fishery and Fish Farm Claim Schema - Matching JSON Schema Exactly
const fisheryFishFarmSchema = yup.object().shape({
  // Section 1: Policy & Insured Details
  policyNumber: yup.string().required("Policy Number is required"),
  nameOfInsured: yup.string().required("Name of the Insured is required"),
  farmNameAndAddress: yup.string().required("Name and Address of the Farm is required"),
  phoneNumber: createPhoneValidation(),
  dateOfLoss: createFromDateValidation(),
  
  // Section 2: Type & Cause of Loss
  typeOfLoss: yup.string().required("Type of Loss is required"),
  dateAndPeriodLossOccurred: yup.string().when('typeOfLoss', {
    is: 'Death',
    then: (schema) => schema.required("Date and Period loss occurred is required"),
    otherwise: (schema) => schema
  }),
  causeOfDeath: yup.string().when('typeOfLoss', {
    is: 'Death',
    then: (schema) => schema.required("Cause of death is required"),
    otherwise: (schema) => schema
  }),
  diseaseSpecification: yup.string().when('causeOfDeath', {
    is: 'Outbreak of Disease',
    then: (schema) => schema.required("Please specify disease/pest"),
    otherwise: (schema) => schema
  }),
  otherCauseExplanation: yup.string().when('causeOfDeath', {
    is: 'Other cause of loss not listed',
    then: (schema) => schema.required("Please explain the cause"),
    otherwise: (schema) => schema
  }),
  vetOrFishExpertDetails: yup.string().when('typeOfLoss', {
    is: 'Death',
    then: (schema) => schema.required("Name and address of Veterinary Surgeon / Fish Expert is required"),
    otherwise: (schema) => schema
  }),
  
  // Section 3: Claim Details
  claimEstimate: yup.string().required("Claim estimate is required"),
  previousLossParticulars: yup.string(),
  contactDetailsAtLossPremises: yup.string(),
  
  // Section 4: Data Privacy Policy
  agreeToDataPrivacy: yup.boolean().oneOf([true], "You must agree to data privacy policy"),
  
  // Section 5: Declaration & Signature
  declarationTrue: yup.boolean().oneOf([true], "You must agree to the declaration"),
  signature: yup.string().required("Full Name (Digital Signature) is required")
});

interface FisheryFishFarmData {
  // Section 1: Policy & Insured Details
  policyNumber: string;
  nameOfInsured: string;
  farmNameAndAddress: string;
  phoneNumber: string;
  dateOfLoss: Date;
  
  // Section 2: Type & Cause of Loss
  typeOfLoss: string;
  dateAndPeriodLossOccurred?: string;
  causeOfDeath?: string;
  diseaseSpecification?: string;
  otherCauseExplanation?: string;
  vetOrFishExpertDetails?: string;
  
  // Section 3: Claim Details
  claimEstimate: string;
  previousLossParticulars?: string;
  contactDetailsAtLossPremises?: string;

  // Section 4: Data Privacy Policy
  agreeToDataPrivacy: boolean;
  
  // Section 5: Declaration & Signature
  declarationTrue: boolean;
  signature: string;
}

const defaultValues: Partial<FisheryFishFarmData> = {
  agreeToDataPrivacy: false,
  declarationTrue: false,
  signature: ''
};

// Form field components
// This form always did this; see src/components/forms/LegacyFields.tsx.
const FormTextarea = (props: React.ComponentProps<typeof SharedFormTextarea>) => <SharedFormTextarea enforceMaxLength {...props} />;

const FisheryFishFarmClaim: React.FC = () => {
  const { toast } = useToast();
  
  const {
    handleSubmit: handleEnhancedSubmit,
    showSummary,
    setShowSummary,
    showLoading,
    loadingMessage,
    showSuccess,
    confirmSubmit,
    closeSuccess,
    formData: submissionData,
    isSubmitting,
    ticketId: submissionTicketId,
  } = useEnhancedFormSubmit({
    formType: 'Fishery and Fish Farm Insurance Claim',
    onSuccess: () => clearDraft()
  });

  const formMethods = useForm<any>({
    resolver: yupResolver(fisheryFishFarmSchema),
    defaultValues,
    mode: 'onChange'
  });

  // Make toast available globally for MultiStepForm
  useEffect(() => {
    (window as any).toast = toast;
  }, [toast]);

  const { saveDraft, clearDraft } = useFormDraft('fisheryFishFarmClaim', formMethods);

  // Auto-save draft
  useEffect(() => {
    const subscription = formMethods.watch((data) => {
      saveDraft(data);
    });
    return () => subscription.unsubscribe();
  }, [formMethods, saveDraft]);

  // Main submit handler
  const onFinalSubmit = async (data: FisheryFishFarmData) => {
    const currentDate = new Date();
    
    const finalData = {
      ...data,
      signatureDate: currentDate,
      status: 'processing',
      formType: 'Fishery and Fish Farm Insurance Claim'
    };

    await handleEnhancedSubmit(finalData);
  };

  // Step field mappings for validation
  const stepFieldMappings = {
    0: ['policyNumber', 'nameOfInsured', 'farmNameAndAddress', 'phoneNumber', 'dateOfLoss'],
    1: ['typeOfLoss', 'dateAndPeriodLossOccurred', 'causeOfDeath', 'diseaseSpecification', 'otherCauseExplanation', 'vetOrFishExpertDetails'],
    2: ['claimEstimate', 'previousLossParticulars', 'contactDetailsAtLossPremises'],
    3: ['agreeToDataPrivacy', 'declarationTrue', 'signature']
  };

  const typeOfLossOptions = [
    "Death",
    "Collapse of Fish Pond (Dyke)"
  ];

  const causeOfDeathOptions = [
    "Fire",
    "Lightning",
    "Windstorm Damage",
    "Flood",
    "Outbreak of Disease",
    "Accident",
    "Other cause of loss not listed"
  ];

  const steps = [
    {
      id: 'policy-insured-details',
      title: 'Policy & Insured Details',
      component: (
        <FormProvider {...formMethods}>
          <div className="space-y-4">
            <FormField name="policyNumber" label="Policy Number" required />
            <FormField name="nameOfInsured" label="Name of the Insured" required />
            <FormTextarea name="farmNameAndAddress" label="Name and Address of the Farm" required />
            <FormField 
              name="phoneNumber" 
              label="Phone Number" 
              required 
              type="tel"
              pattern="[0-9+\-\(\)\s]*"
              onKeyPress={(e: React.KeyboardEvent<HTMLInputElement>) => {
                if (!/[0-9+\-\(\)\s]/.test(e.key)) {
                  e.preventDefault();
                }
              }}
            />
            <FormDatePicker name="dateOfLoss" label="Date of Loss" required />
          </div>
        </FormProvider>
      )
    },
    {
      id: 'type-cause-of-loss',
      title: 'Type & Cause of Loss',
      component: (
        <FormProvider {...formMethods}>
          <div className="space-y-4">
            <div className="space-y-3">
              <Label>
                Type of Loss
                <span className="required-asterisk">*</span>
              </Label>
              <RadioGroup
                value={formMethods.watch('typeOfLoss') || ""}
                onValueChange={(value) => {
                  formMethods.setValue('typeOfLoss', value);
                  if (formMethods.formState.errors.typeOfLoss) {
                    formMethods.clearErrors('typeOfLoss');
                  }
                }}
                className="space-y-2"
              >
                {typeOfLossOptions.map((option) => (
                  <div key={option} className="flex items-center space-x-2">
                    <RadioGroupItem value={option} id={`type-${option}`} />
                    <Label htmlFor={`type-${option}`} className="font-normal cursor-pointer">
                      {option}
                    </Label>
                  </div>
                ))}
              </RadioGroup>
              {formMethods.formState.errors.typeOfLoss && (
                <p className="text-sm text-destructive">
                  {formMethods.formState.errors.typeOfLoss.message?.toString()}
                </p>
              )}
            </div>
            
            {formMethods.watch('typeOfLoss') === 'Death' && (
              <>
                <FormField 
                  name="dateAndPeriodLossOccurred" 
                  label="Date and Period loss occurred" 
                  required 
                  placeholder="e.g. 01/03/2026 over 3 days" 
                />
                
                <div className="space-y-3">
                  <Label>
                    Cause of death as confirmed by a Fishery Expert or Veterinary Surgeon
                    <span className="required-asterisk">*</span>
                  </Label>
                  <RadioGroup
                    value={formMethods.watch('causeOfDeath') || ""}
                    onValueChange={(value) => {
                      formMethods.setValue('causeOfDeath', value);
                      if (formMethods.formState.errors.causeOfDeath) {
                        formMethods.clearErrors('causeOfDeath');
                      }
                    }}
                    className="space-y-2"
                  >
                    {causeOfDeathOptions.map((option) => (
                      <div key={option} className="flex items-center space-x-2">
                        <RadioGroupItem value={option} id={`cause-${option}`} />
                        <Label htmlFor={`cause-${option}`} className="font-normal cursor-pointer">
                          {option}
                        </Label>
                      </div>
                    ))}
                  </RadioGroup>
                  {formMethods.formState.errors.causeOfDeath && (
                    <p className="text-sm text-destructive">
                      {formMethods.formState.errors.causeOfDeath.message?.toString()}
                    </p>
                  )}
                </div>
                
                {formMethods.watch('causeOfDeath') === 'Outbreak of Disease' && (
                  <FormField 
                    name="diseaseSpecification" 
                    label="Please specify disease/pest" 
                    required 
                    placeholder="Specify the disease or pest" 
                  />
                )}
                
                {formMethods.watch('causeOfDeath') === 'Other cause of loss not listed' && (
                  <FormTextarea 
                    name="otherCauseExplanation" 
                    label="If other, please explain" 
                    required 
                    placeholder="Describe the cause of loss" 
                  />
                )}
                
                <FormTextarea 
                  name="vetOrFishExpertDetails" 
                  label="Name and address of Veterinary Surgeon / Fish Expert" 
                  required 
                  placeholder="Provide the expert's name and address"
                />
              </>
            )}
          </div>
        </FormProvider>
      )
    },
    {
      id: 'claim-details',
      title: 'Claim Details',
      component: (
        <FormProvider {...formMethods}>
          <div className="space-y-4">
            <FormField 
              name="claimEstimate" 
              label="Claim estimate (Naira)" 
              required 
              type="text" 
              placeholder="e.g., 500000" 
            />
            
            <FormTextarea 
              name="previousLossParticulars" 
              label="Have you ever suffered a loss? If so, give full particulars" 
              placeholder="Describe any previous losses (optional)"
            />
            
            <FormField 
              name="contactDetailsAtLossPremises" 
              label="Contact details at loss premises" 
              placeholder="Phone number or contact person at the farm (optional)"
            />
          </div>
        </FormProvider>
      )
    },
    {
      id: 'data-privacy-declaration',
      title: 'Section 4: Data Privacy Policy & Declaration',
      component: (
        <FormProvider {...formMethods}>
          <div className="space-y-6">
            <div className="bg-white border border-border p-4 rounded-lg">
              <h3 className="font-semibold mb-2">Data Privacy</h3>
              <div className="text-sm space-y-2">
                <p>i. Your data will solemnly be used for the purposes of this business contract and also to enable us reach you with the updates about our products and services.</p>
                <p>ii. Please note that your personal data will be treated with utmost respect and is well secured as required by Nigeria Data Protection Act 2023.</p>
                <p>iii. Your personal data shall not be shared with or sold to any third-party without your consent unless we are compelled by law or regulator.</p>
              </div>
            </div>
            
            <div className="flex items-center space-x-2">
              <Checkbox 
                id="agreeToDataPrivacy"
                checked={formMethods.watch('agreeToDataPrivacy') || false}
                onCheckedChange={(checked) => {
                  formMethods.setValue('agreeToDataPrivacy', !!checked);
                  if (formMethods.formState.errors.agreeToDataPrivacy) {
                    formMethods.clearErrors('agreeToDataPrivacy');
                  }
                }}
                className={cn(formMethods.formState.errors.agreeToDataPrivacy && "border-destructive")}
              />
              <Label htmlFor="agreeToDataPrivacy">
                I agree to the data privacy terms <span className="required-asterisk">*</span>
              </Label>
            </div>
            {formMethods.formState.errors.agreeToDataPrivacy && (
              <p className="text-sm text-destructive">
                {formMethods.formState.errors.agreeToDataPrivacy.message?.toString()}
              </p>
            )}
            
            <div className="bg-muted p-4 rounded-lg">
              <h3 className="font-semibold mb-2">Declaration</h3>
              <div className="text-sm space-y-2">
                <p>1. I/We declare to the best of my/our knowledge and belief that the information given on this form is true in every respect and agree that if I/we have made any false or fraudulent statement, be it suppression or concealment, the policy shall be cancelled and the claim shall be forfeited.</p>
                <p>2. I/We agree to provide additional information to NEM Insurance, if required.</p>
                <p>3. I/We agree to submit all required and requested for documents and NEM Insurance shall not be held responsible for any delay in settlement of claim due to non-fulfillment of requirements.</p>
              </div>
            </div>
            
            <div className="flex items-center space-x-2">
              <Checkbox 
                id="declarationTrue"
                checked={formMethods.watch('declarationTrue') || false}
                onCheckedChange={(checked) => {
                  formMethods.setValue('declarationTrue', !!checked);
                  if (formMethods.formState.errors.declarationTrue) {
                    formMethods.clearErrors('declarationTrue');
                  }
                }}
                className={cn(formMethods.formState.errors.declarationTrue && "border-destructive")}
              />
              <Label htmlFor="declarationTrue">
                I/We declare that the statements above are true <span className="required-asterisk">*</span>
              </Label>
            </div>
            {formMethods.formState.errors.declarationTrue && (
              <p className="text-sm text-destructive">
                {formMethods.formState.errors.declarationTrue.message?.toString()}
              </p>
            )}
            
            <FormField name="signature" label="Digital signature" required />
          </div>
        </FormProvider>
      )
    }
  ];

  return (
    <div className="min-h-screen px-4 pb-16 pt-8 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-3xl">
        <Card className="mx-auto max-w-3xl border-0 bg-transparent shadow-none">
          <CardHeader className="mb-6 space-y-1 p-0 text-left">
            <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-[28px]">Fishery and Fish Farm Insurance Claim</h1>
          </CardHeader>
          <CardContent className="p-0">
            <MultiStepForm claimEvidence
              steps={steps}
              onSubmit={formMethods.handleSubmit(onFinalSubmit)}
              formMethods={formMethods}
              stepFieldMappings={stepFieldMappings}
              isSubmitting={isSubmitting}
            />
          </CardContent>
        </Card>
      </div>

      {/* Loading Modal */}
      <FormLoadingModal
        isOpen={showLoading}
        message={loadingMessage}
      />

      {/* Summary Dialog */}
      <FormSummaryDialog
        open={showSummary}
        onOpenChange={setShowSummary}
        onConfirm={confirmSubmit}
        formData={submissionData}
        formType="Fishery and Fish Farm Insurance Claim"
        isSubmitting={isSubmitting}
        renderSummary={(data) => {
          if (!data) return <div className="text-center py-8 text-muted-foreground">No data to display</div>;
          
          return (
            <div className="space-y-6">
              {/* Section 1: Policy & Insured Details */}
              <div className="border rounded-lg p-4">
                <h3 className="font-semibold text-lg mb-3">Policy & Insured Details</h3>
                <div className="grid grid-cols-1 gap-4 text-sm">
                  <div>
                    <span className="font-medium text-muted-foreground">Policy Number:</span>
                    <p className="text-foreground">{data.policyNumber || 'Not provided'}</p>
                  </div>
                  <div>
                    <span className="font-medium text-muted-foreground">Name of the Insured:</span>
                    <p className="text-foreground">{data.nameOfInsured || 'Not provided'}</p>
                  </div>
                  <div>
                    <span className="font-medium text-muted-foreground">Name and Address of the Farm:</span>
                    <p className="text-foreground">{data.farmNameAndAddress || 'Not provided'}</p>
                  </div>
                  <div>
                    <span className="font-medium text-muted-foreground">Phone Number:</span>
                    <p className="text-foreground">{data.phoneNumber || 'Not provided'}</p>
                  </div>
                  <div>
                    <span className="font-medium text-muted-foreground">Date of Loss:</span>
                    <p className="text-foreground">{data.dateOfLoss ? format(new Date(data.dateOfLoss), 'dd/MM/yyyy') : 'Not provided'}</p>
                  </div>
                </div>
              </div>

              {/* Section 2: Type & Cause of Loss */}
              <div className="border rounded-lg p-4">
                <h3 className="font-semibold text-lg mb-3">Type & Cause of Loss</h3>
                <div className="grid grid-cols-1 gap-4 text-sm">
                  <div>
                    <span className="font-medium text-muted-foreground">Type of Loss:</span>
                    <p className="text-foreground">{data.typeOfLoss || 'Not provided'}</p>
                  </div>
                  {data.typeOfLoss === 'Death' && (
                    <>
                      {data.dateAndPeriodLossOccurred && (
                        <div>
                          <span className="font-medium text-muted-foreground">Date and Period loss occurred:</span>
                          <p className="text-foreground">{data.dateAndPeriodLossOccurred}</p>
                        </div>
                      )}
                      {data.causeOfDeath && (
                        <div>
                          <span className="font-medium text-muted-foreground">Cause of Death:</span>
                          <p className="text-foreground">{data.causeOfDeath}</p>
                        </div>
                      )}
                      {data.causeOfDeath === 'Outbreak of Disease' && data.diseaseSpecification && (
                        <div>
                          <span className="font-medium text-muted-foreground">Disease/Pest Specification:</span>
                          <p className="text-foreground">{data.diseaseSpecification}</p>
                        </div>
                      )}
                      {data.causeOfDeath === 'Other cause of loss not listed' && data.otherCauseExplanation && (
                        <div>
                          <span className="font-medium text-muted-foreground">Other Cause Explanation:</span>
                          <p className="text-foreground">{data.otherCauseExplanation}</p>
                        </div>
                      )}
                      {data.vetOrFishExpertDetails && (
                        <div>
                          <span className="font-medium text-muted-foreground">Veterinary Surgeon / Fish Expert Details:</span>
                          <p className="text-foreground">{data.vetOrFishExpertDetails}</p>
                        </div>
                      )}
                    </>
                  )}
                </div>
              </div>

              {/* Section 3: Claim Details */}
              <div className="border rounded-lg p-4">
                <h3 className="font-semibold text-lg mb-3">Claim Details</h3>
                <div className="grid grid-cols-1 gap-4 text-sm">
                  <div>
                    <span className="font-medium text-muted-foreground">Claim Estimate:</span>
                    <p className="text-foreground">₦{data.claimEstimate || 'Not provided'}</p>
                  </div>
                  {data.previousLossParticulars && (
                    <div>
                      <span className="font-medium text-muted-foreground">Previous Loss Particulars:</span>
                      <p className="text-foreground">{data.previousLossParticulars}</p>
                    </div>
                  )}
                  {data.contactDetailsAtLossPremises && (
                    <div>
                      <span className="font-medium text-muted-foreground">Contact Details at Loss Premises:</span>
                      <p className="text-foreground">{data.contactDetailsAtLossPremises}</p>
                    </div>
                  )}
                </div>
              </div>

              {/* Section 4: Data Privacy Policy & Declaration */}
              <div className="border rounded-lg p-4">
                <h3 className="font-semibold text-lg mb-3">Data Privacy Policy & Declaration</h3>
                <div className="grid grid-cols-1 gap-4 text-sm">
                  <div>
                    <span className="font-medium text-muted-foreground">Agreed to Data Privacy:</span>
                    <p className="text-foreground">{data.agreeToDataPrivacy ? 'Yes' : 'No'}</p>
                  </div>
                  <div>
                    <span className="font-medium text-muted-foreground">Declaration Confirmed:</span>
                    <p className="text-foreground">{data.declarationTrue ? 'Yes' : 'No'}</p>
                  </div>
                  <div>
                    <span className="font-medium text-muted-foreground">Full Name (Digital Signature):</span>
                    <p className="text-foreground">{data.signature || 'Not provided'}</p>
                  </div>
                </div>
              </div>
              
              <div className="p-4 bg-warning-soft border border-warning-line rounded-lg">
                <div className="flex items-start space-x-3">
                  <Info className="w-5 h-5 text-warning mt-0.5" />
                  <div>
                    <h3 className="font-semibold text-warning">Important Notice</h3>
                    <p className="text-sm text-warning mt-1">
                      Please review all information carefully before submitting. Once submitted, you cannot modify your claim details.
                    </p>
                  </div>
                </div>
              </div>
            </div>
          );
        }}
      />

      {/* Success Modal */}
      <SuccessModal
        ticketId={submissionTicketId}
        isOpen={showSuccess}
        onClose={closeSuccess}
        title="Claim Submitted Successfully!"
        message="Your Fishery and Fish Farm insurance claim has been submitted and is being processed. You will receive a confirmation email shortly."
      />
    </div>
  );
};

export default FisheryFishFarmClaim;
