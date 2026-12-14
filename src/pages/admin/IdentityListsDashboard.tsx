/**
 * Identity Lists Dashboard
 * 
 * Main admin page for viewing and managing uploaded customer lists.
 * Displays all lists with progress indicators and quick actions.
 */

import React, { useState, useEffect, useCallback } from 'react';
import { GridActionsCellItem, type GridColDef } from '@mui/x-data-grid';
import StaffDataGrid, { type StaffBulkAction } from '../../components/common/StaffDataGrid';
import { StaffTablePage } from '../../components/common/StaffTablePage';
import { rolesFor } from '../../config/staffAccess';
import { runEachItem } from '../../services/bulkActionsApi';
import { toMillisSafe } from '../../utils/toDateSafe';
import { useNavigate, useLocation } from 'react-router-dom';
import {
  Box,
  Typography,
  Button,
  LinearProgress,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogContentText,
  DialogActions,
  Alert,
  CircularProgress,
  Tooltip,
} from '@mui/material';
import {
  Add as AddIcon,
  Delete as DeleteIcon,
  Visibility,
  CheckCircleOutline as CheckIcon,
  Cancel as CancelIcon,
} from '@mui/icons-material';
import { UploadDialog } from '../../components/identity/UploadDialog';
import IdentityListDetail from './IdentityListDetail';
import { listsForTab, tabSummary, confirmedText, failedText, shouldAutoOpenUpload } from '../../components/identity/listSummary';
import { toDate, shortDate } from '../../components/identity/entryStatus';
import '../../styles/broker-tour.css';
import type { ListSummary } from '../../types/remediation';
import { formatDate } from '../../utils/dateFormatter';
import { getListDocumentStatusSummary } from '../../services/cacMetadataService';
import { DocumentStatusSummary, DocumentStatus, CACDocumentType } from '../../types/cacDocuments';
import { CACDocumentPreview, useDocumentPreview } from '../../components/identity/CACDocumentPreview';
import { getDocumentsByType } from '../../services/cacMetadataService';

// Import tour reset utility for testing (makes it available in console)
import '../../utils/resetBrokerTour';
import { BRAND } from '@/theme/brand';

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || 'http://localhost:3001';

async function deleteListOnServer(listId: string) {
  const response = await fetch(`${API_BASE_URL}/api/identity/lists/${encodeURIComponent(listId)}`, {
    method: 'DELETE',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
  });
  if (!response.ok) throw new Error(response.status === 403 ? 'You cannot delete this list.' : 'Not deleted. Try again.');
}

interface IdentityListsDashboardProps {
  isEmbedded?: boolean;
}

