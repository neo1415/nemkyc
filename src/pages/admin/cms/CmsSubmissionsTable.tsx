/**
 * Staff list of answers to forms made in the Form CMS, one page per area
 * (/admin/cms-submissions/claims | compliance | other). Rows come from GET /api/forms/:collection,
 * which only serves the roles of that area (claims staff within their assignment, compliance, or
 * admins). Each row opens the record viewer.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { GridActionsCellItem, type GridColDef } from '@mui/x-data-grid';
import { Visibility } from '@mui/icons-material';
import StaffDataGrid from '@/components/common/StaffDataGrid';
import { submissionBulkActions } from '@/components/common/submissionBulkActions';
import { StaffTablePage, RecordStatusPill } from '@/components/common/StaffTablePage';
import { useAuth } from '@/contexts/AuthContext';
import { canOpenCmsArea, cmsAreaByName, type CmsArea, type CmsSubmissionRecord } from '@/config/cmsSubmissions';
import { formCmsApi } from '@/services/formCmsApi';
import { formatDisplayDate } from '@/utils/dateFormatter';
import { toMillisSafe } from '@/utils/toDateSafe';

const submitted = (row: CmsSubmissionRecord) => row.submittedAt ?? row.createdAt ?? row.timestamp;

export default function CmsSubmissionsTable({ area: areaName }: { area: CmsArea }) {
  const area = cmsAreaByName(areaName);
  const { user } = useAuth();
  const navigate = useNavigate();
  const allowed = !!area && canOpenCmsArea(user, area);
  const [rows, setRows] = useState<CmsSubmissionRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  const fetchRows = useCallback(async () => {
    if (!area) return;
    setLoading(true);
    setError(false);
    try {
      setRows(await formCmsApi.submissions(area.collection));
    } catch (e) {
      console.error('Could not load CMS submissions:', e);
      setError(true);
    } finally {
      setLoading(false);
    }
  }, [area]);

  const signedIn = Boolean(user);
  useEffect(() => {
    if (!signedIn) return;
    if (!allowed) {
      navigate('/unauthorized');
      return;
    }
    setRows([]);
    void fetchRows();
  }, [signedIn, allowed, navigate, fetchRows]);

  const columns = useMemo<GridColDef<CmsSubmissionRecord>[]>(() => [
    {
      field: 'actions',
      headerName: 'Actions',
      type: 'actions',
      width: 90,
      getActions: (params) => [
        <GridActionsCellItem
          key="view"
          icon={<Visibility />}
          label="View"
          onClick={() => area && navigate(`/admin/form/${area.collection}/${params.row.id}`)}
        />,
      ],
    },
    { field: 'ticketId', headerName: 'Ticket', width: 140, valueGetter: (_v, row) => row.ticketId || '—' },
    { field: 'formTitle', headerName: 'Form', flex: 1, minWidth: 200, valueGetter: (_v, row) => row.formTitle || row.formType || row.formId },
    {
      field: 'submittedAt',
      headerName: 'Submitted',
      width: 140,
      valueGetter: (_v, row) => toMillisSafe(submitted(row)),
      renderCell: (params) => formatDisplayDate(submitted(params.row), '—'),
    },
    { field: 'status', headerName: 'Status', width: 140, renderCell: (params) => <RecordStatusPill record={params.row} /> },
    { field: 'sender', headerName: 'Sent by', width: 220, valueGetter: (_v, row) => row.submittedBy || row.email || 'Guest' },
  ], [area, navigate]);

  // Delete only: these records change status in their viewer, through the Form CMS status route.
  const bulkActions = useMemo(
    () =>
      area
        ? submissionBulkActions<CmsSubmissionRecord>({
            collection: area.collection,
            onDeleted: (ids) => setRows((prev) => prev.filter((row) => !ids.includes(String(row.id)))),
          })
        : [],
    [area],
  );

  if (!area || !allowed) return null;

  return (
    <StaffTablePage
      title={area.title}
      count={rows.length}
      loading={loading}
      error={error}
      onRetry={fetchRows}
      emptyDescription="Answers appear here as soon as customers send a published form made in the CMS."
    >
      <div style={{ height: 600, width: '100%' }}>
        <StaffDataGrid
          rows={rows}
          columns={columns}
          loading={loading}
          bulkActions={bulkActions}
          initialState={{
            pagination: { paginationModel: { pageSize: 25 } },
            sorting: { sortModel: [{ field: 'submittedAt', sort: 'desc' }] },
          }}
        />
      </div>
    </StaffTablePage>
  );
}
