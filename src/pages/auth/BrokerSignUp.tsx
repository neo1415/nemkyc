import React, { useState, useEffect, useMemo } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import { registerUser } from '../../services/authService';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { PasswordInput } from '../../components/common/PasswordInput';
import { Loader2 } from 'lucide-react';
import AuthLayout, { AuthError } from '../../components/auth/AuthLayout';
import { Field, fieldProps, PasswordRules, PasswordsMatch } from '../../components/auth/AuthFields';
import { hasAnyRole } from '../../utils/roleNormalization';

// Roles that may open the identity upload page.
const IDENTITY_ROLES = ['broker', 'admin', 'compliance', 'super admin'];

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

const BrokerSignUp: React.FC = () => {
  const [formData, setFormData] = useState({
    name: '',
    email: '',
    password: '',
    confirmPassword: '',
    dateOfBirth: '',
  });
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [shouldRedirect, setShouldRedirect] = useState(false);
  const [requestSent, setRequestSent] = useState(false);
  const [showPasswordRules, setShowPasswordRules] = useState(false);
  
  const { user, loading: authLoading, signIn } = useAuth();
  const navigate = useNavigate();
  
  // Memoized password validation
  const passwordValidation = useMemo(() => validatePassword(formData.password), [formData.password]);
  const isPasswordStrong = useMemo(() => isPasswordValid(formData.password), [formData.password]);

  // A new broker account starts as an ordinary user until an administrator
  // grants the request (L-12). Only people who can already open the identity
  // page are sent there; everyone else sees that the request is waiting.
  const canUseIdentity = !!user && hasAnyRole(user.role, IDENTITY_ROLES);

  useEffect(() => {
    if (shouldRedirect && user) setShouldRedirect(false);
  }, [user, shouldRedirect]);

  useEffect(() => {
    if (user && !authLoading && canUseIdentity) {
      navigate('/admin/identity', { replace: true, state: { openUploadDialog: true } });
    }
  }, [user, authLoading, canUseIdentity, navigate]);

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
    
    // Date of incorporation validation
    if (!formData.dateOfBirth) {
      errors.dateOfBirth = 'Date of incorporation is required';
    } else {
      const incorporationDate = new Date(formData.dateOfBirth);
      const today = new Date();
      if (incorporationDate > today) {
        errors.dateOfBirth = 'Date of incorporation cannot be in the future';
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
      // Use backend registration service to create the account with BROKER role
      const result = await registerUser(
        formData.email,
        formData.password,
        formData.name,
        'user', // default role (backend will handle broker assignment)
        formData.dateOfBirth,
        'broker' // Pass broker userType to backend
      );
      
      if (!result.success) {
        // Show the actual error from the backend (already user-friendly)
        const errorMsg = getErrorMessage({ message: result.error });
        setError(errorMsg);
        setIsSubmitting(false);
        return;
      }
      
      // Account created successfully - now sign in the user
      setRequestSent(true);
      
      // Small delay to ensure Firestore document is fully written before signing in
      await new Promise(resolve => setTimeout(resolve, 500));
      
      await signIn(formData.email, formData.password);
      
      // Set flag to trigger redirect after user state updates
      setShouldRedirect(true);
      
    } catch (err: any) {
      console.error('Broker sign up error:', err);
      setError(getErrorMessage(err));
      setIsSubmitting(false);
    }
  };

  if (user && !authLoading && !canUseIdentity) {
    return (
      <AuthLayout narrow title={requestSent ? 'Broker request received' : 'Broker access needed'}>
        <div data-testid="broker-request-pending" className="space-y-4 text-[15px] text-[#3d3534]">
          <p>
            {requestSent
              ? 'Your account is ready. An administrator will review your request for broker access.'
              : 'You are signed in, but your account does not have broker access yet. An administrator grants it.'}
          </p>
          <p className="text-[#5b5150]">
            Until then you can fill in forms as a regular user. Once broker access is granted, you will be able to
            upload customer lists for identity checks.
          </p>
          <Button size="lg" className="w-full" onClick={() => navigate('/dashboard', { replace: true })}>
            Go to your dashboard
          </Button>
        </div>
      </AuthLayout>
    );
  }

  const confirmError =
    fieldErrors.confirmPassword ||
    (formData.confirmPassword && formData.password !== formData.confirmPassword ? 'Passwords do not match' : undefined);

  return (
    <AuthLayout
      title="Broker account"
      description="Create an account to upload customer lists for identity checks. An administrator confirms broker access before you can use it."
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
            disabled={isSubmitting}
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
            disabled={isSubmitting}
            {...fieldProps('email', fieldErrors.email)}
          />
        </Field>

        <Field id="dateOfBirth" label="Date of incorporation" hint="The date your company was incorporated." error={fieldErrors.dateOfBirth}>
          <Input
            id="dateOfBirth"
            type="date"
            value={formData.dateOfBirth}
            onChange={(e) => {
              setFormData({ ...formData, dateOfBirth: e.target.value });
              if (fieldErrors.dateOfBirth) setFieldErrors(prev => ({ ...prev, dateOfBirth: '' }));
            }}
            required
            disabled={isSubmitting}
            max={new Date().toISOString().split('T')[0]}
            {...fieldProps('dateOfBirth', fieldErrors.dateOfBirth, true)}
          />
        </Field>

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
            disabled={isSubmitting}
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
            disabled={isSubmitting}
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
            'Create broker account'
          )}
        </Button>
      </form>
    </AuthLayout>
  );
};

export default BrokerSignUp;
