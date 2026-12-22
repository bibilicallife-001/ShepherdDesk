import { FirebaseApp, FirebaseOptions, getApp, getApps, initializeApp } from 'firebase/app';
import { Auth, getAuth } from 'firebase/auth';
import {
  clearIndexedDbPersistence,
  doc,
  Firestore,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  terminate,
} from 'firebase/firestore';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: Array<{
      providerId?: string | null;
      email?: string | null;
    }>;
  };
}

export interface FirebaseEnvironmentConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket: string;
  messagingSenderId: string;
  appId: string;
  measurementId?: string;
  firestoreDatabaseId: string;
  vapidKey?: string;
}

export interface FirebaseConfigVerification {
  isComplete: boolean;
  isConsistent: boolean;
  missingEnvKeys: string[];
  consistencyIssues: string[];
  projectId: string | null;
  firestoreDatabaseId: string;
}

export interface FirebaseConnectionCheckResult {
  connected: boolean;
  projectId: string | null;
  firestoreDatabaseId: string;
  status: 'reachable' | 'reachable-rules-protected' | 'misconfigured' | 'offline' | 'error';
  message: string;
}

export interface FcmVapidValidationResult {
  isConfigured: boolean;
  status: 'configured' | 'missing' | 'placeholder' | 'invalid' | 'firebase-unconfigured';
  vapidKey?: string;
  error?: string;
}

const PLACEHOLDER_MARKERS = ['YOUR_', 'MY_', 'PLACEHOLDER', 'CHANGEME'];
const VALID_FIRESTORE_DB_ID_REGEX = /^(\(default\)|[a-z][a-z0-9-]{2,61}[a-z0-9])$/;
const PUBLIC_VAPID_KEY_REGEX = /^[A-Za-z0-9_-]{40,200}$/;

function readEnvString(key: string): string {
  const raw = (import.meta.env as Record<string, string | undefined>)[key];
  return typeof raw === 'string' ? raw.trim() : '';
}

function isPopulatedValue(value: string): boolean {
  if (!value) return false;
  return !PLACEHOLDER_MARKERS.some((marker) => value.toUpperCase().includes(marker));
}

function isValidFirestoreDatabaseId(value: string): boolean {
  return VALID_FIRESTORE_DB_ID_REGEX.test(value);
}

function looksLikePrivateKey(value: string): boolean {
  const upper = value.toUpperCase();
  return upper.includes('PRIVATE') || /-----\s*BEGIN/i.test(value);
}

function isValidPublicVapidKeyValue(value: string): boolean {
  return isPopulatedValue(value) && !looksLikePrivateKey(value) && PUBLIC_VAPID_KEY_REGEX.test(value);
}

export function getFirebaseEnvironmentConfig(): FirebaseEnvironmentConfig {
  const primaryDbId = readEnvString('VITE_FIREBASE_FIRESTORE_DATABASE_ID');
  const fallbackDbId = readEnvString('VITE_FIREBASE_DATABASE_ID');
  const firestoreDatabaseId = isValidFirestoreDatabaseId(primaryDbId)
    ? primaryDbId
    : isValidFirestoreDatabaseId(fallbackDbId)
      ? fallbackDbId
      : '(default)';

  const rawVapidKey = readEnvString('VITE_FIREBASE_VAPID_KEY');

  return {
    apiKey: readEnvString('VITE_FIREBASE_API_KEY'),
    authDomain: readEnvString('VITE_FIREBASE_AUTH_DOMAIN'),
    projectId: readEnvString('VITE_FIREBASE_PROJECT_ID'),
    storageBucket: readEnvString('VITE_FIREBASE_STORAGE_BUCKET'),
    messagingSenderId: readEnvString('VITE_FIREBASE_MESSAGING_SENDER_ID'),
    appId: readEnvString('VITE_FIREBASE_APP_ID'),
    measurementId: readEnvString('VITE_FIREBASE_MEASUREMENT_ID') || undefined,
    firestoreDatabaseId,
    vapidKey: isValidPublicVapidKeyValue(rawVapidKey) ? rawVapidKey : undefined,
  };
}

