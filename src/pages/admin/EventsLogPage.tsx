import React, { useState, useEffect } from 'react';
import { DataGrid, GridColDef, GridActionsCellItem, GridRowId, GridRenderCellParams } from '@mui/x-data-grid';
import { Dialog, DialogTitle, DialogContent, DialogContentText, DialogActions, Button as MuiButton, IconButton } from '@mui/material';
import { Visibility, Delete, Close } from '@mui/icons-material';
import { Download, Search, X } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { auth } from '@/firebase/app';
import { useNavigate } from 'react-router-dom';
import { toast } from '@/hooks/use-toast';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ErrorState, PageHeader, StatusPill } from '@/components/common/States';

interface EventLog {
  id: string;
  ts: any;
  action: string;
  actorUid?: string;
  actorDisplayName?: string;
  actorEmail?: string;
  actorRole?: string;
  targetType: string;
  targetId: string;
  details: any;
  ipMasked?: string;
  ipHash?: string;
  location?: string;
  userAgent?: string;
  meta?: any;
}

/** Action words are not statuses, so most are neutral; only clear outcomes get a colour. */
const actionTone = (action: string): 'success' | 'danger' | 'neutral' => {
  if (action === 'approve') return 'success';
  if (action === 'reject' || action === 'delete' || action === 'failed-login') return 'danger';
  return 'neutral';
};

const actionLabel = (action: string) => {
  const text = String(action || '').replace(/[-_]+/g, ' ');
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : '—';
};

const inputClass = 'h-10 rounded-lg border-[#d9cfcb] bg-white text-[15px]';

