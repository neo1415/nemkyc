import React, { useEffect, lazy, Suspense, type ReactElement } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate, useParams } from 'react-router-dom';
import { AuthProvider } from './contexts/AuthContext';
import HelpButton from './components/support/HelpButton';
import { GuestIdentityProvider } from './contexts/GuestIdentityContext';
import { Toaster } from './components/ui/toaster';
import { Toaster as SonnerToaster } from './components/ui/sonner';
import ErrorBoundary from './components/common/ErrorBoundary';
import Layout from './components/layout/Layout';
import Index from './pages/Index';
import { useInactivityTimeout } from './hooks/useInactivityTimeout';
import { useAuth } from './contexts/AuthContext';
import SessionExpiryWarning from './components/auth/SessionExpiryWarning';
import ForcedPasswordGate from './components/auth/ForcedPasswordGate';
import { idleLimitFor } from './utils/sessionPolicy';

// ============= CRITICAL PATH COMPONENTS (Eager Loaded) =============
// These load immediately for best-time user experience
import ProtectedRoute from './components/auth/ProtectedRoute';
import ScrollToTop from './components/layout/ScrollToTop';
import RoleProtectedRoute from './components/auth/RoleProtectedRoute';
import SuperAdminRoute from './components/auth/SuperAdminRoute';
import TwoStepGate from './components/auth/TwoStepGate';
import { PasswordResetGuard } from './components/auth/PasswordResetGuard';
import { rolesFor } from './config/staffAccess';
import { CMS_SUBMISSION_AREAS, cmsListPath, isCmsSubmissionCollection } from './config/cmsSubmissions';
import { usesFormEngine } from './config/formEngineForms';
import type { SmartClaimFormId } from './pages/claims/smartEngine/smartClaimForms';

// Component to handle inactivity timeout (must be inside AuthProvider)
// and shows the two-minute warning before a sign-out for being away.
const InactivityHandler: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user } = useAuth();
  const { warningRemainingMs, staySignedIn, signOutNow } = useInactivityTimeout();
  return (
    <>
      {children}
      <SessionExpiryWarning
        remainingMs={warningRemainingMs}
        awayMinutes={Math.round(idleLimitFor(user?.role) / 60000)}
        onStay={staySignedIn}
        onSignOut={signOutNow}
      />
    </>
  );
};

// ============= LAZY LOADED COMPONENTS =============
// These load on-demand for better performance

// Sign-in, sign-up and the customer dashboard: not needed by the landing page or a form link,
// so they load on demand (audit P-01).
const SignIn = lazy(() => import('./pages/auth/SignIn'));
const SignUp = lazy(() => import('./pages/auth/SignUp'));
const BrokerSignUp = lazy(() => import('./pages/auth/BrokerSignUp'));
const ResetPassword = lazy(() => import('./pages/auth/ResetPassword'));
const ResetPasswordConfirm = lazy(() => import('./pages/auth/ResetPasswordConfirm'));
const UserDashboard = lazy(() => import('./pages/dashboard/UserDashboard'));
const NotFound = lazy(() => import('./pages/NotFound'));
const Unauthorized = lazy(() => import('./pages/Unauthorized'));
const PasswordResetPage = lazy(() => import('./pages/auth/PasswordResetPage'));
const AccountConfirm = lazy(() => import('./pages/auth/AccountConfirm'));

// Admin Dashboard & Pages
const AdminDashboard = lazy(() => import('./pages/dashboard/AdminDashboard'));
const FormPreview = import.meta.env.DEV ? lazy(() => import('./pages/dev/FormPreview')) : null;
// Form CMS: on in development; in production only when VITE_FEATURE_FORM_CMS=true.
const FORM_CMS_ENABLED = import.meta.env.DEV || import.meta.env.VITE_FEATURE_FORM_CMS === 'true';
const FormCmsList = lazy(() => import('./pages/admin/cms/FormCmsList'));
const FormCmsEditor = lazy(() => import('./pages/admin/cms/FormCmsEditor'));
const CmsPublicForm = lazy(() => import('./pages/public/CmsPublicForm'));
const AdminProfile = lazy(() => import('./pages/admin/AdminProfile'));
const AdminHelp = lazy(() => import('./pages/admin/AdminHelp'));
const AdminSettings = lazy(() => import('./pages/admin/AdminSettings'));
const FormViewer = lazy(() => import('./pages/admin/FormViewer'));
const ClaimsQueue = lazy(() => import('./pages/admin/ClaimsQueue'));
const UserFormViewer = lazy(() => import('./pages/dashboard/UserFormViewer'));
const CmsSubmissionViewer = lazy(() => import('./pages/admin/cms/CmsSubmissionViewer'));
const CmsSubmissionsTable = lazy(() => import('./pages/admin/cms/CmsSubmissionsTable'));
const EventsLogPage = lazy(() => import('./pages/admin/EventsLogPage'));
const CorporateCDDViewer = lazy(() => import('./pages/admin/CorporateCDDViewer'));
const PartnersCDDViewer = lazy(() => import('./pages/admin/PartnersCDDViewer'));

