import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockInitializeApp = vi.fn((..._args: unknown[]) => ({ name: '[DEFAULT]' }));
const mockGetApps = vi.fn(() => []);
const mockGetApp = vi.fn(() => ({ name: '[DEFAULT]' }));
const mockGetAuth = vi.fn((..._args: unknown[]) => ({ currentUser: null }));
const mockInitializeFirestore = vi.fn((..._args: unknown[]) => ({
  _mockDb: true,
}));
const mockGetFirestore = vi.fn((..._args: unknown[]) => ({ _mockFallbackDb: true }));
const mockGetDocFromServer = vi.fn((..._args: unknown[]) => Promise.resolve({}));
const mockDoc = vi.fn((_db: unknown, ...segments: string[]) => ({ path: segments.join('/') }));
const mockPersistentLocalCache = vi.fn((..._args: unknown[]) => ({ _cache: true }));
const mockPersistentMultipleTabManager = vi.fn(() => ({ _multiTab: true }));
const mockTerminate = vi.fn((..._args: unknown[]) => Promise.resolve());
const mockClearIndexedDbPersistence = vi.fn((..._args: unknown[]) => Promise.resolve());

vi.mock('firebase/app', () => ({
  initializeApp: (...args: unknown[]) => mockInitializeApp(...args),
  getApps: () => mockGetApps(),
  getApp: () => mockGetApp(),
}));

vi.mock('firebase/auth', () => ({
  getAuth: (...args: unknown[]) => mockGetAuth(...args),
}));

vi.mock('firebase/firestore', () => ({
  initializeFirestore: (...args: unknown[]) => mockInitializeFirestore(...args),
  getFirestore: (...args: unknown[]) => mockGetFirestore(...args),
  getDocFromServer: (...args: unknown[]) => mockGetDocFromServer(...args),
  doc: (_db: unknown, ...segments: string[]) => mockDoc(_db, ...segments),
  persistentLocalCache: (...args: unknown[]) => mockPersistentLocalCache(...args),
  persistentMultipleTabManager: () => mockPersistentMultipleTabManager(),
  terminate: (...args: unknown[]) => mockTerminate(...args),
  clearIndexedDbPersistence: (...args: unknown[]) => mockClearIndexedDbPersistence(...args),
}));

function stubValidFirebaseEnv() {
  vi.stubEnv('VITE_FIREBASE_API_KEY', 'AIzaSyDummyKeyForUnitTestOnly123456789');
  vi.stubEnv('VITE_FIREBASE_AUTH_DOMAIN', 'shepherddesk-ae14a.firebaseapp.com');
  vi.stubEnv('VITE_FIREBASE_PROJECT_ID', 'shepherddesk-ae14a');
  vi.stubEnv('VITE_FIREBASE_STORAGE_BUCKET', 'shepherddesk-ae14a.firebasestorage.app');
  vi.stubEnv('VITE_FIREBASE_MESSAGING_SENDER_ID', '123456789012');
  vi.stubEnv('VITE_FIREBASE_APP_ID', '1:123456789012:web:abcdef123456');
  vi.stubEnv('VITE_FIREBASE_FIRESTORE_DATABASE_ID', '(default)');
}

describe('Firestore transport and connection preflight', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    stubValidFirebaseEnv();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('initializes Firestore with experimentalAutoDetectLongPolling instead of forced 10s long polling', async () => {
    const { getFirestoreInstance } = await import('../firebase');
    const db = getFirestoreInstance();

    expect(db).toBeTruthy();
    expect(mockInitializeFirestore).toHaveBeenCalledTimes(1);
    const [, settings, databaseId] = mockInitializeFirestore.mock.calls[0];
    expect(databaseId).toBe('(default)');
    expect(settings).toMatchObject({
      experimentalAutoDetectLongPolling: true,
    });
    expect(settings).not.toHaveProperty('experimentalForceLongPolling');
    expect(settings).not.toHaveProperty('experimentalLongPollingOptions');
  });

  it('fast-fails to offline when REST reachability fails without triggering a 10s Watch stream hang', async () => {
    vi.stubGlobal('navigator', { onLine: true });
    vi.stubGlobal(
      'fetch',
      vi.fn().mockRejectedValue(new Error('network timeout'))
    );

    const { testFirebaseConnection } = await import('../firebase');
    const result = await testFirebaseConnection();

    expect(result.connected).toBe(false);
    expect(result.status).toBe('offline');
    expect(mockGetDocFromServer).not.toHaveBeenCalled();
  });

  it('runs getDocFromServer when REST endpoint is reachable and treats permission-denied as rules-protected connectivity', async () => {
    vi.stubGlobal('navigator', { onLine: true });
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response('{}', { status: 403 }))
    );
    mockGetDocFromServer.mockRejectedValueOnce(
      Object.assign(new Error('Missing or insufficient permissions.'), {
        code: 'permission-denied',
      })
    );

    const { testFirebaseConnection } = await import('../firebase');
    const result = await testFirebaseConnection();

    expect(mockGetDocFromServer).toHaveBeenCalledTimes(1);
    expect(result.connected).toBe(true);
    expect(result.status).toBe('reachable-rules-protected');
  });
});
