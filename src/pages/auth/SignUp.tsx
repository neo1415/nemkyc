
import React, { useState, useEffect, useMemo } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import { registerUser } from '../../services/authService';
import { getFormPageUrl } from '../../hooks/useAuthRequiredSubmit';
import { isAdminRole } from '../../utils/roleNormalization';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { PasswordInput } from '../../components/common/PasswordInput';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '../../components/ui/dialog';
import { CheckCircle2, Loader2 } from 'lucide-react';
import { Field, fieldProps, PasswordRules, PasswordsMatch } from '../../components/auth/AuthFields';
import { useToast } from '../../hooks/use-toast';
import AuthLayout, { AuthError, GoogleMark } from '../../components/auth/AuthLayout';

// Password validation rules (must match server-side validation)
const PASSWORD_RULES = {
  minLength: 12,
  requireUppercase: true,
  requireLowercase: true,
  requireNumber: true,
  requireSpecial: true,
  specialChars: '@$!%*?&'
};

// Password validation helper
const validatePassword = (password: string) => {
  return {
    minLength: password.length >= PASSWORD_RULES.minLength,
    hasUppercase: /[A-Z]/.test(password),
    hasLowercase: /[a-z]/.test(password),
    hasNumber: /\d/.test(password),
    hasSpecial: /[@$!%*?&]/.test(password),
  };
};

const isPasswordValid = (password: string) => {
  const checks = validatePassword(password);
  return Object.values(checks).every(Boolean);
};

// Helper function to translate Firebase errors to user-friendly messages
const getErrorMessage = (error: any): string => {
  const errorCode = error?.code || '';
  const errorMessage = error?.message || '';

  // Firebase Auth errors
  if (errorCode === 'auth/email-already-in-use') {
    return 'An account with this email already exists. Please sign in instead or use a different email.';
  }
  if (errorCode === 'auth/invalid-email') {
    return 'Please enter a valid email address.';
  }
  if (errorCode === 'auth/weak-password') {
    return 'Password is too weak. Please use at least 12 characters with uppercase, lowercase, number, and special character.';
  }
  if (errorCode === 'auth/operation-not-allowed') {
    return 'Account creation is currently disabled. Please contact support.';
  }
  if (errorCode === 'auth/network-request-failed') {
    return 'Network connection error. Please check your internet connection and try again.';
  }
  if (errorCode === 'auth/too-many-requests') {
    return 'Too many signup attempts. Please wait a few minutes and try again.';
  }

  // Network and server errors
  if (errorMessage.toLowerCase().includes('network') || errorMessage.toLowerCase().includes('fetch')) {
    return 'Unable to connect to the server. Please check your internet connection and try again.';
  }
  if (errorMessage.toLowerCase().includes('timeout')) {
    return 'The request took too long. Please check your connection and try again.';
  }

  // Backend registration errors
  if (errorMessage.toLowerCase().includes('already exists') || errorMessage.toLowerCase().includes('already in use')) {
    return 'An account with this email already exists. Please sign in instead.';
  }

  // Return the error message as-is if it's already user-friendly (from backend validation)
  if (errorMessage && errorMessage.length > 0 && errorMessage !== 'Registration failed') {
    return errorMessage;
  }

  // Default user-friendly message
  return 'Unable to create your account. Please try again. If the problem persists, contact support.';
};

// Password requirements component
const PasswordRequirements: React.FC<{ password: string; show: boolean }> = ({ password, show }) => {
  const checks = validatePassword(password);
  const allValid = Object.values(checks).every(Boolean);
  
  if (!show || allValid) return null;
  
  const requirements = [
    { key: 'minLength', label: `At least ${PASSWORD_RULES.minLength} characters`, valid: checks.minLength },
    { key: 'hasUppercase', label: 'One uppercase letter (A-Z)', valid: checks.hasUppercase },
    { key: 'hasLowercase', label: 'One lowercase letter (a-z)', valid: checks.hasLowercase },
    { key: 'hasNumber', label: 'One number (0-9)', valid: checks.hasNumber },
    { key: 'hasSpecial', label: `One special character (${PASSWORD_RULES.specialChars})`, valid: checks.hasSpecial },
  ];
  
  return <PasswordRules rules={requirements} />;
};