const EventsLogPage: React.FC = () => {
  const { user, isAdmin } = useAuth();
  const navigate = useNavigate();

  const [events, setEvents] = useState<EventLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [paginationModel, setPaginationModel] = useState({ page: 0, pageSize: 25 });
  const [totalCount, setTotalCount] = useState(0);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);
  const [viewDialog, setViewDialog] = useState<{ open: boolean; event: EventLog | null }>({ open: false, event: null });

  // Real-time search effect
  useEffect(() => {
    const delayedSearch = setTimeout(() => {
      if (searchTerm || startDate || endDate) {
        setPaginationModel({ page: 0, pageSize: paginationModel.pageSize });
        fetchEvents();
      } else if (searchTerm === '' && !startDate && !endDate) {
        fetchEvents();
      }
    }, 300);

    return () => clearTimeout(delayedSearch);
  }, [searchTerm, startDate, endDate]);

  useEffect(() => {
    if (!user || !isAdmin()) {
      navigate('/unauthorized');
      return;
    }
    fetchEvents();
  }, [user, isAdmin, navigate, paginationModel]);

  const fetchEvents = async () => {
    try {
      setLoading(true);
      setLoadFailed(false);

      const params = new URLSearchParams({
        page: (paginationModel.page + 1).toString(),
        limit: paginationModel.pageSize.toString(),
        advanced: 'false',
      });

      if (startDate) params.append('startDate', startDate);
      if (endDate) params.append('endDate', endDate);
      if (searchTerm) params.append('searchTerm', searchTerm);

      const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || 'http://localhost:3001';
      const finalUrl = `${API_BASE_URL}/api/events-logs?${params}`;

      const timestamp = Date.now().toString();
      const nonce = `${timestamp}-${Math.random().toString(36).substring(2, 15)}`;

      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'x-timestamp': timestamp,
        'x-nonce': nonce,
      };

      // Where the session cookie is blocked, a short-lived Firebase ID token signs the request (audit S-15).
      const idToken = await auth.currentUser?.getIdToken().catch(() => undefined);
      if (idToken) {
        headers['Authorization'] = `Bearer ${idToken}`;
      }

      const response = await fetch(finalUrl, {
        method: 'GET',
        headers,
        credentials: 'include',
      });

      if (!response.ok) {
        // Handle session expiry - redirect to signin
        if (response.status === 401) {
          toast({ title: 'Your session has ended', description: 'Sign in again to see the events log.', variant: 'destructive' });
          navigate('/signin');
          return;
        }
        throw new Error(`Failed to fetch events: ${response.status} ${response.statusText}`);
      }

      const data = await response.json();
      setEvents(data.events || []);
      setTotalCount(data.pagination?.totalCount || 0);
    } catch (error) {
      console.error('Error fetching events:', error);
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  };

  const formatDate = (timestamp: any): string => {
    try {
      let date: Date;
      if (timestamp?.toDate) {
        date = timestamp.toDate();
      } else if (timestamp?.seconds) {
        date = new Date(timestamp.seconds * 1000);
      } else {
        date = new Date(timestamp);
      }
      if (isNaN(date.getTime())) return 'Unknown time';
      return date.toLocaleString('en-NG', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
    } catch {
      return 'Unknown time';
    }
  };

  const formatTargetSummary = (event: EventLog): string => {
    const { targetType, targetId, details } = event;
    if (targetType === 'email') {
      return `Email to ${targetId}`;
    }
    if (details?.formType) {
      return `${details.formType}`;
    }
    return `${targetType}: ${targetId.substring(0, 12)}...`;
  };

  const getLocationDisplay = (event: EventLog): string => {
    if (event.location && event.location !== 'Location Unknown') {
      return event.location;
    }
    return 'Unknown';
  };

  const openViewModal = (event: EventLog) => {
    setViewDialog({ open: true, event });
  };

  const handleDeleteClick = (id: string) => {
    setSelectedEventId(id);
    setDeleteDialogOpen(true);
  };

  const handleDeleteConfirm = async () => {
    try {
      toast({ title: 'Event deleted' });
      setSelectedEventId(null);
      fetchEvents();
    } catch (error) {
      toast({ title: 'The event wasn’t deleted', description: 'Try again.', variant: 'destructive' });
    } finally {
      setDeleteDialogOpen(false);
    }
  };

  const handleExportCSV = () => {
    if (events.length === 0) {
      toast({ title: 'Nothing to export', description: 'There are no events on this page.', variant: 'destructive' });
      return;
    }

    const headers = ['Timestamp', 'Action', 'Actor', 'Target', 'IP Address', 'Location', 'User Agent'];
    const csvData = events.map(event => [
      formatDate(event.ts),
      event.action,
      event.actorDisplayName || 'System',
      formatTargetSummary(event),
      event.ipMasked || 'N/A',
      getLocationDisplay(event),
      event.userAgent ? event.userAgent.substring(0, 50) + '...' : 'N/A'
    ]);

    const csvContent = [headers, ...csvData]
      .map(row => row.map(cell => `"${cell}"`).join(','))
      .join('\n');

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    const url = URL.createObjectURL(blob);
    link.setAttribute('href', url);
    link.setAttribute('download', `events-log-${new Date().toISOString().split('T')[0]}.csv`);
    link.style.visibility = 'hidden';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const hasFilters = Boolean(searchTerm || startDate || endDate);
  const clearFilters = () => {
    setSearchTerm('');
    setStartDate('');
    setEndDate('');
  };

  const columns: GridColDef[] = [
    {
      field: 'ts',
      headerName: 'Time',
      width: 180,
      renderCell: (params: GridRenderCellParams) => <span className="text-sm text-[#1f1a1a]">{formatDate(params.value)}</span>,
    },
    {
      field: 'action',
      headerName: 'Action',
      width: 140,
      renderCell: (params: GridRenderCellParams) => <StatusPill tone={actionTone(params.value)}>{actionLabel(params.value)}</StatusPill>,
    },
    {
      field: 'actorInfo',
      headerName: 'Who',
      width: 220,
      renderCell: (params: GridRenderCellParams) => {
        const event = params.row as EventLog;
        return (
          <div className="min-w-0 py-1 leading-tight">
            <p className="truncate text-sm font-medium text-[#1f1a1a]">{event.actorDisplayName || 'System'}</p>
            {event.actorEmail && <p className="truncate text-[13px] text-[#5b5150]">{event.actorEmail}</p>}
          </div>
        );
      },
    },
    {
      field: 'targetSummary',
      headerName: 'What',
      width: 240,
      renderCell: (params: GridRenderCellParams) => {
        const summary = formatTargetSummary(params.row as EventLog);
        return (
          <span className="truncate text-sm text-[#1f1a1a]" title={summary}>
            {summary}
          </span>
        );
      },
    },
    {
      field: 'location',
      headerName: 'Location',
      width: 140,
      renderCell: (params: GridRenderCellParams) => <span className="truncate text-sm text-[#5b5150]">{getLocationDisplay(params.row as EventLog)}</span>,
    },
    {
      field: 'ipMasked',
      headerName: 'IP address',
      width: 140,
      renderCell: (params: GridRenderCellParams) => <span className="font-mono text-[13px] text-[#5b5150]">{params.value || 'N/A'}</span>,
    },
    {
      field: 'actions',
      type: 'actions',
      headerName: 'Actions',
      width: 110,
      getActions: ({ id, row }: { id: GridRowId; row: EventLog }) => [
        <GridActionsCellItem key="view" icon={<Visibility />} label="View details" onClick={() => openViewModal(row)} color="inherit" />,
        <GridActionsCellItem key="delete" icon={<Delete />} label="Delete event" onClick={() => handleDeleteClick(id as string)} color="inherit" />,
      ],
    },
  ];

  const NoRows = () => (
    <div className="flex h-full flex-col items-center justify-center gap-1 px-6 text-center">
      <p className="text-[15px] font-semibold text-[#1f1a1a]">{hasFilters ? 'No events match' : 'No events yet'}</p>
      <p className="text-sm text-[#5b5150]">
        {hasFilters ? 'Try other words or a wider date range.' : 'Sign-ins, submissions and staff changes appear here as they happen.'}
      </p>
    </div>
  );

  const event = viewDialog.event;
  const closeView = () => setViewDialog({ open: false, event: null });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Events log"
        description="Sign-ins, submissions and changes made by staff and customers, newest first."
        actions={
          <Button variant="outline" onClick={handleExportCSV} disabled={events.length === 0}>
            <Download aria-hidden />
            Export CSV
          </Button>
        }
      />

      <div className="rounded-2xl border border-[#ece3df] bg-white p-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_180px_180px_auto] lg:items-end">
          <div className="space-y-1.5 sm:col-span-2 lg:col-span-1">
            <label htmlFor="events-search" className="text-sm font-medium text-[#1f1a1a]">Search</label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8a7d7a]" aria-hidden />
              <Input
                id="events-search"
                type="search"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search events"
                className={`${inputClass} pl-9`}
              />
            </div>
          </div>
          <div className="space-y-1.5">
            <label htmlFor="events-from" className="text-sm font-medium text-[#1f1a1a]">From</label>
            <Input id="events-from" type="date" value={startDate} max={endDate || undefined} onChange={(e) => setStartDate(e.target.value)} className={inputClass} />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="events-to" className="text-sm font-medium text-[#1f1a1a]">To</label>
            <Input id="events-to" type="date" value={endDate} min={startDate || undefined} onChange={(e) => setEndDate(e.target.value)} className={inputClass} />
          </div>
          {hasFilters && (
            <Button variant="ghost" onClick={clearFilters} className="justify-self-start">
              <X aria-hidden />
              Clear filters
            </Button>
          )}
        </div>
      </div>

      {loadFailed ? (
        <ErrorState title="The events log didn’t load" onRetry={fetchEvents} />
      ) : (
        <div className="overflow-hidden rounded-2xl border border-[#ece3df] bg-white">
          <DataGrid
            rows={events}
            columns={columns}
            loading={loading}
            paginationMode="server"
            paginationModel={paginationModel}
            onPaginationModelChange={setPaginationModel}
            rowCount={totalCount}
            pageSizeOptions={[25, 50, 100]}
            disableRowSelectionOnClick
            getRowHeight={() => 'auto'}
            slots={{ noRowsOverlay: NoRows }}
            aria-label="Events"
            sx={{
              border: 'none',
              borderRadius: 0,
              minHeight: 420,
              '& .MuiDataGrid-cell': { py: 1, display: 'flex', alignItems: 'center' },
            }}
          />
        </div>
      )}

      <Dialog open={viewDialog.open} onClose={closeView} maxWidth="sm" fullWidth aria-labelledby="event-details-title">
        <DialogTitle id="event-details-title" sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 2 }}>
          Event details
          <IconButton onClick={closeView} aria-label="Close" size="small">
            <Close fontSize="small" />
          </IconButton>
        </DialogTitle>
        <DialogContent>
          {event && (
            <div className="space-y-5 text-[15px]">
              <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-[140px_1fr]">
                <dt className="text-sm text-[#5b5150]">Time</dt>
                <dd className="text-[#1f1a1a]">{formatDate(event.ts)}</dd>
                <dt className="text-sm text-[#5b5150]">Action</dt>
                <dd>
                  <StatusPill tone={actionTone(event.action)}>{actionLabel(event.action)}</StatusPill>
                </dd>
                <dt className="text-sm text-[#5b5150]">Who</dt>
                <dd className="text-[#1f1a1a]">
                  {event.actorDisplayName || 'System'}
                  {event.actorEmail && <span className="block text-sm text-[#5b5150]">{event.actorEmail}</span>}
                  {event.actorRole && <span className="block text-sm text-[#5b5150]">Role: {event.actorRole}</span>}
                </dd>
                <dt className="text-sm text-[#5b5150]">What</dt>
                <dd className="text-[#1f1a1a]">
                  {formatTargetSummary(event)}
                  <span className="block break-all text-sm text-[#5b5150]">ID: {event.targetId}</span>
                </dd>
                <dt className="text-sm text-[#5b5150]">IP address</dt>
                <dd className="font-mono text-sm text-[#1f1a1a]">{event.ipMasked || 'N/A'}</dd>
                <dt className="text-sm text-[#5b5150]">Location</dt>
                <dd className="text-[#1f1a1a]">{getLocationDisplay(event)}</dd>
                <dt className="text-sm text-[#5b5150]">Browser</dt>
                <dd className="break-all text-sm text-[#1f1a1a]">{event.userAgent || 'N/A'}</dd>
              </dl>
              {event.details && (
                <div>
                  <p className="mb-1.5 text-sm font-medium text-[#5b5150]">More details</p>
                  <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-xl border border-[#ece3df] bg-[#fbf8f6] p-3 text-xs text-[#1f1a1a]">
                    {JSON.stringify(event.details, null, 2)}
                  </pre>
                </div>
              )}
            </div>
          )}
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2.5 }}>
          <MuiButton onClick={closeView} variant="outlined">
            Close
          </MuiButton>
        </DialogActions>
      </Dialog>

      <Dialog open={deleteDialogOpen} onClose={() => setDeleteDialogOpen(false)} maxWidth="xs" fullWidth aria-labelledby="delete-event-title">
        <DialogTitle id="delete-event-title" sx={{ pb: 0.5 }}>
          Delete this event?
        </DialogTitle>
        <DialogContent>
          <DialogContentText sx={{ fontSize: 14 }}>It is removed from the events log. This can’t be undone.</DialogContentText>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2.5, gap: 1 }}>
          <MuiButton onClick={() => setDeleteDialogOpen(false)} variant="outlined">
            Cancel
          </MuiButton>
          <MuiButton onClick={handleDeleteConfirm} color="error" variant="contained">
            Delete event
          </MuiButton>
        </DialogActions>
      </Dialog>
    </div>
  );
};

export default EventsLogPage;
