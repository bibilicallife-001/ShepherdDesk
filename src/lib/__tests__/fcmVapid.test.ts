import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockGetToken = vi.fn();
const mockGetMessaging = vi.fn();
const mockIsSupported = vi.fn();
const mockOnMessage = vi.fn();
const mockGetFirebaseAppInstance = vi.fn();

vi.mock('firebase/messaging', () => ({
  getMessaging: (...args: unknown[]) => mockGetMessaging(...args),
  getToken: (...args: unknown[]) => mockGetToken(...args),
  isSupported: (...args: unknown[]) => mockIsSupported(...args),
  onMessage: (...args: unknown[]) => mockOnMessage(...args),
}));

vi.mock('../firebase', async () => {
  const actual = await vi.importActual<typeof import('../firebase')>('../firebase');
  return {
    ...actual,
    getFirebaseAppInstance: () => mockGetFirebaseAppInstance(),
  };
});

import {
  FirebaseConfigVerification,
  getFirebaseEnvironmentConfig,
  verifyWebPushVapidKey,
} from '../firebase';
import {
  checkFcmBrowserSupport,
  registerFcmWithUserAction,
  resolvePushServiceWorkerRegistration,
} from '../fcm';

const VALID_FIREBASE_VERIFICATION: FirebaseConfigVerification = {
  isComplete: true,
  isConsistent: true,
  missingEnvKeys: [],
  consistencyIssues: [],
  projectId: 'shepherddesk-ae14a',
  firestoreDatabaseId: '(default)',
};

// Syntactically shaped dummy base64url public VAPID test fixture (not a real key)
const TEST_PUBLIC_VAPID_FIXTURE =
  'BTestPublicWebPushVapidKeyFixtureValue_0123456789abcdefghijklmnopqrstuvwxyzABCDEF';

