import { App, getApp, getApps, initializeApp } from 'firebase-admin/app';
import { Auth, getAuth } from 'firebase-admin/auth';
import { Firestore, getFirestore } from 'firebase-admin/firestore';

export function getFirebaseProjectId(): string {
  return process.env.VITE_FIREBASE_PROJECT_ID?.trim() || 'shepherddesk-ae14a';
}

export function getFirestoreDatabaseId(): string {
  const candidate = process.env.VITE_FIREBASE_FIRESTORE_DATABASE_ID?.trim();
  if (candidate && /^(\(default\)|[a-z][a-z0-9-]{2,61}[a-z0-9])$/.test(candidate)) {
    return candidate;
  }
  return '(default)';
}

let cachedAdminApp: App | null = null;
let cachedAdminAuth: Auth | null = null;
let cachedAdminDb: Firestore | null = null;

export function getAdminApp(): App {
  if (cachedAdminApp) return cachedAdminApp;
  if (getApps().length > 0) {
    cachedAdminApp = getApp();
  } else {
    cachedAdminApp = initializeApp({
      projectId: getFirebaseProjectId(),
    });
  }
  return cachedAdminApp;
}

export function getAdminAuth(): Auth {
  if (!cachedAdminAuth) {
    cachedAdminAuth = getAuth(getAdminApp());
  }
  return cachedAdminAuth;
}

export function getAdminFirestore(): Firestore {
  if (!cachedAdminDb) {
    const app = getAdminApp();
    const databaseId = getFirestoreDatabaseId();
    cachedAdminDb = databaseId === '(default)' ? getFirestore(app) : getFirestore(app, databaseId);
  }
  return cachedAdminDb;
}
