import React from 'react';
import AdminUnifiedTable from './AdminUnifiedTable';

const AdminEmployersLiabilityClaimsTable: React.FC = () => {
  console.log('AdminEmployersLiabilityClaimsTable: Rendering Employers Liability Claims table');
  
  return (
    <AdminUnifiedTable 
      collectionName="employers-liability-claims"
      title="Employers Liability claims"
      isClaim={true}
    />
  );
};

export default AdminEmployersLiabilityClaimsTable;