describe('Firebase Cloud Messaging & Public VAPID Configuration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetFirebaseAppInstance.mockReturnValue({ name: '[DEFAULT]' });
    mockGetMessaging.mockReturnValue({ app: { name: '[DEFAULT]' } });
    mockIsSupported.mockResolvedValue(true);
    mockOnMessage.mockReturnValue(() => {});
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('reads VITE_FIREBASE_VAPID_KEY from environment and rejects placeholders or private keys', () => {
    vi.stubEnv('VITE_FIREBASE_VAPID_KEY', TEST_PUBLIC_VAPID_FIXTURE);
    const config = getFirebaseEnvironmentConfig();
    expect(config.vapidKey).toBe(TEST_PUBLIC_VAPID_FIXTURE);

    vi.stubEnv('VITE_FIREBASE_VAPID_KEY', '');
    expect(getFirebaseEnvironmentConfig().vapidKey).toBeUndefined();

    const missingResult = verifyWebPushVapidKey('', VALID_FIREBASE_VERIFICATION);
    expect(missingResult.isConfigured).toBe(false);
    expect(missingResult.status).toBe('missing');
    expect(missingResult.error).toContain('VITE_FIREBASE_VAPID_KEY');

    const placeholderResult = verifyWebPushVapidKey(
      'YOUR_PUBLIC_VAPID_KEY',
      VALID_FIREBASE_VERIFICATION
    );
    expect(placeholderResult.isConfigured).toBe(false);
    expect(placeholderResult.status).toBe('placeholder');

    const privateKeyAttempt = verifyWebPushVapidKey(
      '-----BEGIN PRIVATE KEY-----MIIEvQIBADANBg',
      VALID_FIREBASE_VERIFICATION
    );
    expect(privateKeyAttempt.isConfigured).toBe(false);
    expect(privateKeyAttempt.status).toBe('invalid');
    expect(privateKeyAttempt.error).toContain('public Web Push VAPID key');

    const validResult = verifyWebPushVapidKey(
      TEST_PUBLIC_VAPID_FIXTURE,
      VALID_FIREBASE_VERIFICATION
    );
    expect(validResult.isConfigured).toBe(true);
    expect(validResult.status).toBe('configured');
    expect(validResult.vapidKey).toBe(TEST_PUBLIC_VAPID_FIXTURE);
  });

  it('fails cleanly with a clear configuration error before prompting permission or calling getToken() when VITE_FIREBASE_VAPID_KEY is missing', async () => {
    const requestPermission = vi.fn().mockResolvedValue('granted');
    const getRegistration = vi.fn();

    vi.stubGlobal('window', {
      Notification: { permission: 'default', requestPermission },
      PushManager: function PushManager() {},
    });
    vi.stubGlobal('Notification', { permission: 'default', requestPermission });
    vi.stubGlobal('navigator', {
      serviceWorker: {
        getRegistration,
        ready: Promise.resolve({ active: {} }),
      },
    });

    const missingValidation = verifyWebPushVapidKey('', VALID_FIREBASE_VERIFICATION);
    const result = await registerFcmWithUserAction({
      vapidValidation: missingValidation,
    });

    expect(result.ok).toBe(false);
    expect(result.status).toBe('unconfigured');
    expect(result.error).toContain('VITE_FIREBASE_VAPID_KEY');
    expect(result.error).toContain('missing');
    expect(requestPermission).not.toHaveBeenCalled();
    expect(getRegistration).not.toHaveBeenCalled();
    expect(mockGetToken).not.toHaveBeenCalled();
  });

  it('verifies browser support and firebase/messaging isSupported()', async () => {
    vi.stubGlobal('window', { Notification: { permission: 'default' } });
    vi.stubGlobal('navigator', {});

    const noSwOrPush = await checkFcmBrowserSupport();
    expect(noSwOrPush.supported).toBe(false);

    vi.stubGlobal('window', {
      Notification: { permission: 'default' },
      PushManager: function PushManager() {},
    });
    vi.stubGlobal('navigator', { serviceWorker: {} });
    mockIsSupported.mockResolvedValueOnce(false);

    const fcmUnsupported = await checkFcmBrowserSupport();
    expect(fcmUnsupported.supported).toBe(false);

    mockIsSupported.mockResolvedValueOnce(true);
    const fcmSupported = await checkFcmBrowserSupport();
    expect(fcmSupported.supported).toBe(true);
  });

  it('verifies active service-worker registration before token generation', async () => {
    vi.stubGlobal('navigator', {
      serviceWorker: {
        getRegistration: vi.fn().mockResolvedValue(undefined),
        ready: new Promise(() => {}),
      },
    });

    const missingSw = await resolvePushServiceWorkerRegistration(50);
    expect(missingSw.ok).toBe(false);
    expect(missingSw.error).toContain('No service worker registration');

    const activeReg = { active: { state: 'activated' } } as unknown as ServiceWorkerRegistration;
    vi.stubGlobal('navigator', {
      serviceWorker: {
        getRegistration: vi.fn().mockResolvedValue(activeReg),
        ready: Promise.resolve(activeReg),
      },
    });

    const okSw = await resolvePushServiceWorkerRegistration(50);
    expect(okSw.ok).toBe(true);
    expect(okSw.registration).toBe(activeReg);
  });

  it('requests notification permission only on user action and passes the public VAPID key and SW registration to Firebase getToken()', async () => {
    const requestPermission = vi.fn().mockResolvedValue('granted');
    const activeReg = {
      active: { state: 'activated' },
      scope: '/',
    } as unknown as ServiceWorkerRegistration;

    vi.stubGlobal('window', {
      Notification: { permission: 'default', requestPermission },
      PushManager: function PushManager() {},
    });
    vi.stubGlobal('Notification', { permission: 'default', requestPermission });
    vi.stubGlobal('navigator', {
      serviceWorker: {
        getRegistration: vi.fn().mockResolvedValue(activeReg),
        ready: Promise.resolve(activeReg),
      },
    });

    mockGetToken.mockResolvedValue('fcm-device-token-test');

    const validValidation = verifyWebPushVapidKey(
      TEST_PUBLIC_VAPID_FIXTURE,
      VALID_FIREBASE_VERIFICATION
    );

    const result = await registerFcmWithUserAction({
      vapidValidation: validValidation,
    });

    expect(requestPermission).toHaveBeenCalledTimes(1);
    expect(mockGetToken).toHaveBeenCalledTimes(1);
    expect(mockGetToken).toHaveBeenCalledWith(expect.anything(), {
      vapidKey: TEST_PUBLIC_VAPID_FIXTURE,
      serviceWorkerRegistration: activeReg,
    });
    expect(result).toEqual({
      ok: true,
      status: 'registered',
      permission: 'granted',
      token: 'fcm-device-token-test',
    });
  });

  it('handles blocked permission without calling getToken()', async () => {
    const requestPermission = vi.fn().mockResolvedValue('denied');
    vi.stubGlobal('window', {
      Notification: { permission: 'default', requestPermission },
      PushManager: function PushManager() {},
    });
    vi.stubGlobal('Notification', { permission: 'default', requestPermission });
    vi.stubGlobal('navigator', {
      serviceWorker: {
        getRegistration: vi.fn(),
        ready: Promise.resolve({ active: {} }),
      },
    });

    const validValidation = verifyWebPushVapidKey(
      TEST_PUBLIC_VAPID_FIXTURE,
      VALID_FIREBASE_VERIFICATION
    );

    const result = await registerFcmWithUserAction({
      vapidValidation: validValidation,
    });

    expect(result.ok).toBe(false);
    expect(result.status).toBe('permission-denied');
    expect(result.permission).toBe('denied');
    expect(mockGetToken).not.toHaveBeenCalled();
  });
});
