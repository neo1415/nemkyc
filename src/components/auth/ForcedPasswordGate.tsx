import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';

const CHANGE_PAGE = '/auth/password-reset';

/**
 * Someone signed in with a temporary password from an admin sees only "Choose your own password"
 * until they have (the backend refuses every other request too; see requireAuth).
 */
const ForcedPasswordGate: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user } = useAuth();
  const location = useLocation();
  if (user?.mustChangePassword && location.pathname !== CHANGE_PAGE) {
    return <Navigate to={CHANGE_PAGE} replace />;
  }
  return <>{children}</>;
};

export default ForcedPasswordGate;
