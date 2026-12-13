/**
 * Create User Modal Component
 * 
 * Modal dialog for super admins to create new user accounts.
 * Includes form validation, loading states, and error handling.
 */

import React, { useState, useEffect } from 'react';
import {
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  DialogContentText,
  Button,
  TextField,
  MenuItem,
  Box,
  CircularProgress,
  Alert,
} from '@mui/material';
import { toast } from 'sonner';
import { createUser, type CreateUserRequest, type UserRole } from '../../services/userManagementService';
import { ClaimAccessSelector } from './ClaimAccessSelector';

interface CreateUserModalProps {
  open: boolean;
  onClose: () => void;
  onSuccess: () => void;
}

interface FormErrors {
  fullName?: string;
  email?: string;
  role?: string;
  claimAccess?: string;
  general?: string;
}

const AVAILABLE_ROLES: UserRole[] = [
  'default',
  'broker',
  'admin',
  'compliance',
  'claims',
  'super admin',
];

export function CreateUserModal({ open, onClose, onSuccess }: CreateUserModalProps) {
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<UserRole | ''>('');
  const [claimAccessAll, setClaimAccessAll] = useState(true);
  const [assignedClaimCollections, setAssignedClaimCollections] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [errors, setErrors] = useState<FormErrors>({});
  const [touched, setTouched] = useState({
    fullName: false,
    email: false,
    role: false,
  });

  // Reset form when modal opens/closes
  useEffect(() => {
    if (!open) {
      // Clear form after modal closes
      setTimeout(() => {
        setFullName('');
        setEmail('');
        setRole('');
        setClaimAccessAll(true);
        setAssignedClaimCollections([]);
        setErrors({});
        setTouched({
          fullName: false,
          email: false,
          role: false,
        });
      }, 300); // Wait for close animation
    }
  }, [open]);

  // Validate individual field
  const validateField = (field: 'fullName' | 'email' | 'role', value: string): string | undefined => {
    switch (field) {
      case 'fullName':
        if (!value.trim()) {
          return 'Enter their full name';
        }
        return undefined;

      case 'email':
        if (!value.trim()) {
          return 'Enter their email address';
        }
        // Basic email format validation
        const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
        if (!emailRegex.test(value)) {
          return 'Enter a valid email address, like name@example.com';
        }
        return undefined;

      case 'role':
        if (!value) {
          return 'Choose a role';
        }
        return undefined;

      default:
        return undefined;
    }
  };

  // Handle field blur (mark as touched and validate)
  const handleBlur = (field: 'fullName' | 'email' | 'role') => {
    setTouched((prev) => ({ ...prev, [field]: true }));
    
    let value: string;
    switch (field) {
      case 'fullName':
        value = fullName;
        break;
      case 'email':
        value = email;
        break;
      case 'role':
        value = role;
        break;
    }
    
    const error = validateField(field, value);
    setErrors((prev) => ({ ...prev, [field]: error }));
  };

  // Handle field change
  const handleChange = (field: 'fullName' | 'email' | 'role', value: string) => {
    // Update value
    switch (field) {
      case 'fullName':
        setFullName(value);
        break;
      case 'email':
        setEmail(value);
        break;
      case 'role':
        setRole(value as UserRole);
        if (value !== 'claims') {
          setClaimAccessAll(true);
          setAssignedClaimCollections([]);
        }
        break;
    }

    // Clear general error when user starts typing
    if (errors.general) {
      setErrors((prev) => ({ ...prev, general: undefined }));
    }

    // Validate if field has been touched
    if (touched[field]) {
      const error = validateField(field, value);
      setErrors((prev) => ({ ...prev, [field]: error }));
    }
  };

  // Check if form is valid
  const isFormValid = (): boolean => {
    const fullNameError = validateField('fullName', fullName);
    const emailError = validateField('email', email);
    const roleError = validateField('role', role);
    const claimAccessError = role === 'claims' && !claimAccessAll && assignedClaimCollections.length === 0
      ? 'Select at least one claim type or enable full claim access.'
      : undefined;

    return !fullNameError && !emailError && !roleError && !claimAccessError;
  };

  // Handle form submission
  const handleSubmit = async () => {
    // Mark all fields as touched
    setTouched({
      fullName: true,
      email: true,
      role: true,
    });

    // Validate all fields
    const fullNameError = validateField('fullName', fullName);
    const emailError = validateField('email', email);
    const roleError = validateField('role', role);
    const claimAccessError = role === 'claims' && !claimAccessAll && assignedClaimCollections.length === 0
      ? 'Select at least one claim type or enable full claim access.'
      : undefined;

    setErrors({
      fullName: fullNameError,
      email: emailError,
      role: roleError,
      claimAccess: claimAccessError,
    });

    // Stop if validation fails
    if (fullNameError || emailError || roleError || claimAccessError) {
      return;
    }

    setLoading(true);

    try {
      const data: CreateUserRequest = {
        fullName: fullName.trim(),
        email: email.trim().toLowerCase(),
        role: role as UserRole,
        ...(role === 'claims' ? {
          claimAccessAll,
          assignedClaimCollections
        } : {})
      };

      const response = await createUser(data);

      if (response.success) {
        // Show success message
        toast.success(`Account created. We sent a welcome email to ${data.email}.`);
        
        // Call onSuccess callback
        onSuccess();
        
        // Close modal after 2 seconds
        setTimeout(() => {
          onClose();
        }, 2000);
      } else {
        // Display error from API
        setErrors({
          general: response.error || 'The account wasn’t created. Check the details and try again.',
        });
      }
    } catch (error) {
      console.error('Error creating user:', error);
      setErrors({
        general: 'Something went wrong and the account wasn’t created. Try again.',
      });
    } finally {
      setLoading(false);
    }
  };

  // Handle close
  const handleClose = () => {
    if (!loading) {
      onClose();
    }
  };

  return (
    <Dialog open={open} onClose={handleClose} maxWidth="sm" fullWidth aria-labelledby="create-user-title" aria-describedby="create-user-description">
      <DialogTitle id="create-user-title" sx={{ pb: 0.5 }}>
        Create user
      </DialogTitle>
      <DialogContent>
        <DialogContentText id="create-user-description" sx={{ fontSize: 14, mb: 2.5 }}>
          We email them a temporary password, which they change the first time they sign in.
        </DialogContentText>
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.5, pt: 1 }}>
          {errors.general && (
            <Alert severity="error">
              {errors.general}
            </Alert>
          )}

          <TextField
            label="Full name"
            value={fullName}
            onChange={(e) => handleChange('fullName', e.target.value)}
            onBlur={() => handleBlur('fullName')}
            error={touched.fullName && !!errors.fullName}
            helperText={touched.fullName && errors.fullName}
            fullWidth
            required
            disabled={loading}
            autoFocus
            autoComplete="off"
          />

          <TextField
            label="Email"
            type="email"
            value={email}
            onChange={(e) => handleChange('email', e.target.value)}
            onBlur={() => handleBlur('email')}
            error={touched.email && !!errors.email}
            helperText={touched.email && errors.email}
            fullWidth
            required
            disabled={loading}
            autoComplete="off"
          />

          <TextField
            select
            label="Role"
            value={role}
            onChange={(e) => handleChange('role', e.target.value)}
            onBlur={() => handleBlur('role')}
            error={touched.role && !!errors.role}
            helperText={(touched.role && errors.role) || 'Claims, compliance, admin and super admin are staff roles.'}
            fullWidth
            required
            disabled={loading}
          >
            <MenuItem value="" disabled>
              <em>Select a role</em>
            </MenuItem>
            {AVAILABLE_ROLES.map((roleOption) => (
              <MenuItem key={roleOption} value={roleOption}>
                {roleOption.charAt(0).toUpperCase() + roleOption.slice(1)}
              </MenuItem>
            ))}
          </TextField>

          {role === 'claims' && (
            <ClaimAccessSelector
              claimAccessAll={claimAccessAll}
              assignedClaimCollections={assignedClaimCollections}
              onClaimAccessAllChange={setClaimAccessAll}
              onAssignedCollectionsChange={setAssignedClaimCollections}
              disabled={loading}
              error={errors.claimAccess}
            />
          )}
        </Box>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2.5, gap: 1 }}>
        <Button onClick={handleClose} disabled={loading} variant="outlined">
          Cancel
        </Button>
        <Button
          onClick={handleSubmit}
          variant="contained"
          disabled={loading || !isFormValid()}
          startIcon={loading ? <CircularProgress size={16} color="inherit" /> : null}
        >
          {loading ? 'Creating…' : 'Create user'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

export default CreateUserModal;
