import React, { useEffect, useMemo, useState } from 'react';
import StaffDataGrid from '@/components/common/StaffDataGrid';
import { submissionBulkActions } from '@/components/common/submissionBulkActions';
import { formatDisplayDate } from '@/utils/dateFormatter';
import { useNavigate } from 'react-router-dom';
import { DataGrid, GridColDef } from '@mui/x-data-grid';
import { FormControl, InputLabel, MenuItem, Select, Typography } from '@mui/material';
import { collection as firestoreCollection, getDocs } from 'firebase/firestore';
import { db } from '@/firebase/config';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/hooks/use-toast';
import { toDateSafe as toDate } from '@/utils/toDateSafe';
import { CLAIM_NAV_ITEMS, canAccessClaimCollection, getClaimTypeLabel } from '@/config/claimAccessPolicy';
import {
  ClaimStage,
  STAGES,
  STAGE_LABELS,
  STEPS,
  WaitingOn,
  daysSinceNotification,
  resolveClaimBlock,
} from '@/lib/claimLifecycle';
import { StaffTablePage } from '@/components/common/StaffTablePage';
import { StatusPill } from '@/components/common/States';

interface QueueRow {
  id: string;
  collection: string;
  docId: string;
  ticketId: string;
  formType: string;
  claimant: string;
  stage: ClaimStage;
  step: string;
  waitingOn: WaitingOn;
  days: number | null;
  lastUpdate: Date | null;
}

const WAITING_LABELS: Record<WaitingOn, string> = { customer: 'Customer', nem: 'NEM', none: '—' };

const STAGE_TONES: Record<ClaimStage, 'neutral' | 'success' | 'danger' | 'info'> = {
  report: 'info',
  submit: 'info',
  review: 'info',
  accept: 'info',
  pay: 'success',
  closed: 'neutral',
  declined: 'danger',
};

function claimantName(data: Record<string, any>): string {
  const composite = [data.firstName, data.lastName].filter(Boolean).join(' ').trim();
  return (
    data.nameOfInsured ||
    data.insuredName ||
    data.companyName ||
    data.fullName ||
    data.name ||
    composite ||
    data.email ||
    data.insuredEmail ||
    'N/A'
  );
}

export function buildQueueRow(collectionName: string, docId: string, data: Record<string, any>, now = Date.now()): QueueRow {
  const block = resolveClaimBlock(data);
  const lastHistory = block.history[block.history.length - 1];
  const lastUpdate =
    toDate(data.updatedAt) ||
    (lastHistory ? new Date(lastHistory.at) : null) ||
    toDate(data.submittedAt) ||
    toDate(data.timestamp) ||
    toDate(data.createdAt);
  return {
    id: `${collectionName}/${docId}`,
    collection: collectionName,
    docId,
    ticketId: data.ticketId || docId,
    formType: getClaimTypeLabel(collectionName),
    claimant: claimantName(data),
    stage: block.stage,
    step: STEPS[block.step].label,
    waitingOn: block.waitingOn,
    days: daysSinceNotification(block, now),
    lastUpdate,
  };
}

