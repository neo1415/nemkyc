import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { API_BASE_URL } from '@/config/constants';
import { 
  User as FirebaseUser, 
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
  GoogleAuthProvider,
  signInWithPopup,
  getMultiFactorResolver,
  MultiFactorError,
  MultiFactorResolver,
  sendEmailVerification as firebaseSendEmailVerification,
  reload,
} from 'firebase/auth';
import { useQueryClient } from '@tanstack/react-query';
import { auth } from '../firebase/app';
import { User } from '../types';
import { normalizeRole, isAdminRole, rolesMatch } from '../utils/roleNormalization';
import { resolveAssignedClaimCollections } from '../config/claimAccessPolicy';
import { exchangeToken, reportAuthEvent } from '../services/authService';
import { toast } from 'sonner';
import { secureStorageGet, secureStorageRemove, secureStorageSet } from '../utils/secureStorage';
import { DRAFT_MAX_AGE_DAYS, formDraftStorageKey } from '../utils/formDraft';
import { queueCloudDraftSave, removeCloudDraft, resolveDraft } from '../services/cloudDrafts';
import { signInWithTotp } from '../services/mfa/totp';
import { installMfaRequiredWatch, onMfaRequired, onSecondStepRequired } from '../services/mfa/mfaRequiredSignal';
import {
  emailCodeRequired,
  startEmailCode,
  stateFromExchange,
  verifyEmailCode,
  type EmailCodeResult,
  type EmailCodeState,
} from '../services/mfa/emailCode';
import { forgetTemporaryPassword, holdTemporaryPassword } from '../utils/temporaryPasswordHandoff';

/**
 * Why someone is signed out. 'idle' (away too long, see hooks/useInactivityTimeout.ts) keeps the
 * form drafts saved on this device so signing back in can carry on; 'user' (Sign out) clears them,
 * as a person signing out of a shared computer expects.
 */
export interface LogoutOptions {
  reason?: 'user' | 'idle';
}
const DRAFT_KEY_PREFIX = formDraftStorageKey('');

// Firestore loads on first use (after sign-in), not with the landing page: it is the largest
// library in the app (audit P-01). The browser caches the module after the first call.
type UserCollection = 'users' | 'userroles';
const loadFirestore = () => Promise.all([import('firebase/firestore'), import('../firebase/config')]);

async function readDoc(collection: UserCollection, uid: string) {
  const [{ doc, getDoc }, { db }] = await loadFirestore();
  return getDoc(doc(db, collection, uid));
}

async function writeDoc(collection: UserCollection, uid: string, data: Record<string, unknown>) {
  const [{ doc, setDoc }, { db }] = await loadFirestore();
  return setDoc(doc(db, collection, uid), data);
}

// Roles that may be asked for two-step sign-in. Whether they are is the backend's call
// (MFA_REQUIRED_ROLES); the browser only asks it, so the two can never disagree.
const STAFF_ROLES = ['super admin', 'admin', 'compliance', 'claims'];

/**
 * True when the backend says this signed-in staff user must set up two-step sign-in first.
 * Customers and brokers, and anyone who already passed a second factor, are never asked.
 */
async function backendRequiresMfaSetup(firebaseUser: FirebaseUser, role: string): Promise<boolean> {
  if (!STAFF_ROLES.includes(role)) return false;
  const token = await firebaseUser.getIdTokenResult();
  if (token.signInSecondFactor) return false;
  try {
    const response = await fetch(`${API_BASE_URL}/api/auth/mfa-status/${firebaseUser.uid}`, {
      headers: { Authorization: `Bearer ${token.token}` },
    });
    // The backend answers 200 with mfaRequired; older servers answered 403 MFA_REQUIRED.
    if (response.status !== 200 && response.status !== 403) return false;
    const body = await response.json().catch(() => null);
    return body?.mfaRequired === true || body?.code === 'MFA_REQUIRED';
  } catch {
    return false; // Offline: the backend still refuses staff APIs, and the page will say so.
  }
}

