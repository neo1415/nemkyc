import React, { useState, useEffect, useMemo } from 'react';
import type { GridColDef } from '@mui/x-data-grid';
import StaffDataGrid, { type StaffBulkAction } from '../../components/common/StaffDataGrid';
import { rolesFor } from '../../config/staffAccess';
import { runEachItem } from '../../services/bulkActionsApi';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../hooks/use-toast';
import { getAllUsers, updateUserRole, deleteUser } from '../../services/userService';
import { Button } from '../../components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../components/ui/select';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '../../components/ui/alert-dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../../components/ui/tabs';
import { Shield, Trash2, UserPlus, UserRoundCheck } from 'lucide-react';
import { normalizeRole, isAdminRole } from '../../utils/roleNormalization';
import { CreateUserModal } from '../../components/admin/CreateUserModal';
import { EditUserClaimAccessModal } from '../../components/admin/EditUserClaimAccessModal';
import { TurnOffTwoStepButton } from '../../components/admin/TurnOffTwoStepButton';
import { formatClaimAccessSummary } from '../../config/claimAccessPolicy';
import { toDateSafe } from '../../utils/toDateSafe';
import { EmptyState, ErrorState, PageHeader, SkeletonRows, StatusPill } from '../../components/common/States';
import { formatDisplayDateTime } from '../../utils/dateFormatter';

interface UserRole {
  id: string;
  name: string;
  email: string;
  role: string;
  dateCreated?: any;
  /** Self sign-up (POST /api/register) writes `createdAt`; staff-created accounts write `dateCreated`. */
  createdAt?: unknown;
  dateModified?: any;
  mfaEnrolled?: boolean | null;
  assignedClaimCollections?: string[] | null;
  claimAccessAll?: boolean;
  brokerRequest?: { status?: string } | null;
  roleRequest?: { status?: string; role?: string } | null;
}

/** The role someone asked for at sign-up and is still waiting for (audit L-12), or null. */
const requestedRoleOf = (u: UserRole): string | null =>
  u.brokerRequest?.status === 'pending' ? 'broker'
    : (u.roleRequest?.status === 'pending' ? (u.roleRequest.role || null) : null);

const ROLE_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'default', label: 'Customer' },
  { value: 'broker', label: 'Broker' },
  { value: 'claims', label: 'Claims' },
  { value: 'compliance', label: 'Compliance' },
  { value: 'admin', label: 'Admin' },
  { value: 'super admin', label: 'Super admin' },
];

const roleLabel = (role: string | undefined | null) => {
  const normalized = normalizeRole(role || '');
  return ROLE_OPTIONS.find((option) => option.value === normalized)?.label ?? (role ? role.charAt(0).toUpperCase() + role.slice(1) : 'None');
};

const closedRoleDialog = { open: false, userId: '', userName: '', currentRole: '', newRole: '' };