export function verifyFirebaseConfig(
  config: FirebaseEnvironmentConfig = getFirebaseEnvironmentConfig()
): FirebaseConfigVerification {
  const requiredMap: Array<[keyof FirebaseEnvironmentConfig, string]> = [
    ['apiKey', 'VITE_FIREBASE_API_KEY'],
    ['authDomain', 'VITE_FIREBASE_AUTH_DOMAIN'],
    ['projectId', 'VITE_FIREBASE_PROJECT_ID'],
    ['storageBucket', 'VITE_FIREBASE_STORAGE_BUCKET'],
    ['messagingSenderId', 'VITE_FIREBASE_MESSAGING_SENDER_ID'],
    ['appId', 'VITE_FIREBASE_APP_ID'],
  ];

  const missingEnvKeys = requiredMap
    .filter(([prop]) => !isPopulatedValue(String(config[prop] ?? '')))
    .map(([, envKey]) => envKey);

  const consistencyIssues: string[] = [];

  if (isPopulatedValue(config.projectId)) {
    if (isPopulatedValue(config.authDomain) && !config.authDomain.includes(config.projectId)) {
      consistencyIssues.push('authDomain does not match projectId.');
    }
    if (isPopulatedValue(config.storageBucket) && !config.storageBucket.includes(config.projectId)) {
      consistencyIssues.push('storageBucket does not match projectId.');
    }
  }

  if (
    isPopulatedValue(config.messagingSenderId) &&
    isPopulatedValue(config.appId) &&
    !config.appId.startsWith(`1:${config.messagingSenderId}:`)
  ) {
    consistencyIssues.push('appId does not match messagingSenderId.');
  }

  if (!isValidFirestoreDatabaseId(config.firestoreDatabaseId)) {
    consistencyIssues.push('firestoreDatabaseId must be "(default)" or a valid database ID.');
  }

  return {
    isComplete: missingEnvKeys.length === 0,
    isConsistent: consistencyIssues.length === 0,
    missingEnvKeys,
    consistencyIssues,
    projectId: isPopulatedValue(config.projectId) ? config.projectId : null,
    firestoreDatabaseId: config.firestoreDatabaseId || '(default)',
  };
}

export function verifyWebPushVapidKey(
  rawVapidKeyOverride?: string,
  firebaseVerificationOverride?: FirebaseConfigVerification
): FcmVapidValidationResult {
  const trimmed =
    rawVapidKeyOverride !== undefined
      ? rawVapidKeyOverride.trim()
      : readEnvString('VITE_FIREBASE_VAPID_KEY');

  if (!trimmed) {
    return {
      isConfigured: false,
      status: 'missing',
      error:
        'Firebase Cloud Messaging is not configured: VITE_FIREBASE_VAPID_KEY (public Web Push key) is missing from the environment.',
    };
  }

  if (!isPopulatedValue(trimmed)) {
    return {
      isConfigured: false,
      status: 'placeholder',
      error:
        'Firebase Cloud Messaging is not configured: VITE_FIREBASE_VAPID_KEY contains a placeholder value.',
    };
  }

  if (looksLikePrivateKey(trimmed)) {
    return {
      isConfigured: false,
      status: 'invalid',
      error:
        'Invalid VITE_FIREBASE_VAPID_KEY: only the public Web Push VAPID key may be configured for browser messaging.',
    };
  }

  if (!PUBLIC_VAPID_KEY_REGEX.test(trimmed)) {
    return {
      isConfigured: false,
      status: 'invalid',
      error:
        'Firebase Cloud Messaging configuration error: VITE_FIREBASE_VAPID_KEY must be a valid public Web Push VAPID key.',
    };
  }

  const verification = firebaseVerificationOverride ?? verifyFirebaseConfig();
  if (!verification.isComplete || !verification.isConsistent) {
    return {
      isConfigured: false,
      status: 'firebase-unconfigured',
      error: 'Firebase application configuration is incomplete for Cloud Messaging.',
    };
  }

  return {
    isConfigured: true,
    status: 'configured',
    vapidKey: trimmed,
  };
}