// Admin Tables - KYC
const AdminIndividualKYCTable = lazy(() => import('./pages/admin/AdminIndividualKYCTable'));
const AdminCorporateKYCTable = lazy(() => import('./pages/admin/AdminCorporateKYCTable'));

// Admin Tables - NFIU
const AdminIndividualNFIUTable = lazy(() => import('./pages/admin/AdminIndividualNFIUTable'));
const AdminCorporateNFIUTable = lazy(() => import('./pages/admin/AdminCorporateNFIUTable'));

// Admin Tables - CDD
const AdminIndividualCDDTable = lazy(() => import('./pages/admin/AdminIndividualCDDTable'));
const AdminCorporateCDDTable = lazy(() => import('./pages/admin/AdminCorporateCDDTable'));
const AdminAgentsCDDTable = lazy(() => import('./pages/admin/AdminAgentsCDDTable'));
const AdminPartnersCDDTable = lazy(() => import('./pages/admin/AdminPartnersCDDTable'));
const AdminBrokersCDDTable = lazy(() => import('./pages/admin/AdminBrokersCDDTable'));

// Admin Tables - Claims
const AdminMotorClaimsTable = lazy(() => import('./pages/admin/AdminMotorClaimsTable'));
const AdminRentAssuranceClaimsTable = lazy(() => import('./pages/admin/AdminRentAssuranceClaimsTable'));
const AdminMoneyInsuranceClaimsTable = lazy(() => import('./pages/admin/AdminMoneyInsuranceClaimsTable'));
const AdminBurglaryClaimsTable = lazy(() => import('./pages/admin/AdminBurglaryClaimsTable'));
const AdminContractorsPlantMachineryClaimsTable = lazy(() => import('./pages/admin/AdminContractorsPlantMachineryClaimsTable'));
const AdminFidelityGuaranteeClaimsTable = lazy(() => import('./pages/admin/AdminFidelityGuaranteeClaimsTable'));
const AdminFireSpecialPerilsClaimsTable = lazy(() => import('./pages/admin/AdminFireSpecialPerilsClaimsTable'));
const AdminEmployersLiabilityClaimsTable = lazy(() => import('./pages/admin/AdminEmployersLiabilityClaimsTable'));
const AdminAllRiskClaimsTable = lazy(() => import('./pages/admin/AdminAllRiskClaimsTable'));
const AdminProfessionalIndemnityClaimsTable = lazy(() => import('./pages/admin/AdminProfessionalIndemnityClaimsTable'));
const AdminPublicLiabilityClaimsTable = lazy(() => import('./pages/admin/AdminPublicLiabilityClaimsTable'));
const AdminCombinedGPAEmployersLiabilityClaimsTable = lazy(() => import('./pages/admin/AdminCombinedGPAEmployersLiabilityClaimsTable'));
const AdminGroupPersonalAccidentClaimsTable = lazy(() => import('./pages/admin/AdminGroupPersonalAccidentClaimsTable'));
const AdminGoodsInTransitClaimsTable = lazy(() => import('./pages/admin/AdminGoodsInTransitClaimsTable'));

// Admin Tables - NEM Smart Protection Claims
const AdminSmartMotoristProtectionClaimsTable = lazy(() => import('./pages/admin/AdminSmartMotoristProtectionClaimsTable'));
const AdminSmartStudentsProtectionClaimsTable = lazy(() => import('./pages/admin/AdminSmartStudentsProtectionClaimsTable'));
const AdminSmartTravellerProtectionClaimsTable = lazy(() => import('./pages/admin/AdminSmartTravellerProtectionClaimsTable'));
const AdminSmartArtisanProtectionClaimsTable = lazy(() => import('./pages/admin/AdminSmartArtisanProtectionClaimsTable'));
const AdminSmartGenerationZProtectionClaimsTable = lazy(() => import('./pages/admin/AdminSmartGenerationZProtectionClaimsTable'));
const AdminNEMHomeProtectionClaimsTable = lazy(() => import('./pages/admin/AdminNEMHomeProtectionClaimsTable'));

// Admin Tables - NEM Agricultural Claims
const AdminFarmPropertyProduceClaimsTable = lazy(() => import('./pages/admin/AdminFarmPropertyProduceClaimsTable'));
const AdminLivestockClaimsTable = lazy(() => import('./pages/admin/AdminLivestockClaimsTable'));
const AdminPoultryClaimsTable = lazy(() => import('./pages/admin/AdminPoultryClaimsTable'));
const AdminFisheryFishFarmClaimsTable = lazy(() => import('./pages/admin/AdminFisheryFishFarmClaimsTable'));
const AdminYieldIndexClaimsTable = lazy(() => import('./pages/admin/AdminYieldIndexClaimsTable'));
const AdminMultiPerilsCropClaimsTable = lazy(() => import('./pages/admin/AdminMultiPerilsCropClaimsTable'));

const AdminUsersTable = lazy(() => import('./pages/admin/AdminUsersTable'));

