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
import { getFirebaseAuthInstance, resetClientFirestoreCache } from '../lib/firebase';
import {
  ChurchWorkspace,
  OnboardingSessionSnapshot,
  SessionRecoveryDiagnostics,
  ShepherdDeskUserProfile,
  UserChurchMembership,
} from '../types/domain';
import { OnboardingSubmissionInput } from '../utils/onboardingValidation';

export type AuthGateStatus =
  | 'initializing'
  | 'unauthenticated'
  | 'email-unverified'
  | 'onboarding-required'
  | 'session-recovery'
  | 'authenticated';

export function mapOnboardingSessionError(
  status: number,
  code?: string,
  serverMessage?: string
): { gateStatus: AuthGateStatus; message: string } {
  const safeServerMsg =
    serverMessage && !/firebase|firestore|iam|\batomic\b/i.test(serverMessage)
      ? serverMessage
      : undefined;

  if (status === 401) {
    if (code === 'TOKEN_REVOKED') {
      return {
        gateStatus: 'unauthenticated',
        message: 'Your sign-in session is no longer active. Please sign in again to continue.',
      };
    }
    if (code === 'TOKEN_EXPIRED') {
      return {
        gateStatus: 'unauthenticated',
        message: 'Your session expired and could not be refreshed automatically. Please sign in again.',
      };
    }
    return {
      gateStatus: 'unauthenticated',
      message: safeServerMsg || 'Authentication required. Please sign in again to continue.',
    };
  }

  if (status === 403) {
    if (code === 'EMAIL_NOT_VERIFIED') {
      return {
        gateStatus: 'email-unverified',
        message:
          safeServerMsg ||
          'Email verification required. Verify your email address, then click Check Verification Status.',
      };
    }
    if (code === 'MEMBERSHIP_INACTIVE') {
      return {
        gateStatus: 'session-recovery',
        message:
          safeServerMsg ||
          'Your church membership is currently suspended or revoked. Contact your Church Overseer to restore access.',
      };
    }
    if (code === 'MEMBERSHIP_UNAVAILABLE') {
      return {
        gateStatus: 'session-recovery',
        message:
          safeServerMsg ||
          'Church membership is unavailable for this account. Contact your Church Overseer for workspace access.',
      };
    }
    if (code === 'TENANT_MISMATCH') {
      return {
        gateStatus: 'session-recovery',
        message:
          safeServerMsg ||
          'Access denied: your account is not authorized for the requested church workspace.',
      };
    }
    return {
      gateStatus: 'session-recovery',
      message:
        safeServerMsg ||
        'Access denied while verifying your account session. Click Re-check Account or sign out and sign back in.',
    };
  }

  if (status === 500 || status === 502 || status === 503 || status === 504) {
    return {
      gateStatus: 'session-recovery',
      message:
        'Temporary workspace service failure while verifying your session. Click Re-check Account to retry.',
    };
  }

  return {
    gateStatus: 'session-recovery',
    message:
      safeServerMsg ||
      `Unable to verify your account session (${status}). Click Re-check Account to retry.`,
  };
}

export interface SessionResolutionResult {
  gateStatus: AuthGateStatus;
  profile: ShepherdDeskUserProfile | null;
  memberships: UserChurchMembership[];
  workspaces: ChurchWorkspace[];
  sessionError: string | null;
  sessionDiagnostics: SessionRecoveryDiagnostics | null;
}

