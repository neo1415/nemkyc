import React from 'react';
import AdminUnifiedTable from './AdminUnifiedTable';

const AdminNEMHomeProtectionClaimsTable: React.FC = () => {
  return (
    <AdminUnifiedTable
      collectionName="nem-home-protection-claims"
      title="NEM Home Protection Claims"
      isClaim={true}
    />
  );
};

export default AdminNEMHomeProtectionClaimsTable;