// KYC Forms
const KYCForms = lazy(() => import('./pages/kyc/KYCForms'));
const IndividualKYC = lazy(() => import('./pages/kyc/IndividualKYC'));
const CorporateKYC = lazy(() => import('./pages/kyc/CorporateKYC'));

// NFIU Forms
const NFIULanding = lazy(() => import('./pages/nfiu/NFIULanding'));
const IndividualNFIU = lazy(() => import('./pages/nfiu/IndividualNFIU'));
const CorporateNFIU = lazy(() => import('./pages/nfiu/CorporateNFIU'));

// CDD Forms
const CDDForms = lazy(() => import('./pages/cdd/CDDForms'));
const IndividualCDD = lazy(() => import('./pages/cdd/IndividualCDD'));
const CorporateCDD = lazy(() => import('./pages/cdd/CorporateCDD'));
const NaicomCorporateCDD = lazy(() => import('./pages/cdd/NaicomCorporateCDD'));
const PartnersCDD = lazy(() => import('./pages/cdd/PartnersCDD'));
const NaicomPartnersCDD = lazy(() => import('./pages/cdd/NaicomPartnersCDD'));
const AgentsCDD = lazy(() => import('./pages/cdd/AgentsCDD'));
const BrokersCDD = lazy(() => import('./pages/cdd/BrokersCDD'));

// Claims Forms
const ClaimsForms = lazy(() => import('./pages/claims/ClaimsForms'));
const MotorClaim = lazy(() => import('./pages/claims/MotorClaim'));
const ProfessionalIndemnityClaimForm = lazy(() => import('./pages/claims/ProfessionalIndemnityClaimForm'));
const PublicLiabilityClaimForm = lazy(() => import('./pages/claims/PublicLiabilityClaimForm'));
const EmployersLiabilityClaim = lazy(() => import('./pages/claims/EmployersLiabilityClaim'));
const CombinedGPAEmployersLiabilityClaim = lazy(() => import('./pages/claims/CombinedGPAEmployersLiabilityClaim'));
const BurglaryClaimForm = lazy(() => import('./pages/claims/BurglaryClaimForm'));
const GroupPersonalAccidentClaim = lazy(() => import('./pages/claims/GroupPersonalAccidentClaim'));
const FireSpecialPerilsClaim = lazy(() => import('./pages/claims/FireSpecialPerilsClaim'));
const RentAssuranceClaim = lazy(() => import('./pages/claims/RentAssuranceClaim'));
const MoneyInsuranceClaim = lazy(() => import('./pages/claims/MoneyInsuranceClaim'));
const GoodsInTransitClaim = lazy(() => import('./pages/claims/GoodsInTransitClaim'));
const ContractorsPlantMachineryClaim = lazy(() => import('./pages/claims/ContractorsPlantMachineryClaim'));
const AllRiskClaim = lazy(() => import('./pages/claims/AllRiskClaim'));
const FidelityGuaranteeClaim = lazy(() => import('./pages/claims/FidelityGuaranteeClaim'));

// NEM Smart Protection Claims - New claim forms
const SmartMotoristProtectionClaim = lazy(() => import('./pages/claims/SmartMotoristProtectionClaim'));
const SmartStudentsProtectionClaim = lazy(() => import('./pages/claims/SmartStudentsProtectionClaim'));
const SmartTravellerProtectionClaim = lazy(() => import('./pages/claims/SmartTravellerProtectionClaim'));
const SmartArtisanProtectionClaim = lazy(() => import('./pages/claims/SmartArtisanProtectionClaim'));
const SmartGenerationZProtectionClaim = lazy(() => import('./pages/claims/SmartGenerationZProtectionClaim'));
// The same five forms drawn by the form engine, for the ones listed in VITE_FORM_ENGINE_FORMS.
const SmartProtectionClaimEngine = lazy(() => import('./pages/claims/smartEngine/SmartProtectionClaimEngine'));
const smartClaim = (formId: SmartClaimFormId, legacyPage: ReactElement) =>
  usesFormEngine(formId) ? <SmartProtectionClaimEngine formId={formId} /> : legacyPage;
const NEMHomeProtectionClaim = lazy(() => import('./pages/claims/NEMHomeProtectionClaim'));

// NEM Agricultural Claims - Batch 1
const FarmPropertyProduceClaim = lazy(() => import('./pages/claims/FarmPropertyProduceClaim'));
const LivestockClaim = lazy(() => import('./pages/claims/LivestockClaim'));
const PoultryClaim = lazy(() => import('./pages/claims/PoultryClaim'));
const FisheryFishFarmClaim = lazy(() => import('./pages/claims/FisheryFishFarmClaim'));
const YieldIndexInsuranceClaim = lazy(() => import('./pages/claims/YieldIndexInsuranceClaim'));
const MultiPerilsCropClaim = lazy(() => import('./pages/claims/MultiPerilsCropClaim'));