export async function fetchAuthorizedSessionState(
  user: Pick<User, 'emailVerified' | 'getIdToken'>,
  options?: {
    forceRefreshToken?: boolean;
    isExplicitRecheck?: boolean;
    fetcher?: typeof fetch;
  }
): Promise<SessionResolutionResult> {
  const forceRefreshToken = Boolean(options?.forceRefreshToken);
  const isExplicitRecheck = Boolean(options?.isExplicitRecheck);
  const fetcher = options?.fetcher ?? fetch;

  if (!user.emailVerified) {
    return {
      gateStatus: 'email-unverified',
      profile: null,
      memberships: [],
      workspaces: [],
      sessionError: isExplicitRecheck
        ? 'Email verification is still pending. Open the verification link sent to your inbox, then check again.'
        : null,
      sessionDiagnostics: null,
    };
  }

  try {
    let idToken = await user.getIdToken(forceRefreshToken);
    if (!idToken) {
      return {
        gateStatus: 'unauthenticated',
        profile: null,
        memberships: [],
        workspaces: [],
        sessionError: 'Authentication required. Please sign in again to continue.',
        sessionDiagnostics: null,
      };
    }

    let res = await fetcher('/api/onboarding/session', {
      headers: {
        Authorization: `Bearer ${idToken}`,
      },
    });

    let parsedBody: {
      error?: string;
      code?: string;
      diagnostics?: SessionRecoveryDiagnostics;
    } | null = null;

    if (!res.ok) {
      parsedBody = (await res.json().catch(() => null)) as {
        error?: string;
        code?: string;
        diagnostics?: SessionRecoveryDiagnostics;
      } | null;

      const shouldRetryWithFreshToken =
        !forceRefreshToken &&
        (res.status === 401 ||
          (res.status === 403 &&
            parsedBody?.code === 'EMAIL_NOT_VERIFIED' &&
            user.emailVerified === true));

      if (shouldRetryWithFreshToken) {
        const refreshedToken = await user.getIdToken(true);
        if (refreshedToken) {
          idToken = refreshedToken;
          res = await fetcher('/api/onboarding/session', {
            headers: {
              Authorization: `Bearer ${idToken}`,
            },
          });
          parsedBody = !res.ok
            ? ((await res.json().catch(() => null)) as {
                error?: string;
                code?: string;
                diagnostics?: SessionRecoveryDiagnostics;
              } | null)
            : null;
        }
      }
    }

    if (!res.ok) {
      const body = parsedBody || {};
      const mapped = mapOnboardingSessionError(res.status, body.code, body.error);
      const diagnostics: SessionRecoveryDiagnostics = body.diagnostics ?? {
        code: body.code || `HTTP_${res.status}`,
        httpStatus: res.status,
        denialCategory: parsedBody ? 'firestore-security-rules' : 'proxy-or-non-json',
        authSource: parsedBody ? 'caller-rest-fallback' : 'upstream',
        adminIamDenied: false,
      };
      return {
        gateStatus: mapped.gateStatus,
        profile: null,
        memberships: [],
        workspaces: [],
        sessionError: mapped.message,
        sessionDiagnostics: diagnostics,
      };
    }

    const snapshot = (await res.json()) as OnboardingSessionSnapshot;
    const workspaces = snapshot.workspaces || [];
    const memberships = snapshot.memberships || [];

    if (
      !snapshot.profile ||
      snapshot.profile.onboardingStatus !== 'completed' ||
      snapshot.sessionState === 'onboarding-required' ||
      snapshot.sessionState === 'onboarding-incomplete' ||
      workspaces.length === 0
    ) {
      return {
        gateStatus: 'onboarding-required',
        profile: snapshot.profile,
        memberships,
        workspaces,
        sessionError: isExplicitRecheck
          ? snapshot.profile?.onboardingStatus === 'incomplete' ||
            snapshot.sessionState === 'onboarding-incomplete'
            ? 'Onboarding is incomplete. Finish your personal and church details below to continue.'
            : 'Complete your personal profile and church workspace registration below to continue.'
          : null,
        sessionDiagnostics: null,
      };
    }

    return {
      gateStatus: 'authenticated',
      profile: snapshot.profile,
      memberships,
      workspaces,
      sessionError: null,
      sessionDiagnostics: null,
    };
  } catch (err) {
    const mapped = mapFirebaseAuthError(err);
    const safeMsg = /firebase|firestore|iam/i.test(mapped)
      ? 'Temporary workspace connection error while verifying your session. Click Re-check Account to retry.'
      : mapped || 'Temporary connection error while verifying your session. Click Re-check Account to retry.';
    return {
      gateStatus: 'session-recovery',
      profile: null,
      memberships: [],
      workspaces: [],
      sessionError: safeMsg,
      sessionDiagnostics: {
        code: 'NETWORK_OR_CLIENT_ERROR',
        httpStatus: 0,
        denialCategory: 'service-unavailable',
        authSource: 'upstream',
        adminIamDenied: false,
      },
    };
  }
}

export async function verifyEmailAndLoadSession<TUser extends Pick<User, 'uid' | 'emailVerified'>>(
  user: TUser,
  deps: {
    reloadUser: (target: TUser) => Promise<void>;
    getCurrentUser: () => TUser | null;
    onVerifiedUser: (resolved: TUser) => void;
    loadSession: (
      resolved: TUser,
      options: { forceRefreshToken: boolean; isExplicitRecheck: boolean }
    ) => Promise<void>;
  }
): Promise<boolean> {
  await deps.reloadUser(user);
  const current = deps.getCurrentUser();
  const refreshed = current && current.uid === user.uid ? current : user;
  if (refreshed.emailVerified) {
    deps.onVerifiedUser(refreshed);
    await deps.loadSession(refreshed, {
      forceRefreshToken: true,
      isExplicitRecheck: true,
    });
    return true;
  }
  return false;
}