let cachedApp: FirebaseApp | null = null;
let cachedAuth: Auth | null = null;
let cachedDb: Firestore | null = null;
let resetInFlightPromise: Promise<void> | null = null;

function ensureInitialized(): {
  app: FirebaseApp | null;
  auth: Auth | null;
  db: Firestore | null;
  verification: FirebaseConfigVerification;
} {
  const config = getFirebaseEnvironmentConfig();
  const verification = verifyFirebaseConfig(config);

  if (!verification.isComplete || !verification.isConsistent) {
    return { app: null, auth: null, db: null, verification };
  }

  if (!cachedApp) {
    if (getApps().length > 0) {
      cachedApp = getApp();
    } else {
      const options: FirebaseOptions = {
        apiKey: config.apiKey,
        authDomain: config.authDomain,
        projectId: config.projectId,
        storageBucket: config.storageBucket,
        messagingSenderId: config.messagingSenderId,
        appId: config.appId,
        ...(config.measurementId ? { measurementId: config.measurementId } : {}),
      };
      cachedApp = initializeApp(options);
    }
  }

  if (!cachedAuth) {
    cachedAuth = getAuth(cachedApp);
  }

  if (!cachedDb) {
    try {
      cachedDb = initializeFirestore(
        cachedApp,
        {
          localCache: persistentLocalCache({
            tabManager: persistentMultipleTabManager(),
          }),
          experimentalAutoDetectLongPolling: true,
        },
        config.firestoreDatabaseId
      );
    } catch {
      try {
        cachedDb = initializeFirestore(
          cachedApp,
          {
            localCache: persistentLocalCache({}),
            experimentalAutoDetectLongPolling: true,
          },
          config.firestoreDatabaseId
        );
      } catch {
        try {
          cachedDb = initializeFirestore(
            cachedApp,
            {
              experimentalAutoDetectLongPolling: true,
            },
            config.firestoreDatabaseId
          );
        } catch {
          cachedDb = getFirestore(cachedApp, config.firestoreDatabaseId);
        }
      }
    }
  }

  return { app: cachedApp, auth: cachedAuth, db: cachedDb, verification };
}

export function getFirebaseAppInstance(): FirebaseApp | null {
  return ensureInitialized().app;
}

export function getFirebaseAuthInstance(): Auth | null {
  return ensureInitialized().auth;
}

export function getFirestoreInstance(): Firestore | null {
  return ensureInitialized().db;
}

export async function resetClientFirestoreCache(): Promise<void> {
  if (resetInFlightPromise) {
    return resetInFlightPromise;
  }

  const run = (async () => {
    const db = cachedDb;
    cachedDb = null;
    if (!db) return;
    try {
      await terminate(db);
    } catch {
      // Ignore if already terminated or mocked in test environments
    }
    try {
      await clearIndexedDbPersistence(db);
    } catch {
      // Ignore when persistence is disabled or another tab keeps IndexedDB open
    }
  })();

  resetInFlightPromise = run;
  try {
    await run;
  } finally {
    if (resetInFlightPromise === run) {
      resetInFlightPromise = null;
    }
  }
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const auth = getFirebaseAuthInstance();
  const currentUser = auth?.currentUser ?? null;

  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    operationType,
    path,
    authInfo: {
      userId: currentUser?.uid ?? null,
      email: currentUser?.email ?? null,
      emailVerified: currentUser?.emailVerified ?? null,
      isAnonymous: currentUser?.isAnonymous ?? null,
      tenantId: currentUser?.tenantId ?? null,
      providerInfo:
        currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) ?? [],
    },
  };

  throw new Error(JSON.stringify(errInfo));
}

