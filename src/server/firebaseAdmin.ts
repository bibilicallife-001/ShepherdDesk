import { App, getApp, getApps, initializeApp } from 'firebase-admin/app';
import { Auth, getAuth } from 'firebase-admin/auth';
import { Firestore, getFirestore } from 'firebase-admin/firestore';

export const EXPECTED_FIREBASE_PROJECT_ID = 'shepherddesk-ae14a';
export const EXPECTED_FIRESTORE_DATABASE_ID = '(default)';

const VALID_FIRESTORE_DB_ID_REGEX = /^(\(default\)|[a-z][a-z0-9-]{2,61}[a-z0-9])$/;

function readFirebaseConfigObject(): { projectId: string; malformed: boolean } {
  const raw = process.env.FIREBASE_CONFIG?.trim();
  if (!raw) return { projectId: '', malformed: false };
  if (!raw.startsWith('{') && raw.endsWith('.json')) {
    return { projectId: '', malformed: false };
  }
  try {
    const parsed = JSON.parse(raw) as { projectId?: unknown };
    return {
      projectId: typeof parsed.projectId === 'string' ? parsed.projectId.trim() : '',
      malformed: false,
    };
  } catch {
    return { projectId: '', malformed: true };
  }
}

function isCloudFunctionRuntime(): boolean {
  return Boolean(process.env.FUNCTION_TARGET);
}

function isProductionRuntime(): boolean {
  return process.env.NODE_ENV === 'production' || isCloudFunctionRuntime();
}

/**
 * Resolves the server-side Firebase project ID.
 * Production runtimes (Cloud Functions v2 / Cloud Run) prioritize server-side
 * environment variables (`FIREBASE_PROJECT_ID`, `FIREBASE_CONFIG`, `GCLOUD_PROJECT`,
 * `GOOGLE_CLOUD_PROJECT`) so backend identity is decoupled from browser `VITE_*` vars.
 * Local development may fall back to `VITE_FIREBASE_PROJECT_ID` or the canonical project ID.
 */
export function getFirebaseProjectId(): string {
  const firebaseConfig = readFirebaseConfigObject();
  const serverProjectId =
    process.env.FIREBASE_PROJECT_ID?.trim() ||
    firebaseConfig.projectId ||
    process.env.GCLOUD_PROJECT?.trim() ||
    process.env.GOOGLE_CLOUD_PROJECT?.trim();

  if (serverProjectId) {
    return serverProjectId;
  }

  if (!isProductionRuntime()) {
    const localViteProjectId = process.env.VITE_FIREBASE_PROJECT_ID?.trim();
    if (localViteProjectId) {
      return localViteProjectId;
    }
  }

  return EXPECTED_FIREBASE_PROJECT_ID;
}

/**
 * Resolves the server-side Cloud Firestore database ID, enforcing `(default)`.
 */
export function getFirestoreDatabaseId(): string {
  const serverCandidate = process.env.FIREBASE_FIRESTORE_DATABASE_ID?.trim();
  if (serverCandidate) {
    return serverCandidate;
  }

  if (!isProductionRuntime()) {
    const localViteDb = process.env.VITE_FIREBASE_FIRESTORE_DATABASE_ID?.trim();
    if (localViteDb) {
      return localViteDb;
    }
  }

  return EXPECTED_FIRESTORE_DATABASE_ID;
}

export function validateServerFirebaseProjectConfig(): {
  valid: boolean;
  projectId: string;
  databaseId: string;
  error?: string;
} {
  const firebaseConfig = readFirebaseConfigObject();
  if (firebaseConfig.malformed) {
    return {
      valid: false,
      projectId: '',
      databaseId: EXPECTED_FIRESTORE_DATABASE_ID,
      error: 'Malformed FIREBASE_CONFIG JSON in server environment.',
    };
  }

  const candidateProjectSources = [
    process.env.FIREBASE_PROJECT_ID?.trim(),
    firebaseConfig.projectId,
    process.env.GCLOUD_PROJECT?.trim(),
    process.env.GOOGLE_CLOUD_PROJECT?.trim(),
  ].filter((value): value is string => Boolean(value));

  if (isCloudFunctionRuntime() && candidateProjectSources.length === 0) {
    return {
      valid: false,
      projectId: '',
      databaseId: EXPECTED_FIRESTORE_DATABASE_ID,
      error: 'Missing server Firebase project environment configuration in Cloud Functions runtime.',
    };
  }

  for (const candidate of candidateProjectSources) {
    if (candidate !== EXPECTED_FIREBASE_PROJECT_ID) {
      return {
        valid: false,
        projectId: candidate,
        databaseId: EXPECTED_FIRESTORE_DATABASE_ID,
        error: `Firebase project mismatch: expected ${EXPECTED_FIREBASE_PROJECT_ID} but server resolved ${candidate}.`,
      };
    }
  }

  const projectId = getFirebaseProjectId();
  const databaseId = getFirestoreDatabaseId();

  if (projectId !== EXPECTED_FIREBASE_PROJECT_ID) {
    return {
      valid: false,
      projectId,
      databaseId,
      error: `Firebase project mismatch: expected ${EXPECTED_FIREBASE_PROJECT_ID} but server resolved ${projectId}.`,
    };
  }

  if (databaseId !== EXPECTED_FIRESTORE_DATABASE_ID || !VALID_FIRESTORE_DB_ID_REGEX.test(databaseId)) {
    return {
      valid: false,
      projectId,
      databaseId,
      error: `Firestore database mismatch: expected ${EXPECTED_FIRESTORE_DATABASE_ID} but server resolved ${databaseId}.`,
    };
  }

  return { valid: true, projectId, databaseId };
}

let cachedAdminApp: App | null = null;
let cachedAdminAuth: Auth | null = null;
let cachedAdminDb: Firestore | null = null;

export function resetAdminFirebaseCacheForTests(): void {
  cachedAdminApp = null;
  cachedAdminAuth = null;
  cachedAdminDb = null;
}

/**
 * Initializes and returns the Firebase Admin App using the deployment runtime's
 * Application Default Credentials (no embedded service-account keys).
 * Fails safely if server project/database configuration does not match `shepherddesk-ae14a` / `(default)`.
 */
export function getAdminApp(): App {
  const configCheck = validateServerFirebaseProjectConfig();
  if (!configCheck.valid) {
    throw new Error(configCheck.error || 'Invalid server Firebase configuration.');
  }

  if (cachedAdminApp) return cachedAdminApp;

  if (getApps().length > 0) {
    const existing = getApp();
    const existingProjectId = existing.options.projectId?.trim();
    if (existingProjectId !== EXPECTED_FIREBASE_PROJECT_ID) {
      throw new Error(
        `Existing Firebase Admin app targets ${existingProjectId || '(unset)'} instead of ${EXPECTED_FIREBASE_PROJECT_ID}.`
      );
    }
    cachedAdminApp = existing;
  } else {
    cachedAdminApp = initializeApp({
      projectId: configCheck.projectId,
    });
  }

  return cachedAdminApp;
}

export function getAdminAuth(): Auth {
  const app = getAdminApp();
  if (!cachedAdminAuth) {
    cachedAdminAuth = getAuth(app);
  }
  return cachedAdminAuth;
}

export function getAdminFirestore(): Firestore {
  const app = getAdminApp();
  const databaseId = getFirestoreDatabaseId();
  if (databaseId !== EXPECTED_FIRESTORE_DATABASE_ID) {
    throw new Error(`Invalid Firestore database target: ${databaseId}.`);
  }
  if (!cachedAdminDb) {
    cachedAdminDb = getFirestore(app);
  }
  return cachedAdminDb;
}