export async function reconcileAuthStateUser<TUser extends Pick<User, 'uid' | 'emailVerified'>>(
  user: TUser,
  deps: {
    reloadUser: (target: TUser) => Promise<void>;
    getCurrentUser: () => TUser | null;
    loadSession: (
      resolved: TUser,
      options?: { forceRefreshToken?: boolean; isExplicitRecheck?: boolean }
    ) => Promise<void>;
    onUserResolved?: (resolved: TUser) => void;
    isMounted?: () => boolean;
  }
): Promise<void> {
  const wasVerified = Boolean(user.emailVerified);
  let resolvedUser = user;

  if (!wasVerified) {
    try {
      await deps.reloadUser(user);
      const current = deps.getCurrentUser();
      if (current && current.uid === user.uid) {
        resolvedUser = current;
      }
    } catch {
      // Fall back to existing user snapshot if reload fails transiently
    }
  }

  if (deps.isMounted && !deps.isMounted()) return;

  deps.onUserResolved?.(resolvedUser);

  const becameVerified = !wasVerified && Boolean(resolvedUser.emailVerified);
  await deps.loadSession(
    resolvedUser,
    becameVerified
      ? { forceRefreshToken: true, isExplicitRecheck: true }
      : undefined
  );
}

interface AuthContextValue {
  status: AuthGateStatus;
  firebaseUser: User | null;
  profile: ShepherdDeskUserProfile | null;
  memberships: UserChurchMembership[];
  authorizedWorkspaces: ChurchWorkspace[];
  sessionError: string | null;
  sessionDiagnostics: SessionRecoveryDiagnostics | null;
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
  const [sessionDiagnostics, setSessionDiagnostics] = useState<SessionRecoveryDiagnostics | null>(null);
  const [isBusy, setIsBusy] = useState(false);

  const inFlightSessionRef = React.useRef<{ uid: string; promise: Promise<void> } | null>(null);
  const sessionRequestSeqRef = React.useRef(0);
  const previousUidRef = React.useRef<string | null>(null);

  const loadAuthorizedSession = useCallback(
    async (user: User, options?: { forceRefreshToken?: boolean; isExplicitRecheck?: boolean }) => {
      const forceRefreshToken = Boolean(options?.forceRefreshToken);
      const isExplicitRecheck = Boolean(options?.isExplicitRecheck);

      const prevUid = previousUidRef.current;
      const isUidSwitch = Boolean(prevUid && prevUid !== user.uid);
      previousUidRef.current = user.uid;

      if (isUidSwitch) {
        inFlightSessionRef.current = null;
        sessionRequestSeqRef.current++;
        setProfile(null);
        setMemberships([]);
        setAuthorizedWorkspaces([]);
        setSessionError(null);
        setSessionDiagnostics(null);
        setStatus('initializing');
        await resetClientFirestoreCache();
      }

      if (!forceRefreshToken && !isExplicitRecheck && inFlightSessionRef.current?.uid === user.uid) {
        return inFlightSessionRef.current.promise;
      }

      const requestSeq = ++sessionRequestSeqRef.current;

      const run = (async () => {
        if (!isExplicitRecheck) {
          setSessionError(null);
          setSessionDiagnostics(null);
        }

        try {
          const result = await fetchAuthorizedSessionState(user, {
            forceRefreshToken,
            isExplicitRecheck,
          });
          if (requestSeq !== sessionRequestSeqRef.current) return;

          setProfile(result.profile);
          setMemberships(result.memberships);
          setAuthorizedWorkspaces(result.workspaces);
          setSessionError(result.sessionError);
          setSessionDiagnostics(result.sessionDiagnostics);
          setStatus(result.gateStatus);
        } finally {
          if (inFlightSessionRef.current?.uid === user.uid && requestSeq === sessionRequestSeqRef.current) {
            inFlightSessionRef.current = null;
          }
        }
      })();

      inFlightSessionRef.current = { uid: user.uid, promise: run };
      return run;
    },
    []
  );

