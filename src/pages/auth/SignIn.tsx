import React, { useState, useEffect } from 'react';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import { getFormPageUrl, hasPendingSubmission } from '../../hooks/useAuthRequiredSubmit';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { PasswordInput } from '../../components/common/PasswordInput';
import { Label } from '../../components/ui/label';
import { Loader2 } from 'lucide-react';
import { isAdminRole, rolesMatch } from '../../utils/roleNormalization';
import EmailVerificationModal from '../../components/auth/EmailVerificationModal';
import AuthLayout, { AuthError, GoogleMark } from '../../components/auth/AuthLayout';
import { takeReturnAfterSignIn } from '../../utils/sessionPolicy';

function resolvePostAuthRedirect(redirectParam: string | null): string | null {
  if (!redirectParam || redirectParam === 'dashboard') {
    return redirectParam === 'dashboard' ? '/dashboard' : null;
  }

  let candidate = redirectParam;
  try {
    candidate = decodeURIComponent(redirectParam);
  } catch {
    candidate = redirectParam;
  }

  if (!candidate.startsWith('/')) {
    candidate = `/${candidate}`;
  }

  if (!candidate.startsWith('/') || candidate.startsWith('//') || candidate.includes('://')) {
    return null;
  }

  return candidate;
}

// Helper function to translate Firebase errors to user-friendly messages
const getErrorMessage = (error: any): string => {
  // Handle nested error structure from Firebase
  const errorCode = error?.code || error?.value?.code || '';
  const errorMessage = error?.message || error?.value?.message || '';

  console.log('Processing error:', { errorCode, errorMessage, fullError: error });

  // Firebase Auth errors
  if (errorCode === 'auth/temporary-password-expired') {
    return 'Your temporary password has expired. Ask an admin to send you a new one.';
  }
  if (errorCode === 'auth/invalid-credential' || errorCode === 'auth/wrong-password') {
    return 'The email or password you entered is incorrect. Please try again.';
  }
  if (errorCode === 'auth/user-not-found') {
    return 'No account found with this email address. Please check your email or sign up for a new account.';
  }
  if (errorCode === 'auth/invalid-email') {
    return 'Please enter a valid email address.';
  }
  if (errorCode === 'auth/user-disabled') {
    return 'This account has been disabled. Please contact support for assistance.';
  }
  if (errorCode === 'auth/too-many-requests') {
    return 'Too many failed login attempts. Please wait a few minutes and try again, or reset your password.';
  }
  if (errorCode === 'auth/network-request-failed') {
    return 'Network connection error. Please check your internet connection and try again.';
  }
  if (errorCode === 'auth/operation-not-allowed') {
    return 'This sign-in method is not enabled. Please contact support.';
  }

  // Network and server errors
  if (errorMessage.toLowerCase().includes('network') || errorMessage.toLowerCase().includes('fetch')) {
    return 'Unable to connect to the server. Please check your internet connection and try again.';
  }
  if (errorMessage.toLowerCase().includes('timeout')) {
    return 'The request took too long. Please check your connection and try again.';
  }

  // Default user-friendly message
  return 'Unable to sign in. Please check your credentials and try again. If the problem persists, contact support.';
};

