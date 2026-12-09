import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  getRedirectResult,
  GoogleAuthProvider,
  onAuthStateChanged,
  reload,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signInWithRedirect,
  signOut as firebaseSignOut,
  updateProfile,
  User,
} from 'firebase/auth';
import { getFirebaseAuthInstance } from '../lib/firebase';
import {
  ChurchWorkspace,
  OnboardingSessionSnapshot,
  ShepherdDeskUserProfile,
  UserChurchMembership,
} from '../types/domain';
import { OnboardingSubmissionInput } from '../utils/validation';

export type AuthGateStatus =
  | 'initializing'
  | 'unauthenticated'
  | 'email-unverified'
  | 'onboarding-required'
  | 'authenticated';

interface AuthContextValue {
  status: AuthGateStatus;
  firebaseUser: User | null;
  profile: ShepherdDeskUserProfile | null;
  memberships: UserChurchMembership[];
  authorizedWorkspaces: ChurchWorkspace[];
  sessionError: string | null;
  isBusy: boolean;
  hasGoogleProvider: boolean;

  signInWithEmail: (email: string, password: string) => Promise<void>;
  registerWithEmail: (input: {
    firstName: string;
    lastName: string;
    email: string;
    password: string;
  }) => Promise<void>;
  signInWithGoogle: () => Promise<void>;
  resendVerificationEmail: () => Promise<void>;
  checkEmailVerification: () => Promise<boolean>;
  sendPasswordReset: (email: string) => Promise<void>;
  completeOnboarding: (payload: OnboardingSubmissionInput) => Promise<{
    churchId: string;
    alreadyExisted: boolean;
  }>;
  submitJoinRequest: (input: { churchId: string; fullName: string; note?: string }) => Promise<void>;
  refreshSession: () => Promise<void>;
  signOut: () => Promise<void>;
  clearSessionError: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function mapFirebaseAuthError(error: unknown): string {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code)
      : '';
  const message = error instanceof Error ? error.message : String(error);

  switch (code) {
    case 'auth/email-already-in-use':
      return 'An account with this email address already exists. Sign in or reset your password instead.';
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Invalid email address or password. Please check your credentials and try again.';
    case 'auth/weak-password':
      return 'Password does not meet security requirements. Use at least 8 characters with mixed case, digits, and symbols.';
    case 'auth/too-many-requests':
      return 'Too many attempts were detected. Please wait a few minutes before trying again.';
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return 'Google Sign-In was cancelled before completion. You can try again whenever ready.';
    case 'auth/popup-blocked':
      return 'Your browser blocked the Google Sign-In popup. Please allow popups for this site and try again.';
    case 'auth/unauthorized-domain':
      return 'This application domain is not authorized for Google Sign-In. Add this hostname under Authentication Authorized Domains.';
    case 'auth/operation-not-allowed':
      return 'Google Sign-In is not currently enabled in Authentication Sign-in Providers.';
    case 'auth/unauthorized-continue-uri':
      return 'The sign-in redirect domain is not authorized for this authentication project.';
    case 'auth/invalid-oauth-client-id':
      return 'The configured OAuth client ID is invalid or does not match this project.';
    case 'auth/account-exists-with-different-credential':
      return 'An account already exists with this email address using a different sign-in method. Please sign in with email and password.';
    case 'auth/web-storage-unsupported':
      return 'Browser storage is restricted in this embedded view. Allow third-party storage or open the app in a dedicated browser tab to sign in with Google.';
    case 'auth/network-request-failed':
      return 'Network interruption occurred while contacting authentication servers. Check your connection and retry.';
    case 'auth/user-disabled':
      return 'This account has been disabled. Contact support for assistance.';
    default:
      if (message.toLowerCase().includes('unable to verify client') || message.toLowerCase().includes('invalid_request')) {
        return 'Google OAuth could not verify the client configuration. Check the OAuth consent screen, authorized origins, and Google provider credentials for this project.';
      }
      return message || 'Authentication failed. Please try again.';
  }
}