interface AuthContextType {
  user: User | null;
  firebaseUser: FirebaseUser | null;
  loading: boolean;
  /** Password accepted; waiting for the 6-digit code from the authenticator app. */
  mfaRequired: boolean;
  /** Signed in, but the backend wants two-step sign-in set up before anything else. */
  mfaEnrollmentRequired: boolean;
  /** Staff: password accepted; waiting for the 6-digit code we emailed (null otherwise). */
  emailCode: EmailCodeState | null;
  verifyEmailCode: (code: string, remember: boolean) => Promise<EmailCodeResult>;
  /** "Send a new code". */
  resendEmailCode: () => Promise<EmailCodeResult>;
  emailVerificationRequired: boolean;
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (email: string, password: string, name: string, notificationPreference: 'email' | 'sms', phone?: string) => Promise<void>;
  signInWithGoogle: () => Promise<void>;
  logout: (options?: LogoutOptions) => Promise<void>;
  /** After the forced first password change succeeds, so the app stops sending them to it. */
  markPasswordChanged?: () => void;
  hasRole: (role: string) => boolean;
  isAdmin: () => boolean;
  /** False when the browser would not store it (private mode, storage full). */
  saveFormDraft: (formType: string, data: any) => Promise<boolean>;
  getFormDraft: (formType: string) => Promise<any>;
  clearFormDraft: (formType: string) => void;
  sendVerificationEmail: () => Promise<void>;
  checkEmailVerification: () => Promise<boolean>;
  completeMfaSignIn: (code: string) => Promise<void>;
  cancelMfaSignIn: () => void;
  /** After enrolling: continue with a two-step session, or sign out so the user signs in again. */
  completeMfaEnrollment: () => Promise<'signed-in' | 'sign-in-again'>;
  /** After staff change their name on the settings page, so the menu shows it at once. */
  updateProfileName?: (name: string) => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

const buildUserState = (
  base: Omit<User, 'assignedClaimCollections' | 'claimAccessAll'> & Partial<Pick<User, 'assignedClaimCollections' | 'claimAccessAll'>>,
  profileAssignments?: string[] | null,
  claimAccessAll?: boolean
): User => ({
  ...base,
  claimAccessAll: claimAccessAll ?? base.claimAccessAll,
  assignedClaimCollections: resolveAssignedClaimCollections({
    email: base.email,
    role: base.role,
    assignedClaimCollections: profileAssignments ?? base.assignedClaimCollections,
    claimAccessAll: claimAccessAll ?? base.claimAccessAll
  })
});

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (context === undefined) {
    console.error('useAuth must be used within an AuthProvider. Current context:', context);
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const queryClient = useQueryClient();
  const [user, setUser] = useState<User | null>(null);
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [mfaResolver, setMfaResolver] = useState<MultiFactorResolver | null>(null);
  const [mfaEnrollmentRequired, setMfaEnrollmentRequired] = useState(false);
  const [emailVerificationRequired, setEmailVerificationRequired] = useState(false); // Never set today
  const [emailCode, setEmailCode] = useState<EmailCodeState | null>(null);
  const mfaRequired = mfaResolver !== null;
  /** The email typed at the password step, for the events log if the two-step code is wrong. */
  const mfaEmailRef = useRef('');

  const emailCodeShown = useRef(false);
  const emailCodeStarting = useRef(false);
  useEffect(() => { emailCodeShown.current = emailCode !== null; }, [emailCode]);

  /** Shows the code screen: a code is sent unless one is waiting or this browser is remembered. */
  const beginEmailCode = useCallback(async (): Promise<boolean> => {
    if (emailCodeStarting.current) return true;
    emailCodeStarting.current = true;
    try {
      const result = await startEmailCode(false);
      if (result.done) {
        setEmailCode(null);
        return false;
      }
      setEmailCode(result.state ?? { emailHint: '', sent: false, retryAfterSeconds: 0, error: result.error });
      return true;
    } finally {
      emailCodeStarting.current = false;
    }
  }, []);

  // Any staff API call refused with MFA_REQUIRED sends a signed-in user to the set-up screen.
  useEffect(() => {
    installMfaRequiredWatch();
    const stopMfa = onMfaRequired(() => {
      if (auth.currentUser) setMfaEnrollmentRequired(true);
    });
    // Any API call refused with SECOND_STEP_REQUIRED brings back the code screen.
    const stopSecondStep = onSecondStepRequired(() => {
      if (auth.currentUser && !emailCodeShown.current) void beginEmailCode();
    });
    return () => { stopMfa(); stopSecondStep(); };
  }, [beginEmailCode]);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      if (firebaseUser) {
        try {
          console.log('🔍 Auth: Checking user data for UID:', firebaseUser.uid, 'Email:', firebaseUser.email);
          
          // Get user data from Firestore userroles collection
          const userRoleDoc = await readDoc('userroles', firebaseUser.uid);
          
          if (userRoleDoc.exists()) {
            const userRoleData = userRoleDoc.data();
            
            // Debug logging for role normalization
            console.log('🔍 Auth: Found user in userroles collection');
            console.log('🔍 Auth: Raw role from Firestore:', userRoleData.role);
            
            const userRole = normalizeRole(userRoleData.role || 'default');
            
            // CRITICAL FIX: Load mustChangePassword from 'users' collection (where backend sets it)
            let mustChangePassword = userRoleData.mustChangePassword === true;
            try {
              const usersDoc = await readDoc('users', firebaseUser.uid);
              if (usersDoc.exists()) {
                const usersData = usersDoc.data();
                mustChangePassword = mustChangePassword || usersData.mustChangePassword === true;
                console.log('🔍 Auth: mustChangePassword from users collection:', mustChangePassword);
              }
            } catch (error) {
              console.error('⚠️ Auth: Failed to load mustChangePassword from users collection:', error);
            }
            
            console.log('✅ Auth: Setting user with role:', userRole, 'for email:', firebaseUser.email);
            if (await backendRequiresMfaSetup(firebaseUser, userRole)) {
              setMfaEnrollmentRequired(true);
            } else if (STAFF_ROLES.includes(userRole) && (await emailCodeRequired())) {
              // A staff sign-in that has not entered its emailed code yet (e.g. after a reload).
              await beginEmailCode();
            }
            
            setUser(buildUserState({
              uid: firebaseUser.uid,
              email: firebaseUser.email!,
              name: userRoleData.name,
              role: userRole,
              notificationPreference: userRoleData.notificationPreference || 'email',
              phone: userRoleData.phone,
              createdAt: userRoleData.dateCreated?.toDate(),
              updatedAt: userRoleData.dateModified?.toDate(),
              mustChangePassword
            }, userRoleData.assignedClaimCollections, userRoleData.claimAccessAll));
          } else {
            console.log('⚠️ Auth: User NOT found in userroles collection, checking users collection...');
            
            // Fallback: Check 'users' collection for role
            const usersDoc = await readDoc('users', firebaseUser.uid);
            let existingRole = 'default';
            let existingName = firebaseUser.displayName || '';
            
            if (usersDoc.exists()) {
              const usersData = usersDoc.data();
              existingRole = usersData.role || 'default';
              existingName = usersData.name || usersData.displayName || existingName;
              console.log('🔍 Auth: Found user in users collection with role:', existingRole);
            } else {
              console.log('⚠️ Auth: User NOT found in users collection either');
            }
            
            // `users/{uid}` is client-writable, so its role is never trusted (audit S-01). New
            // accounts start as 'default'; the server records any other claimed role for an admin.
            if (normalizeRole(existingRole) !== 'default') {
              console.warn('⚠️ Auth: role in users collection is not granted automatically:', existingRole);
            }
            const normalizedRole = 'default';

            // Create user record in userroles collection with the default role
            await writeDoc('userroles', firebaseUser.uid, {
              name: existingName,
              email: firebaseUser.email,
              role: normalizedRole, // Use normalized role
              dateCreated: new Date(),
              dateModified: new Date()
            });
            console.log('✅ Auth: Created userroles document with role:', normalizedRole);
            
            setUser(buildUserState({
              uid: firebaseUser.uid,
              email: firebaseUser.email!,
              name: existingName,
              role: normalizedRole,
              notificationPreference: 'email',
              phone: null,
              createdAt: new Date(),
              updatedAt: new Date()
            }));
          }
          setFirebaseUser(firebaseUser);
        } catch (error: any) {
          console.error('❌ Auth: Error fetching user data:', error);
          console.error('❌ Auth: Error code:', error?.code);
          console.error('❌ Auth: Error message:', error?.message);
          
          // If it's a permission error, the user might be newly registered
          // and the backend hasn't created their document yet, or there's a rules issue
          if (error?.code === 'permission-denied' || error?.message?.includes('permission')) {
            console.log('⚠️ Auth: Permission denied - this might be a timing issue for new users');
            console.log('⚠️ Auth: Retrying in 1 second...');
            
            // Wait a bit and retry once (for new user registration timing)
            await new Promise(resolve => setTimeout(resolve, 1000));
            
            try {
              const retryDoc = await readDoc('userroles', firebaseUser.uid);
              if (retryDoc.exists()) {
                const userData = retryDoc.data();
                console.log('✅ Auth: Retry successful, found user data');
                const userRole = normalizeRole(userData.role || 'default');
                
                setUser(buildUserState({
                  uid: firebaseUser.uid,
                  email: firebaseUser.email!,
                  name: userData.name || userData.displayName || '',
                  role: userRole,
                  notificationPreference: userData.notificationPreference || 'email',
                  phone: userData.phone || null,
                  createdAt: userData.dateCreated?.toDate() || new Date(),
                  updatedAt: userData.dateModified?.toDate() || new Date()
                }, userData.assignedClaimCollections, userData.claimAccessAll));
                setFirebaseUser(firebaseUser);
                setLoading(false);
                return;
              }
            } catch (retryError) {
              console.error('❌ Auth: Retry also failed:', retryError);
            }
          }
          
          // Even if Firestore read fails, the user IS authenticated in Firebase
          // Set a minimal user object so they're not kicked out
          console.log('⚠️ Auth: Setting minimal user from Firebase Auth data');
          setUser(buildUserState({
            uid: firebaseUser.uid,
            email: firebaseUser.email!,
            name: firebaseUser.displayName || firebaseUser.email?.split('@')[0] || '',
            role: 'default', // Default role until Firestore is accessible
            notificationPreference: 'email',
            phone: null,
            createdAt: new Date(),
            updatedAt: new Date()
          }));
          setFirebaseUser(firebaseUser);
        }
      } else {
        console.log('🔒 Auth: No Firebase user, clearing state');
        setUser(null);
        setFirebaseUser(null);
        setMfaEnrollmentRequired(false);
        setEmailCode(null);
      }
      setLoading(false);
    });

    return unsubscribe;
  }, [beginEmailCode]);

  const signIn = async (email: string, password: string) => {
    try {
      setLoading(true);
      
      // Use Firebase client auth for login. Firebase checks the password here, in the browser, so
      // a wrong one is reported to the backend for the events log (email and reason code only).
      const userCredential = await signInWithEmailAndPassword(auth, email, password).catch((error) => {
        if (error?.code !== 'auth/multi-factor-auth-required') {
          void reportAuthEvent({ type: 'sign-in-failed', email, code: error?.code, method: 'password' });
        }
        throw error;
      });
      const idToken = await userCredential.user.getIdToken();
      
      const response = await exchangeToken(idToken);
      // A temporary password from an admin that has run out: no session, and not signed in either.
      if (response.code === 'TEMPORARY_PASSWORD_EXPIRED') {
        await signOut(auth).catch(() => undefined);
        throw Object.assign(new Error(response.error || 'Your temporary password has expired.'), { code: 'auth/temporary-password-expired' });
      }
      if (response.requireMFAEnrollment) {
        setMfaEnrollmentRequired(true);
        return;
      }
      if (response.success && response.mustChangePassword) {
        // Kept in memory only, so the "choose your own password" page does not ask for it again.
        holdTemporaryPassword(email, password);
        setUser((current) => (current ? { ...current, mustChangePassword: true } : current));
      }
      if (response.secondStepRequired) {
        // Staff: the code screen replaces the app until the emailed code is entered. Firebase stays
        // signed in (the session is pending), so this comes before the sign-out below.
        setEmailCode(stateFromExchange(response.secondStep));
        return;
      }
      if (!response.success) {
        // No server session: do not stay half signed in (Firebase only), which made the next
        // page's calls fail and looked like being signed out.
        await signOut(auth).catch(() => undefined);
        throw new Error(response.error || 'Authentication failed');
      }

      // Check if user must change password (Task 17: Authentication Flow Integration)
      try {
        const userDoc = await readDoc('users', userCredential.user.uid);
        if (userDoc.exists()) {
          const userData = userDoc.data();
          if (userData.mustChangePassword === true) {
            console.log('🔐 User must change password - redirecting to password reset page');
            // The App.tsx routing will handle the redirect based on this flag
            // We don't prevent login, but the route guard will redirect them
          }
        }
      } catch (error) {
        console.error('Error checking mustChangePassword flag:', error);
        // Don't block login if we can't check the flag
      }
      
    } catch (error: any) {
      console.error('Sign in error:', error);
      console.log('🔍 Full error object:', error);
      console.log('🔍 Error code:', error.code);
      console.log('🔍 Error customData:', error.customData);
      console.log('🔍 Error customData._serverResponse:', error.customData?._serverResponse);
      console.log('🔍 Error._tokenResponse:', error._tokenResponse);
      
      // Password accepted and the account has two-step sign-in: ask for the app's code next.
      if (error.code === 'auth/multi-factor-auth-required') {
        mfaEmailRef.current = email;
        setMfaResolver(getMultiFactorResolver(auth, error as MultiFactorError));
        return;
      }

      // Reset all MFA/verification flags on other errors
      setMfaResolver(null);
      setMfaEnrollmentRequired(false);
      setEmailCode(null);
      setEmailVerificationRequired(false);
      setFirebaseUser(null);
      
      // Re-throw the error with proper structure so SignIn component can handle it
      throw error;
    } finally {
      setLoading(false);
    }
  };

  const signUp = async (
    email: string, 
    password: string, 
    name: string, 
    notificationPreference: 'email' | 'sms',
    phone?: string
  ) => {
    try {
      const userCredential = await createUserWithEmailAndPassword(auth, email, password);
      const user = userCredential.user;

      // Create user document in Firestore userroles collection
      await writeDoc('userroles', user.uid, {
        name,
        email: user.email,
        role: 'default',
        dateCreated: new Date(),
        dateModified: new Date()
      });

      // Automatically send email verification
      try {
        await firebaseSendEmailVerification(user);
        toast.success('Account created! Please check your email to verify your account before logging in.');
      } catch (verificationError) {
        console.error('Failed to send verification email:', verificationError);
        toast.warning('Account created, but verification email failed to send. Please request a new one when logging in.');
      }
    } catch (error: any) {
      console.error('Sign up error:', error);
      if (error.code === 'auth/email-already-in-use') {
        throw new Error('An account with this email already exists');
      } else if (error.code === 'auth/weak-password') {
        throw new Error('Use at least 8 characters, with a letter and a number');
      } else if (error.code === 'auth/invalid-email') {
        throw new Error('Invalid email address');
      }
      throw new Error('Failed to create account. Please try again');
    }
  };

  const signInWithGoogle = async () => {
    try {
      const provider = new GoogleAuthProvider();
      provider.addScope('email');
      provider.addScope('profile');
      
      let result;
      try {
        result = await signInWithPopup(auth, provider);
      } catch (error: any) {
        if (error.code !== 'auth/multi-factor-auth-required') throw error;
        setMfaResolver(getMultiFactorResolver(auth, error as MultiFactorError));
        return;
      }
      const user = result.user;

      // Check if user document exists, create if not
      const userDoc = await readDoc('userroles', user.uid);
      if (!userDoc.exists()) {
        await writeDoc('userroles', user.uid, {
          name: user.displayName || '',
          email: user.email,
          role: 'default',
          dateCreated: new Date(),
          dateModified: new Date()
        });
      }

      // Like a password sign-in: open the server session, which also writes the "Signed in" row.
      const response = await exchangeToken(await user.getIdToken());
      if (response.requireMFAEnrollment) {
        setMfaEnrollmentRequired(true);
        return;
      }
      if (!response.success) throw new Error(response.error || 'Authentication failed');
    } catch (error: any) {
      console.error('Google sign in error:', error);
      if (error.code === 'auth/popup-closed-by-user') {
        throw new Error('Sign in was cancelled');
      } else if (error.code === 'auth/configuration-not-found') {
        throw new Error('Google Sign-In is not properly configured. Please contact support');
      }
      throw new Error('Failed to sign in with Google. Please try again');
    }
  };

  const sendVerificationEmail = async () => {
    try {
      if (!firebaseUser) {
        throw new Error('User not authenticated');
      }

      await firebaseSendEmailVerification(firebaseUser);
      toast.success('Verification email sent! Please check your inbox and click the verification link.');
      
    } catch (error: any) {
      console.error('Email verification error:', error);
      throw new Error('Failed to send verification email: ' + error.message);
    }
  };

  const checkEmailVerification = async (): Promise<boolean> => {
    try {
      if (!firebaseUser) {
        throw new Error('User not authenticated');
      }

      // Reload user to get latest email verification status
      await reload(firebaseUser);
      
      if (firebaseUser.emailVerified) {
        setEmailVerificationRequired(false);
        toast.success('Email verified!');
        return true;
      } else {
        toast.error('Email not yet verified. Please check your email and click the verification link.');
        return false;
      }
      
    } catch (error: any) {
      console.error('Email verification check error:', error);
      throw new Error('Failed to check email verification: ' + error.message);
    }
  };

  /** Second step of sign-in: check the authenticator code, then open a two-step session. */
  const completeMfaSignIn = async (code: string) => {
    if (!mfaResolver) throw Object.assign(new Error('No sign-in in progress'), { code: 'auth/missing-multi-factor-session' });
    const credential = await signInWithTotp(mfaResolver, code).catch((error) => {
      if (error?.code === 'auth/invalid-verification-code') {
        void reportAuthEvent({ type: 'sign-in-failed', email: mfaEmailRef.current, code: error.code, method: 'two-step' });
      }
      throw error;
    });
    const response = await exchangeToken(await credential.user.getIdToken());
    if (!response.success) throw new Error(response.error || 'Authentication failed');
    setMfaResolver(null);
  };

  const cancelMfaSignIn = () => setMfaResolver(null);

  const submitEmailCode = useCallback(async (code: string, remember: boolean) => {
    const result = await verifyEmailCode(code, remember);
    if (result.ok) setEmailCode(null);
    return result;
  }, []);

  const resendEmailCode = useCallback(async () => {
    const result = await startEmailCode(true);
    if (result.done) setEmailCode(null);
    else if (result.state) setEmailCode((current) => ({ ...(current ?? result.state!), ...result.state!, emailHint: result.state!.emailHint || current?.emailHint || '' }));
    return result;
  }, []);

  const completeMfaEnrollment = async (): Promise<'signed-in' | 'sign-in-again'> => {
    const current = auth.currentUser;
    if (current) {
      // Firebase normally returns a token that already records the new factor; use it if so.
      const token = await current.getIdTokenResult(true);
      if (token.signInSecondFactor && (await exchangeToken(token.token)).success) {
        setMfaEnrollmentRequired(false);
        return 'signed-in';
      }
    }
    await logout();
    return 'sign-in-again';
  };

  const markPasswordChanged = useCallback(() => {
    forgetTemporaryPassword();
    setUser((current) => (current ? { ...current, mustChangePassword: false } : current));
  }, []);

  const logout = async ({ reason = 'user' }: LogoutOptions = {}) => {
    // Sign the logout with the current ID token too, so it works where the cookie is blocked.
    const logoutToken = await Promise.resolve().then(() => auth.currentUser?.getIdToken()).catch(() => undefined);

    forgetTemporaryPassword();
    // Clear user state immediately to prevent role leakage
    setUser(null);
    setFirebaseUser(null);
    setMfaResolver(null);
    setMfaEnrollmentRequired(false);
    setEmailVerificationRequired(false);
    setEmailCode(null);
    
    // CRITICAL FIX: Preserve tour state in BOTH localStorage AND sessionStorage
    console.log('🔍 Logout: Preserving tour state before clearing storage');
    // Signed out for being away: keep the encrypted form drafts so they can carry on after signing in.
    const tourStateKeys = Object.keys(localStorage).filter(key =>
      key.startsWith('broker-tour-state') || (reason === 'idle' && key.startsWith(DRAFT_KEY_PREFIX)));
    const tourStates: Record<string, string> = {};
    
    tourStateKeys.forEach(key => {
      const value = localStorage.getItem(key);
      if (value) {
        tourStates[key] = value;
        console.log(`🔍 Logout: Found tour state for key ${key}:`, value);
        // ALSO save to sessionStorage as backup
        try {
          sessionStorage.setItem(key, value);
          console.log(`✅ Logout: Backed up tour state to sessionStorage for key ${key}`);
        } catch (e) {
          console.error(`❌ Logout: Failed to backup to sessionStorage:`, e);
        }
      }
    });
    
    console.log('🔍 Logout: Tour states to preserve:', Object.keys(tourStates));
    
    // Clear any cached data
    localStorage.clear();
    sessionStorage.clear();
    
    console.log('🔍 Logout: Storage cleared, now restoring tour state');
    
    // Restore tour state to BOTH storages
    Object.entries(tourStates).forEach(([key, value]) => {
      try {
        localStorage.setItem(key, value);
        console.log(`✅ Logout: Restored tour state to localStorage for key ${key}`);
        
        // Verify it was saved
        const verification = localStorage.getItem(key);
        if (!verification) {
          console.error(`❌ Logout: localStorage restore FAILED for key ${key}`);
        }
      } catch (e) {
        console.error(`❌ Logout: Failed to restore to localStorage:`, e);
      }
      
      try {
        sessionStorage.setItem(key, value);
        console.log(`✅ Logout: Restored tour state to sessionStorage for key ${key}`);
      } catch (e) {
        console.error(`❌ Logout: Failed to restore to sessionStorage:`, e);
      }
    });
    
    // Final verification
    console.log('🔍 Logout: Final verification of tour state preservation');
    tourStateKeys.forEach(key => {
      const localValue = localStorage.getItem(key);
      const sessionValue = sessionStorage.getItem(key);
      console.log(`🔍 Logout: Key ${key} - localStorage: ${localValue ? 'EXISTS' : 'MISSING'}, sessionStorage: ${sessionValue ? 'EXISTS' : 'MISSING'}`);
    });
    
    // CRITICAL FIX: Clear React Query cache to prevent data leakage between users
    console.log('🔍 Logout: Clearing React Query cache');
    queryClient.clear();
    console.log('✅ Logout: React Query cache cleared');

    // Destroy the server-side session (cookie and any Bearer fallback copy) before the Firebase sign-out.
    try {
      await fetch(`${API_BASE_URL}/api/logout`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          ...(logoutToken ? { Authorization: `Bearer ${logoutToken}` } : {}),
        },
        body: '{}',
      });
    } catch (error) {
      console.warn('Logout: could not reach the server to end the session', error);
    }
    localStorage.removeItem('__session');

    await signOut(auth);
  };

  const hasRole = (role: string): boolean => {
    return rolesMatch(user?.role, role);
  };

  const isAdmin = (): boolean => {
    return isAdminRole(user?.role);
  };

  // Form drafts: encrypted on this device, and for a signed-in user also in their account
  // (services/cloudDrafts.ts) so they can carry on from another device.
  const draftOwnerUid = firebaseUser && !firebaseUser.isAnonymous ? firebaseUser.uid : null;

  const saveFormDraft = useCallback(async (formType: string, data: any) => {
    try {
      const stored = draftOwnerUid && data?.version === 2
        ? { ...data, meta: { ...(data.meta ?? {}), ownerUid: draftOwnerUid } }
        : data;
      const ok = await secureStorageSet(formDraftStorageKey(formType), stored, DRAFT_MAX_AGE_DAYS);
      if (draftOwnerUid && stored?.version === 2) void queueCloudDraftSave(formType, stored);
      return ok;
    } catch (error) {
      console.error('Error saving form draft:', error);
      return false;
    }
  }, [draftOwnerUid]);

  const getFormDraft = useCallback(async (formType: string) => {
    let local: unknown = null;
    try {
      local = await secureStorageGet(formDraftStorageKey(formType));
    } catch (error) {
      console.error('Error getting form draft:', error);
    }
    // Signed out: a draft saved under someone's account on this device is not shown (shared computers).
    if (!draftOwnerUid) {
      const owner = (local as { meta?: { ownerUid?: unknown } } | null)?.meta?.ownerUid;
      return owner ? null : local;
    }
    try {
      return await resolveDraft(formType, local);
    } catch (error) {
      console.error('Error getting the saved form from your account:', error);
      return local;
    }
  }, [draftOwnerUid]);

  const clearFormDraft = useCallback((formType: string) => {
    try {
      secureStorageRemove(formDraftStorageKey(formType));
    } catch (error) {
      console.error('Error clearing form draft:', error);
    }
    if (draftOwnerUid) void removeCloudDraft(formType);
  }, [draftOwnerUid]);

  const updateProfileName = useCallback((name: string) => {
    setUser((current) => (current ? { ...current, name } : current));
  }, []);

  const value = {
    user,
    firebaseUser,
    loading,
    mfaRequired,
    mfaEnrollmentRequired,
    emailCode,
    verifyEmailCode: submitEmailCode,
    resendEmailCode,
    emailVerificationRequired,
    signIn,
    signUp,
    signInWithGoogle,
    logout,
    markPasswordChanged,
    hasRole,
    isAdmin,
    saveFormDraft,
    getFormDraft,
    clearFormDraft,
    sendVerificationEmail,
    checkEmailVerification,
    completeMfaSignIn,
    cancelMfaSignIn,
    completeMfaEnrollment,
    updateProfileName
  };

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
};
