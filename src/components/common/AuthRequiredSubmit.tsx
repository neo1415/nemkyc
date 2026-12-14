
import React from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { useNavigate } from 'react-router-dom';
import { Button } from '../ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog';

interface AuthRequiredSubmitProps {
  isOpen: boolean;
  onClose: () => void;
  onProceedToSignup: () => void;
  formType: string;
}

const AuthRequiredSubmit: React.FC<AuthRequiredSubmitProps> = ({
  isOpen,
  onClose,
  onProceedToSignup,
  formType
}) => {
  const { user } = useAuth();
  const navigate = useNavigate();

  if (user) {
    return null; // User is already authenticated
  }

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent className="w-[calc(100%-2rem)] rounded-2xl border-border bg-white sm:max-w-md">
        <DialogHeader className="text-left">
          <DialogTitle className="text-xl font-semibold leading-snug text-foreground">Create an account to send this form</DialogTitle>
          <DialogDescription className="text-[15px] text-muted-foreground">
            To send your {formType} form, create an account first.
            Your answers are kept, and the form is sent as soon as your account is ready.
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-2 pt-2">
          <Button onClick={onProceedToSignup} size="lg" className="w-full">
            Create account and send
          </Button>
          <Button
            variant="outline"
            size="lg"
            onClick={onClose}
            className="w-full"
          >
            Keep editing
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default AuthRequiredSubmit;