  useEffect(() => {
    const auth = getFirebaseAuthInstance();
    if (!auth) {
      setSessionError('Sign-in service is temporarily unavailable. Please try again later.');
      setStatus('unauthenticated');
      return;
    }

    let isMounted = true;
    let unsubscribe: (() => void) | undefined;

    const initializeAuth = async () => {
      try {
        if (typeof auth.authStateReady === 'function') {
          await auth.authStateReady();
        }
      } catch {
        // Proceed to listener even if authStateReady rejects
      }

      if (!isMounted) return;

      try {
        const redirectResult = await getRedirectResult(auth);
        if (isMounted && redirectResult?.user) {
          setFirebaseUser(redirectResult.user);
          await loadAuthorizedSession(redirectResult.user);
        }
      } catch (err) {
        if (isMounted) {
          setSessionError(mapFirebaseAuthError(err));
        }
      }

      if (!isMounted) return;

      unsubscribe = onAuthStateChanged(auth, async (user) => {
        if (!isMounted) return;
        const prevUid = previousUidRef.current;
        if (!user) {
          setFirebaseUser(null);
          setProfile(null);
          setMemberships([]);
          setAuthorizedWorkspaces([]);
          setSessionDiagnostics(null);
          inFlightSessionRef.current = null;
          sessionRequestSeqRef.current++;
          if (prevUid) {
            previousUidRef.current = null;
            await resetClientFirestoreCache();
          }
          if (isMounted) {
            setStatus('unauthenticated');
          }
          return;
        }
        await reconcileAuthStateUser(user, {
          reloadUser: (target) => reload(target),
          getCurrentUser: () => auth.currentUser,
          loadSession: (resolved, options) => loadAuthorizedSession(resolved, options),
          onUserResolved: (resolved) => {
            if (isMounted) setFirebaseUser(resolved);
          },
          isMounted: () => isMounted,
        });
      });
    };

    void initializeAuth();

    return () => {
      isMounted = false;
      if (unsubscribe) unsubscribe();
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
      return await verifyEmailAndLoadSession(user, {
        reloadUser: (target) => reload(target),
        getCurrentUser: () => auth.currentUser,
        onVerifiedUser: (refreshed) => setFirebaseUser(refreshed),
        loadSession: (refreshed, options) => loadAuthorizedSession(refreshed, options),
      });
    } catch (err) {
      const mapped = mapFirebaseAuthError(err);
      setSessionError(mapped);
      throw new Error(mapped);
    } finally {
      setIsBusy(false);
    }
  }, [loadAuthorizedSession]);

  const crossTabCheckRef = React.useRef<{ inFlight: boolean; lastCheckedAt: number }>({
    inFlight: false,
    lastCheckedAt: 0,
  });

  useEffect(() => {
    if (status !== 'email-unverified' || typeof window === 'undefined') {
      return;
    }

    let cancelled = false;
    const checkOnReturn = async () => {
      if (cancelled || crossTabCheckRef.current.inFlight) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      const now = Date.now();
      if (now - crossTabCheckRef.current.lastCheckedAt < 2000) return;

      const auth = getFirebaseAuthInstance();
      const user = auth?.currentUser;
      if (!user) return;

      crossTabCheckRef.current.inFlight = true;
      crossTabCheckRef.current.lastCheckedAt = now;
      try {
        await verifyEmailAndLoadSession(user, {
          reloadUser: (target) => reload(target),
          getCurrentUser: () => auth.currentUser,
          onVerifiedUser: (refreshed) => {
            if (!cancelled) setFirebaseUser(refreshed);
          },
          loadSession: (refreshed, options) => loadAuthorizedSession(refreshed, options),
        });
      } catch {
        // Keep current email-unverified gate without noisy alerts on background tab focus
      } finally {
        crossTabCheckRef.current.inFlight = false;
      }
    };

    const onVisibilityOrFocus = () => {
      void checkOnReturn();
    };

    window.addEventListener('focus', onVisibilityOrFocus);
    document.addEventListener('visibilitychange', onVisibilityOrFocus);
    return () => {
      cancelled = true;
      window.removeEventListener('focus', onVisibilityOrFocus);
      document.removeEventListener('visibilitychange', onVisibilityOrFocus);
    };
  }, [status, loadAuthorizedSession]);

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
    if (!user) {
      setProfile(null);
      setMemberships([]);
      setAuthorizedWorkspaces([]);
      setSessionError('Authentication required. Please sign in again to continue.');
      setStatus('unauthenticated');
      return;
    }

    setIsBusy(true);
    setSessionError(null);
    try {
      await reload(user);
      await loadAuthorizedSession(auth.currentUser || user, {
        forceRefreshToken: true,
        isExplicitRecheck: true,
      });
    } catch (err) {
      const mapped = mapFirebaseAuthError(err);
      const safeMsg = /firebase|firestore|iam/i.test(mapped)
        ? 'Unable to verify your account right now. Click Re-check Account to retry or sign in again.'
        : mapped;
      setSessionError(safeMsg);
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
      previousUidRef.current = null;
      inFlightSessionRef.current = null;
      sessionRequestSeqRef.current++;
      await firebaseSignOut(auth);
      await resetClientFirestoreCache();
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
      setSessionDiagnostics(null);
      setStatus('unauthenticated');
    } finally {
      setIsBusy(false);
    }
  }, []);

  const clearSessionError = useCallback(() => {
    setSessionError(null);
    setSessionDiagnostics(null);
  }, []);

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
        sessionDiagnostics,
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