const SignIn: React.FC = () => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [shouldRedirect, setShouldRedirect] = useState(false);
  const [loginError, setLoginError] = useState(false);
  
  const { 
    user, 
    signIn, 
    signInWithGoogle, 
    mfaRequired, 
    mfaEnrollmentRequired, 
    emailVerificationRequired,
    sendVerificationEmail,
    checkEmailVerification
  } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  
  // Check for redirect parameter from URL (e.g., from email link)
  const searchParams = new URLSearchParams(location.search);
  const redirectParam = searchParams.get('redirect');
  // Signed out after being away (hooks/useInactivityTimeout.ts): say so, calmly.
  const signedOutIdle = searchParams.get('reason') === 'idle';
  
  const from = location.state?.from?.pathname || '/dashboard';

  // Handle redirect after successful authentication and user state update
  useEffect(() => {
    if (shouldRedirect && user) {
      console.log('🎯 Redirecting user:', user.role);
      setShouldRedirect(false);

      if (user.mustChangePassword) {
        navigate('/auth/password-reset', { replace: true });
        return;
      }
      
      // Check if there's a pending submission - HIGHEST PRIORITY
      const pendingData = sessionStorage.getItem('pendingSubmission');
      if (pendingData) {
        console.log('🎯 Pending submission detected, redirecting to form page');
        const { formType } = JSON.parse(pendingData);
        const formPageUrl = getFormPageUrl(formType);
        
        // Redirect to form page - the form will handle submission processing
        navigate(formPageUrl, { replace: true });
        return;
      }

      // Check for redirect parameter (e.g., from email deep link)
      const secureRedirect = resolvePostAuthRedirect(redirectParam);
      if (secureRedirect) {
        console.log('🎯 Redirect parameter detected, redirecting to:', secureRedirect);
        navigate(secureRedirect, { replace: true });
        return;
      }

      // Signed out while away from a form: back to the same form, carrying on from the saved draft.
      const returnTo = takeReturnAfterSignIn();
      if (returnTo) {
        navigate(returnTo.path, { replace: true, state: returnTo.formType ? { resumeDraft: returnTo.formType } : undefined });
        return;
      }

      // Role-based navigation
      if (user.role === 'broker') {
        console.log('🎯 Broker user detected, redirecting to /admin/identity with upload dialog');
        navigate('/admin/identity', { replace: true, state: { openUploadDialog: true } });
      } else if (rolesMatch(user.role, 'admin') || rolesMatch(user.role, 'super admin') || rolesMatch(user.role, 'compliance') || rolesMatch(user.role, 'claims')) {
        console.log('🎯 Admin/Compliance/Claims user detected, redirecting to /admin');
        navigate('/admin', { replace: true });
      } else if (isAdminRole(user.role)) {
        console.log('🎯 Other admin user detected, redirecting to /admin', { role: user.role });
        navigate('/admin', { replace: true });
      } else {
        console.log('🎯 Regular user, redirecting to /dashboard', { role: user.role });
        navigate('/dashboard', { replace: true });
      }
    }
  }, [user, shouldRedirect, navigate, from, redirectParam]);

  // Additional effect to handle immediate redirect when user is already authenticated
  useEffect(() => {
    // Don't redirect if there was a login error
    if (user && !loading && !mfaRequired && !mfaEnrollmentRequired && !emailVerificationRequired && !loginError) {
      console.log('🎯 User already authenticated, checking for redirect');
      
      // PRIORITY 1: Check if user must change password
      if (user.mustChangePassword) {
        console.log('🔐 User must change password, redirecting to password reset page');
        navigate('/auth/password-reset', { replace: true });
        return;
      }
      
      // PRIORITY 2: Check for pending submission
      const pendingData = sessionStorage.getItem('pendingSubmission');
      if (pendingData) {
        console.log('🎯 Pending submission detected, redirecting to form page');
        const { formType } = JSON.parse(pendingData);
        const formPageUrl = getFormPageUrl(formType);
        
        // Redirect to form page - the form will handle submission processing
        navigate(formPageUrl, { replace: true });
        return;
      }
      
      // PRIORITY 3: Check for redirect parameter (e.g., from email deep link)
      const secureRedirect = resolvePostAuthRedirect(redirectParam);
      if (secureRedirect) {
        console.log('🎯 Redirect parameter detected, redirecting to:', secureRedirect);
        navigate(secureRedirect, { replace: true });
        return;
      }

      // Signed out while away from a form: back to the same form, carrying on from the saved draft.
      const returnTo = takeReturnAfterSignIn();
      if (returnTo) {
        navigate(returnTo.path, { replace: true, state: returnTo.formType ? { resumeDraft: returnTo.formType } : undefined });
        return;
      }
      
      // PRIORITY 4: Role-based navigation
      if (user.role === 'broker') {
        console.log('🎯 Broker user already authenticated, redirecting to /admin/identity with upload dialog');
        navigate('/admin/identity', { replace: true, state: { openUploadDialog: true } });
      } else if (rolesMatch(user.role, 'admin') || rolesMatch(user.role, 'super admin') || rolesMatch(user.role, 'compliance') || rolesMatch(user.role, 'claims')) {
        console.log('🎯 Admin/Compliance/Claims user already authenticated, redirecting to /admin');
        navigate('/admin', { replace: true });
      } else if (isAdminRole(user.role)) {
        console.log('🎯 Other admin user already authenticated, redirecting to /admin', { role: user.role });
        navigate('/admin', { replace: true });
      } else {
        console.log('🎯 Regular user already authenticated, redirecting to /dashboard', { role: user.role });
        navigate('/dashboard', { replace: true });
      }
    }
  }, [user, loading, mfaRequired, mfaEnrollmentRequired, emailVerificationRequired, loginError, navigate, redirectParam]);

  // Persisted auth error handling - show after redirects
  useEffect(() => {
    const authErr = sessionStorage.getItem('authError');
    const submissionErr = sessionStorage.getItem('submissionError');
    const message = submissionErr || authErr;
    if (message) {
      // Shown once, in the form (not also as a toast).
      setError(message);
      setLoginError(true);
      sessionStorage.removeItem('authError');
      sessionStorage.removeItem('submissionError');
    }
  }, []);

  // Note: getFormPageUrl is imported from useAuthRequiredSubmit hook

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    
    // Clear any previous errors and reset error flag
    setError('');
    setLoginError(false);
    
    // Client-side validation
    if (!email || !password) {
      setError('Please enter both email and password.');
      setLoginError(true);
      return;
    }

    if (!email.includes('@')) {
      setError('Please enter a valid email address.');
      setLoginError(true);
      return;
    }

    setLoading(true);

    try {
      // Use AuthContext signIn method - this will handle the Firebase signIn and backend token exchange
      await signIn(email, password);
      
      // The signIn method will handle MFA flows automatically via AuthContext
      // If we reach here and no MFA/email verification is required, authentication was successful
      if (!mfaRequired && !mfaEnrollmentRequired && !emailVerificationRequired) {
        console.log('🚀 Sign in successful, setting redirect flag');
        // Clear error flag on successful login
        setLoginError(false);
        // Set flag to trigger redirect after user state is updated
        setShouldRedirect(true);
      } else {
        console.log('🔒 MFA/Email verification required:', { mfaRequired, mfaEnrollmentRequired, emailVerificationRequired });
      }
      setLoading(false);
      // If MFA or email verification is required, the modal will handle the flow
      
    } catch (err: any) {
      setLoading(false);
      setLoginError(true); // Mark that a login error occurred
      console.error('Sign in error:', err);
      const friendlyError = getErrorMessage(err);
      console.log('Friendly error message:', friendlyError);
      // Shown once, in the form. It used to be shown three times: here, as a toast, and again
      // from sessionStorage when the page was remounted by the auth loading state.
      setError(friendlyError);
    }
  };

  const handleGoogleSignIn = async () => {
    setError('');
    setLoginError(false);
    setLoading(true);

    try {
      // Keep using direct Firebase for Google sign-in (as it's already secure)
      await signInWithGoogle();
      
      // If no MFA or email verification is required, set flag to trigger redirect after user state is updated
      if (!mfaRequired && !mfaEnrollmentRequired && !emailVerificationRequired) {
        setLoginError(false);
        setShouldRedirect(true);
      }
      setLoading(false);
      
    } catch (err: any) {
      setLoading(false);
      setLoginError(true);
      console.error('Google sign in error:', err);
      const friendlyError = getErrorMessage(err);
      setError(friendlyError);
    }
  };

  return (
    <AuthLayout
      title="Sign in"
      description="Use the email and password you signed up with."
      footer={
        <p>
          New to NEM Forms?{' '}
          <Link to="/auth/signup" className="font-semibold text-primary hover:underline">
            Create an account
          </Link>
        </p>
      }
    >
      {error && <AuthError>{error}</AuthError>}
      {signedOutIdle && !error && (
        <p role="status" className="rounded-xl border border-[#ece3df] bg-white p-3 text-sm text-[#5b5150]">
          You were signed out because you were away for a while. Your answers are saved on this device. Sign in to carry on where you left off.
        </p>
      )}

      <form onSubmit={handleSubmit} className="space-y-5" noValidate>
        <div className="space-y-2">
          <Label htmlFor="email" className="text-[15px] font-medium">Email</Label>
          <Input
            id="email"
            type="email"
            autoComplete="email"
            inputMode="email"
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              if (error) setError(''); // Clear error when user starts typing
            }}
            required
            disabled={loading}
            aria-invalid={Boolean(error) || undefined}
            className="h-12 text-base"
          />
        </div>

        <div className="space-y-2">
          <div className="flex items-baseline justify-between gap-4">
            <Label htmlFor="password" className="text-[15px] font-medium">Password</Label>
            <Link to="/auth/reset-password" className="text-sm font-semibold text-primary hover:underline">
              Forgot password?
            </Link>
          </div>
          <PasswordInput
            id="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              if (error) setError(''); // Clear error when user starts typing
            }}
            required
            disabled={loading}
            aria-invalid={Boolean(error) || undefined}
            className="h-12 text-base"
          />
        </div>

        <Button type="submit" size="lg" className="w-full" disabled={loading}>
          {loading ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden />
              Signing in…
            </>
          ) : (
            'Sign in'
          )}
        </Button>
      </form>

      <div className="my-6 flex items-center gap-3 text-sm text-[#8a7d7a]">
        <span className="h-px flex-1 bg-[#ece3df]" />
        or
        <span className="h-px flex-1 bg-[#ece3df]" />
      </div>

      <Button variant="outline" size="lg" onClick={handleGoogleSignIn} disabled={loading} className="w-full">
        <GoogleMark />
        Continue with Google
      </Button>

      {/* Email Verification Modal */}
      <EmailVerificationModal
        open={emailVerificationRequired}
        onClose={() => {}}
        email={email}
        onResendVerification={sendVerificationEmail}
        onCheckVerification={checkEmailVerification}
      />
    </AuthLayout>
  );
};

export default SignIn;
