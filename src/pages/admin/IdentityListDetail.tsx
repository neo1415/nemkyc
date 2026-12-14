/**
 * Identity List Detail Page
 * 
 * Shows all entries in a customer list with dynamic columns.
 * Features:
 * - Dynamic DataGrid showing the uploaded columns plus the identity columns that fit the list
 *   (people: NIN; companies: CAC and CAC documents; mixed lists: both)
 * - Checkbox selection for entries
 * - "Request NIN" and "Request CAC" buttons
 * - Resend link functionality for individual entries
 * - Search and filter by status
 * - Export functionality
 * - Activity log panel showing recent actions
 */

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import {
  Box,
  Typography,
  Button,
  TextField,
  FormControl,
  InputLabel,
  Select,
  MenuItem,
  Alert,
  CircularProgress,
  Chip,
  IconButton,
  Tooltip,
  Paper,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogContentText,
  DialogActions,
  Accordion,
  AccordionSummary,
  AccordionDetails,
  List,
  ListItem,
  ListItemText,
  ListItemIcon,
  Divider,
} from '@mui/material';
import {
  ArrowBack as BackIcon,
  Send as SendIcon,
  Download as ExportIcon,
  Refresh as RefreshIcon,
  Search as SearchIcon,
  Replay as ResendIcon,
  ExpandMore as ExpandMoreIcon,
  History as HistoryIcon,
  CheckCircle as SuccessIcon,
  Error as ErrorIcon,
  Email as EmailIcon,
  Delete as DeleteIcon,
  Add as AddIcon,
  GetApp as DownloadIcon,
  Pause as PauseIcon,
  PlayArrow as PlayArrowIcon,
  Close as CloseIcon,
} from '@mui/icons-material';
import { FileText } from 'lucide-react';
import { GridColDef, GridRowSelectionModel } from '@mui/x-data-grid';
import StaffDataGrid from '../../components/common/StaffDataGrid';
import { StaffTableFiltersContext } from '../../components/common/StaffGridToolbar';
import { SendConfirmDialog } from '../../components/identity/SendConfirmDialog';
import { VerificationDetailsDialog } from '../../components/identity/VerificationDetailsDialog';
import BulkVerifyConfirmDialog, { BulkVerifyAnalysis } from '../../components/identity/BulkVerifyConfirmDialog';
import SendLinksConfirmDialog, { SendLinksAnalysis } from '../../components/identity/SendLinksConfirmDialog';
import { CACDocumentPreview, useDocumentPreview } from '../../components/identity/CACDocumentPreview';
import { useBrokerTourV2 } from '../../hooks/useBrokerTourV2';
import type { IdentityEntry, ListDetails, EntryStatus, VerificationType, ActivityLog, ActivityAction } from '../../types/remediation';
import { isEncrypted } from '../../utils/encryption';
import { formatDateLong, formatDateTime } from '../../utils/dateFormatter';
import { getDocumentsByIdentityRecord, getDocumentStatusSummary } from '../../services/cacMetadataService';
import type { CACDocumentMetadata, DocumentStatusSummary } from '../../types/cacDocuments';
import { collection, addDoc, Timestamp } from 'firebase/firestore';
import { db } from '../../firebase/config';
import { useAuth } from '../../contexts/AuthContext';
import { describeEntry, TONE_CLASSES } from '../../components/identity/entryStatus';
import { identityColumnsFor, resolveListType } from '../../components/identity/listSummary';
import { EmptyState, ErrorState, PageHeader, SkeletonRows } from '../../components/common/States';
import { StatTile, StatTileGrid } from '../../components/common/StaffCards';
import { BRAND } from '@/theme/brand';

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || 'http://localhost:3001';

/**
 * Creates an audit log entry for CAC admin actions
 */
async function createCACAdminAuditLog(
  action: string,
  params: {
    identityRecordId?: string;
    userId?: string;
    documentId?: string;
    metadata?: Record<string, any>;
  }
): Promise<void> {
  try {
    const {
      identityRecordId,
      userId,
      documentId,
      metadata = {}
    } = params;
    
    const auditLogRef = collection(db, 'audit-logs');
    const auditLog = {
      action,
      identityRecordId: identityRecordId || null,
      userId: userId || 'anonymous',
      documentId: documentId || null,
      timestamp: Timestamp.now(),
      metadata: {
        ...metadata,
        source: 'admin-ui',
        loggedAt: new Date().toISOString()
      }
    };
    
    await addDoc(auditLogRef, auditLog);
    console.log(`✅ CAC admin audit log created: ${action}`);
  } catch (error) {
    console.error('❌ Failed to create CAC admin audit log:', error);
    // Don't throw - audit logging failures shouldn't break the main operation
  }
}

interface IdentityListDetailProps {
  listId?: string;
  onBack?: () => void;
  isEmbedded?: boolean;
}

