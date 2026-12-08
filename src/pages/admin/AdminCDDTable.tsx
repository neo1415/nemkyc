import React, { useState, useEffect } from 'react';
import { DataGrid, GridColDef, GridToolbar } from '@mui/x-data-grid';
import { Box, Button, Typography, Chip } from '@mui/material';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import { collection, getDocs } from 'firebase/firestore';
import { db } from '../../firebase/config';
import { Eye } from 'lucide-react';
import { useToast } from '../../hooks/use-toast';
import { maskSensitiveRecord } from '../../utils/sensitiveDataMasking';

const theme = createTheme({
  palette: {
    primary: {
      main: '#7c2d12',
    },
  },
});

interface AdminCDDTableProps {
  formType?: string;
}

const AdminCDDTable: React.FC<AdminCDDTableProps> = ({ formType }) => {
  const { user, isAdmin } = useAuth();
  const navigate = useNavigate();
  const { toast } = useToast();
  const [cddForms, setCddForms] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [columns, setColumns] = useState<GridColDef[]>([]);

  useEffect(() => {
    if (!user || !isAdmin()) {
      navigate('/unauthorized');
      return;
    }
    fetchCDDForms();
  }, [user, isAdmin, navigate]);

  const fetchCDDForms = async () => {
    try {
      const cddCollections = formType ?
        [`${formType}-cdd`] :
        [
          'corporate-kyc',
          'corporate-kyc-form',
          'partners-kyc',
          'partnersCDD',
          'naicom-partners-cdd',
          'individual-kyc',
          'individual-kyc-form',
          'agents-kyc',
          'agentsCDD',
          'brokers-kyc'
        ];

      const allForms: any[] = [];
      for (const name of cddCollections) {
        try {
          // Read unordered so documents using submittedAt/timestamp are not silently omitted.
          const snapshot = await getDocs(collection(db, name));
          snapshot.forEach(doc => {
            const data = doc.data();
            const createdAt = data.createdAt || data.submittedAt || data.timestamp || null;
            allForms.push({
              id: doc.id,
              collection: name,
              type: name.replace('-cdd', '').replace(/-/g, ' '),
              ...data,
              createdAt: createdAt?.toDate?.() ?? createdAt,
              updatedAt: data.updatedAt?.toDate?.() ?? data.updatedAt ?? null,
            });
          });
        } catch (collectionError) {
          console.warn(`Unable to read CDD collection ${name}:`, collectionError);
        }
      }
      allForms.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
      const maskedForms = allForms.map(form => maskSensitiveRecord(form));
      setCddForms(maskedForms);
      generateColumns(maskedForms);
    } catch (err) {
      console.error('Error fetching CDD forms:', err);
      toast({ title: 'Error', description: 'Failed to fetch CDD forms data', variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  };

  const generateColumns = (data: any[]) => {
    if (!data.length) return;

    const sample = data[0];
    const excludedFields = ['id', 'collection', 'type', 'createdAt', 'updatedAt'];
    const dynamicFields = Object.keys(sample).filter((key) => !excludedFields.includes(key));

    const dynamicColumns: GridColDef[] = dynamicFields.map((field) => ({
      field,
      headerName: field.replace(/([A-Z])/g, ' $1').replace(/^./, (s) => s.toUpperCase()),
      width: 180,
      renderCell: (params) => {
        const value = params.value;
        if (typeof value === 'boolean') return value ? 'Yes' : 'No';
        if (typeof value === 'object' && value?.name) return value.name;
        if (Array.isArray(value)) return `(${value.length}) items`;
        return value?.toString() || '—';
      },
    }));

    const defaultColumns: GridColDef[] = [
      { field: 'id', headerName: 'ID', width: 200 },
      { field: 'type', headerName: 'CDD Type', width: 150 },
      ...dynamicColumns,
      {
        field: 'status',
        headerName: 'Status',
        width: 120,
        renderCell: (params: any) => (
          <Chip
            label={params.value || 'completed'}
            color={params.value === 'completed' ? 'success' : 'default'}
            size="small"
          />
        ),
      },
      {
        field: 'createdAt',
        headerName: 'Submitted',
        width: 120,
        valueFormatter: (params: any) =>
          params.value instanceof Date ? params.value.toLocaleDateString() : '—',
      },
      {
        field: 'actions',
        headerName: 'Actions',
        width: 150,
        renderCell: (params: any) => (
          <Box sx={{ display: 'flex', gap: 1 }}>
            <Button
              size="small"
              startIcon={<Eye size={16} />}
              onClick={() => navigate(`/admin/form/${params.row.collection}/${params.row.id}`)}
            >
              View
            </Button>
          </Box>
        ),
      },
    ];

    setColumns(defaultColumns);
  };

  if (!user || !isAdmin()) return null;

  return (
    <ThemeProvider theme={theme}>
      <Box sx={{ height: '100vh', width: '100%', p: 3 }}>
        <Typography variant="h4" gutterBottom>
          {formType ? `${formType.replace('-', ' ')} CDD Management` : 'CDD Forms Management'}
        </Typography>

        <Box sx={{ height: 600, width: '100%' }}>
          <DataGrid
            rows={cddForms}
            columns={columns}
            loading={loading}
            // MUI X 8 renders the toolbar (and its search box) only with showToolbar (audit U-08).
            showToolbar
            slots={{ toolbar: GridToolbar }}
            slotProps={{
              toolbar: {
                showQuickFilter: true,
                quickFilterProps: { debounceMs: 500 },
              },
            }}
            pageSizeOptions={[25, 50, 100]}
            initialState={{
              pagination: { paginationModel: { pageSize: 25 } },
            }}
            checkboxSelection
            disableRowSelectionOnClick
          />
        </Box>
      </Box>
    </ThemeProvider>
  );
};

export default AdminCDDTable;