// Remediation Pages
const AdminRemediationBatches = lazy(() => import('./pages/admin/AdminRemediationBatches'));
const AdminRemediationRecords = lazy(() => import('./pages/admin/AdminRemediationRecords'));
const RemediationAuditLogs = lazy(() => import('./pages/admin/RemediationAuditLogs'));

// Identity Collection Pages (New flexible system)
const IdentityListsDashboard = lazy(() => import('./pages/admin/IdentityListsDashboard'));
const IdentityListDetail = lazy(() => import('./pages/admin/IdentityListDetail'));

// Analytics Dashboard
const AdminAnalyticsDashboard = lazy(() => import('./pages/admin/AdminAnalyticsDashboard'));

// Support tickets: the public report form, a customer's own request, and the staff screens
const ReportProblem = lazy(() => import('./pages/support/ReportProblem'));
const SupportRequest = lazy(() => import('./pages/support/SupportRequest'));
const SupportFile = lazy(() => import('./pages/support/SupportFile'));
const AdminSupportTickets = lazy(() => import('./pages/admin/AdminSupportTickets'));
const AdminSupportTicket = lazy(() => import('./pages/admin/AdminSupportTicket'));

// Public Verification Page (no auth required)
const CustomerVerificationPage = lazy(() => import('./pages/public/CustomerVerificationPage'));
const InfoRequestResponse = lazy(() => import('./pages/public/InfoRequestResponse'));

// Loading component for lazy-loaded pages
const PageLoader = () => (
  <div className="flex items-center justify-center min-h-screen">
    <div className="flex flex-col items-center gap-4">
      <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-destructive-strong"></div>
      <p className="text-sm text-muted-foreground">Loading...</p>
    </div>
  </div>
);


/** `/admin/claims/<type>` (old links) -> `/admin/<collection>`, e.g. motor -> motor-claims. */
const LEGACY_CLAIM_PATHS: Record<string, string> = { 'combined-gpa-employers': 'combined-gpa-employers-liability-claims' };
const LegacyClaimsRedirect = () => {
  const { type = '' } = useParams();
  return <Navigate to={`/admin/${LEGACY_CLAIM_PATHS[type] || `${type}-claims`}`} replace />;
};

// Answers to forms made in the Form CMS have their own viewer (questions come from the form's schema).
const StaffSubmissionRoute = () => {
  const { collection } = useParams();
  return isCmsSubmissionCollection(collection) ? <CmsSubmissionViewer mode="staff" /> : <FormViewer />;
};
const CustomerSubmissionRoute = () => {
  const { collection } = useParams();
  return isCmsSubmissionCollection(collection) ? <CmsSubmissionViewer mode="customer" /> : <UserFormViewer />;
};

