/**
 * Identity Lists Dashboard
 * 
 * Main admin page for viewing and managing uploaded customer lists.
 * Displays all lists with progress indicators and quick actions.
 */

import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import {
  Box,
  Typography,
  Button,
  LinearProgress,
  IconButton,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogContentText,
  DialogActions,
  Alert,
  CircularProgress,
  Tooltip,
  Tabs,
  Tab,
} from '@mui/material';
import {
  Add as AddIcon,
  Delete as DeleteIcon,
  Refresh as RefreshIcon,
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

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || 'http://localhost:3001';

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
      const response = await fetch(`${API_BASE_URL}/api/identity/lists/${deleteListId}`, {
        method: 'DELETE',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
      });

      if (!response.ok) {
        throw new Error('Failed to delete list');
      }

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
          onClick={(e) => isClickable && handleDocumentStatusClick(e, listId, documentType, status)}
          sx={{
            display: 'flex',
            alignItems: 'center',
            gap: 0.5,
            cursor: isClickable ? 'pointer' : 'default',
            padding: '4px 8px',
            borderRadius: 1,
            bgcolor: isUploaded ? '#e8f5e9' : '#ffebee',
            border: '1px solid',
            borderColor: isUploaded ? '#2e7d32' : '#d32f2f',
            transition: 'all 0.2s',
            '&:hover': isClickable ? {
              boxShadow: 1,
              transform: 'translateY(-1px)'
            } : {}
          }}
        >
          {isUploaded ? (
            <CheckIcon sx={{ fontSize: 16, color: '#2e7d32' }} />
          ) : (
            <CancelIcon sx={{ fontSize: 16, color: '#d32f2f' }} />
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
      sx={{ bgcolor: '#800020', '&:hover': { bgcolor: '#600018' }, color: 'white', textTransform: 'none', fontWeight: 600 }}
    >
      {label}
    </Button>
  );

  return (
    <Box sx={{ p: { xs: 2, sm: 3 }, maxWidth: 1100, mx: 'auto' }}>
      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 2, justifyContent: 'space-between', alignItems: 'flex-start', mb: 3 }}>
        <Box sx={{ minWidth: 0 }}>
          <Typography variant="h4" component="h1" sx={{ fontWeight: 600, fontSize: { xs: '1.6rem', sm: '2rem' } }}>
            Customer lists
          </Typography>
          <Typography color="text.secondary" sx={{ mt: 0.5, maxWidth: 620 }}>
            Upload a list of your customers, then send each one a link to confirm their NIN or CAC
            number.
          </Typography>
        </Box>
        {uploadButton('Upload a list', 'upload-button')}
      </Box>

      {error && (
        <Alert severity="error" sx={{ mb: 3 }} onClose={() => setError(null)}>
          {error}
        </Alert>
      )}

      <Box sx={{ borderBottom: 1, borderColor: 'divider', mb: 2 }}>
        <Tabs
          value={currentTab}
          onChange={(_, newValue) => setCurrentTab(newValue)}
          sx={{
            '& .MuiTab-root': { textTransform: 'none', fontSize: '1rem', fontWeight: 500 },
            '& .MuiTab-root.Mui-selected': { color: '#800020' },
            '& .MuiTabs-indicator': { backgroundColor: '#800020' },
          }}
        >
          <Tab label="People (NIN)" value="individual" />
          <Tab label="Companies (CAC)" value="corporate" />
        </Tabs>
      </Box>

      {summary && !loading && (
        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1, mb: 2 }}>
          <Typography color="text.secondary">{summary}</Typography>
          <Button size="small" startIcon={<RefreshIcon />} onClick={fetchLists} disabled={loading} sx={{ textTransform: 'none', color: 'text.secondary' }}>
            Refresh
          </Button>
        </Box>
      )}

      {loading ? (
        <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}>
          <CircularProgress />
        </Box>
      ) : filteredLists.length === 0 ? (
        <Box sx={{ border: '1px dashed', borderColor: 'divider', borderRadius: 2, p: { xs: 3, sm: 5 }, textAlign: 'center' }}>
          <Typography variant="h6" sx={{ fontWeight: 600 }} gutterBottom>
            {currentTab === 'individual' ? 'No lists of people yet' : 'No lists of companies yet'}
          </Typography>
          <Typography color="text.secondary" sx={{ mb: 3, maxWidth: 520, mx: 'auto' }}>
            Download the template in the upload window, fill in one row per{' '}
            {currentTab === 'individual' ? 'person' : 'company'}, and upload it. You choose who gets a
            link after that.
          </Typography>
          {uploadButton('Upload your first list')}
        </Box>
      ) : (
        <Box component="ul" sx={{ listStyle: 'none', p: 0, m: 0, display: 'grid', gap: 1.5 }}>
          {filteredLists.map((list, index) => {
            const uploaded = toDate(list.createdAt);
            const failed = failedText(list);
            const docStatus = list.listType === 'corporate' ? documentStatuses.get(list.id) : undefined;
            return (
              <Box
                component="li"
                key={list.id}
                data-tour={index === 0 ? 'list-card' : undefined}
                sx={{ minWidth: 0, border: 1, borderColor: 'divider', borderRadius: 2, bgcolor: 'background.paper', '&:hover': { borderColor: '#800020' } }}
              >
                <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 1, p: 2 }}>
                  <Box
                    component="button"
                    type="button"
                    onClick={() => handleListClick(list.id)}
                    sx={{ flex: 1, minWidth: 0, textAlign: 'left', background: 'none', border: 0, p: 0, cursor: 'pointer', font: 'inherit', color: 'inherit' }}
                  >
                    <Typography sx={{ fontWeight: 600, fontSize: '1.05rem', overflowWrap: 'anywhere' }}>
                      {list.name}
                    </Typography>
                    <Typography variant="body2" color="text.secondary" noWrap>
                      {list.originalFileName}
                      {uploaded ? ` · uploaded ${shortDate(uploaded)}` : ''}
                    </Typography>
                    <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', columnGap: 1.5, rowGap: 0.5, mt: 1.5 }}>
                      <LinearProgress
                        variant="determinate"
                        value={Math.min(100, list.progress || 0)}
                        aria-label={confirmedText(list)}
                        sx={{
                          flex: '1 1 140px', maxWidth: 360, height: 6, borderRadius: 3, bgcolor: '#f1eceb',
                          '& .MuiLinearProgress-bar': { bgcolor: list.progress >= 100 ? '#2e7d32' : '#800020' },
                        }}
                      />
                      <Typography variant="body2" sx={{ fontWeight: 500, whiteSpace: 'nowrap' }}>
                        {confirmedText(list)}
                      </Typography>
                      {failed && (
                        <Typography variant="body2" sx={{ color: '#b42318', whiteSpace: 'nowrap' }}>
                          · {failed}
                        </Typography>
                      )}
                    </Box>
                  </Box>
                  <Tooltip title="Delete list">
                    <IconButton
                      size="small"
                      aria-label={`Delete ${list.name}`}
                      onClick={() => handleDeleteClick(list.id)}
                      sx={{ color: 'text.secondary', '&:hover': { color: '#b42318' } }}
                    >
                      <DeleteIcon fontSize="small" />
                    </IconButton>
                  </Tooltip>
                </Box>

                {list.listType === 'corporate' && (
                  <Box sx={{ px: 2, pb: 2, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 0.75 }}>
                    <Typography variant="caption" color="text.secondary" sx={{ mr: 0.5 }}>
                      CAC Documents
                    </Typography>
                    {loadingDocumentStatuses ? (
                      <CircularProgress size={16} />
                    ) : docStatus ? (
                      <>
                        {renderDocumentStatus(list.id, CACDocumentType.CERTIFICATE_OF_INCORPORATION, docStatus.certificateOfIncorporation, docStatus.uploadTimestamps[CACDocumentType.CERTIFICATE_OF_INCORPORATION])}
                        {renderDocumentStatus(list.id, CACDocumentType.PARTICULARS_OF_DIRECTORS, docStatus.particularsOfDirectors, docStatus.uploadTimestamps[CACDocumentType.PARTICULARS_OF_DIRECTORS])}
                        {renderDocumentStatus(list.id, CACDocumentType.SHARE_ALLOTMENT, docStatus.shareAllotment, docStatus.uploadTimestamps[CACDocumentType.SHARE_ALLOTMENT])}
                      </>
                    ) : (
                      <Typography variant="caption" color="text.secondary">Not checked yet</Typography>
                    )}
                  </Box>
                )}
              </Box>
            );
          })}
        </Box>
      )}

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
    </Box>
  );
}
