import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../hooks/use-toast';
import { getAllUsers, updateUserRole, deleteUser } from '../../services/userService';
import { 
  Table, 
  TableBody, 
  TableCell, 
  TableHead, 
  TableHeader, 
  TableRow 
} from '../../components/ui/table';
import { Button } from '../../components/ui/button';
import { 
  Select, 
  SelectContent, 
  SelectItem, 
  SelectTrigger, 
  SelectValue 
} from '../../components/ui/select';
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
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../components/ui/card';
import { ChevronDown, Trash2, UserPlus, Shield } from 'lucide-react';
import { normalizeRole, isAdminRole } from '../../utils/roleNormalization';
import { CreateUserModal } from '../../components/admin/CreateUserModal';
import { EditUserClaimAccessModal } from '../../components/admin/EditUserClaimAccessModal';
import { TurnOffTwoStepButton } from '../../components/admin/TurnOffTwoStepButton';
import { formatClaimAccessSummary } from '../../config/claimAccessPolicy';
import { toDateSafe } from '../../utils/toDateSafe';

interface UserRole {
  id: string;
  name: string;
  email: string;
  role: string;
  dateCreated?: any;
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

const AdminUsersTable: React.FC = () => {
  const { user, firebaseUser, hasRole } = useAuth();
  const navigate = useNavigate();
  const { toast } = useToast();
  const [users, setUsers] = useState<UserRole[]>([]);
  const [loading, setLoading] = useState(true);
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [claimAccessModalOpen, setClaimAccessModalOpen] = useState(false);
  const [selectedClaimsUser, setSelectedClaimsUser] = useState<UserRole | null>(null);

  const [roleChangeDialog, setRoleChangeDialog] = useState<{
    open: boolean;
    userId: string;
    userName: string;
    currentRole: string;
    newRole: string;
  }>({
    open: false,
    userId: '',
    userName: '',
    currentRole: '',
    newRole: '',
  });

  useEffect(() => {
    console.log('AdminUsersTable useEffect - Current user:', user);
    console.log('AdminUsersTable useEffect - hasRole(super admin):', hasRole('super admin'));
    if (!hasRole('super admin')) {
      console.log('User does not have super admin role, redirecting to unauthorized');
      navigate('/unauthorized');
      return;
    }
    console.log('User has super admin role, fetching users...');
    fetchUsers();
  }, [hasRole, navigate]);

  const fetchUsers = async () => {
    try {
      setLoading(true);
      console.log('Fetching users from backend...');
      // Use backend service instead of direct Firebase calls
      const usersList = await getAllUsers();
      console.log('Users fetched from backend:', usersList);
      setUsers(usersList);
    } catch (error) {
      console.error('Error fetching users:', error);
      toast({
        title: "Error",
        description: "Failed to fetch users",
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  };

  const formatDateTime = (timestamp: any) => {
    const date = toDateSafe(timestamp);
    if (!date) return 'N/A';

    return date.toLocaleDateString('en-GB') + ' : ' + date.toLocaleTimeString('en-GB', { 
      hour: '2-digit', 
      minute: '2-digit' 
    });
  };

  const handleRoleChange = async (userId: string, newRole: string) => {
    const user = users.find(u => u.id === userId);
    if (!user) return;

    // Open confirmation dialog
    setRoleChangeDialog({
      open: true,
      userId,
      userName: user.name,
      currentRole: user.role,
      newRole,
    });
  };

  const confirmRoleChange = async () => {
    const { userId, newRole } = roleChangeDialog;
    
    try {
      // Backend verifies session token and extracts updater UID automatically
      await updateUserRole(userId, newRole);

      // Update local state optimistically
      const now = new Date();
      setUsers(prevUsers => 
        prevUsers.map(u => 
          u.id === userId 
            // The server marks any pending request granted or declined with this change.
            ? { ...u, role: newRole, dateModified: now, brokerRequest: null, roleRequest: null }
            : u
        )
      );
      
      toast({
        title: "Success",
        description: "User role updated successfully",
        duration: 3000,
      });
    } catch (error) {
      console.error('Error updating user role:', error);
      toast({
        title: "Error",
        description: "Failed to update user role",
        variant: "destructive",
      });
    } finally {
      setRoleChangeDialog({
        open: false,
        userId: '',
        userName: '',
        currentRole: '',
        newRole: '',
      });
    }
  };

  const handleTwoStepTurnedOff = (userId: string, result: { ok: true } | { ok: false; message: string }) => {
    if ('message' in result) {
      toast({ title: "Error", description: result.message, variant: "destructive" });
      return;
    }
    setUsers(prevUsers => prevUsers.map(u => (u.id === userId ? { ...u, mfaEnrolled: false } : u)));
    toast({ title: "Two-step sign-in turned off", description: "They will set it up again at their next sign-in if their role needs it.", duration: 5000 });
  };

  // Declining keeps the current role; the server records the request as declined.
  const handleDeclineRequest = async (target: UserRole) => {
    try {
      await updateUserRole(target.id, target.role);
      setUsers(prev => prev.map(u => (u.id === target.id ? { ...u, brokerRequest: null, roleRequest: null, dateModified: new Date() } : u)));
      toast({ title: 'Request declined', description: `${target.name || target.email} keeps the ${target.role} role.`, duration: 3000 });
    } catch (error) {
      console.error('Error declining request:', error);
      toast({ title: 'Error', description: 'Could not decline the request', variant: 'destructive' });
    }
  };

  const handleDeleteUser = async (userId: string, userName: string) => {
    try {
      // Backend verifies session token and extracts deleter UID automatically
      await deleteUser(userId, userName);
      
      // Update local state
      setUsers(prevUsers => prevUsers.filter(u => u.id !== userId));
      
      toast({
        title: "Success",
        description: "User deleted successfully from both Firebase Auth and Firestore",
        duration: 3000,
      });
    } catch (error) {
      console.error('Error deleting user:', error);
      toast({
        title: "Error",
        description: "Failed to delete user",
        variant: "destructive",
      });
    }
  };

  // Filter users by normalized roles
  // Regular users: those with 'default' or 'user' roles (normalized to 'default')
  // Admin users: those with admin, super admin, compliance, or claims roles
  const waitingUsers = users.filter(u => requestedRoleOf(u));
  const regularUsers = users.filter(u => !isAdminRole(u.role));
  const adminUsers = users.filter(u => isAdminRole(u.role));

  const UserTable = ({ usersList, title }: { usersList: UserRole[], title: string }) => (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>
          {usersList.length} {title.toLowerCase()}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div className="overflow-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Email</TableHead>
                <TableHead>Role</TableHead>
                <TableHead>Claim Access</TableHead>
                <TableHead>Date Created</TableHead>
                <TableHead>Date Modified</TableHead>
                <TableHead>Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {usersList.map((userRole) => (
                <TableRow key={userRole.id}>
                  <TableCell className="font-medium">{userRole.name}</TableCell>
                  <TableCell>{userRole.email}</TableCell>
                  <TableCell>
                    <div className="flex items-center gap-2">
                        <span className="capitalize">{userRole.role}</span>
                        {requestedRoleOf(userRole) && (
                          <span className="flex items-center gap-1 rounded bg-amber-100 px-2 py-0.5 text-xs text-amber-900">
                            Asked for <span className="capitalize">{requestedRoleOf(userRole)}</span>
                            <Button variant="outline" size="sm" className="h-6 px-2 text-xs"
                              onClick={() => handleRoleChange(userRole.id, requestedRoleOf(userRole)!)}>
                              Grant
                            </Button>
                            <Button variant="ghost" size="sm" className="h-6 px-2 text-xs"
                              onClick={() => handleDeclineRequest(userRole)}>
                              Decline
                            </Button>
                          </span>
                        )}
                        <Select
                          value={userRole.role}
                          onValueChange={(value) => handleRoleChange(userRole.id, value)}
                        >
                          <SelectTrigger className="w-auto border-none shadow-none p-0 h-auto">
                            <ChevronDown className="h-4 w-4" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="default">Default</SelectItem>
                            <SelectItem value="broker">Broker</SelectItem>
                            <SelectItem value="claims">Claims</SelectItem>
                            <SelectItem value="compliance">Compliance</SelectItem>
                            <SelectItem value="admin">Admin</SelectItem>
                            <SelectItem value="super admin">Super Admin</SelectItem>
                          </SelectContent>
                        </Select>
                    </div>
                  </TableCell>
                  <TableCell>
                    {normalizeRole(userRole.role) === 'claims' ? (
                      <div className="flex items-center gap-2">
                        <span className="text-sm">
                          {formatClaimAccessSummary(
                            userRole.role,
                            userRole.email,
                            userRole.assignedClaimCollections,
                            userRole.claimAccessAll
                          )}
                        </span>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            setSelectedClaimsUser(userRole);
                            setClaimAccessModalOpen(true);
                          }}
                        >
                          <Shield className="h-4 w-4 mr-1" />
                          Edit
                        </Button>
                      </div>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </TableCell>
                  <TableCell>{formatDateTime(userRole.dateCreated)}</TableCell>
                  <TableCell>{formatDateTime(userRole.dateModified)}</TableCell>
                  <TableCell>
                    <div className="flex items-center gap-2">
                    {userRole.mfaEnrolled && userRole.id !== user?.uid && (
                      <TurnOffTwoStepButton
                        userId={userRole.id}
                        userName={userRole.name}
                        onDone={(result) => handleTwoStepTurnedOff(userRole.id, result)}
                      />
                    )}
                    <AlertDialog>
                      <AlertDialogTrigger asChild>
                        <Button variant="destructive" size="sm">
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </AlertDialogTrigger>
                      <AlertDialogContent>
                        <AlertDialogHeader>
                          <AlertDialogTitle>Delete User</AlertDialogTitle>
                          <AlertDialogDescription>
                            Are you sure you want to permanently delete {userRole.name}? 
                            This action cannot be undone and will remove them from the entire application.
                          </AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                          <AlertDialogCancel>Cancel</AlertDialogCancel>
                          <AlertDialogAction 
                            onClick={() => handleDeleteUser(userRole.id, userRole.name)}
                            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                          >
                            Delete Permanently
                          </AlertDialogAction>
                        </AlertDialogFooter>
                      </AlertDialogContent>
                    </AlertDialog>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </CardContent>
    </Card>
  );

  if (loading) {
    return (
      <div className="flex items-center justify-center h-96">
        <div className="text-lg">Loading users...</div>
      </div>
    );
  }

  const handleCreateSuccess = () => {
    fetchUsers();
    toast({
      title: "Success",
      description: "User created successfully. Welcome email sent.",
      duration: 3000,
    });
  };

  return (
    <div className="container mx-auto p-6">
      <div className="mb-6 flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold">User Management</h1>
          <p className="text-muted-foreground">Manage user roles and permissions</p>
        </div>
        <Button 
          onClick={() => setCreateModalOpen(true)}
          className="flex items-center gap-2"
        >
          <UserPlus className="h-4 w-4" />
          Create User
        </Button>
      </div>

      <Tabs key={waitingUsers.length ? 'waiting' : 'regular'} defaultValue={waitingUsers.length ? 'waiting' : 'regular'} className="w-full">
        <TabsList className={`grid w-full ${waitingUsers.length ? 'grid-cols-3' : 'grid-cols-2'}`}>
          {waitingUsers.length > 0 && (
            <TabsTrigger value="waiting">Waiting for a decision ({waitingUsers.length})</TabsTrigger>
          )}
          <TabsTrigger value="regular">Regular Users ({regularUsers.length})</TabsTrigger>
          <TabsTrigger value="admin">Admin Users ({adminUsers.length})</TabsTrigger>
        </TabsList>
        
        {waitingUsers.length > 0 && (
          <TabsContent value="waiting" className="mt-6">
            <p className="mb-3 text-sm text-muted-foreground">
              These people asked for a role when they signed up. Choose the role in the Role column to grant it; choosing any other role declines the request.
            </p>
            <UserTable usersList={waitingUsers} title="Waiting for a decision" />
          </TabsContent>
        )}

        <TabsContent value="regular" className="mt-6">
          <UserTable usersList={regularUsers} title="Regular Users" />
        </TabsContent>
        
        <TabsContent value="admin" className="mt-6">
          <UserTable usersList={adminUsers} title="Admin Users" />
        </TabsContent>
      </Tabs>

      {/* Role Change Confirmation Dialog */}
      <AlertDialog open={roleChangeDialog.open} onOpenChange={(open) => {
        if (!open) {
          setRoleChangeDialog({
            open: false,
            userId: '',
            userName: '',
            currentRole: '',
            newRole: '',
          });
        }
      }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Confirm Role Change</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to change the role of <strong>{roleChangeDialog.userName}</strong> from{' '}
              <strong className="capitalize">{roleChangeDialog.currentRole}</strong> to{' '}
              <strong className="capitalize">{roleChangeDialog.newRole}</strong>?
              <br /><br />
              This will immediately affect their access permissions across the application.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={confirmRoleChange}>
              Confirm Change
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Create User Modal */}
      <CreateUserModal
        open={createModalOpen}
        onClose={() => setCreateModalOpen(false)}
        onSuccess={handleCreateSuccess}
      />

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