const ClaimsQueue: React.FC = () => {
  const { user, isAdmin } = useAuth();
  const navigate = useNavigate();
  const { toast } = useToast();
  const [rows, setRows] = useState<QueueRow[]>([]);
  const [loading, setLoading] = useState(true);
  /** Claim types whose collection could not be read on the last load. */
  const [failedCount, setFailedCount] = useState(0);
  const [reloadKey, setReloadKey] = useState(0);
  const [stageFilter, setStageFilter] = useState<'all' | ClaimStage>('all');

  const visibleCollections = useMemo(
    () => CLAIM_NAV_ITEMS.map((item) => item.collection).filter((name) => canAccessClaimCollection(user, name)),
    [user],
  );

  useEffect(() => {
    if (!user || !isAdmin()) {
      navigate('/unauthorized');
      return;
    }

    let cancelled = false;
    const load = async () => {
      setLoading(true);
      let failed = 0;
      const results = await Promise.all(
        visibleCollections.map(async (name) => {
          try {
            const snapshot = await getDocs(firestoreCollection(db, name));
            return snapshot.docs.map((snap) => buildQueueRow(name, snap.id, snap.data()));
          } catch (error) {
            console.error(`ClaimsQueue: failed to load ${name}`, error);
            failed += 1;
            return [];
          }
        }),
      );
      if (cancelled) return;
      const merged = results.flat().sort((a, b) => (b.days ?? -1) - (a.days ?? -1));
      setRows(merged);
      setFailedCount(failed);
      setLoading(false);
      if (merged.length === 0 && visibleCollections.length === 0) {
        toast({ title: 'No claim types assigned', description: 'Ask an administrator to assign claim units to your account.' });
      }
    };
    load();
    return () => {
      cancelled = true;
    };
  }, [user, isAdmin, navigate, visibleCollections, toast, reloadKey]);

  const filteredRows = useMemo(
    () => (stageFilter === 'all' ? rows : rows.filter((row) => row.stage === stageFilter)),
    [rows, stageFilter],
  );

  const columns: GridColDef<QueueRow>[] = [
    { field: 'ticketId', headerName: 'Claim number', width: 170 },
    { field: 'formType', headerName: 'Form type', width: 220 },
    { field: 'claimant', headerName: 'Claimant', flex: 1, minWidth: 180 },
    {
      field: 'stage',
      headerName: 'Stage',
      width: 120,
      valueFormatter: (value: ClaimStage) => STAGE_LABELS[value] || value,
      renderCell: (params) => (
        <StatusPill tone={STAGE_TONES[params.row.stage] ?? 'neutral'}>{STAGE_LABELS[params.row.stage] ?? params.row.stage}</StatusPill>
      ),
    },
    { field: 'step', headerName: 'Step', width: 220 },
    {
      field: 'waitingOn',
      headerName: 'Waiting on',
      width: 120,
      valueFormatter: (value: WaitingOn) => WAITING_LABELS[value] || value,
    },
    {
      field: 'days',
      headerName: 'Days since notification',
      width: 190,
      type: 'number',
      renderCell: (params) => {
        const days = params.row.days;
        if (days === null) return <span>—</span>;
        return (
          <Typography
            component="span"
            variant="body2"
            sx={{ color: days > 45 ? 'error.main' : 'inherit', fontWeight: days > 60 ? 700 : 400 }}
          >
            {days}
          </Typography>
        );
      },
    },
    {
      field: 'lastUpdate',
      headerName: 'Last update',
      width: 140,
      type: 'date',
      valueFormatter: (value: Date | null) => formatDisplayDate(value),
    },
  ];

  if (!user || !isAdmin()) {
    return null;
  }

  const retry = () => setReloadKey((key) => key + 1);
  const allFailed = failedCount > 0 && failedCount === visibleCollections.length;
  const noClaimTypes = !loading && visibleCollections.length === 0;

  // Rows come from several claim collections; each delete goes to its own collection and document.
  const bulkActions = submissionBulkActions<QueueRow>({
    collection: (row) => row.collection,
    idOf: (row) => row.docId,
    noun: 'claim',
    onDeleted: () => setReloadKey((key) => key + 1),
  });

  return (
    <StaffTablePage
      title="Claims queue"
      count={rows.length}
      shownCount={filteredRows.length}
      loading={loading}
      error={allFailed}
      onRetry={retry}
      noun="claim"
      emptyTitle={noClaimTypes ? 'No claim types assigned' : 'No claims yet'}
      emptyDescription={
        noClaimTypes
          ? 'Ask an administrator to assign claim units to your account.'
          : `New claims for your ${visibleCollections.length.toLocaleString('en-NG')} claim type${visibleCollections.length === 1 ? '' : 's'} appear here as soon as customers send them.`
      }
      filters={
        <>
          <FormControl size="small" sx={{ minWidth: 160 }}>
            <InputLabel id="claims-queue-stage-label">Stage</InputLabel>
            <Select
              labelId="claims-queue-stage-label"
              label="Stage"
              value={stageFilter}
              onChange={(e) => setStageFilter(e.target.value as 'all' | ClaimStage)}
            >
              <MenuItem value="all">All stages</MenuItem>
              {STAGES.map((stage) => (
                <MenuItem key={stage} value={stage}>{STAGE_LABELS[stage]}</MenuItem>
              ))}
            </Select>
          </FormControl>
          <span className="text-sm text-muted-foreground">
            {visibleCollections.length.toLocaleString('en-NG')} claim type{visibleCollections.length === 1 ? '' : 's'}
          </span>
        </>
      }
    >
      {failedCount > 0 && !allFailed && (
        <div role="alert" className="mb-3 flex flex-wrap items-center gap-3 rounded-xl border border-warning-line bg-warning-soft px-4 py-3 text-sm text-warning">
          <span>
            {failedCount.toLocaleString('en-NG')} claim type{failedCount === 1 ? '' : 's'} didn’t load, so some claims are missing from this list.
          </span>
          <button
            type="button"
            onClick={retry}
            className="font-semibold underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
          >
            Try again
          </button>
        </div>
      )}
      <div style={{ height: 640, width: '100%' }}>
        <StaffDataGrid
          rows={filteredRows}
          columns={columns}
          loading={loading}
          bulkActions={bulkActions}
          noun="claim"
          initialState={{ pagination: { paginationModel: { pageSize: 25 } } }}
          onRowClick={(params) => navigate(`/admin/form/${params.row.collection}/${params.row.docId}`)}
          sx={{ '& .MuiDataGrid-row': { cursor: 'pointer' } }}
        />
      </div>
    </StaffTablePage>
  );
};

export default ClaimsQueue;