const SignUp: React.FC = () => {
  const [formData, setFormData] = useState({
    name: '',
    email: '',
    password: '',
    confirmPassword: '',
    dateOfBirth: '',
    userType: '' as '' | 'regular' | 'broker'
  });
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showSuccess, setShowSuccess] = useState(false);
  const [submittedFormType, setSubmittedFormType] = useState('');
  const [shouldRedirect, setShouldRedirect] = useState(false);
  const [showPasswordRules, setShowPasswordRules] = useState(false);
  
  const { user, loading: authLoading, signIn, signInWithGoogle } = useAuth();
  const navigate = useNavigate();
  const { toast } = useToast();
  
  // Memoized password validation
  const passwordValidation = useMemo(() => validatePassword(formData.password), [formData.password]);
  const isPasswordStrong = useMemo(() => isPasswordValid(formData.password), [formData.password]);

  // Handle redirect after successful authentication (similar to SignIn)
  useEffect(() => {
    if (shouldRedirect && user) {
      console.log('🎯 User authenticated after signup, checking for pending submission');
      console.log('🎯 User state:', { uid: user.uid, email: user.email, role: user.role });
      setShouldRedirect(false);
      
      // Check if there's a pending submission - HIGHEST PRIORITY
      const pendingData = sessionStorage.getItem('pendingSubmission');
      if (pendingData) {
        const { formType } = JSON.parse(pendingData);
        console.log('🎯 Pending submission detected, redirecting to form page:', formType);
        
        const formPageUrl = getFormPageUrl(formType);
        navigate(formPageUrl, { replace: true });
        return;
      }
      
      // No pending submission - role-based navigation
      if (isAdminRole(user.role)) {
        console.log('🎯 Admin user detected, redirecting to /admin', { role: user.role });
        navigate('/admin', { replace: true });
      } else {
        console.log('🎯 Regular user, redirecting to homepage', { role: user.role });
        navigate('/dashboard', { replace: true }); // same place as after sign-in (U-07)
      }
    }
  }, [user, shouldRedirect, navigate]);

  // Additional effect to handle when user is already authenticated (e.g., after page refresh)
  // This mirrors the SignIn component behavior
  useEffect(() => {
    if (user && !authLoading) {
      console.log('🎯 User already authenticated on SignUp page, checking for pending submission');
      
      // Check for pending submission first - HIGHEST PRIORITY
      const pendingData = sessionStorage.getItem('pendingSubmission');
      if (pendingData) {
        console.log('🎯 Pending submission detected, redirecting to form page');
        const { formType } = JSON.parse(pendingData);
        const formPageUrl = getFormPageUrl(formType);
        navigate(formPageUrl, { replace: true });
        return;
      }
      
      // No pending submission - role-based navigation
      if (isAdminRole(user.role)) {
        console.log('🎯 Admin user already authenticated, redirecting to /admin', { role: user.role });
        navigate('/admin', { replace: true });
      } else {
        console.log('🎯 Regular user already authenticated, redirecting to homepage', { role: user.role });
        navigate('/dashboard', { replace: true }); // same place as after sign-in (U-07)
      }
    }
  }, [user, authLoading, navigate]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setFieldErrors({});

    // Client-side validation
    const errors: Record<string, string> = {};
    
    // Name validation
    if (!formData.name.trim()) {
      errors.name = 'Full name is required';
    } else if (formData.name.trim().length < 2) {
      errors.name = 'Name must be at least 2 characters';
    }
    
    // Email validation
    if (!formData.email.trim()) {
      errors.email = 'Email is required';
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(formData.email)) {
      errors.email = 'Please enter a valid email address';
    }
    
    // Password validation
    if (!formData.password) {
      errors.password = 'Password is required';
    } else if (!isPasswordStrong) {
      errors.password = 'Password does not meet the requirements';
    }
    
    // Confirm password
    if (formData.password !== formData.confirmPassword) {
      errors.confirmPassword = 'Passwords do not match';
    }
    
    // Date of birth validation - must be 18+
    if (!formData.dateOfBirth) {
      errors.dateOfBirth = 'Date of birth is required';
    } else {
      const birthDate = new Date(formData.dateOfBirth);
      const today = new Date();
      let age = today.getFullYear() - birthDate.getFullYear();
      const monthDiff = today.getMonth() - birthDate.getMonth();
      if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < birthDate.getDate())) {
        age--;
      }
      if (age < 18) {
        errors.dateOfBirth = 'You must be at least 18 years old to register';
      }
    }
    
    // If there are validation errors, show them and stop
    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      // Show the first error as the main error message
      const firstError = Object.values(errors)[0];
      setError(firstError);
      return;
    }

    setIsSubmitting(true);

    try {
      // Use backend registration service to create the account
      const result = await registerUser(
        formData.email,
        formData.password,
        formData.name,
        'user', // default role
        formData.dateOfBirth,
        formData.userType // Pass userType to backend
      );
      
      if (!result.success) {
        // Show the actual error from the backend (already user-friendly)
        const errorMsg = getErrorMessage({ message: result.error });
        setError(errorMsg);
        setIsSubmitting(false);
        return;
      }
      
      // Account created successfully - now sign in the user
      // This is crucial for the pending submission flow to work
      console.log('✅ Account created, now signing in...');
      
      // Small delay to ensure Firestore document is fully written before signing in
      // This prevents race conditions where onAuthStateChanged fires before the document exists
      await new Promise(resolve => setTimeout(resolve, 500));
      
      await signIn(formData.email, formData.password);
      
      // Set flag to trigger redirect after user state updates
      // Don't set isSubmitting to false here - let the redirect happen first
      setShouldRedirect(true);
      
    } catch (err: any) {
      console.error('Sign up error:', err);
      // For unexpected errors, use the error translator
      setError(getErrorMessage(err));
      setIsSubmitting(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setError('');
    setIsSubmitting(true);

    try {
      // Keep using direct Firebase for Google sign-in (as it's already secure)
      await signInWithGoogle();
      
      // Set flag to trigger redirect after user state updates
      // The useEffect will handle checking for pending submissions
      // Don't set isSubmitting to false here - let the redirect happen first
      setShouldRedirect(true);
      
    } catch (err: any) {
      console.error('Google sign up error:', err);
      setError(getErrorMessage(err));
      setIsSubmitting(false);
    }
  };

  const confirmError =
    fieldErrors.confirmPassword ||
    (formData.confirmPassword && formData.password !== formData.confirmPassword ? 'Passwords do not match' : undefined);

  const maxBirthDate = (() => {
    const date = new Date();
    date.setFullYear(date.getFullYear() - 18);
    return date.toISOString().split('T')[0];
  })();

  return (
    <AuthLayout
      title="Create your account"
      description="You'll use it to make claims, follow their progress and pick up saved forms."
      footer={
        <p>
          Already have an account?{' '}
          <Link to="/auth/signin" className="font-semibold text-primary hover:underline">
            Sign in
          </Link>
        </p>
      }
    >
      {error && <AuthError>{error}</AuthError>}

      <form onSubmit={handleSubmit} className="space-y-5" noValidate>
        <Field id="name" label="Full name" error={fieldErrors.name}>
          <Input
            id="name"
            type="text"
            autoComplete="name"
            value={formData.name}
            onChange={(e) => {
              setFormData({ ...formData, name: e.target.value });
              if (fieldErrors.name) setFieldErrors(prev => ({ ...prev, name: '' }));
            }}
            required
            {...fieldProps('name', fieldErrors.name)}
          />
        </Field>

        <Field id="email" label="Email" error={fieldErrors.email}>
          <Input
            id="email"
            type="email"
            autoComplete="email"
            inputMode="email"
            value={formData.email}
            onChange={(e) => {
              setFormData({ ...formData, email: e.target.value });
              if (fieldErrors.email) setFieldErrors(prev => ({ ...prev, email: '' }));
            }}
            required
            {...fieldProps('email', fieldErrors.email)}
          />
        </Field>

        <Field id="dateOfBirth" label="Date of birth" hint="You must be 18 or older." error={fieldErrors.dateOfBirth}>
          <Input
            id="dateOfBirth"
            type="date"
            autoComplete="bday"
            value={formData.dateOfBirth}
            onChange={(e) => {
              setFormData({ ...formData, dateOfBirth: e.target.value });
              if (fieldErrors.dateOfBirth) setFieldErrors(prev => ({ ...prev, dateOfBirth: '' }));
            }}
            required
            max={maxBirthDate}
            {...fieldProps('dateOfBirth', fieldErrors.dateOfBirth, true)}
          />
        </Field>

        {/* User type selection is hidden; formData.userType is still sent (empty) to the backend. */}

        <Field id="password" label="Password" error={fieldErrors.password}>
          <PasswordInput
            id="password"
            autoComplete="new-password"
            value={formData.password}
            onChange={(e) => {
              setFormData({ ...formData, password: e.target.value });
              if (fieldErrors.password) setFieldErrors(prev => ({ ...prev, password: '' }));
            }}
            onFocus={() => setShowPasswordRules(true)}
            required
            {...fieldProps('password', fieldErrors.password)}
            aria-describedby={[fieldErrors.password ? 'password-error' : '', showPasswordRules ? 'password-rules' : ''].filter(Boolean).join(' ') || undefined}
          />
          <PasswordRequirements password={formData.password} show={showPasswordRules} />
        </Field>

        <Field id="confirmPassword" label="Type the password again" error={confirmError}>
          <PasswordInput
            id="confirmPassword"
            autoComplete="new-password"
            value={formData.confirmPassword}
            onChange={(e) => {
              setFormData({ ...formData, confirmPassword: e.target.value });
              if (fieldErrors.confirmPassword) setFieldErrors(prev => ({ ...prev, confirmPassword: '' }));
            }}
            required
            {...fieldProps('confirmPassword', confirmError)}
          />
          {formData.confirmPassword && formData.password === formData.confirmPassword && <PasswordsMatch />}
        </Field>

        <Button type="submit" size="lg" className="w-full" disabled={isSubmitting}>
          {isSubmitting ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden />
              Creating your account…
            </>
          ) : (
            'Create account'
          )}
        </Button>
      </form>

      <div className="my-6 flex items-center gap-3 text-sm text-[#8a7d7a]">
        <span className="h-px flex-1 bg-[#ece3df]" />
        or
        <span className="h-px flex-1 bg-[#ece3df]" />
      </div>

      <Button variant="outline" size="lg" onClick={handleGoogleSignIn} disabled={isSubmitting} className="w-full">
        <GoogleMark />
        Continue with Google
      </Button>

      {/* Success Dialog */}
      <Dialog open={showSuccess} onOpenChange={() => {}}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <div className="flex items-center justify-center mb-4">
              <CheckCircle2 className="h-12 w-12 text-green-600" />
            </div>
            <DialogTitle className="text-center">Form Submitted Successfully!</DialogTitle>
            <DialogDescription className="text-center">
              Your {submittedFormType} has been submitted successfully. Confirmation emails have been sent to the relevant departments.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col space-y-4 pt-4">
            <Button 
              onClick={() => {
                setShowSuccess(false);
                
                // Navigate based on user role from context
                if (user?.role && ['admin', 'super admin', 'compliance', 'claims'].includes(user.role)) {
                  navigate('/admin');
                } else {
                  navigate('/dashboard');
                }
              }}
              className="w-full"
            >
              Go to Dashboard
            </Button>
            <Button 
              variant="outline" 
              onClick={() => {
                setShowSuccess(false);
                navigate(-1);
              }}
              className="w-full"
            >
              Back to Form
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </AuthLayout>
  );
};

export default SignUp;
