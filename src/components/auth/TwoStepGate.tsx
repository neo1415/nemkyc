import React from 'react';
import { useAuth } from '../../contexts/AuthContext';
import TwoStepCode from './TwoStepCode';
import TwoStepSetup from './TwoStepSetup';
import EmailCodeStep from './EmailCodeStep';

/**
 * While a sign-in waits for its second step (the authenticator code, or the staff code we emailed),
 * or a staff user still has to set the authenticator app up, that screen replaces every page
 * (audit S-04). Otherwise the app renders as usual, at the page the person was going to.
 */
const TwoStepGate: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { mfaRequired, mfaEnrollmentRequired, emailCode } = useAuth();
  if (mfaRequired) return <TwoStepCode />;
  if (mfaEnrollmentRequired) return <TwoStepSetup />;
  if (emailCode) return <EmailCodeStep />;
  return <>{children}</>;
};

export default TwoStepGate;
