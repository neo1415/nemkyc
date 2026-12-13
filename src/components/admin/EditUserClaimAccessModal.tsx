import React, { useEffect, useState } from 'react';
import {
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Button,
  DialogContentText,
  CircularProgress,
  Alert
} from '@mui/material';
import { toast } from 'sonner';
import { ClaimAccessSelector } from './ClaimAccessSelector';
import { updateUserClaimAccess } from '../../services/userManagementService';

interface EditUserClaimAccessModalProps {
  open: boolean;
  onClose: () => void;
  onSuccess: () => void;
  user: {
    id: string;
    name: string;
    email: string;
    assignedClaimCollections?: string[] | null;
    claimAccessAll?: boolean;
  } | null;
}

export function EditUserClaimAccessModal({
  open,
  onClose,
  onSuccess,
  user
}: EditUserClaimAccessModalProps) {
  const [claimAccessAll, setClaimAccessAll] = useState(true);
  const [assignedClaimCollections, setAssignedClaimCollections] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | undefined>();

  useEffect(() => {
    if (!open || !user) return;

    const hasScopedAccess = Array.isArray(user.assignedClaimCollections) && user.assignedClaimCollections.length > 0;
    setClaimAccessAll(user.claimAccessAll === true || !hasScopedAccess);
    setAssignedClaimCollections(user.assignedClaimCollections || []);
    setError(undefined);
  }, [open, user]);

  const handleSubmit = async () => {
    if (!user) return;

    if (!claimAccessAll && assignedClaimCollections.length === 0) {
      setError('Select at least one claim type or enable full claim access.');
      return;
    }

    setLoading(true);
    setError(undefined);

    try {
      const response = await updateUserClaimAccess(user.id, {
        claimAccessAll,
        assignedClaimCollections
      });

      if (!response.success) {
        setError(response.error || 'Claim access wasn’t saved. Try again.');
        return;
      }

      toast.success(`Claim access saved for ${user.name}`);
      onSuccess();
      onClose();
    } catch (submitError) {
      console.error('Error updating claim access:', submitError);
      setError('Something went wrong and claim access wasn’t saved. Try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open={open} onClose={loading ? undefined : onClose} maxWidth="sm" fullWidth aria-labelledby="claim-access-title" aria-describedby="claim-access-description">
      <DialogTitle id="claim-access-title" sx={{ pb: 0.5 }}>
        Claim access
      </DialogTitle>
      <DialogContent>
        {user && (
          <>
            <DialogContentText id="claim-access-description" sx={{ fontSize: 14, mb: 2.5 }}>
              Choose which claim tables <strong>{user.name}</strong> ({user.email}) can open.
            </DialogContentText>

            {error && (
              <Alert severity="error" sx={{ mb: 2 }}>
                {error}
              </Alert>
            )}

            <ClaimAccessSelector
              claimAccessAll={claimAccessAll}
              assignedClaimCollections={assignedClaimCollections}
              onClaimAccessAllChange={setClaimAccessAll}
              onAssignedCollectionsChange={setAssignedClaimCollections}
              disabled={loading}
            />
          </>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2.5, gap: 1 }}>
        <Button onClick={onClose} disabled={loading} variant="outlined">
          Cancel
        </Button>
        <Button
          onClick={handleSubmit}
          variant="contained"
          disabled={loading}
          startIcon={loading ? <CircularProgress size={16} color="inherit" /> : null}
        >
          {loading ? 'Saving…' : 'Save claim access'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

export default EditUserClaimAccessModal;
