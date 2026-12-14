/**
 * Edit Role Dialog Component
 * 
 * Dialog for changing user roles.
 * Displays current role and allows selection of new role.
 */

import React, { useState, useEffect } from 'react';
import {
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Button,
  TextField,
  MenuItem,
  Box,
  Typography,
  CircularProgress,
  Alert,
  DialogContentText,
} from '@mui/material';
import { toast } from 'sonner';
import { updateUserRole, type User, type UserRole } from '../../services/userManagementService';
import { BRAND } from '@/theme/brand';

interface EditRoleDialogProps {
  open: boolean;
  onClose: () => void;
  user: User;
  onSuccess: () => void;
}

const AVAILABLE_ROLES: UserRole[] = [
  'default',
  'broker',
  'admin',
  'compliance',
  'claims',
  'super admin',
];

export function EditRoleDialog({ open, onClose, user, onSuccess }: EditRoleDialogProps) {
  const [newRole, setNewRole] = useState<UserRole>(user.role as UserRole);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Reset state when dialog opens with new user
  useEffect(() => {
    if (open) {
      setNewRole(user.role as UserRole);
      setError(null);
    }
  }, [open, user]);

  // Handle role change
  const handleSubmit = async () => {
    // Check if role actually changed
    if (newRole === user.role) {
      toast.info('No changes made');
      onClose();
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const response = await updateUserRole(user.uid, newRole);

      if (response.success) {
        toast.success(`Role changed to ${newRole}`);
        onSuccess();
        onClose();
      } else {
        setError(response.error || 'The role wasn’t changed. Try again.');
      }
    } catch (err) {
      console.error('Error updating role:', err);
      setError('Something went wrong and the role wasn’t changed. Try again.');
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

  const label = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);

  return (
    <Dialog open={open} onClose={handleClose} maxWidth="sm" fullWidth aria-labelledby="edit-role-title" aria-describedby="edit-role-description">
      <DialogTitle id="edit-role-title" sx={{ pb: 0.5 }}>
        Change role
      </DialogTitle>
      <DialogContent>
        <DialogContentText id="edit-role-description" sx={{ fontSize: 14, mb: 2.5 }}>
          Their access changes as soon as you save.
        </DialogContentText>
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.5 }}>
          {error && <Alert severity="error">{error}</Alert>}

          <Box sx={{ border: `1px solid ${BRAND.border}`, borderRadius: 3, p: 2 }}>
            <Typography variant="body1" fontWeight={600}>
              {user.name}
            </Typography>
            <Typography variant="body2" color="text.secondary">
              {user.email}
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
              Current role: <strong>{label(user.role)}</strong>
            </Typography>
          </Box>

          <TextField
            select
            label="New role"
            value={newRole}
            onChange={(e) => setNewRole(e.target.value as UserRole)}
            fullWidth
            required
            disabled={loading}
          >
            {AVAILABLE_ROLES.map((roleOption) => (
              <MenuItem key={roleOption} value={roleOption}>
                {label(roleOption)}
              </MenuItem>
            ))}
          </TextField>
        </Box>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2.5, gap: 1 }}>
        <Button onClick={handleClose} disabled={loading} variant="outlined">
          Cancel
        </Button>
        <Button
          onClick={handleSubmit}
          variant="contained"
          disabled={loading || newRole === user.role}
          startIcon={loading ? <CircularProgress size={16} color="inherit" /> : null}
        >
          {loading ? 'Saving…' : 'Change role'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

export default EditRoleDialog;