export default function IdentityListsDashboard({ isEmbedded = false }: IdentityListsDashboardProps) {
  const navigate = useNavigate();
  const location = useLocation();
  
  const [selectedListId, setSelectedListId] = useState<string | null>(null);
  const [lists, setLists] = useState<ListSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [uploadDialogOpen, setUploadDialogOpen] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [deleteListId, setDeleteListId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [currentTab, setCurrentTab] = useState<'individual' | 'corporate'>('individual');
  
  // Document status state for corporate lists
  const [documentStatuses, setDocumentStatuses] = useState<Map<string, DocumentStatusSummary>>(new Map());
  const [loadingDocumentStatuses, setLoadingDocumentStatuses] = useState(false);
  
  // Document preview hook
  const { previewDocument, previewOpen, previewOwnerId, openPreview, closePreview } = useDocumentPreview();

  const filteredLists = listsForTab(lists, currentTab);
  const summary = tabSummary(filteredLists, currentTab);

  const fetchLists = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      
      const response = await fetch(`${API_BASE_URL}/api/identity/lists`, {
        credentials: 'include',
      });

      if (!response.ok) {
        throw new Error('Failed to fetch lists');
      }

      const data = await response.json();
      setLists(data.lists || []);
    } catch (err) {
      console.error('Error fetching lists:', err);
      setError(err instanceof Error ? err.message : 'Failed to load lists');
    } finally {
      setLoading(false);
    }
  }, []);

  /**
   * Fetches document status for corporate lists
   * Requirement: 7.7 - Update status in real-time when documents are uploaded
   */
  const fetchDocumentStatuses = useCallback(async (corporateLists: ListSummary[]) => {
    if (corporateLists.length === 0) {
      return;
    }

    try {
      setLoadingDocumentStatuses(true);
      const statusMap = new Map<string, DocumentStatusSummary>();

      // Fetch document status for each corporate list
      await Promise.all(
        corporateLists.map(async (list) => {
          try {
            const status = await getListDocumentStatusSummary(list.id);
            statusMap.set(list.id, status);
          } catch (err) {
            console.error(`Failed to fetch document status for list ${list.id}:`, err);
            // Set default missing status on error
            statusMap.set(list.id, {
              identityRecordId: list.id,
              certificateOfIncorporation: DocumentStatus.MISSING,
              particularsOfDirectors: DocumentStatus.MISSING,
              shareAllotment: DocumentStatus.MISSING,
              uploadTimestamps: {},
              isComplete: false
            });
          }
        })
      );

      setDocumentStatuses(statusMap);
    } catch (err) {
      console.error('Error fetching document statuses:', err);
    } finally {
      setLoadingDocumentStatuses(false);
    }
  }, []);

  useEffect(() => {
    fetchLists();
  }, [fetchLists]);

  // Fetch document statuses when lists change and we're on corporate tab
  useEffect(() => {
    const corporateLists = lists.filter(list => list.listType === 'corporate');
    if (corporateLists.length > 0 && currentTab === 'corporate') {
      fetchDocumentStatuses(corporateLists);
    }
  }, [lists, currentTab, fetchDocumentStatuses]);

  // Sign-in sends brokers here asking for the upload dialog; open it only if they have no lists yet.
  const [askedToOpenUpload, setAskedToOpenUpload] = useState(false);
  useEffect(() => {
    if (location.state?.openUploadDialog) {
      setAskedToOpenUpload(true);
      navigate(location.pathname, { replace: true, state: {} });
    }
  }, [location, navigate]);
  useEffect(() => {
    if (!askedToOpenUpload || loading) return;
    if (shouldAutoOpenUpload(true, lists.length)) setUploadDialogOpen(true);
    setAskedToOpenUpload(false);
  }, [askedToOpenUpload, loading, lists.length]);

  const handleUploadSuccess = (listId: string) => {
    setUploadDialogOpen(false);
    fetchLists();
    // Navigate to the new list - use embedded mode if applicable
    if (isEmbedded) {
      setSelectedListId(listId);
    } else {
      navigate(`/admin/identity/${listId}`);
    }
  };

  const handleDeleteClick = (listId: string) => {
    setDeleteListId(listId);
    setDeleteDialogOpen(true);
  };

  const handleDeleteConfirm = async () => {
    if (!deleteListId) return;

    try {
      setDeleting(true);
      await deleteListOnServer(deleteListId);
      setDeleteDialogOpen(false);
      setDeleteListId(null);
      fetchLists();
    } catch (err) {
      console.error('Error deleting list:', err);
      setError(err instanceof Error ? err.message : 'Failed to delete list');
    } finally {
      setDeleting(false);
    }
  };

  const handleListClick = (listId: string) => {
    if (isEmbedded) {
      setSelectedListId(listId);
    } else {
      navigate(`/admin/identity/${listId}`);
    }
  };

  const handleBackToList = () => {
    setSelectedListId(null);
    fetchLists();
  };

  /**
   * Handles clicking on a document status indicator to preview the document
   * Requirement: 7.5 - Make status indicators clickable to preview documents
   */
  const handleDocumentStatusClick = async (
    e: React.MouseEvent,
    listId: string,
    documentType: CACDocumentType,
    status: DocumentStatus
  ) => {
    e.stopPropagation(); // Prevent list card click

    // Only open preview if document is uploaded
    if (status !== DocumentStatus.UPLOADED) {
      return;
    }

    try {
      // Fetch the full list details to get the createdBy (broker's UID)
      const listResponse = await fetch(`${API_BASE_URL}/api/identity/lists/${listId}`, {
        credentials: 'include',
      });
      
      if (!listResponse.ok) {
        throw new Error('Failed to fetch list details');
      }
      
      const listData = await listResponse.json();
      const list = listData.list;

      // Fetch the document metadata
      const documents = await getDocumentsByType(documentType, listId);
      if (documents.length > 0) {
        const document = documents[0]; // Get the current version
        openPreview(document, list.createdBy);
      }
    } catch (err) {
      console.error('Failed to load document for preview:', err);
      setError('Failed to load document preview. Please try again.');
    }
  };

  // If embedded and a list is selected, show the detail view
  if (isEmbedded && selectedListId) {
    return <IdentityListDetail listId={selectedListId} onBack={handleBackToList} isEmbedded />;
  }

  /**
   * Renders a document status indicator
   * Requirements: 7.2, 7.3, 7.4, 7.5
   */
  const renderDocumentStatus = (
    listId: string,
    documentType: CACDocumentType,
    status: DocumentStatus,
    uploadTimestamp?: Date
  ) => {
    const isUploaded = status === DocumentStatus.UPLOADED;
    const isMissing = status === DocumentStatus.MISSING;
    const isClickable = isUploaded;

    const getDocumentLabel = (type: CACDocumentType): string => {
      switch (type) {
        case CACDocumentType.CERTIFICATE_OF_INCORPORATION:
          return 'Certificate';
        case CACDocumentType.PARTICULARS_OF_DIRECTORS:
          return 'Directors';
        case CACDocumentType.SHARE_ALLOTMENT:
          return 'Share Allotment';
        default:
          return 'Document';
      }
    };

    return (
      <Tooltip
        title={
          isUploaded && uploadTimestamp
            ? `Uploaded ${formatDate(uploadTimestamp)}`
            : isMissing
            ? 'Not uploaded'
            : 'Pending'
        }
      >
        <Box
          component={isClickable ? 'button' : 'span'}
          {...(isClickable ? { type: 'button', 'aria-label': `Open ${getDocumentLabel(documentType)} document` } : {})}
          onClick={(e: React.MouseEvent) => isClickable && handleDocumentStatusClick(e, listId, documentType, status)}
          sx={{
            border: 0,
            font: 'inherit',
            '&:focus-visible': { outline: '2px solid hsl(var(--primary) / 0.4)', outlineOffset: 2 },
            display: 'flex',
            alignItems: 'center',
            gap: 0.5,
            cursor: isClickable ? 'pointer' : 'default',
            padding: '4px 8px',
            borderRadius: 999,
            bgcolor: isUploaded ? BRAND.successSoft : BRAND.destructiveSoft,
            color: isUploaded ? BRAND.success : BRAND.destructive,
            transition: 'background-color 0.2s',
            '&:hover': isClickable ? {
              bgcolor: isUploaded ? BRAND.successSoft : BRAND.destructiveSoft,
            } : {}
          }}
        >
          {isUploaded ? (
            <CheckIcon sx={{ fontSize: 16, color: BRAND.success }} />
          ) : (
            <CancelIcon sx={{ fontSize: 16, color: BRAND.destructive }} />
          )}
          <Typography variant="caption" sx={{ fontSize: '0.7rem', fontWeight: 500 }}>
            {getDocumentLabel(documentType)}
          </Typography>
        </Box>
      </Tooltip>
    );
  };

  const uploadButton = (label: string, tour?: string) => (
    <Button
      data-tour={tour}
      variant="contained"
      startIcon={<AddIcon />}
      onClick={() => setUploadDialogOpen(true)}
    >
      {label}
    </Button>
  );

  const firstListId = filteredLists[0]?.id;
  const columns: GridColDef<ListSummary>[] = [
    {
      field: 'actions',
      type: 'actions',
      headerName: 'Actions',
      width: 100,
      getActions: ({ row }) => [
        <GridActionsCellItem key="open" icon={<Visibility />} label="Open" onClick={() => handleListClick(row.id)} />,
        <GridActionsCellItem key="delete" icon={<DeleteIcon />} label={`Delete ${row.name}`} onClick={() => handleDeleteClick(row.id)} showInMenu={false} />,
      ],
    },
    {
      field: 'name',
      headerName: 'List',
      flex: 1,
      minWidth: 220,
      renderCell: ({ row }) => (
        <button
          type="button"
          data-tour={row.id === firstListId ? 'list-card' : undefined}
          onClick={() => handleListClick(row.id)}
          className="min-w-0 truncate text-left font-medium text-foreground hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
        >
          {row.name}
        </button>
      ),
    },
    {
      field: 'progress',
      headerName: 'Confirmed',
      width: 260,
      valueGetter: (_v, row) => row.progress || 0,
      renderCell: ({ row }) => (
        <div className="flex h-full w-full items-center gap-2">
          <LinearProgress
            variant="determinate"
            value={Math.min(100, row.progress || 0)}
            aria-label={confirmedText(row)}
            sx={{ width: 64, flexShrink: 0, height: 6, borderRadius: 3, bgcolor: BRAND.muted, '& .MuiLinearProgress-bar': { bgcolor: row.progress >= 100 ? BRAND.success : BRAND.primary } }}
          />
          <span className="truncate text-sm">{confirmedText(row)}</span>
        </div>
      ),
    },
    {
      field: 'failed',
      headerName: "Didn't match",
      width: 160,
      valueGetter: (_v, row) => failedText(row) || '',
      renderCell: ({ value }) => (value ? <span className="text-sm text-destructive">{String(value)}</span> : '—'),
    },
    { field: 'originalFileName', headerName: 'File', width: 200, valueGetter: (_v, row) => row.originalFileName || '' },
    {
      field: 'createdAt',
      headerName: 'Uploaded',
      width: 130,
      valueGetter: (_v, row) => toMillisSafe(row.createdAt),
      renderCell: ({ row }) => {
        const uploaded = toDate(row.createdAt);
        return uploaded ? shortDate(uploaded) : '—';
      },
    },
    ...(currentTab === 'corporate'
      ? [
          {
            field: 'cacDocuments',
            headerName: 'CAC documents',
            width: 330,
            sortable: false,
            filterable: false,
            renderCell: ({ row }) => {
              const docStatus = documentStatuses.get(row.id);
              if (loadingDocumentStatuses) return <CircularProgress size={16} />;
              if (!docStatus) return <span className="text-sm text-muted-foreground">Not checked yet</span>;
              return (
                <div className="flex items-center gap-1">
                  {renderDocumentStatus(row.id, CACDocumentType.CERTIFICATE_OF_INCORPORATION, docStatus.certificateOfIncorporation, docStatus.uploadTimestamps[CACDocumentType.CERTIFICATE_OF_INCORPORATION])}
                  {renderDocumentStatus(row.id, CACDocumentType.PARTICULARS_OF_DIRECTORS, docStatus.particularsOfDirectors, docStatus.uploadTimestamps[CACDocumentType.PARTICULARS_OF_DIRECTORS])}
                  {renderDocumentStatus(row.id, CACDocumentType.SHARE_ALLOTMENT, docStatus.shareAllotment, docStatus.uploadTimestamps[CACDocumentType.SHARE_ALLOTMENT])}
                </div>
              );
            },
          } satisfies GridColDef<ListSummary>,
        ]
      : []),
  ];

  // Plain value: this runs after an early return, so it cannot be a hook.
  const bulkActions: StaffBulkAction<ListSummary>[] = [
    {
      key: 'delete',
      label: 'Delete',
      tone: 'danger',
      roles: rolesFor('identity'),
      confirmTitle: (count) => `Delete ${count} ${count === 1 ? 'list' : 'lists'}?`,
      confirmBody: () => 'Each list and everyone on it are removed for good. Links already sent stop working.',
      confirmLabel: (count) => `Delete ${count} ${count === 1 ? 'list' : 'lists'}`,
      doneMessage: (done) => `${done} ${done === 1 ? 'list' : 'lists'} deleted`,
      run: (rows) => runEachItem(rows, (row) => deleteListOnServer(row.id)),
      onDone: (ids) => setLists((current) => current.filter((list) => !ids.includes(list.id))),
    },
  ];

  const tabButton = (value: 'individual' | 'corporate', label: string) => (
    <button
      type="button"
      role="tab"
      aria-selected={currentTab === value}
      onClick={() => setCurrentTab(value)}
      className={`min-h-[40px] rounded-lg px-3 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 ${currentTab === value ? 'bg-white text-primary shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}
    >
      {label}
    </button>
  );

  return (
    <>
    <StaffTablePage
      title="Customer lists"
      count={filteredLists.length}
      loading={loading}
      error={Boolean(error) && lists.length === 0}
      onRetry={fetchLists}
      noun="list"
      // The other tab may have lists; keep the toolbar (with the tab switch) on an empty tab.
      filtered={lists.length > 0}
      description={summary ?? 'Upload a list of your customers, then send each one a link to confirm their NIN or CAC number.'}
      actions={uploadButton('Upload a list', 'upload-button')}
      emptyTitle="No customer lists yet"
      emptyDescription={
        <>
          Download the template in the upload window, fill in one row per person or company, and upload it. You choose who gets a link after that.
          <span className="mt-4 block">{uploadButton('Upload your first list')}</span>
        </>
      }
      filters={
        <div role="tablist" aria-label="List type" className="inline-flex rounded-xl bg-muted p-1">
          {tabButton('individual', 'People (NIN)')}
          {tabButton('corporate', 'Companies (CAC)')}
        </div>
      }
    >
      {error && lists.length > 0 && (
        <Alert severity="error" sx={{ mb: 3 }} onClose={() => setError(null)}>
          {error}
        </Alert>
      )}
      <div style={{ height: 560, width: '100%' }}>
        <StaffDataGrid<ListSummary>
          rows={filteredLists}
          columns={columns}
          loading={loading}
          noun="list"
          bulkActions={bulkActions}
          searchPlaceholder="Search lists"
          initialState={{ sorting: { sortModel: [{ field: 'createdAt', sort: 'desc' }] } }}
        />
      </div>

    </StaffTablePage>

      {/* Upload Dialog */}
      <UploadDialog
        open={uploadDialogOpen}
        onClose={() => setUploadDialogOpen(false)}
        onSuccess={handleUploadSuccess}
      />

      {/* Document Preview Dialog - Requirement: 7.5 */}
      <CACDocumentPreview
        open={previewOpen}
        onClose={closePreview}
        document={previewDocument}
        ownerId={previewOwnerId}
      />

      {/* Delete Confirmation Dialog */}
      <Dialog open={deleteDialogOpen} onClose={() => setDeleteDialogOpen(false)}>
        <DialogTitle>Delete this list?</DialogTitle>
        <DialogContent>
          <DialogContentText>
            The list and everyone on it are removed for good. Links already sent stop working.
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDeleteDialogOpen(false)} disabled={deleting}>
            Cancel
          </Button>
          <Button
            onClick={handleDeleteConfirm}
            color="error"
            variant="contained"
            disabled={deleting}
          >
            {deleting ? 'Deleting...' : 'Delete'}
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