function App() {
  useEffect(() => {
    // Global error handler for unhandled promise rejections and errors
    const handleError = (event: ErrorEvent | PromiseRejectionEvent) => {
      // Silently handle Lottie animation errors that don't affect functionality
      if (event instanceof ErrorEvent && event.message?.includes('lottie')) {
        console.warn('Lottie animation error suppressed:', event.message);
        event.preventDefault();
        return;
      }
      if ('reason' in event && event.reason?.message?.includes('lottie')) {
        console.warn('Lottie promise rejection suppressed:', event.reason);
        event.preventDefault();
        return;
      }
    };

    window.addEventListener('error', handleError);
    window.addEventListener('unhandledrejection', handleError);

    return () => {
      window.removeEventListener('error', handleError);
      window.removeEventListener('unhandledrejection', handleError);
    };
  }, []);

  return (
    <ErrorBoundary>
      <AuthProvider>
        <GuestIdentityProvider>
        <InactivityHandler>
          <Router>
            <ScrollToTop />
            {/* Help floats in the bottom-right corner of every page (customers, guests and staff). */}
            <HelpButton variant="floating" />
            <Suspense fallback={<PageLoader />}>
              <TwoStepGate>
              <ForcedPasswordGate>
              <Routes>
            {/* Customer identity link (no sign-in). Outside the site layout: the page has its own
                minimal header so the customer sees only the task. */}
            <Route path="verify/:token" element={<CustomerVerificationPage />} />
            {/* "We need more information" link from staff (no sign-in), and the same page for the
                signed-in owner from their dashboard. Own minimal header, like the identity link. */}
            <Route path="respond/:token" element={<InfoRequestResponse />} />
            <Route path="dashboard/requests/:requestId" element={
              <PasswordResetGuard>
                <ProtectedRoute>
                  <InfoRequestResponse />
                </ProtectedRoute>
              </PasswordResetGuard>
            } />
            <Route path="/" element={<Layout />}>
              <Route index element={<Index />} />
              <Route path="signin" element={<SignIn />} />
              <Route path="signup" element={<SignUp />} />
              
              {/* Auth routes with /auth prefix */}
              <Route path="auth/signin" element={<SignIn />} />
              <Route path="auth/signup" element={<SignUp />} />
              <Route path="auth/broker-signup" element={<BrokerSignUp />} />
              <Route path="auth/reset-password" element={<ResetPassword />} />
              
              {/* Password reset confirmation from email link */}
              <Route path="resetpassword" element={<ResetPasswordConfirm />} />

              {/* "Create your account" link a guest asked for after sending a form */}
              <Route path="account/confirm" element={<AccountConfirm />} />
              
              {/* Password Reset Route - Task 17: Authentication Flow Integration */}
              <Route path="auth/password-reset" element={<PasswordResetPage />} />
             
             {/* Stand-alone Form CMS forms (made in the CMS, e.g. from a paper form) */}
             {FORM_CMS_ENABLED && <Route path="/forms/:formId" element={<CmsPublicForm />} />}

             {/* Claims Routes */}
             <Route path="/claims" element={<ClaimsForms />} />
             <Route path="/claims/motor" element={<MotorClaim />} />
             <Route path="/claims/professional-indemnity" element={<ProfessionalIndemnityClaimForm />} />
             <Route path="/claims/public-liability" element={<PublicLiabilityClaimForm />} />
             <Route path="/claims/employers-liability" element={<EmployersLiabilityClaim />} />
             <Route path="/claims/combined-gpa-employers-liability" element={<CombinedGPAEmployersLiabilityClaim />} />
             <Route path="/claims/burglary" element={<BurglaryClaimForm />} />
             <Route path="/claims/group-personal-accident" element={<GroupPersonalAccidentClaim />} />
             <Route path="/claims/fire-special-perils" element={<FireSpecialPerilsClaim />} />
             <Route path="/claims/rent-assurance" element={<RentAssuranceClaim />} />
             <Route path="/claims/money-insurance" element={<MoneyInsuranceClaim />} />
             <Route path="/claims/goods-in-transit" element={<GoodsInTransitClaim />} />
             <Route path="/claims/contractors-plant-machinery" element={<ContractorsPlantMachineryClaim />} />
             <Route path="/claims/all-risk" element={<AllRiskClaim />} />
             <Route path="/claims/fidelity-guarantee" element={<FidelityGuaranteeClaim />} />
             
             {/* NEM Smart Protection Claims Routes */}
             <Route path="/claims/smart-motorist-protection" element={smartClaim('smart-motorist-protection-claim', <SmartMotoristProtectionClaim />)} />
             <Route path="/claims/smart-students-protection" element={smartClaim('smart-students-protection-claim', <SmartStudentsProtectionClaim />)} />
             <Route path="/claims/smart-traveller-protection" element={smartClaim('smart-traveller-protection-claim', <SmartTravellerProtectionClaim />)} />
             <Route path="/claims/smart-artisan-protection" element={smartClaim('smart-artisan-protection-claim', <SmartArtisanProtectionClaim />)} />
             <Route path="/claims/smart-generation-z-protection" element={smartClaim('smart-generation-z-protection-claim', <SmartGenerationZProtectionClaim />)} />
             <Route path="/claims/nem-home-protection" element={<NEMHomeProtectionClaim />} />
             
             {/* NEM Agricultural Claims Routes - Batch 1 */}
             <Route path="/claims/farm-property-produce" element={<FarmPropertyProduceClaim />} />
             <Route path="/claims/livestock" element={<LivestockClaim />} />
             <Route path="/claims/poultry" element={<PoultryClaim />} />
             <Route path="/claims/fishery-fish-farm" element={<FisheryFishFarmClaim />} />
             <Route path="/claims/yield-index-insurance" element={<YieldIndexInsuranceClaim />} />
             <Route path="/claims/multi-perils-crop" element={<MultiPerilsCropClaim />} />
             
             {/* KYC Routes - accessible without authentication */}
             <Route path="kyc" element={<KYCForms />} />
             <Route path="kyc/individual" element={<IndividualKYC />} />
             <Route path="kyc/corporate" element={<CorporateKYC />} />
             
             {/* NFIU Routes - accessible without authentication */}
             <Route path="nfiu" element={<NFIULanding />} />
             <Route path="nfiu/individual" element={<IndividualNFIU />} />
             <Route path="nfiu/corporate" element={<CorporateNFIU />} />
             
             {/* CDD Routes - accessible without authentication */}
             <Route path="cdd" element={<CDDForms />} />
             <Route path="cdd/corporate" element={<CorporateCDD />} />
             <Route path="cdd/naicom-corporate" element={<NaicomCorporateCDD />} />
             <Route path="cdd/partners" element={<PartnersCDD />} />
             <Route path="cdd/naicom-partners" element={<NaicomPartnersCDD />} />
             <Route path="cdd/individual" element={<IndividualCDD />} />
             <Route path="cdd/agents" element={<AgentsCDD />} />
             <Route path="cdd/brokers" element={<BrokersCDD />} />

             
             
             {/* Salvage Presentation - Use standalone HTML at /salvage-presentation.html */}
             
             {/* Protected Routes - Wrapped with PasswordResetGuard (Task 17) */}
             <Route path="dashboard" element={
               <PasswordResetGuard>
                 <ProtectedRoute>
                   <UserDashboard />
                 </ProtectedRoute>
               </PasswordResetGuard>
             } />
             
             {/* User Form Viewer Route */}
             <Route path="submission/:collection/:id" element={
               <PasswordResetGuard>
                 <ProtectedRoute>
                   <CustomerSubmissionRoute />
                 </ProtectedRoute>
               </PasswordResetGuard>
             } />
             
              <Route path="admin" element={
                <PasswordResetGuard>
                  <RoleProtectedRoute allowedRoles={rolesFor('staff')}>
                    <AdminDashboard />
                  </RoleProtectedRoute>
                </PasswordResetGuard>
              } />

           <Route path="admin/profile" element={
             <RoleProtectedRoute allowedRoles={rolesFor('staff')}>
               <AdminProfile />
             </RoleProtectedRoute>
           } />
           <Route path="admin/help" element={
             <RoleProtectedRoute allowedRoles={rolesFor('staff')}>
               <AdminHelp />
             </RoleProtectedRoute>
           } />
           <Route path="admin/settings" element={
             <RoleProtectedRoute allowedRoles={rolesFor('settings')}>
               <AdminSettings />
             </RoleProtectedRoute>
           } />

           {FORM_CMS_ENABLED && <Route path="admin/forms" element={
             <RoleProtectedRoute allowedRoles={rolesFor('staff')}>
               <FormCmsList />
             </RoleProtectedRoute>
           } />}
           {FORM_CMS_ENABLED && <Route path="admin/forms/:formId" element={
             <RoleProtectedRoute allowedRoles={rolesFor('staff')}>
               <FormCmsEditor />
             </RoleProtectedRoute>
           } />}

           <Route path="admin/claims-queue" element={
             <RoleProtectedRoute allowedRoles={rolesFor('claims')}>
               <ClaimsQueue />
             </RoleProtectedRoute>
           } />
          
          {/* Admin Routes - Role-based access */}
          
          {/* New Enhanced Admin Tables */}
          <Route path="admin/motor-claims" element={
            <RoleProtectedRoute allowedRoles={rolesFor('claims')}>
              <AdminMotorClaimsTable />
            </RoleProtectedRoute>
          } />
          
          
          <Route path="admin/agents-cdd" element={
            <RoleProtectedRoute allowedRoles={rolesFor('kycCdd')}>
              <AdminAgentsCDDTable />
            </RoleProtectedRoute>
          } />
          
          <Route path="admin/individual-cdd" element={
            <RoleProtectedRoute allowedRoles={rolesFor('kycCdd')}>
              <AdminIndividualCDDTable />
            </RoleProtectedRoute>
          } />
          
          <Route path="admin/rent-assurance-claims" element={
            <RoleProtectedRoute allowedRoles={rolesFor('claims')}>
              <AdminRentAssuranceClaimsTable />
            </RoleProtectedRoute>
          } />
          
          <Route path="admin/money-insurance-claims" element={
            <RoleProtectedRoute allowedRoles={rolesFor('claims')}>
              <AdminMoneyInsuranceClaimsTable />
            </RoleProtectedRoute>
          } />
          
          <Route path="admin/burglary-claims" element={
            <RoleProtectedRoute allowedRoles={rolesFor('claims')}>
              <AdminBurglaryClaimsTable />
            </RoleProtectedRoute>
          } />
          
          <Route path="admin/contractors-plant-machinery-claims" element={
            <RoleProtectedRoute allowedRoles={rolesFor('claims')}>
              <AdminContractorsPlantMachineryClaimsTable />
            </RoleProtectedRoute>
          } />
          
          <Route path="admin/fidelity-guarantee-claims" element={
            <RoleProtectedRoute allowedRoles={rolesFor('claims')}>
              <AdminFidelityGuaranteeClaimsTable />
            </RoleProtectedRoute>
          } />

          <Route path="admin/fire-special-perils-claims" element={
            <RoleProtectedRoute allowedRoles={rolesFor('claims')}>
              <AdminFireSpecialPerilsClaimsTable />
            </RoleProtectedRoute>
          } />

          <Route path="admin/employers-liability-claims" element={
            <RoleProtectedRoute allowedRoles={rolesFor('claims')}>
              <AdminEmployersLiabilityClaimsTable />
            </RoleProtectedRoute>
          } />

          <Route path="admin/all-risk-claims" element={
            <RoleProtectedRoute allowedRoles={rolesFor('claims')}>
              <AdminAllRiskClaimsTable />
            </RoleProtectedRoute>
          } />

          <Route path="admin/professional-indemnity-claims" element={
            <RoleProtectedRoute allowedRoles={rolesFor('claims')}>
              <AdminProfessionalIndemnityClaimsTable />
            </RoleProtectedRoute>
          } />

          <Route path="admin/public-liability-claims" element={
            <RoleProtectedRoute allowedRoles={rolesFor('claims')}>
              <AdminPublicLiabilityClaimsTable />
            </RoleProtectedRoute>
          } />

          <Route path="admin/combined-gpa-employers-liability-claims" element={
            <RoleProtectedRoute allowedRoles={rolesFor('claims')}>
              <AdminCombinedGPAEmployersLiabilityClaimsTable />
            </RoleProtectedRoute>
          } />

          <Route path="admin/group-personal-accident-claims" element={
            <RoleProtectedRoute allowedRoles={rolesFor('claims')}>
              <AdminGroupPersonalAccidentClaimsTable />
            </RoleProtectedRoute>
          } />

          <Route path="admin/goods-in-transit-claims" element={
            <RoleProtectedRoute allowedRoles={rolesFor('claims')}>
              <AdminGoodsInTransitClaimsTable />
            </RoleProtectedRoute>
          } />

          {/* Admin NEM Smart Protection Claims Routes */}
          <Route path="admin/smart-motorist-protection-claims" element={
            <RoleProtectedRoute allowedRoles={rolesFor('claims')}>
              <AdminSmartMotoristProtectionClaimsTable />
            </RoleProtectedRoute>
          } />

          <Route path="admin/smart-students-protection-claims" element={
            <RoleProtectedRoute allowedRoles={rolesFor('claims')}>
              <AdminSmartStudentsProtectionClaimsTable />
            </RoleProtectedRoute>
          } />

          <Route path="admin/smart-traveller-protection-claims" element={
            <RoleProtectedRoute allowedRoles={rolesFor('claims')}>
              <AdminSmartTravellerProtectionClaimsTable />
            </RoleProtectedRoute>
          } />

          <Route path="admin/smart-artisan-protection-claims" element={
            <RoleProtectedRoute allowedRoles={rolesFor('claims')}>
              <AdminSmartArtisanProtectionClaimsTable />
            </RoleProtectedRoute>
          } />

          <Route path="admin/smart-generation-z-protection-claims" element={
            <RoleProtectedRoute allowedRoles={rolesFor('claims')}>
              <AdminSmartGenerationZProtectionClaimsTable />
            </RoleProtectedRoute>
          } />

          <Route path="admin/nem-home-protection-claims" element={
            <RoleProtectedRoute allowedRoles={rolesFor('claims')}>
              <AdminNEMHomeProtectionClaimsTable />
            </RoleProtectedRoute>
          } />

          {/* Admin NEM Agricultural Claims Routes */}
          <Route path="admin/farm-property-produce-claims" element={
            <RoleProtectedRoute allowedRoles={rolesFor('claims')}>
              <AdminFarmPropertyProduceClaimsTable />
            </RoleProtectedRoute>
          } />

          <Route path="admin/livestock-claims" element={
            <RoleProtectedRoute allowedRoles={rolesFor('claims')}>
              <AdminLivestockClaimsTable />
            </RoleProtectedRoute>
          } />

          <Route path="admin/poultry-claims" element={
            <RoleProtectedRoute allowedRoles={rolesFor('claims')}>
              <AdminPoultryClaimsTable />
            </RoleProtectedRoute>
          } />

          <Route path="admin/fishery-fish-farm-claims" element={
            <RoleProtectedRoute allowedRoles={rolesFor('claims')}>
              <AdminFisheryFishFarmClaimsTable />
            </RoleProtectedRoute>
          } />

          <Route path="admin/yield-index-claims" element={
            <RoleProtectedRoute allowedRoles={rolesFor('claims')}>
              <AdminYieldIndexClaimsTable />
            </RoleProtectedRoute>
          } />

          <Route path="admin/multi-perils-crop-claims" element={
            <RoleProtectedRoute allowedRoles={rolesFor('claims')}>
              <AdminMultiPerilsCropClaimsTable />
            </RoleProtectedRoute>
          } />

          <Route path="admin/kyc/individual" element={
            <RoleProtectedRoute allowedRoles={rolesFor('kycCdd')}>
              <AdminIndividualKYCTable />
            </RoleProtectedRoute>
          } />

          <Route path="admin/kyc/corporate" element={
            <RoleProtectedRoute allowedRoles={rolesFor('kycCdd')}>
              <AdminCorporateKYCTable />
            </RoleProtectedRoute>
          } />

          {/* Admin NFIU Tables */}
          <Route path="admin/nfiu/individual" element={
            <RoleProtectedRoute allowedRoles={rolesFor('kycCdd')}>
              <AdminIndividualNFIUTable />
            </RoleProtectedRoute>
          } />

          <Route path="admin/nfiu/corporate" element={
            <RoleProtectedRoute allowedRoles={rolesFor('kycCdd')}>
              <AdminCorporateNFIUTable />
            </RoleProtectedRoute>
          } />

          {/* Old per-type claim links: the legacy table crashed on string dates and read the wrong
              collections (audit F2/U-02), so they open the working per-type table instead. */}
          <Route path="admin/claims/:type" element={<LegacyClaimsRedirect />} />
          
          
          
          
          
          {/* Individual CDD Admin Tables */}
          <Route path="admin/cdd/individual" element={
            <RoleProtectedRoute allowedRoles={rolesFor('kycCdd')}>
              <AdminIndividualCDDTable />
            </RoleProtectedRoute>
          } />
          
          <Route path="admin/cdd/corporate" element={
            <RoleProtectedRoute allowedRoles={rolesFor('kycCdd')}>
              <AdminCorporateCDDTable />
            </RoleProtectedRoute>
          } />
          
          <Route path="admin/cdd/partners" element={
            <RoleProtectedRoute allowedRoles={rolesFor('kycCdd')}>
              <AdminPartnersCDDTable />
            </RoleProtectedRoute>
          } />
          
          <Route path="admin/cdd/agents" element={
            <RoleProtectedRoute allowedRoles={rolesFor('kycCdd')}>
              <AdminAgentsCDDTable />
            </RoleProtectedRoute>
          } />
          
          <Route path="admin/cdd/brokers" element={
            <RoleProtectedRoute allowedRoles={rolesFor('kycCdd')}>
              <AdminBrokersCDDTable />
            </RoleProtectedRoute>
          } />
          
           <Route path="admin/users" element={
             <RoleProtectedRoute allowedRoles={rolesFor('users')}>
               <AdminUsersTable />
             </RoleProtectedRoute>
           } />
          
          <Route path="admin/form/:collection/:id" element={
            <RoleProtectedRoute allowedRoles={rolesFor('staff')}>
              <StaffSubmissionRoute />
            </RoleProtectedRoute>
          } />

          {CMS_SUBMISSION_AREAS.map(({ area, staffArea }) => (
            <Route key={area} path={cmsListPath(area).slice(1)} element={
              <RoleProtectedRoute allowedRoles={rolesFor(staffArea)}>
                <CmsSubmissionsTable area={area} />
              </RoleProtectedRoute>
            } />
          ))}
          
          <Route path="admin/corporate-cdd/:id" element={
            <RoleProtectedRoute allowedRoles={rolesFor('kycCdd')}>
              <CorporateCDDViewer />
            </RoleProtectedRoute>
          } />
          
          <Route path="admin/form/partners-kyc/:id" element={
            <RoleProtectedRoute allowedRoles={rolesFor('kycCdd')}>
              <PartnersCDDViewer />
            </RoleProtectedRoute>
          } />
          
              <Route path="admin/events-log" element={
                <RoleProtectedRoute allowedRoles={rolesFor('events')}>
                  <EventsLogPage />
                </RoleProtectedRoute>
              } />

          {/* Identity Remediation Routes */}
          <Route path="admin/remediation" element={
            <RoleProtectedRoute allowedRoles={rolesFor('remediation')}>
              <AdminRemediationBatches />
            </RoleProtectedRoute>
          } />
          
          <Route path="admin/remediation/audit-logs" element={
            <RoleProtectedRoute allowedRoles={rolesFor('remediation')}>
              <RemediationAuditLogs />
            </RoleProtectedRoute>
          } />
          
          <Route path="admin/remediation/:batchId" element={
            <RoleProtectedRoute allowedRoles={rolesFor('remediation')}>
              <AdminRemediationRecords />
            </RoleProtectedRoute>
          } />

          {/* Identity Collection Routes (New flexible system) */}
          <Route path="admin/identity" element={
            <RoleProtectedRoute allowedRoles={rolesFor('identity')}>
              <IdentityListsDashboard />
            </RoleProtectedRoute>
          } />
          
          <Route path="admin/identity/:listId" element={
            <RoleProtectedRoute allowedRoles={rolesFor('identity')}>
              <IdentityListDetail />
            </RoleProtectedRoute>
          } />

          {/* Analytics Dashboard - Super Admin Only */}
          <Route path="admin/analytics" element={
            <SuperAdminRoute>
              <AdminAnalyticsDashboard />
            </SuperAdminRoute>
          } />
             
             {FormPreview && <Route path="dev/forms" element={<FormPreview />} />}
             {FormPreview && <Route path="dev/forms/:formId" element={<FormPreview />} />}
             {/* Support tickets: anyone can report a problem; a signed-in person sees their own requests */}
             <Route path="support" element={<ReportProblem />} />
             <Route path="support/file/:token" element={<SupportFile />} />
             <Route path="support/requests/:ref" element={
               <ProtectedRoute>
                 <SupportRequest />
               </ProtectedRoute>
             } />
             <Route path="admin/support" element={
               <RoleProtectedRoute allowedRoles={rolesFor('support')}>
                 <AdminSupportTickets />
               </RoleProtectedRoute>
             } />
             <Route path="admin/support/:ref" element={
               <RoleProtectedRoute allowedRoles={rolesFor('support')}>
                 <AdminSupportTicket />
               </RoleProtectedRoute>
             } />

             <Route path="unauthorized" element={<Unauthorized />} />
             <Route path="*" element={<NotFound />} />
            </Route>
            </Routes>
              </ForcedPasswordGate>
              </TwoStepGate>
          </Suspense>
          <Toaster />
          <SonnerToaster richColors closeButton />
        </Router>
        </InactivityHandler>
        </GuestIdentityProvider>
      </AuthProvider>
    </ErrorBoundary>
  );
}

export default App;
