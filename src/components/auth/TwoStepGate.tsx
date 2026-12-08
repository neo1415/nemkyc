import React from 'react';
import { useAuth } from '../../contexts/AuthContext';
import TwoStepCode from './TwoStepCode';
import TwoStepSetup from './TwoStepSetup';

/**
 * While a sign-in waits for its second step, or a staff user still has to set two-step sign-in
 * up, that screen replaces every page (audit S-04). Otherwise the app renders as usual.
 */
const TwoStepGate: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { mfaRequired, mfaEnrollmentRequired } = useAuth();
  if (mfaRequired) return <TwoStepCode />;
  if (mfaEnrollmentRequired) return <TwoStepSetup />;
  return <>{children}</>;
};

export default TwoStepGate;