async function probeFirestoreRestEndpoint(
  projectId: string,
  firestoreDatabaseId: string,
  apiKey: string,
  timeoutMs = 4500
): Promise<'reachable' | 'reachable-rules-protected' | 'unreachable'> {
  if (typeof fetch !== 'function' || !projectId || !apiKey) {
    return 'unreachable';
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const restUrl =
      `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}` +
      `/databases/${encodeURIComponent(firestoreDatabaseId)}/documents/test/connection` +
      `?key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(restUrl, { method: 'GET', signal: controller.signal });
    if (res.status === 200 || res.status === 404) {
      return 'reachable';
    }
    if (res.status === 403) {
      return 'reachable-rules-protected';
    }
    return 'unreachable';
  } catch {
    return 'unreachable';
  } finally {
    clearTimeout(timer);
  }
}

export async function testFirebaseConnection(): Promise<FirebaseConnectionCheckResult> {
  if (resetInFlightPromise) {
    await resetInFlightPromise;
  }

  const envConfig = getFirebaseEnvironmentConfig();
  const { db, verification } = ensureInitialized();

  if (!verification.isComplete || !verification.isConsistent || !db) {
    const reasons = [
      ...(verification.missingEnvKeys.length > 0
        ? [`Missing env keys: ${verification.missingEnvKeys.join(', ')}`]
        : []),
      ...verification.consistencyIssues,
    ];
    return {
      connected: false,
      projectId: verification.projectId,
      firestoreDatabaseId: verification.firestoreDatabaseId,
      status: 'misconfigured',
      message: reasons.join(' ') || 'Firebase configuration is incomplete.',
    };
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {
      connected: false,
      projectId: verification.projectId,
      firestoreDatabaseId: verification.firestoreDatabaseId,
      status: 'offline',
      message: 'Browser reports offline network status.',
    };
  }

  // Fast REST pre-check prevents opening a Firestore Watch stream that stalls for 10s
  // and logs an OnlineStateTracker timeout error when the network or endpoint is unreachable.
  if (verification.projectId && envConfig.apiKey && typeof fetch === 'function') {
    const restStatus = await probeFirestoreRestEndpoint(
      verification.projectId,
      verification.firestoreDatabaseId,
      envConfig.apiKey
    );
    if (restStatus === 'unreachable') {
      return {
        connected: false,
        projectId: verification.projectId,
        firestoreDatabaseId: verification.firestoreDatabaseId,
        status: 'offline',
        message: 'Firestore client is offline or unable to reach the configured project.',
      };
    }
  }

  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return {
      connected: true,
      projectId: verification.projectId,
      firestoreDatabaseId: verification.firestoreDatabaseId,
      status: 'reachable',
      message: 'Cloud Firestore server connection succeeded.',
    };
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    const code =
      typeof error === 'object' && error !== null && 'code' in error
        ? String((error as { code?: unknown }).code)
        : '';

    if (code === 'permission-denied' || msg.toLowerCase().includes('missing or insufficient permissions')) {
      return {
        connected: true,
        projectId: verification.projectId,
        firestoreDatabaseId: verification.firestoreDatabaseId,
        status: 'reachable-rules-protected',
        message: 'Cloud Firestore server reached; non-open security rules denied unauthenticated preflight read as expected.',
      };
    }

    if (msg.toLowerCase().includes('the client is offline') || code === 'unavailable') {
      if (verification.projectId && envConfig.apiKey && typeof fetch === 'function') {
        const restStatus = await probeFirestoreRestEndpoint(
          verification.projectId,
          verification.firestoreDatabaseId,
          envConfig.apiKey
        );
        if (restStatus !== 'unreachable') {
          return {
            connected: true,
            projectId: verification.projectId,
            firestoreDatabaseId: verification.firestoreDatabaseId,
            status: restStatus,
            message: 'Cloud Firestore HTTPS endpoint reached cleanly.',
          };
        }
      }

      return {
        connected: false,
        projectId: verification.projectId,
        firestoreDatabaseId: verification.firestoreDatabaseId,
        status: 'offline',
        message: 'Firestore client is offline or unable to reach the configured project.',
      };
    }

    return {
      connected: false,
      projectId: verification.projectId,
      firestoreDatabaseId: verification.firestoreDatabaseId,
      status: 'error',
      message: msg,
    };
  }
}