const AdminUsersTable: React.FC = () => {
  const { user, hasRole } = useAuth();
  const navigate = useNavigate();
  const { toast } = useToast();
  const [users, setUsers] = useState<UserRole[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [claimAccessModalOpen, setClaimAccessModalOpen] = useState(false);
  const [selectedClaimsUser, setSelectedClaimsUser] = useState<UserRole | null>(null);
  const [roleChangeDialog, setRoleChangeDialog] = useState(closedRoleDialog);

  useEffect(() => {
    if (!hasRole('super admin')) {
      navigate('/unauthorized');
      return;
    }
    fetchUsers();
  }, [hasRole, navigate]);

  const fetchUsers = async () => {
    try {
      setLoading(true);
      setLoadFailed(false);
      const usersList = await getAllUsers();
      setUsers(usersList);
    } catch (error) {
      console.error('Error fetching users:', error);
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  };

  const formatDateTime = (timestamp: unknown): string => formatDisplayDateTime(timestamp, '—');

  const handleRoleChange = async (userId: string, newRole: string) => {
    const target = users.find(u => u.id === userId);
    if (!target) return;
    setRoleChangeDialog({ open: true, userId, userName: target.name, currentRole: target.role, newRole });
  };

  const confirmRoleChange = async () => {
    const { userId, newRole } = roleChangeDialog;

    try {
      // Backend verifies session token and extracts updater UID automatically
      await updateUserRole(userId, newRole);

      const now = new Date();
      setUsers(prevUsers =>
        prevUsers.map(u =>
          u.id === userId
            // The server marks any pending request granted or declined with this change.
            ? { ...u, role: newRole, dateModified: now, brokerRequest: null, roleRequest: null }
            : u
        )
      );

      toast({ title: 'Role changed', description: `${roleChangeDialog.userName} is now ${roleLabel(newRole)}.`, duration: 3000 });
    } catch (error) {
      console.error('Error updating user role:', error);
      toast({ title: 'The role wasn’t changed', description: 'Try again. If it keeps happening, tell the IT team.', variant: 'destructive' });
    } finally {
      setRoleChangeDialog(closedRoleDialog);
    }
  };

  const handleTwoStepTurnedOff = (userId: string, result: { ok: true } | { ok: false; message: string }) => {
    if ('message' in result) {
      toast({ title: 'Two-step sign-in is still on', description: result.message, variant: 'destructive' });
      return;
    }
    setUsers(prevUsers => prevUsers.map(u => (u.id === userId ? { ...u, mfaEnrolled: false } : u)));
    toast({ title: 'Two-step sign-in turned off', description: 'They will set it up again at their next sign-in if their role needs it.', duration: 5000 });
  };

  // Declining keeps the current role; the server records the request as declined.
  const handleDeclineRequest = async (target: UserRole) => {
    try {
      await updateUserRole(target.id, target.role);
      setUsers(prev => prev.map(u => (u.id === target.id ? { ...u, brokerRequest: null, roleRequest: null, dateModified: new Date() } : u)));
      toast({ title: 'Request declined', description: `${target.name || target.email} keeps the ${roleLabel(target.role)} role.`, duration: 3000 });
    } catch (error) {
      console.error('Error declining request:', error);
      toast({ title: 'The request wasn’t declined', description: 'Try again.', variant: 'destructive' });
    }
  };

  const handleDeleteUser = async (userId: string, userName: string) => {
    try {
      // Backend verifies session token and extracts deleter UID automatically
      await deleteUser(userId, userName);
      setUsers(prevUsers => prevUsers.filter(u => u.id !== userId));
      toast({ title: 'User deleted', description: `${userName} can no longer sign in.`, duration: 3000 });
    } catch (error) {
      console.error('Error deleting user:', error);
      toast({ title: 'The user wasn’t deleted', description: 'Try again. If it keeps happening, tell the IT team.', variant: 'destructive' });
    }
  };

  const handleCreateSuccess = () => {
    fetchUsers();
    toast({ title: 'User created', description: 'We sent them a welcome email.', duration: 3000 });
  };

  // Regular users: 'default' and 'broker'. Staff: admin, super admin, compliance and claims.
  const waitingUsers = users.filter(u => requestedRoleOf(u));
  const regularUsers = users.filter(u => !isAdminRole(u.role));
  const adminUsers = users.filter(u => isAdminRole(u.role));

  const header = (
    <PageHeader
      title="Users"
      description="Everyone with an account, their role and, for claims officers, which claims they can open."
      actions={
        <Button onClick={() => setCreateModalOpen(true)} disabled={loading || loadFailed}>
          <UserPlus aria-hidden />
          Create user
        </Button>
      }
    />
  );

  // One column set for both tabs; the shared staff grid adds search, columns, density, export and ticking.
  // Not memoised: the cells call handlers that read the latest list of users.
  const columns: GridColDef<UserRole>[] = [
    {
      field: 'name',
      headerName: 'Name',
      flex: 1,
      minWidth: 220,
      valueGetter: (_v, row) => `${row.name || ''} ${row.email || ''}`.trim(),
      renderCell: ({ row }) => (
        <div className="min-w-0 py-1 leading-tight">
          <p className="truncate font-medium text-[#1f1a1a]">{row.name || '—'}</p>
          <p className="truncate text-[13px] text-[#5b5150]">{row.email}</p>
        </div>
      ),
    },
    {
      field: 'role',
      headerName: 'Role',
      width: 280,
      valueGetter: (_v, row) => roleLabel(row.role),
      renderCell: ({ row }) => {
        const requested = requestedRoleOf(row);
        return (
          <div className="flex flex-wrap items-center gap-2">
            <StatusPill>{roleLabel(row.role)}</StatusPill>
            {requested && <StatusPill tone="warning">Asked for {roleLabel(requested)}</StatusPill>}
            <Select value={row.role} onValueChange={(value) => handleRoleChange(row.id, value)}>
              <SelectTrigger aria-label={`Change role for ${row.name || row.email}`} className="h-8 w-auto gap-1 rounded-lg border-[#d9cfcb] px-2 text-[13px] text-[#5b5150]">
                <span>Change</span>
              </SelectTrigger>
              <SelectContent>
                {ROLE_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        );
      },
    },
    {
      field: 'claimAccess',
      headerName: 'Claim access',
      width: 260,
      valueGetter: (_v, row) => (normalizeRole(row.role) === 'claims' ? formatClaimAccessSummary(row.role, row.email, row.assignedClaimCollections, row.claimAccessAll) : ''),
      renderCell: ({ row, value }) =>
        normalizeRole(row.role) === 'claims' ? (
          <div className="flex min-w-0 items-center gap-2">
            <span className="truncate text-sm text-[#1f1a1a]">{String(value)}</span>
            <Button
              variant="outline"
              size="sm"
              aria-label={`Edit claim access for ${row.name || row.email}`}
              onClick={() => {
                setSelectedClaimsUser(row);
                setClaimAccessModalOpen(true);
              }}
            >
              <Shield aria-hidden />
              Edit
            </Button>
          </div>
        ) : (
          <span className="text-[#8a7d7a]" aria-label="Not applicable">—</span>
        ),
    },
    {
      field: 'created',
      headerName: 'Created',
      width: 170,
      valueGetter: (_v, row) => toDateSafe(row.dateCreated || row.createdAt)?.getTime() ?? 0,
      renderCell: ({ row }) => <span className="text-[#5b5150]">{formatDateTime(row.dateCreated || row.createdAt)}</span>,
    },
    {
      field: 'dateModified',
      headerName: 'Last changed',
      width: 170,
      valueGetter: (_v, row) => toDateSafe(row.dateModified)?.getTime() ?? 0,
      renderCell: ({ row }) => <span className="text-[#5b5150]">{formatDateTime(row.dateModified)}</span>,
    },
    {
      field: 'actions',
      headerName: 'Actions',
      width: 170,
      sortable: false,
      filterable: false,
      renderCell: ({ row }) => (
        <div className="flex items-center justify-end gap-2">
          {row.mfaEnrolled && row.id !== user?.uid && (
            <TurnOffTwoStepButton userId={row.id} userName={row.name} onDone={(result) => handleTwoStepTurnedOff(row.id, result)} />
          )}
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button variant="outline" size="icon" className="h-9 w-9 text-[#b42318] hover:border-[#b42318] hover:text-[#b42318]" aria-label={`Delete ${row.name || row.email}`}>
                <Trash2 aria-hidden />
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Delete {row.name || row.email}?</AlertDialogTitle>
                <AlertDialogDescription>Their account is removed and they can no longer sign in. This can’t be undone.</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Cancel</AlertDialogCancel>
                <AlertDialogAction onClick={() => handleDeleteUser(row.id, row.name)} className="bg-[#b42318] text-white hover:bg-[#912018]">
                  Delete user
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>
      ),
    },
  ];

  // Bulk delete: super admins only (the same check as deleting one account), never your own account.
  const bulkActions = useMemo<StaffBulkAction<UserRole>[]>(() => [
    {
      key: 'delete',
      label: 'Delete',
      tone: 'danger',
      roles: rolesFor('users'),
      confirmTitle: (count) => `Delete ${count} ${count === 1 ? 'account' : 'accounts'}?`,
      confirmBody: () => 'Each account is removed and can no longer sign in. Your own account is never deleted here. This can’t be undone.',
      confirmLabel: (count) => `Delete ${count} ${count === 1 ? 'account' : 'accounts'}`,
      doneMessage: (done) => `${done} ${done === 1 ? 'account' : 'accounts'} deleted`,
      run: (rows) =>
        runEachItem(rows, async (row) => {
          if (row.id === user?.uid) throw new Error('You cannot delete your own account.');
          await deleteUser(row.id, row.name, { quiet: true });
        }),
      onDone: (ids) => setUsers((prev) => prev.filter((u) => !ids.includes(u.id))),
    },
  ], [user?.uid]);

  const renderUserTable = (usersList: UserRole[], emptyTitle: string, emptyText: string) =>
    usersList.length === 0 ? (
      <EmptyState title={emptyTitle} description={emptyText} />
    ) : (
      <div style={{ height: 600, width: '100%' }}>
        <StaffDataGrid<UserRole>
          rows={usersList}
          columns={columns}
          loading={loading}
          noun="account"
          searchPlaceholder="Search name or email"
          bulkActions={bulkActions}
          getRowHeight={() => 'auto'}
          sx={{ '& .MuiDataGrid-cell': { py: 1, display: 'flex', alignItems: 'center' } }}
        />
      </div>
    );

  if (loading && users.length === 0) {
    return (
      <div className="space-y-6">
        {header}
        <SkeletonRows rows={6} label="Loading users" />
      </div>
    );
  }

  if (loadFailed) {
    return (
      <div className="space-y-6">
        {header}
        <ErrorState title="The user list didn’t load" onRetry={fetchUsers} />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {header}

      {waitingUsers.length > 0 && (
        <section aria-labelledby="role-requests-title" className="rounded-2xl border border-[#fedf89] bg-[#fffaeb]">
          <div className="flex items-start gap-3 px-5 pt-5">
            <UserRoundCheck className="mt-0.5 h-5 w-5 shrink-0 text-[#b54708]" aria-hidden />
            <div>
              <h2 id="role-requests-title" className="text-lg font-semibold text-[#1f1a1a]">
                {waitingUsers.length === 1 ? '1 role request is' : `${waitingUsers.length} role requests are`} waiting for you
              </h2>
              <p className="mt-0.5 text-sm text-[#5b5150]">
                These people asked for a role when they signed up. Granting changes their role; declining keeps the role they have.
              </p>
            </div>
          </div>
          <ul className="mt-4 divide-y divide-[#fedf89] border-t border-[#fedf89]">
            {waitingUsers.map((waiting) => {
              const requested = requestedRoleOf(waiting)!;
              return (
                <li key={waiting.id} className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <p className="font-medium text-[#1f1a1a]">{waiting.name || waiting.email}</p>
                    <p className="truncate text-sm text-[#5b5150]">
                      {waiting.email} · asked for <strong className="font-semibold">{roleLabel(requested)}</strong>, now {roleLabel(waiting.role)}
                    </p>
                  </div>
                  <div className="flex shrink-0 gap-2">
                    <Button variant="outline" size="sm" onClick={() => handleDeclineRequest(waiting)}>
                      Decline
                    </Button>
                    <Button size="sm" onClick={() => handleRoleChange(waiting.id, requested)}>
                      Grant {roleLabel(requested)}
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <Tabs defaultValue="regular" className="w-full">
        <TabsList>
          <TabsTrigger value="regular">Customers and brokers ({regularUsers.length.toLocaleString('en-NG')})</TabsTrigger>
          <TabsTrigger value="admin">Staff ({adminUsers.length.toLocaleString('en-NG')})</TabsTrigger>
        </TabsList>

        <TabsContent value="regular" className="mt-4">
          {renderUserTable(regularUsers, 'No customers or brokers yet', 'People who sign up on the website appear here.')}
        </TabsContent>

        <TabsContent value="admin" className="mt-4">
          {renderUserTable(adminUsers, 'No staff accounts yet', 'Use Create user to add a claims, compliance or admin account.')}
        </TabsContent>
      </Tabs>

      <AlertDialog
        open={roleChangeDialog.open}
        onOpenChange={(open) => {
          if (!open) setRoleChangeDialog(closedRoleDialog);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Change {roleChangeDialog.userName || 'this user'}’s role?</AlertDialogTitle>
            <AlertDialogDescription>
              From <strong>{roleLabel(roleChangeDialog.currentRole)}</strong> to <strong>{roleLabel(roleChangeDialog.newRole)}</strong>. Their access changes
              straight away.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={confirmRoleChange}>Change role</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <CreateUserModal open={createModalOpen} onClose={() => setCreateModalOpen(false)} onSuccess={handleCreateSuccess} />

      <EditUserClaimAccessModal
        open={claimAccessModalOpen}
        onClose={() => {
          setClaimAccessModalOpen(false);
          setSelectedClaimsUser(null);
        }}
        onSuccess={fetchUsers}
        user={selectedClaimsUser ? {
          id: selectedClaimsUser.id,
          name: selectedClaimsUser.name,
          email: selectedClaimsUser.email,
          assignedClaimCollections: selectedClaimsUser.assignedClaimCollections,
          claimAccessAll: selectedClaimsUser.claimAccessAll
        } : null}
      />
    </div>
  );
};

export default AdminUsersTable;