export default function IdentityListDetail({ 
  listId: propListId, 
  onBack, 
  isEmbedded = false 
}: IdentityListDetailProps = {}) {
  const { listId: paramListId } = useParams<{ listId: string }>();
  const navigate = useNavigate();
  const { firebaseUser } = useAuth();
  
  // Tour integration
  const { advanceTour } = useBrokerTourV2();
  
  // Use prop listId if provided (embedded mode), otherwise use URL param
  const listId = propListId || paramListId;
  
  const [list, setList] = useState<ListDetails | null>(null);
  const [entries, setEntries] = useState<IdentityEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<GridRowSelectionModel>({ type: 'include', ids: new Set() });
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [sendDialogOpen, setSendDialogOpen] = useState(false);
  const [verificationType, setVerificationType] = useState<VerificationType>('NIN');
  const [sending, setSending] = useState(false);
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(25);
  const [total, setTotal] = useState(0);
  
  // Resend dialog state
  const [resendDialogOpen, setResendDialogOpen] = useState(false);
  const [resendEntry, setResendEntry] = useState<IdentityEntry | null>(null);
  const [resending, setResending] = useState(false);

  // Bulk verification state
  const [bulkVerifying, setBulkVerifying] = useState(false);
  const [bulkVerifyDialogOpen, setBulkVerifyDialogOpen] = useState(false);
  const [bulkVerifyResults, setBulkVerifyResults] = useState<{
    processed: number;
    verified: number;
    failed: number;
    skipped: number;
  } | null>(null);

  // Analysis and confirmation state
  const [analyzing, setAnalyzing] = useState(false);
  const [analysisResult, setAnalysisResult] = useState<BulkVerifyAnalysis | null>(null);
  const [confirmDialogOpen, setConfirmDialogOpen] = useState(false);

  // Link sending analysis state
  const [linkAnalyzing, setLinkAnalyzing] = useState(false);
  const [linkAnalysisResult, setLinkAnalysisResult] = useState<any>(null);
  const [linkConfirmDialogOpen, setLinkConfirmDialogOpen] = useState(false);

  // Failure details dialog state
  const [failureDetailsOpen, setFailureDetailsOpen] = useState(false);
  const [selectedFailedEntry, setSelectedFailedEntry] = useState<IdentityEntry | null>(null);

  // Retry verification state
  const [retryDialogOpen, setRetryDialogOpen] = useState(false);
  const [retryEntry, setRetryEntry] = useState<IdentityEntry | null>(null);
  const [retrying, setRetrying] = useState(false);

  // Activity log state
  const [activityLogs, setActivityLogs] = useState<ActivityLog[]>([]);
  const [activityLoading, setActivityLoading] = useState(false);
  const [activityFilter, setActivityFilter] = useState<string>('all');
  const [activityExpanded, setActivityExpanded] = useState(false);
  const [activityStartDate, setActivityStartDate] = useState<string>('');
  const [activityEndDate, setActivityEndDate] = useState<string>('');

  // CAC Document preview state
  const { previewDocument, previewOpen, previewOwnerId, openPreview, closePreview } = useDocumentPreview();
  const [cacDocumentsDialogOpen, setCacDocumentsDialogOpen] = useState(false);
  const [selectedEntryDocuments, setSelectedEntryDocuments] = useState<CACDocumentMetadata[]>([]);
  const [selectedEntryId, setSelectedEntryId] = useState<string>('');
  const [loadingDocuments, setLoadingDocuments] = useState(false);

  const fetchData = useCallback(async () => {
    if (!listId) return;
    
    try {
      setLoading(true);
      setError(null);

      // Build query params
      const params = new URLSearchParams();
      if (statusFilter !== 'all') params.append('status', statusFilter);
      if (searchQuery) params.append('search', searchQuery);
      params.append('page', String(page + 1));
      params.append('limit', String(pageSize));

      // Fetch list details and entries
      const [listRes, entriesRes] = await Promise.all([
        fetch(`${API_BASE_URL}/api/identity/lists/${listId}`, { credentials: 'include' }),
        fetch(`${API_BASE_URL}/api/identity/lists/${listId}/entries?${params}`, { credentials: 'include' }),
      ]);

      if (!listRes.ok || !entriesRes.ok) {
        // Say why, in plain words (audit U-08 F7): a broker opening someone else's list got 403.
        const statuses = [listRes.status, entriesRes.status];
        if (statuses.includes(403)) throw new Error('You do not have access to this list. Lists can only be opened by the person who uploaded them or by an administrator.');
        if (statuses.includes(404)) throw new Error('This list was not found. It may have been deleted.');
        throw new Error('The list could not be loaded. Please try again.');
      }

      const listData = await listRes.json();
      const entriesData = await entriesRes.json();

      setList(listData.list);
      setEntries(entriesData.entries || []);
      setTotal(entriesData.total || 0);
    } catch (err) {
      console.error('Error fetching data:', err);
      setError(err instanceof Error ? err.message : 'Failed to load data');
    } finally {
      setLoading(false);
    }
  }, [listId, statusFilter, searchQuery, page, pageSize]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  // Tour step 3 (Select Entries) should already be active when page loads
  // No need to advance here - it was advanced before navigation

  // Fetch activity logs
  const fetchActivityLogs = useCallback(async () => {
    if (!listId) return;
    
    try {
      setActivityLoading(true);
      
      const params = new URLSearchParams();
      if (activityFilter !== 'all') params.append('action', activityFilter);
      if (activityStartDate) params.append('startDate', activityStartDate);
      if (activityEndDate) params.append('endDate', activityEndDate);
      params.append('limit', '20');
      
      const response = await fetch(
        `${API_BASE_URL}/api/identity/lists/${listId}/activity?${params}`,
        { credentials: 'include' }
      );
      
      if (!response.ok) {
        throw new Error('Failed to fetch activity logs');
      }
      
      const data = await response.json();
      setActivityLogs(data.logs || []);
    } catch (err) {
      console.error('Error fetching activity logs:', err);
    } finally {
      setActivityLoading(false);
    }
  }, [listId, activityFilter, activityStartDate, activityEndDate]);

  // Fetch activity logs when panel is expanded or filter changes
  useEffect(() => {
    if (activityExpanded) {
      fetchActivityLogs();
    }
  }, [activityExpanded, fetchActivityLogs]);

  // Helper function to get activity log icon
  const getActivityIcon = (action: ActivityAction) => {
    switch (action) {
      case 'list_created':
        return <AddIcon sx={{ color: BRAND.primary }} />;
      case 'list_deleted':
        return <DeleteIcon color="error" />;
      case 'links_sent':
        return <EmailIcon sx={{ color: BRAND.primary }} />;
      case 'link_resent':
        return <ResendIcon sx={{ color: BRAND.primary }} />;
      case 'verification_success':
        return <SuccessIcon color="success" />;
      case 'verification_failed':
        return <ErrorIcon color="error" />;
      case 'export_generated':
        return <DownloadIcon sx={{ color: BRAND.primary }} />;
      default:
        return <HistoryIcon />;
    }
  };

  // Helper function to format activity log message
  const formatActivityMessage = (log: ActivityLog): string => {
    const details = log.details || {};
    switch (log.action) {
      case 'list_created':
        return `List created with ${details.entryCount || 0} entries`;
      case 'list_deleted':
        return `List deleted (${details.entriesDeleted || 0} entries removed)`;
      case 'links_sent':
        return `${details.sent || 0} ${details.verificationType || ''} verification links sent`;
      case 'link_resent':
        return `Link resent to ${details.email || 'customer'} (${details.resendCount || 0} times)`;
      case 'verification_success':
        return `${details.verificationType || 'Identity'} verified for ${details.email || 'customer'}`;
      case 'verification_failed':
        return `Verification failed for ${details.email || 'customer'}`;
      case 'export_generated':
        return `List exported (${details.entryCount || 0} entries)`;
      default:
        return (log.action as string).replace(/_/g, ' ');
    }
  };

  // Handle viewing CAC documents
  const handleViewCACDocuments = async (entryId: string) => {
    try {
      setLoadingDocuments(true);
      setSelectedEntryId(entryId);
      
      console.log('[CAC Admin UI] Fetching documents for entry:', entryId);
      
      // Fetch documents for this entry
      const documents = await getDocumentsByIdentityRecord(entryId);
      
      console.log('[CAC Admin UI] Documents fetched:', {
        entryId,
        documentCount: documents.length,
        documentTypes: documents.map(d => d.documentType)
      });
      
      // Create audit log for admin viewing documents
      await createCACAdminAuditLog('CAC_ADMIN_VIEW_DOCUMENTS', {
        identityRecordId: entryId,
        userId: firebaseUser?.uid || 'unknown',
        metadata: {
          documentCount: documents.length,
          documentTypes: documents.map(d => d.documentType),
          userEmail: firebaseUser?.email || 'unknown',
          viewedAt: new Date().toISOString()
        }
      });
      
      if (documents.length === 0) {
        console.warn('[CAC Admin UI] No documents found for entry:', entryId);
        setError(`No CAC documents found for this entry. Entry ID: ${entryId}`);
      }
      
      setSelectedEntryDocuments(documents);
      setCacDocumentsDialogOpen(true);
    } catch (error) {
      console.error('[CAC Admin UI] Error loading CAC documents:', {
        entryId,
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined
      });
      setError(`Failed to load CAC documents. Error: ${error instanceof Error ? error.message : 'Unknown error'}`);
    } finally {
      setLoadingDocuments(false);
    }
  };

  // Build dynamic columns based on list schema
  const buildColumns = (): GridColDef[] => {
    if (!list) return [];

    const columns: GridColDef[] = [];

    columns.push({
      field: 'status',
      headerName: 'Status',
      width: 260,
      renderCell: (params) => {
        const entry = params.row as IdentityEntry;
        const d = describeEntry(entry);
        const canExplain = d.tone === 'bad';
        return (
          <div className="flex h-full flex-col justify-center gap-0.5 py-1 leading-tight">
            <span className={`w-fit rounded-full px-2.5 py-0.5 text-[13px] font-medium ${TONE_CLASSES[d.tone]}`}>{d.label}</span>
            {canExplain ? (
              <button type="button" className="w-fit text-left text-xs text-muted-foreground underline underline-offset-2"
                onClick={() => { setSelectedFailedEntry(entry); setFailureDetailsOpen(true); }}>
                {d.detail}
              </button>
            ) : (
              <span className="truncate text-xs text-muted-foreground" title={d.detail}>{d.detail}</span>
            )}
          </div>
        );
      },
    });
    
    // Reserved column names that we add as verification columns
    // Skip these from original data to prevent duplicates
    const reservedColumns = new Set([
      'status', 'Status', 'STATUS',
      'nin', 'NIN', 'Nin',
      'cac', 'CAC', 'Cac',
      'verifiedAt', 'verified_at', 'Verified At', 'VerifiedAt',
      'linkSentAt', 'link_sent_at', 'Link Sent At', 'LinkSentAt',
      'resendCount', 'resend_count', 'Resend Count', 'ResendCount',
      'verificationStatus', 'verification_status', 'Verification Status', 'VerificationStatus'
    ]);

    // Add original columns from the uploaded file (excluding reserved columns)
    list.columns.forEach((col) => {
      // Skip reserved columns to prevent duplicates
      if (reservedColumns.has(col)) {
        return;
      }
      
      columns.push({
        field: `data.${col}`,
        headerName: col,
        flex: 1,
        minWidth: 120,
        valueGetter: (value, row) => {
          const cellData = row.data?.[col];
          
          // Handle encrypted data - show indicator instead of object
          if (isEncrypted(cellData)) {
            return '[Encrypted]';
          }
          
          // Handle null/undefined
          if (cellData === null || cellData === undefined) {
            return '';
          }
          
          // Handle objects (shouldn't happen, but safety check)
          if (typeof cellData === 'object') {
            return '[Complex Data]';
          }
          
          return cellData;
        },
        renderCell: (params) => {
          const isEncryptedData = params.value === '[Encrypted]';

          return (
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }} title={isEncryptedData ? undefined : String(params.value ?? '')}>
              {isEncryptedData ? (
                <Tooltip title="This field contains encrypted data that can only be viewed by authorized personnel">
                  <Chip label="Encrypted" size="small" sx={{ bgcolor: BRAND.muted, color: BRAND.mutedForeground, fontSize: '0.75rem' }} />
                </Tooltip>
              ) : (
                params.value
              )}
            </Box>
          );
        },
      });
    });

    // People lists show NIN, company lists CAC and the CAC documents; mixed lists show both.
    const show = identityColumnsFor(resolveListType(list));

    // Add NIN column
    if (show.nin) columns.push({
      field: 'nin',
      headerName: 'NIN',
      width: 130,
      valueGetter: (value) => {
        if (!value) return '-';
        // Handle encrypted data
        if (isEncrypted(value)) {
          return '[Encrypted]';
        }
        return value;
      },
      renderCell: (params) => {
        if (params.value === '[Encrypted]') {
          return (
            <Tooltip title="This field contains encrypted data">
              <Chip label="Encrypted" size="small" sx={{ bgcolor: BRAND.muted, color: BRAND.mutedForeground, fontSize: '0.75rem' }} />
            </Tooltip>
          );
        }
        return params.value || '-';
      },
    });

    // Add CAC column
    if (show.cac) columns.push({
      field: 'cac',
      headerName: 'CAC',
      width: 130,
      valueGetter: (value) => {
        if (!value) return '-';
        // Handle encrypted data
        if (isEncrypted(value)) {
          return '[Encrypted]';
        }
        return value;
      },
      renderCell: (params) => {
        if (params.value === '[Encrypted]') {
          return (
            <Tooltip title="This field contains encrypted data">
              <Chip label="Encrypted" size="small" sx={{ bgcolor: BRAND.muted, color: BRAND.mutedForeground, fontSize: '0.75rem' }} />
            </Tooltip>
          );
        }
        return params.value || '-';
      },
    });

    // Add CAC documents column
    if (show.cac) columns.push({
      field: 'cacDocuments',
      headerName: 'CAC documents',
      width: 180,
      sortable: false,
      filterable: false,
      display: 'flex',
      renderCell: (params) => {
        const entry = params.row as IdentityEntry;
        
        // Only show for CAC verification types
        if (entry.verificationType !== 'CAC') {
          return <Typography variant="body2" color="textSecondary" aria-label="Not a company">—</Typography>;
        }

        // Show status based on verification status
        if (entry.status === 'verified' || entry.status === 'verification_failed') {
          return (
            <Tooltip title="View uploaded CAC documents">
              <Button
                size="small"
                variant="outlined"
                startIcon={<FileText size={16} />}
                onClick={() => handleViewCACDocuments(entry.id)}
                sx={{ minHeight: 32, px: 1.5 }}
              >
                View documents
              </Button>
            </Tooltip>
          );
        }

        return (
          <Typography variant="body2" color="textSecondary">
            Not uploaded
          </Typography>
        );
      },
    });

    // Row action: one button that says what it does.
    columns.splice(1, 0, {
      field: 'actions',
      headerName: '',
      width: 150,
      sortable: false,
      filterable: false,
      renderCell: (params) => {
        const entry = params.row as IdentityEntry;
        const d = describeEntry(entry);
        if (!d.action || !entry.verificationType) return null;
        return (
          <button
            type="button"
            onClick={() => handleResendClick(entry)}
            className="rounded-lg border border-input bg-white px-3 py-1.5 text-sm font-medium text-foreground hover:border-primary hover:text-primary"
          >
            {d.actionLabel}
          </button>
        );
      },
    });

    return columns;
  };

  // Handle resend button click
  const handleResendClick = (entry: IdentityEntry) => {
    setResendEntry(entry);
    setResendDialogOpen(true);
  };

  // Handle resend confirmation
  const handleResendConfirm = async () => {
    if (!resendEntry) return;

    try {
      setResending(true);
      const response = await fetch(`${API_BASE_URL}/api/identity/entries/${resendEntry.id}/resend`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
      });

      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.message || 'Failed to resend verification link');
      }

      const result = await response.json();
      
      setResendDialogOpen(false);
      setResendEntry(null);
      fetchData();
      
      // Show success message with warning if applicable
      if (result.warning) {
        setSuccessMessage(`Link resent successfully. Warning: ${result.warning}`);
      } else {
        setSuccessMessage(`Verification link resent to ${resendEntry.email}. Expires: ${formatDateLong(result.newExpiresAt)}`);
      }
    } catch (err) {
      console.error('Error resending link:', err);
      setError(err instanceof Error ? err.message : 'Failed to resend link');
    } finally {
      setResending(false);
    }
  };

  const handleSendClick = async (type: VerificationType) => {
    const idsArray = getSelectedIdsArray();
    if (idsArray.length === 0) {
      setError('Please select at least one entry');
      return;
    }

    setVerificationType(type);
    
    // Call analysis endpoint
    try {
      setLinkAnalyzing(true);
      setLinkConfirmDialogOpen(true);
      
      const response = await fetch(`${API_BASE_URL}/api/identity/lists/${listId}/analyze-send-links`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entryIds: idsArray,
          verificationType: type,
        }),
      });

      if (!response.ok) {
        throw new Error('Failed to analyze entries');
      }

      const analysis = await response.json();
      setLinkAnalysisResult(analysis);
    } catch (err) {
      console.error('Error analyzing entries:', err);
      setError(err instanceof Error ? err.message : 'Failed to analyze entries');
      setLinkConfirmDialogOpen(false);
    } finally {
      setLinkAnalyzing(false);
    }
  };

  // Helper to get selected IDs as array
  const getSelectedIdsArray = (): string[] => {
    if (selectedIds.type === 'include') {
      return Array.from(selectedIds.ids) as string[];
    }
    // For 'all' type, return all entry IDs except excluded ones
    return entries.map(e => e.id).filter(id => !selectedIds.ids.has(id));
  };

  const selectedCount = selectedIds.type === 'include' ? selectedIds.ids.size : entries.length - selectedIds.ids.size;

  const handleLinkSendConfirm = async () => {
    const idsArray = getSelectedIdsArray();
    if (idsArray.length === 0) return;

    try {
      setSending(true);
      const response = await fetch(`${API_BASE_URL}/api/identity/lists/${listId}/send`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entryIds: idsArray,
          verificationType,
          analysisId: linkAnalysisResult?.analysisId,
        }),
      });

      if (!response.ok) {
        const errorData = await response.json();
        if (errorData.code === 'ANALYSIS_EXPIRED') {
          setError('Analysis expired. Please try again.');
          setLinkConfirmDialogOpen(false);
          return;
        }
        throw new Error('Failed to send verification links');
      }

      const result = await response.json();
      setLinkConfirmDialogOpen(false);
      setSelectedIds({ type: 'include', ids: new Set() });
      fetchData();
      
      // Advance tour when emails are sent successfully
      if (result.sent > 0) {
        advanceTour();
      }
      
      // Show success message
      const message = `Sent ${result.sent} verification links.`;
      const details = [];
      if (result.failed > 0) details.push(`${result.failed} failed`);
      if (result.skipped > 0) details.push(`${result.skipped} skipped`);
      
      setSuccessMessage(details.length > 0 ? `${message} ${details.join(', ')}.` : message);
    } catch (err) {
      console.error('Error sending links:', err);
      setError(err instanceof Error ? err.message : 'Failed to send links');
    } finally {
      setSending(false);
    }
  };

  const handleSendConfirm = async () => {
    const idsArray = getSelectedIdsArray();
    if (idsArray.length === 0) return;

    try {
      setSending(true);
      const response = await fetch(`${API_BASE_URL}/api/identity/lists/${listId}/send`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entryIds: idsArray,
          verificationType,
        }),
      });

      if (!response.ok) {
        throw new Error('Failed to send verification links');
      }

      const result = await response.json();
      setSendDialogOpen(false);
      setSelectedIds({ type: 'include', ids: new Set() });
      fetchData();
      
      // Advance tour when emails are sent successfully
      if (result.sent > 0) {
        advanceTour();
      }
      
      // Show success message
      alert(`Sent ${result.sent} verification links. ${result.failed} failed.`);
    } catch (err) {
      console.error('Error sending links:', err);
      setError(err instanceof Error ? err.message : 'Failed to send links');
    } finally {
      setSending(false);
    }
  };

  const handleExport = async () => {
    try {
      const response = await fetch(`${API_BASE_URL}/api/identity/lists/${listId}/export`, {
        credentials: 'include',
      });

      if (!response.ok) {
        throw new Error('Failed to export');
      }

      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${list?.name || 'export'}.csv`;
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(url);
      document.body.removeChild(a);
    } catch (err) {
      console.error('Export error:', err);
      setError(err instanceof Error ? err.message : 'Failed to export');
    }
  };

  // Handle bulk verification
  const [bulkVerifyJobId, setBulkVerifyJobId] = useState<string | null>(null);
  const [bulkVerifyProgress, setBulkVerifyProgress] = useState<number>(0);
  const [bulkVerifyStatus, setBulkVerifyStatus] = useState<'idle' | 'running' | 'paused' | 'completed' | 'error' | 'queued'>('idle');
  const [bulkVerifyPollInterval, setBulkVerifyPollInterval] = useState<NodeJS.Timeout | null>(null);
  const pollingBackoffRef = useRef<number>(2000); // Start at 2 seconds

  // Start polling with exponential backoff
  const startPolling = (jobId: string) => {
    // Reset backoff to initial value
    pollingBackoffRef.current = 2000;
    
    let timeoutId: NodeJS.Timeout | null = null;
    
    const poll = async () => {
      try {
        const response = await fetch(`${API_BASE_URL}/api/identity/bulk-verify/${jobId}/status`, {
          method: 'GET',
          credentials: 'include',
        });
        
        if (!response.ok) {
          throw new Error('Failed to get job status');
        }
        
        const status = await response.json();
        setBulkVerifyProgress(status.progress || 0);
        setBulkVerifyStatus(status.status);
        
        // Reset backoff on successful response
        pollingBackoffRef.current = 2000;
        
        // Check completed flag - if completed, stop polling
        if (status.completed) {
          // Clear any pending timeout
          if (timeoutId) {
            clearTimeout(timeoutId);
            timeoutId = null;
          }
          setBulkVerifyPollInterval(null);
          
          // Fetch full results with details
          const detailsResponse = await fetch(`${API_BASE_URL}/api/identity/bulk-verify/${jobId}/status?includeDetails=true`, {
            method: 'GET',
            credentials: 'include',
          });
          
          if (detailsResponse.ok) {
            const results = await detailsResponse.json();
            setBulkVerifyResults(results);
            setBulkVerifyDialogOpen(true);
          }
          
          // Refresh data to show updated statuses
          await fetchData();
          setBulkVerifying(false);
          return; // Stop polling
        }
        
        // Schedule next poll only if not completed
        timeoutId = setTimeout(poll, pollingBackoffRef.current);
        setBulkVerifyPollInterval(timeoutId as any);
        
      } catch (err) {
        console.error('Error polling job status:', err);
        
        // Increase backoff on error (exponential: 2s, 4s, 8s, 16s, max 30s)
        pollingBackoffRef.current = Math.min(pollingBackoffRef.current * 2, 30000);
        
        // Schedule retry
        timeoutId = setTimeout(poll, pollingBackoffRef.current);
        setBulkVerifyPollInterval(timeoutId as any);
      }
    };
    
    // Start first poll immediately
    poll();
  };

  const handleBulkVerify = async () => {
    if (!listId) return;
    
    try {
      setAnalyzing(true);
      setError(null);
      
      // Step 1: Analyze entries before verification
      const analysisResponse = await fetch(`${API_BASE_URL}/api/identity/lists/${listId}/analyze-bulk-verify`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          batchSize: 10
        })
      });
      
      if (!analysisResponse.ok) {
        const errorData = await analysisResponse.json();
        throw new Error(errorData.message || 'Failed to analyze entries');
      }
      
      const analysis = await analysisResponse.json();
      
      // Step 2: Show confirmation modal with analysis results
      setAnalysisResult(analysis);
      setConfirmDialogOpen(true);
      
    } catch (err) {
      console.error('Analysis error:', err);
      setError(err instanceof Error ? err.message : 'Failed to analyze entries');
    } finally {
      setAnalyzing(false);
    }
  };

  // Handle confirmation from modal
  const handleConfirmBulkVerify = async () => {
    if (!listId || !analysisResult) return;
    
    try {
      setConfirmDialogOpen(false);
      setBulkVerifying(true);
      setError(null);
      setBulkVerifyProgress(0);
      setBulkVerifyStatus('running');
      
      // Step 3: Start verification with analysisId
      const response = await fetch(`${API_BASE_URL}/api/identity/lists/${listId}/bulk-verify`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          batchSize: 10,
          analysisId: analysisResult.analysisId
        })
      });
      
      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.message || 'Failed to start bulk verification');
      }
      
      const result = await response.json();
      
      // Check if request was queued
      if (result.queued) {
        setBulkVerifying(false);
        setBulkVerifyStatus('queued');
        setError(null);
        
        alert(`Your bulk verification request has been queued.\n\nPosition: ${result.position}/${result.queueSize}\nEstimated wait: ${result.estimatedWaitTime} seconds\n\nYou will be notified when it completes.`);
        
        return;
      }
      
      // Normal processing - not queued
      setBulkVerifyJobId(result.jobId);
      
      // Start polling for progress with exponential backoff
      startPolling(result.jobId);
      
    } catch (err) {
      console.error('Bulk verification error:', err);
      setError(err instanceof Error ? err.message : 'Failed to start bulk verification');
      setBulkVerifying(false);
      setBulkVerifyStatus('error');
    }
  };

  // Handle pause bulk verification
  const handlePauseBulkVerify = async () => {
    if (!bulkVerifyJobId) return;
    
    try {
      const response = await fetch(`${API_BASE_URL}/api/identity/bulk-verify/${bulkVerifyJobId}/pause`, {
        method: 'POST',
        credentials: 'include',
      });
      
      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.message || 'Failed to pause bulk verification');
      }
      
      setBulkVerifyStatus('paused');
      
      // Stop polling
      if (bulkVerifyPollInterval) {
        clearInterval(bulkVerifyPollInterval);
        setBulkVerifyPollInterval(null);
      }
    } catch (err) {
      console.error('Error pausing bulk verification:', err);
      setError(err instanceof Error ? err.message : 'Failed to pause bulk verification');
    }
  };

  // Handle resume bulk verification
  const handleResumeBulkVerify = async () => {
    if (!bulkVerifyJobId) return;
    
    try {
      const response = await fetch(`${API_BASE_URL}/api/identity/bulk-verify/${bulkVerifyJobId}/resume`, {
        method: 'POST',
        credentials: 'include',
      });
      
      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.message || 'Failed to resume bulk verification');
      }
      
      setBulkVerifyStatus('running');
      
      // Restart polling with exponential backoff
      startPolling(bulkVerifyJobId);
    } catch (err) {
      console.error('Error resuming bulk verification:', err);
      setError(err instanceof Error ? err.message : 'Failed to resume bulk verification');
    }
  };

  // Cleanup polling on unmount
  useEffect(() => {
    return () => {
      if (bulkVerifyPollInterval) {
        clearInterval(bulkVerifyPollInterval);
      }
    };
  }, [bulkVerifyPollInterval]);

  // Handle manual retry verification
  const handleRetryVerification = async () => {
    if (!retryEntry) return;

    try {
      setRetrying(true);
      setError(null);

      const response = await fetch(`${API_BASE_URL}/api/identity/entries/${retryEntry.id}/retry-verification`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
        },
      });

      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.message || 'Failed to retry verification');
      }

      const result = await response.json();
      
      setRetryDialogOpen(false);
      setRetryEntry(null);
      
      // Refresh data to show updated status
      await fetchData();
      
      if (result.success) {
        setSuccessMessage(`Verification retry successful for ${retryEntry.email}`);
      } else {
        setError(`Verification retry failed: ${result.error || 'Unknown error'}`);
      }
    } catch (err) {
      console.error('Error retrying verification:', err);
      setError(err instanceof Error ? err.message : 'Failed to retry verification');
    } finally {
      setRetrying(false);
    }
  };

  // Handle retry button click from dialog
  const handleRetryClick = (entry: IdentityEntry) => {
    setRetryEntry(entry);
    setRetryDialogOpen(true);
  };

  // Get selected entries for the dialog
  const selectedEntries = entries.filter((e) => {
    if (selectedIds.type === 'include') {
      return selectedIds.ids.has(e.id);
    }
    return !selectedIds.ids.has(e.id);
  });

  // Calculate progress
  const progress = list ? Math.round((list.verifiedCount / list.totalEntries) * 100) : 0;

  if (loading && !list) {
    return <SkeletonRows rows={6} label="Loading this list" />;
  }

  if (!list && error) {
    const forbidden = error.startsWith('You do not have access');
    const missing = error.startsWith('This list was not found');
    return (
      <Box sx={{ maxWidth: 720 }}>
        <Box sx={{ mb: 2 }}>
          <Button
            startIcon={<BackIcon />}
            onClick={() => (isEmbedded && onBack ? onBack() : navigate('/admin/identity'))}
            sx={{ color: BRAND.mutedForeground }}
          >
            Back to customer lists
          </Button>
        </Box>
        {forbidden || missing ? (
          <EmptyState
            title={forbidden ? 'You can’t open this list' : 'List not found'}
            description={error}
          />
        ) : (
          <ErrorState title="This list didn’t load" description={error} onRetry={fetchData} />
        )}
      </Box>
    );
  }

  const listType = resolveListType(list);
  const sendButtons: VerificationType[] = listType === 'individual' ? ['NIN'] : listType === 'corporate' ? ['CAC'] : ['NIN', 'CAC'];
  const sendLabel = (type: VerificationType) => {
    if (selectedCount === 0) return type === 'NIN' ? 'Select people to send NIN links' : 'Select companies to send CAC links';
    return `Send ${type} link to ${selectedCount}`;
  };
  const backToLists = () => (isEmbedded && onBack ? onBack() : navigate('/admin/identity'));

  return (
    <Box sx={{ minWidth: 0 }}>
      <button
        type="button"
        onClick={backToLists}
        className="mb-3 inline-flex min-h-[40px] items-center gap-1.5 rounded-lg pr-2 text-sm font-medium text-muted-foreground hover:text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary/40"
      >
        <BackIcon fontSize="small" aria-hidden /> Customer lists
      </button>

      <PageHeader
        className="mb-6"
        title={list?.name || 'Customer list'}
        description={<span className="break-words">{list?.originalFileName} · {(list?.totalEntries ?? 0).toLocaleString('en-NG')} {list?.totalEntries === 1 ? 'entry' : 'entries'}</span>}
        actions={
          <>
            <Button variant="outlined" startIcon={<RefreshIcon />} onClick={fetchData} aria-label="Refresh list">
              Refresh
            </Button>
            <Button variant="outlined" startIcon={<ExportIcon />} onClick={handleExport} data-tour="export-button">
              Export
            </Button>
          </>
        }
      />

      {/* Progress */}
      {list && (
        <StatTileGrid className="mb-6 lg:grid-cols-2">
          <StatTile label="Confirmed" value={`${list.verifiedCount.toLocaleString('en-NG')} of ${list.totalEntries.toLocaleString('en-NG')}`} hint={`${progress}% of the list`} />
          <StatTile label="Didn't match" value={(list.failedCount || 0).toLocaleString('en-NG')} hint={list.failedCount ? 'Open a row to see why' : undefined} />
        </StatTileGrid>
      )}

      {/* Error Alert */}
      {error && list && (
        <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError(null)}>
          {error}
        </Alert>
      )}

      {/* Success Alert */}
      {successMessage && (
        <Alert severity="success" sx={{ mb: 2 }} onClose={() => setSuccessMessage(null)}>
          {successMessage}
        </Alert>
      )}

      {/* Filters and Actions */}
      <Box sx={{ display: 'flex', gap: 1.5, mb: 2, flexWrap: 'wrap', alignItems: 'center' }}>
        <Box sx={{ flexGrow: 1, display: { xs: 'none', md: 'block' } }} />
        <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', width: { xs: '100%', md: 'auto' } }}>
          <Button
            variant="outlined"
            startIcon={analyzing || bulkVerifying ? <CircularProgress size={18} /> : <RefreshIcon />}
            disabled={analyzing || bulkVerifying || !list || list.totalEntries === 0}
            onClick={handleBulkVerify}
            sx={{ flex: { xs: '1 1 100%', sm: '0 0 auto' } }}
          >
            {analyzing ? 'Working out the cost…' : bulkVerifying ? `Checking… ${bulkVerifyProgress}%` : 'Check numbers we already hold'}
          </Button>

          {/* Pause/Resume buttons for bulk verification */}
          {bulkVerifying && bulkVerifyStatus === 'running' && (
            <Button variant="outlined" startIcon={<PauseIcon />} onClick={handlePauseBulkVerify}>
              Pause
            </Button>
          )}

          {bulkVerifyStatus === 'paused' && (
            <Button variant="outlined" startIcon={<PlayArrowIcon />} onClick={handleResumeBulkVerify}>
              Resume
            </Button>
          )}

          <Box data-tour="request-buttons" sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', flex: { xs: '1 1 100%', sm: '0 0 auto' } }}>
            {sendButtons.map((type) => (
              <Button
                key={type}
                variant="contained"
                color="primary"
                startIcon={<SendIcon />}
                disabled={selectedCount === 0}
                onClick={() => handleSendClick(type)}
                sx={{ flex: { xs: '1 1 100%', sm: '0 0 auto' } }}
              >
                {sendLabel(type)}
              </Button>
            ))}
          </Box>
        </Box>
      </Box>

      {/* Data Grid */}
      <StaffTableFiltersContext.Provider value={(
        <FormControl size="small" sx={{ minWidth: 200 }}>
          <InputLabel id="identity-status-filter">Status</InputLabel>
          <Select
            labelId="identity-status-filter"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            label="Status"
          >
            <MenuItem value="all">Everyone</MenuItem>
            <MenuItem value="pending">Not sent yet</MenuItem>
            <MenuItem value="link_sent">Waiting for customer</MenuItem>
            <MenuItem value="verified">Confirmed</MenuItem>
            <MenuItem value="verification_failed">Didn't match</MenuItem>
            <MenuItem value="failed">Didn't match (older lists)</MenuItem>
            <MenuItem value="email_failed">Email didn't send</MenuItem>
          </Select>
        </FormControl>
      )}>
      <Box sx={{ height: 600, minWidth: 0 }} data-tour="select-entries">
        <StaffDataGrid
          rows={entries}
          noun="entry"
          search={{ value: searchQuery, onChange: setSearchQuery }}
          searchPlaceholder="Search by name, email or policy"
          onExport={handleExport}
          columns={buildColumns()}
          rowSelectionModel={selectedIds}
          onRowSelectionModelChange={(newSelection) => {
            setSelectedIds(newSelection);
            // Advance tour when entries are selected
            const selectedCount = Array.isArray(newSelection) 
              ? newSelection.length 
              : (newSelection.type === 'include' ? newSelection.ids.size : entries.length - newSelection.ids.size);
            
            if (selectedCount > 0) {
              advanceTour();
            }
          }}
          isRowSelectable={(params) => params.row.status !== 'verified'}
          paginationMode="server"
          rowCount={total}
          paginationModel={{ page, pageSize }}
          onPaginationModelChange={(model) => {
            setPage(model.page);
            setPageSize(model.pageSize);
          }}
          loading={loading}
          sx={{
            '& .MuiDataGrid-row.verified-row': {
              backgroundColor: BRAND.background,
              color: BRAND.mutedForeground,
            },
          }}
          getRowClassName={(params) => params.row.status === 'verified' ? 'verified-row' : ''}
        />
      </Box>
      </StaffTableFiltersContext.Provider>

      {/* Send Confirmation Dialog */}
      <SendConfirmDialog
        open={sendDialogOpen}
        onClose={() => setSendDialogOpen(false)}
        onConfirm={handleSendConfirm}
        entries={selectedEntries}
        verificationType={verificationType}
        loading={sending}
      />

      {/* Bulk Verify Confirmation Dialog */}
      <BulkVerifyConfirmDialog
        open={confirmDialogOpen}
        onClose={() => {
          setConfirmDialogOpen(false);
          setAnalysisResult(null);
        }}
        onConfirm={handleConfirmBulkVerify}
        analysis={analysisResult}
        loading={analyzing}
      />

      {/* Send Links Confirmation Dialog */}
      <SendLinksConfirmDialog
        open={linkConfirmDialogOpen}
        onClose={() => {
          setLinkConfirmDialogOpen(false);
          setLinkAnalysisResult(null);
        }}
        onConfirm={handleLinkSendConfirm}
        analysis={linkAnalysisResult}
        loading={linkAnalyzing}
        sending={sending}
        verificationType={verificationType}
      />

      {/* Resend Confirmation Dialog */}
      <Dialog
        open={resendDialogOpen}
        onClose={() => !resending && setResendDialogOpen(false)}
      >
        <DialogTitle>Resend verification link</DialogTitle>
        <DialogContent>
          <DialogContentText>
            {resendEntry && (
              <>
                Are you sure you want to resend the {resendEntry.verificationType} verification link to{' '}
                <strong>{resendEntry.email}</strong>?
                {(resendEntry.resendCount || 0) > 0 && (
                  <Box sx={{ mt: 1 }}>
                    This link has already been sent <strong>{resendEntry.resendCount}</strong> time(s).
                  </Box>
                )}
                {(resendEntry.resendCount || 0) >= 3 && (
                  <Alert severity="warning" sx={{ mt: 2 }}>
                    This link has been resent multiple times. Consider contacting the customer directly.
                  </Alert>
                )}
              </>
            )}
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setResendDialogOpen(false)} disabled={resending}>
            Cancel
          </Button>
          <Button 
            onClick={handleResendConfirm} 
            variant="contained" 
            disabled={resending}
            startIcon={resending ? <CircularProgress size={16} /> : <ResendIcon />}
            sx={{ 
              bgcolor: BRAND.primary, 
              '&:hover': { bgcolor: BRAND.primaryDark },
              color: 'white'
            }}
          >
            {resending ? 'Sending…' : 'Resend link'}
          </Button>
        </DialogActions>
      </Dialog>

      {/* Bulk Verification Results Dialog */}
      <Dialog
        open={bulkVerifyDialogOpen}
        onClose={() => setBulkVerifyDialogOpen(false)}
        maxWidth="sm"
        fullWidth
      >
        <DialogTitle>Check finished</DialogTitle>
        <DialogContent>
          {bulkVerifyResults && (
            <Box>
              <DialogContentText sx={{ mb: 2 }}>
                Here is what the check found:
              </DialogContentText>
              
              <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Typography variant="body1">Checked</Typography>
                  <Chip label={bulkVerifyResults.processed} color="primary" />
                </Box>
                
                <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Typography variant="body1">Confirmed</Typography>
                  <Chip label={bulkVerifyResults.verified} color="success" />
                </Box>
                
                <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Typography variant="body1">Didn't match</Typography>
                  <Chip label={bulkVerifyResults.failed} color="error" />
                </Box>
                
                <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Typography variant="body1">Skipped</Typography>
                  <Chip label={bulkVerifyResults.skipped} color="default" />
                </Box>
              </Box>
              
              {bulkVerifyResults.verified > 0 && (
                <Alert severity="success" sx={{ mt: 2 }}>
                  {bulkVerifyResults.verified} {bulkVerifyResults.verified === 1 ? 'entry has' : 'entries have'} been confirmed.
                </Alert>
              )}
              
              {bulkVerifyResults.failed > 0 && (
                <Alert severity="warning" sx={{ mt: 2 }}>
                  {bulkVerifyResults.failed} {bulkVerifyResults.failed === 1 ? 'entry' : 'entries'} failed verification. Check the status column for details.
                </Alert>
              )}
              
              {bulkVerifyResults.skipped > 0 && (
                <Alert severity="info" sx={{ mt: 2 }}>
                  {bulkVerifyResults.skipped} {bulkVerifyResults.skipped === 1 ? 'entry was' : 'entries were'} skipped (already verified or missing identity data).
                </Alert>
              )}
            </Box>
          )}
        </DialogContent>
        <DialogActions>
          <Button 
            onClick={() => setBulkVerifyDialogOpen(false)} 
            variant="contained"
            sx={{ 
              bgcolor: BRAND.primary, 
              '&:hover': { bgcolor: BRAND.primaryDark },
              color: 'white'
            }}
          >
            Close
          </Button>
        </DialogActions>
      </Dialog>

      {/* Activity Log Panel */}
      <Accordion 
        expanded={activityExpanded} 
        onChange={(_, expanded) => setActivityExpanded(expanded)}
        disableGutters
        elevation={0}
        sx={{ mt: 3, border: `1px solid ${BRAND.border}`, borderRadius: '16px !important', '&::before': { display: 'none' } }}
      >
        <AccordionSummary expandIcon={<ExpandMoreIcon />}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <HistoryIcon sx={{ color: BRAND.primary }} />
            <Typography variant="h6" component="h2">Activity log</Typography>
          </Box>
        </AccordionSummary>
        <AccordionDetails>
          {/* Activity Filters */}
          <Box sx={{ display: 'flex', gap: 2, mb: 2, alignItems: 'center', flexWrap: 'wrap' }}>
            <FormControl size="small" sx={{ minWidth: 200 }}>
              <InputLabel id="identity-activity-filter">Filter by action</InputLabel>
              <Select
                value={activityFilter}
                labelId="identity-activity-filter"
                onChange={(e) => setActivityFilter(e.target.value)}
                label="Filter by action"
              >
                <MenuItem value="all">All actions</MenuItem>
                <MenuItem value="list_created">List created</MenuItem>
                <MenuItem value="links_sent">Links sent</MenuItem>
                <MenuItem value="link_resent">Link resent</MenuItem>
                <MenuItem value="verification_success">Confirmed</MenuItem>
                <MenuItem value="verification_failed">Didn't match</MenuItem>
                <MenuItem value="export_generated">Exported</MenuItem>
              </Select>
            </FormControl>
            <TextField
              size="small"
              type="date"
              label="From"
              value={activityStartDate}
              onChange={(e) => setActivityStartDate(e.target.value)}
              InputLabelProps={{ shrink: true }}
              sx={{ minWidth: 150 }}
            />
            <TextField
              size="small"
              type="date"
              label="To"
              value={activityEndDate}
              onChange={(e) => setActivityEndDate(e.target.value)}
              InputLabelProps={{ shrink: true }}
              sx={{ minWidth: 150 }}
            />
            {(activityStartDate || activityEndDate || activityFilter !== 'all') && (
              <Button
                size="small"
                variant="outlined"
                onClick={() => {
                  setActivityFilter('all');
                  setActivityStartDate('');
                  setActivityEndDate('');
                }}
              >
                Clear filters
              </Button>
            )}
            <IconButton onClick={fetchActivityLogs} disabled={activityLoading} aria-label="Refresh activity">
              <RefreshIcon />
            </IconButton>
          </Box>

          {/* Activity List */}
          {activityLoading ? (
            <Box sx={{ display: 'flex', justifyContent: 'center', p: 3 }}>
              <CircularProgress size={24} />
            </Box>
          ) : activityLogs.length === 0 ? (
            <Typography color="textSecondary" sx={{ p: 2, textAlign: 'center' }}>
              No activity yet
            </Typography>
          ) : (
            <List dense>
              {activityLogs.map((log, index) => (
                <React.Fragment key={log.id}>
                  {index > 0 && <Divider />}
                  <ListItem>
                    <ListItemIcon>
                      {getActivityIcon(log.action)}
                    </ListItemIcon>
                    <ListItemText
                      primary={formatActivityMessage(log)}
                      secondary={
                        <Box component="span" sx={{ display: 'flex', gap: 2, flexWrap: 'wrap' }}>
                          <span>
                            {formatDateTime(log.timestamp)}
                          </span>
                          {log.actorType === 'admin' && log.details?.sentBy && (
                            <span>by {log.details.sentBy}</span>
                          )}
                          {log.actorType === 'admin' && log.details?.createdBy && (
                            <span>by {log.details.createdBy}</span>
                          )}
                          {log.actorType === 'admin' && log.details?.exportedBy && (
                            <span>by {log.details.exportedBy}</span>
                          )}
                          {log.actorType === 'admin' && log.details?.resentBy && (
                            <span>by {log.details.resentBy}</span>
                          )}
                          {log.actorType === 'admin' && log.details?.deletedBy && (
                            <span>by {log.details.deletedBy}</span>
                          )}
                        </Box>
                      }
                    />
                    {log.action === 'verification_failed' && log.details?.attemptsRemaining !== undefined && (
                      <Chip 
                        label={`${log.details.attemptsRemaining} attempts left`} 
                        size="small" 
                        color="warning" 
                        variant="outlined"
                      />
                    )}
                  </ListItem>
                </React.Fragment>
              ))}
            </List>
          )}
        </AccordionDetails>
      </Accordion>

      {/* Verification Details Dialog */}
      <VerificationDetailsDialog
        open={failureDetailsOpen}
        onClose={() => setFailureDetailsOpen(false)}
        entry={selectedFailedEntry}
        onRetry={handleRetryClick}
      />

      {/* Retry Verification Confirmation Dialog */}
      <Dialog
        open={retryDialogOpen}
        onClose={() => !retrying && setRetryDialogOpen(false)}
      >
        <DialogTitle>Check again</DialogTitle>
        <DialogContent>
          <DialogContentText component="div">
            {retryEntry && (
              <>
                <Box>
                  Are you sure you want to manually retry verification for{' '}
                  <strong>{retryEntry.email}</strong>?
                </Box>
                <Box sx={{ mt: 2 }}>
                  This will attempt to verify the identity information again using the stored data.
                </Box>
                {(retryEntry.verificationAttempts || 0) > 0 && (
                  <Alert severity="info" sx={{ mt: 2 }}>
                    Previous attempts: <strong>{retryEntry.verificationAttempts}</strong>
                  </Alert>
                )}
              </>
            )}
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setRetryDialogOpen(false)} disabled={retrying}>
            Cancel
          </Button>
          <Button 
            onClick={handleRetryVerification} 
            variant="contained" 
            disabled={retrying}
            startIcon={retrying ? <CircularProgress size={16} /> : <RefreshIcon />}
            sx={{ 
              bgcolor: BRAND.primary, 
              '&:hover': { bgcolor: BRAND.primaryDark },
              color: 'white'
            }}
          >
            {retrying ? 'Checking…' : 'Check again'}
          </Button>
        </DialogActions>
      </Dialog>

      {/* CAC Documents Dialog */}
      <Dialog
        open={cacDocumentsDialogOpen}
        onClose={() => !loadingDocuments && setCacDocumentsDialogOpen(false)}
        maxWidth="md"
        fullWidth
      >
        <DialogTitle>
          <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <Typography variant="h6" component="span">CAC documents</Typography>
            <IconButton onClick={() => setCacDocumentsDialogOpen(false)} disabled={loadingDocuments} aria-label="Close">
              <CloseIcon />
            </IconButton>
          </Box>
        </DialogTitle>
        <DialogContent>
          {loadingDocuments ? (
            <Box sx={{ display: 'flex', justifyContent: 'center', p: 4 }}>
              <CircularProgress />
            </Box>
          ) : selectedEntryDocuments.length === 0 ? (
            <Alert severity="info">
              No CAC documents have been uploaded for this entry yet.
            </Alert>
          ) : (
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              <Alert severity="info" sx={{ mb: 2 }}>
                The following documents were uploaded by the customer during verification:
              </Alert>
              
              {selectedEntryDocuments.map((doc) => (
                <Paper
                  key={doc.id}
                  sx={{
                    p: 2,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    border: '1px solid',
                    borderColor: 'divider',
                    '&:hover': {
                      bgcolor: 'action.hover'
                    }
                  }}
                >
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
                    <FileText size={24} color={BRAND.primary} />
                    <Box>
                      <Typography variant="body1" fontWeight="medium">
                        {doc.documentType.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase())}
                      </Typography>
                      <Typography variant="caption" color="textSecondary">
                        {doc.filename} · {(doc.fileSize / 1024 / 1024).toFixed(2)} MB
                      </Typography>
                      <Typography variant="caption" color="textSecondary" display="block">
                        Uploaded: {formatDateTime(doc.uploadedAt)}
                      </Typography>
                    </Box>
                  </Box>
                  <Button
                    variant="outlined"
                    size="small"
                    onClick={() => openPreview(doc, list?.createdBy || '')}
                    sx={{
                      borderColor: BRAND.primary,
                      color: BRAND.primary,
                      '&:hover': {
                        borderColor: BRAND.primaryDark,
                        bgcolor: BRAND.accent
                      }
                    }}
                  >
                    Preview
                  </Button>
                </Paper>
              ))}
            </Box>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setCacDocumentsDialogOpen(false)}>
            Close
          </Button>
        </DialogActions>
      </Dialog>

      {/* CAC Document Preview Component */}
      <CACDocumentPreview
        open={previewOpen}
        onClose={closePreview}
        document={previewDocument}
        ownerId={previewOwnerId}
      />
    </Box>
  );
}
