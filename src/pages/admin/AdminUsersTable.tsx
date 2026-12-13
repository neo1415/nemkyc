import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../hooks/use-toast';
import { getAllUsers, updateUserRole, deleteUser } from '../../services/userService';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../../components/ui/table';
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
import { EmailTwoStepButton } from '../../components/admin/EmailTwoStepButton';
import { formatClaimAccessSummary } from '../../config/claimAccessPolicy';
import { toDateSafe } from '../../utils/toDateSafe';
import { EmptyState, ErrorState, PageHeader, SkeletonRows, StatusPill } from '../../components/common/States';
import { formatDisplayDateTime } from '../../utils/dateFormatter';

/** Staff roles get the emailed sign-in code; brokers and customers never do. */
const STAFF_ROLES = ['super admin', 'admin', 'compliance', 'claims'];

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
  emailTwoStepOff?: boolean;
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

  const handleEmailTwoStepChanged = (userId: string, result: { ok: true; off: boolean } | { ok: false; message: string }) => {
    if ('message' in result) {
      toast({ title: 'Sign-in code not changed', description: result.message, variant: 'destructive' });
      return;
    }
    setUsers(prevUsers => prevUsers.map(u => (u.id === userId ? { ...u, emailTwoStepOff: result.off } : u)));
    toast({
      title: result.off ? 'Sign-in code turned off' : 'Sign-in code turned on',
      description: result.off ? 'They sign in with their password only until you turn it back on.' : 'They will get a code by email at their next sign-in.',
      duration: 5000,
    });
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

  const UserTable = ({ usersList, emptyTitle, emptyText }: { usersList: UserRole[]; emptyTitle: string; emptyText: string }) =>
    usersList.length === 0 ? (
      <EmptyState title={emptyTitle} description={emptyText} />
    ) : (
      <div className="overflow-hidden rounded-2xl border border-[#ece3df] bg-white">
        <Table className="min-w-[820px]">
          <TableHeader className="bg-[#fbf8f6]">
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>Role</TableHead>
              <TableHead>Claim access</TableHead>
              <TableHead>Created</TableHead>
              <TableHead className="hidden xl:table-cell">Last changed</TableHead>
              <TableHead className="text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {usersList.map((userRole) => {
              const requested = requestedRoleOf(userRole);
              return (
                <TableRow key={userRole.id}>
                  <TableCell>
                    <p className="font-medium text-[#1f1a1a]">{userRole.name || '—'}</p>
                    <p className="text-[13px] text-[#5b5150]">{userRole.email}</p>
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusPill>{roleLabel(userRole.role)}</StatusPill>
                      {requested && <StatusPill tone="warning">Asked for {roleLabel(requested)}</StatusPill>}
                      <Select value={userRole.role} onValueChange={(value) => handleRoleChange(userRole.id, value)}>
                        <SelectTrigger
                          aria-label={`Change role for ${userRole.name || userRole.email}`}
                          className="h-8 w-auto gap-1 rounded-lg border-[#d9cfcb] px-2 text-[13px] text-[#5b5150]"
                        >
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
                  </TableCell>
                  <TableCell>
                    {normalizeRole(userRole.role) === 'claims' ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm text-[#1f1a1a]">
                          {formatClaimAccessSummary(userRole.role, userRole.email, userRole.assignedClaimCollections, userRole.claimAccessAll)}
                        </span>
                        <Button
                          variant="outline"
                          size="sm"
                          aria-label={`Edit claim access for ${userRole.name || userRole.email}`}
                          onClick={() => {
                            setSelectedClaimsUser(userRole);
                            setClaimAccessModalOpen(true);
                          }}
                        >
                          <Shield aria-hidden />
                          Edit
                        </Button>
                      </div>
                    ) : (
                      <span className="text-[#8a7d7a]" aria-label="Not applicable">—</span>
                    )}
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-[#5b5150]">{formatDateTime(userRole.dateCreated || userRole.createdAt)}</TableCell>
                  <TableCell className="hidden whitespace-nowrap text-[#5b5150] xl:table-cell">{formatDateTime(userRole.dateModified)}</TableCell>
                  <TableCell>
                    <div className="flex items-center justify-end gap-2">
                      {STAFF_ROLES.includes(normalizeRole(userRole.role)) && userRole.id !== user?.uid && (
                        <EmailTwoStepButton
                          userId={userRole.id}
                          userName={userRole.name || userRole.email}
                          off={userRole.emailTwoStepOff === true}
                          onDone={(result) => handleEmailTwoStepChanged(userRole.id, result)}
                        />
                      )}
                      {userRole.mfaEnrolled && userRole.id !== user?.uid && (
                        <TurnOffTwoStepButton
                          userId={userRole.id}
                          userName={userRole.name}
                          onDone={(result) => handleTwoStepTurnedOff(userRole.id, result)}
                        />
                      )}
                      <AlertDialog>
                        <AlertDialogTrigger asChild>
                          <Button
                            variant="outline"
                            size="icon"
                            className="h-9 w-9 text-[#b42318] hover:border-[#b42318] hover:text-[#b42318]"
                            aria-label={`Delete ${userRole.name || userRole.email}`}
                          >
                            <Trash2 aria-hidden />
                          </Button>
                        </AlertDialogTrigger>
                        <AlertDialogContent>
                          <AlertDialogHeader>
                            <AlertDialogTitle>Delete {userRole.name || userRole.email}?</AlertDialogTitle>
                            <AlertDialogDescription>
                              Their account is removed and they can no longer sign in. This can’t be undone.
                            </AlertDialogDescription>
                          </AlertDialogHeader>
                          <AlertDialogFooter>
                            <AlertDialogCancel>Cancel</AlertDialogCancel>
                            <AlertDialogAction
                              onClick={() => handleDeleteUser(userRole.id, userRole.name)}
                              className="bg-[#b42318] text-white hover:bg-[#912018]"
                            >
                              Delete user
                            </AlertDialogAction>
                          </AlertDialogFooter>
                        </AlertDialogContent>
                      </AlertDialog>
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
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
          <UserTable
            usersList={regularUsers}
            emptyTitle="No customers or brokers yet"
            emptyText="People who sign up on the website appear here."
          />
        </TabsContent>

        <TabsContent value="admin" className="mt-4">
          <UserTable
            usersList={adminUsers}
            emptyTitle="No staff accounts yet"
            emptyText="Use Create user to add a claims, compliance or admin account."
          />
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
