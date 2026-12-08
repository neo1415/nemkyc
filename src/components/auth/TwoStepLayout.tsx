import React from 'react';
import AuthLayout from './AuthLayout';

/** The two-step screens share the account-page frame. */
const TwoStepLayout: React.FC<{ title: string; description: string; children: React.ReactNode }> = ({
  title,
  description,
  children,
}) => (
  <AuthLayout narrow title={title} description={description}>
    {children}
  </AuthLayout>
);

export default TwoStepLayout;