export function createConfiguredGoogleProvider(): GoogleAuthProvider {
  const provider = new GoogleAuthProvider();
  provider.addScope('email');
  provider.addScope('profile');
  provider.setCustomParameters({ prompt: 'select_account' });
  return provider;
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [status, setStatus] = useState<AuthGateStatus>('initializing');
  const [profile, setProfile] = useState<ShepherdDeskUserProfile | null>(null);
  const [memberships, setMemberships] = useState<UserChurchMembership[]>([]);
  const [authorizedWorkspaces, setAuthorizedWorkspaces] = useState<ChurchWorkspace[]>([]);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);

  const inFlightSessionRef = React.useRef<{ uid: string; promise: Promise<void> } | null>(null);

  const loadAuthorizedSession = useCallback(async (user: User) => {
    if (inFlightSessionRef.current && inFlightSessionRef.current.uid === user.uid) {
      return inFlightSessionRef.current.promise;
    }

    const run = (async () => {
      setSessionError(null);
      const isVerified = user.emailVerified;
      if (!isVerified) {
        setProfile(null);
        setMemberships([]);
        setAuthorizedWorkspaces([]);
        setStatus('email-unverified');
        return;
      }

      try {
        const idToken = await user.getIdToken();
        const res = await fetch('/api/onboarding/session', {
          headers: {
            Authorization: `Bearer ${idToken}`,
          },
        });

        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
          // If Firestore security rules haven't been deployed yet or profile hasn't been created yet,
          // surface recovery-friendly onboarding state rather than leaving user stranded.
          if (res.status === 404) {
            setProfile(null);
            setMemberships([]);
            setAuthorizedWorkspaces([]);
            setStatus('onboarding-required');
            return;
          }
          throw new Error(body.error || `Failed to load account session (${res.status}).`);
        }

        const snapshot = (await res.json()) as OnboardingSessionSnapshot;
        setProfile(snapshot.profile);
        setMemberships(snapshot.memberships || []);
        setAuthorizedWorkspaces(snapshot.workspaces || []);

        if (
          !snapshot.profile ||
          snapshot.profile.onboardingStatus !== 'completed' ||
          (snapshot.workspaces || []).length === 0
        ) {
          setStatus('onboarding-required');
        } else {
          setStatus('authenticated');
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setSessionError(msg);
        // Allow user to enter Onboarding / Recovery screen where they can retry or sign out
        setStatus('onboarding-required');
      } finally {
        if (inFlightSessionRef.current?.uid === user.uid) {
          inFlightSessionRef.current = null;
        }
      }
    })();

    inFlightSessionRef.current = { uid: user.uid, promise: run };
    return run;
  }, []);

  useEffect(() => {
    const auth = getFirebaseAuthInstance();
    if (!auth) {
      setSessionError('Sign-in service is temporarily unavailable. Please try again later.');
      setStatus('unauthenticated');
      return;
    }

    let isMounted = true;

    void getRedirectResult(auth)
      .then((result) => {
        if (isMounted && result?.user) {
          setFirebaseUser(result.user);
          return loadAuthorizedSession(result.user);
        }
        return undefined;
      })
      .catch((err) => {
        if (isMounted) {
          setSessionError(mapFirebaseAuthError(err));
        }
      });

    const unsubscribe = onAuthStateChanged(auth, (user) => {
      if (!isMounted) return;
      setFirebaseUser(user);
      if (!user) {
        setProfile(null);
        setMemberships([]);
        setAuthorizedWorkspaces([]);
        setStatus('unauthenticated');
        return;
      }
      void loadAuthorizedSession(user);
    });

    return () => {
      isMounted = false;
      unsubscribe();
    };
  }, [loadAuthorizedSession]);

  const signInWithEmail = useCallback(
    async (email: string, password: string) => {
      const auth = getFirebaseAuthInstance();
      if (!auth) throw new Error('Authentication service is temporarily unavailable.');
      setIsBusy(true);
      setSessionError(null);
      try {
        const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
        await loadAuthorizedSession(cred.user);
      } catch (err) {
        const mapped = mapFirebaseAuthError(err);
        setSessionError(mapped);
        throw new Error(mapped);
      } finally {
        setIsBusy(false);
      }
    },
    [loadAuthorizedSession]
  );

  const registerWithEmail = useCallback(
    async (input: { firstName: string; lastName: string; email: string; password: string }) => {
      const auth = getFirebaseAuthInstance();
      if (!auth) throw new Error('Authentication service is temporarily unavailable.');
      setIsBusy(true);
      setSessionError(null);
      try {
        const cred = await createUserWithEmailAndPassword(auth, input.email.trim(), input.password);
        const fullName = `${input.firstName.trim()} ${input.lastName.trim()}`.trim();
        if (fullName) {
          await updateProfile(cred.user, { displayName: fullName });
        }
        try {
          sessionStorage.setItem(
            `shepherddesk-signup-name-${cred.user.uid}`,
            JSON.stringify({ firstName: input.firstName.trim(), lastName: input.lastName.trim() })
          );
        } catch {
          // ignore storage restrictions
        }
        await sendEmailVerification(cred.user);
        setStatus('email-unverified');
      } catch (err) {
        const mapped = mapFirebaseAuthError(err);
        setSessionError(mapped);
        throw new Error(mapped);
      } finally {
        setIsBusy(false);
      }
    },
    []
  );

  const signInWithGoogle = useCallback(async () => {
    const auth = getFirebaseAuthInstance();
    if (!auth) throw new Error('Authentication service is temporarily unavailable.');
    setIsBusy(true);
    setSessionError(null);
    try {
      auth.useDeviceLanguage();
      const provider = createConfiguredGoogleProvider();
      const cred = await signInWithPopup(auth, provider);
      await loadAuthorizedSession(cred.user);
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code)
          : '';
      const isTopLevelWindow =
        typeof window !== 'undefined' && window.top === window.self;
      if (code === 'auth/popup-blocked' && isTopLevelWindow) {
        try {
          const provider = createConfiguredGoogleProvider();
          await signInWithRedirect(auth, provider);
          return;
        } catch (redirectErr) {
          const mappedRedirect = mapFirebaseAuthError(redirectErr);
          setSessionError(mappedRedirect);
          throw new Error(mappedRedirect);
        }
      }
      const mapped = mapFirebaseAuthError(err);
      setSessionError(mapped);
      throw new Error(mapped);
    } finally {
      setIsBusy(false);
    }
  }, [loadAuthorizedSession]);

  const resendVerificationEmail = useCallback(async () => {
    const auth = getFirebaseAuthInstance();
    const user = auth?.currentUser;
    if (!user) throw new Error('No active account session found.');
    setIsBusy(true);
    setSessionError(null);
    try {
      await sendEmailVerification(user);
    } catch (err) {
      const mapped = mapFirebaseAuthError(err);
      setSessionError(mapped);
      throw new Error(mapped);
    } finally {
      setIsBusy(false);
    }
  }, []);

  const checkEmailVerification = useCallback(async (): Promise<boolean> => {
    const auth = getFirebaseAuthInstance();
    const user = auth?.currentUser;
    if (!user) return false;
    setIsBusy(true);
    setSessionError(null);
    try {
      await reload(user);
      const refreshed = auth.currentUser;
      if (refreshed && refreshed.emailVerified) {
        setFirebaseUser(refreshed);
        await loadAuthorizedSession(refreshed);
        return true;
      }
      return false;
    } catch (err) {
      const mapped = mapFirebaseAuthError(err);
      setSessionError(mapped);
      throw new Error(mapped);
    } finally {
      setIsBusy(false);
    }
  }, [loadAuthorizedSession]);

  const sendPasswordReset = useCallback(async (email: string) => {
    const auth = getFirebaseAuthInstance();
    if (!auth) throw new Error('Authentication service is temporarily unavailable.');
    setIsBusy(true);
    setSessionError(null);
    try {
      await sendPasswordResetEmail(auth, email.trim());
    } catch (err) {
      const mapped = mapFirebaseAuthError(err);
      setSessionError(mapped);
      throw new Error(mapped);
    } finally {
      setIsBusy(false);
    }
  }, []);

  const completeOnboarding = useCallback(async (payload: OnboardingSubmissionInput) => {
    const auth = getFirebaseAuthInstance();
    const user = auth?.currentUser;
    if (!user) throw new Error('Your session has expired. Please sign in again.');

    setIsBusy(true);
    setSessionError(null);
    try {
      const idToken = await user.getIdToken(true);
      const res = await fetch('/api/onboarding/complete', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${idToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      });

      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        churchId?: string;
        alreadyExisted?: boolean;
        profile?: ShepherdDeskUserProfile;
        membership?: UserChurchMembership;
        workspace?: ChurchWorkspace;
      };

      if (!res.ok) {
        throw new Error(body.error || 'Unable to complete church workspace onboarding.');
      }

      if (body.profile) setProfile(body.profile);
      if (body.membership) setMemberships([body.membership]);
      if (body.workspace) setAuthorizedWorkspaces([body.workspace]);

      try {
        sessionStorage.removeItem(`shepherddesk-onboarding-draft-${user.uid}`);
        sessionStorage.removeItem(`shepherddesk-signup-name-${user.uid}`);
      } catch {
        // ignore
      }

      setStatus('authenticated');
      return {
        churchId: body.churchId || body.workspace?.id || '',
        alreadyExisted: Boolean(body.alreadyExisted),
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Workspace creation failed.';
      setSessionError(msg);
      throw new Error(msg);
    } finally {
      setIsBusy(false);
    }
  }, []);

  const submitJoinRequest = useCallback(
    async (input: { churchId: string; fullName: string; note?: string }) => {
      const auth = getFirebaseAuthInstance();
      const user = auth?.currentUser;
      if (!user) throw new Error('Please sign in first.');

      setIsBusy(true);
      setSessionError(null);
      try {
        const idToken = await user.getIdToken(true);
        const res = await fetch('/api/membership/join-request', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${idToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(input),
        });
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) {
          throw new Error(body.error || 'Could not submit join request.');
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to submit join request.';
        setSessionError(msg);
        throw new Error(msg);
      } finally {
        setIsBusy(false);
      }
    },
    []
  );

  const refreshSession = useCallback(async () => {
    const auth = getFirebaseAuthInstance();
    const user = auth?.currentUser;
    if (!user) return;
    setIsBusy(true);
    try {
      await reload(user);
      await loadAuthorizedSession(auth.currentUser || user);
    } finally {
      setIsBusy(false);
    }
  }, [loadAuthorizedSession]);

  const signOut = useCallback(async () => {
    const auth = getFirebaseAuthInstance();
    if (!auth) return;
    setIsBusy(true);
    setSessionError(null);
    try {
      const uid = auth.currentUser?.uid;
      await firebaseSignOut(auth);
      if (uid) {
        try {
          sessionStorage.removeItem(`shepherddesk-onboarding-draft-${uid}`);
          sessionStorage.removeItem(`shepherddesk-signup-name-${uid}`);
        } catch {
          // ignore
        }
      }
      setFirebaseUser(null);
      setProfile(null);
      setMemberships([]);
      setAuthorizedWorkspaces([]);
      setStatus('unauthenticated');
    } finally {
      setIsBusy(false);
    }
  }, []);

  const clearSessionError = useCallback(() => setSessionError(null), []);

  const hasGoogleProvider = Boolean(
    firebaseUser?.providerData?.some((p) => p.providerId === 'google.com')
  );

  return (
    <AuthContext.Provider
      value={{
        status,
        firebaseUser,
        profile,
        memberships,
        authorizedWorkspaces,
        sessionError,
        isBusy,
        hasGoogleProvider,
        signInWithEmail,
        registerWithEmail,
        signInWithGoogle,
        resendVerificationEmail,
        checkEmailVerification,
        sendPasswordReset,
        completeOnboarding,
        submitJoinRequest,
        refreshSession,
        signOut,
        clearSessionError,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within AuthProvider');
  }
  return ctx;
}
