import { getMessaging, getToken, isSupported, MessagePayload, onMessage } from 'firebase/messaging';
import {
  FcmVapidValidationResult,
  getFirebaseAppInstance,
  verifyWebPushVapidKey,
} from './firebase';

export type FcmRegistrationStatus =
  | 'idle'
  | 'registered'
  | 'unconfigured'
  | 'unsupported'
  | 'permission-denied'
  | 'sw-missing'
  | 'error';

export interface FcmBrowserSupportResult {
  supported: boolean;
  reason?: string;
}

export interface FcmServiceWorkerResult {
  ok: boolean;
  registration?: ServiceWorkerRegistration;
  error?: string;
}

export interface FcmPushRegistrationResult {
  ok: boolean;
  status: FcmRegistrationStatus;
  permission: NotificationPermission | 'unsupported';
  token?: string;
  error?: string;
}

export function hasBasicBrowserPushSupport(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    'Notification' in window &&
    'serviceWorker' in navigator &&
    'PushManager' in window
  );
}

export async function checkFcmBrowserSupport(): Promise<FcmBrowserSupportResult> {
  if (!hasBasicBrowserPushSupport()) {
    return {
      supported: false,
      reason: 'Push notifications require a browser with Notification, Service Worker, and PushManager support.',
    };
  }

  try {
    const firebaseSupported = await isSupported();
    if (!firebaseSupported) {
      return {
        supported: false,
        reason: 'Firebase Cloud Messaging is not supported in this browser environment.',
      };
    }
    return { supported: true };
  } catch {
    return {
      supported: false,
      reason: 'Unable to confirm browser support for Firebase Cloud Messaging.',
    };
  }
}

export async function resolvePushServiceWorkerRegistration(
  timeoutMs: number = 6000
): Promise<FcmServiceWorkerResult> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return {
      ok: false,
      error: 'Service workers are not available in this browser.',
    };
  }

  try {
    const existing = await navigator.serviceWorker.getRegistration();
    if (!existing) {
      return {
        ok: false,
        error:
          'No service worker registration is active for push messaging. Reload the application and try again.',
      };
    }

    if (existing.active) {
      return { ok: true, registration: existing };
    }

    const readyReg = await Promise.race<ServiceWorkerRegistration | null>([
      navigator.serviceWorker.ready,
      new Promise<null>((resolve) => setTimeout(() => resolve(null), timeoutMs)),
    ]);

    if (readyReg && readyReg.active) {
      return { ok: true, registration: readyReg };
    }

    if (existing.installing || existing.waiting) {
      return { ok: true, registration: existing };
    }

    return {
      ok: false,
      error: 'The service worker did not finish activating for push notifications.',
    };
  } catch {
    return {
      ok: false,
      error: 'Unable to verify service worker registration for push notifications.',
    };
  }
}

/**
 * Registers the browser with Firebase Cloud Messaging using ONLY the public
 * VITE_FIREBASE_VAPID_KEY environment variable. Must only be invoked in response
 * to an explicit user action so Notification.requestPermission() is user-initiated.
 */
export async function registerFcmWithUserAction(options?: {
  vapidValidation?: FcmVapidValidationResult;
  swTimeoutMs?: number;
}): Promise<FcmPushRegistrationResult> {
  // 1. Validate VITE_FIREBASE_VAPID_KEY before attempting browser push registration
  const vapidValidation = options?.vapidValidation ?? verifyWebPushVapidKey();
  if (!vapidValidation.isConfigured || !vapidValidation.vapidKey) {
    const currentPermission: NotificationPermission | 'unsupported' =
      typeof window !== 'undefined' && 'Notification' in window
        ? Notification.permission
        : 'unsupported';
    return {
      ok: false,
      status: 'unconfigured',
      permission: currentPermission,
      error:
        vapidValidation.error ||
        'Firebase Cloud Messaging configuration error: VITE_FIREBASE_VAPID_KEY is missing.',
    };
  }

  // 2. Check browser & Firebase Messaging support
  const browserSupport = await checkFcmBrowserSupport();
  if (!browserSupport.supported) {
    return {
      ok: false,
      status: 'unsupported',
      permission:
        typeof window !== 'undefined' && 'Notification' in window
          ? Notification.permission
          : 'unsupported',
      error: browserSupport.reason || 'Push notifications are not supported in this browser.',
    };
  }

  // 3. Request permission strictly in direct response to user action
  const nextPermission =
    Notification.permission === 'granted'
      ? 'granted'
      : await Notification.requestPermission();

  if (nextPermission !== 'granted') {
    return {
      ok: false,
      status: 'permission-denied',
      permission: nextPermission,
      error:
        nextPermission === 'denied'
          ? 'Browser notification permission is blocked. Enable notifications in your browser site settings.'
          : 'Notification permission request was dismissed.',
    };
  }

  // 4. Verify active service-worker registration before calling getToken()
  const swResult = await resolvePushServiceWorkerRegistration(options?.swTimeoutMs);
  if (!swResult.ok || !swResult.registration) {
    return {
      ok: false,
      status: 'sw-missing',
      permission: nextPermission,
      error: swResult.error || 'Service worker registration is required for push notifications.',
    };
  }

  // 5. Initialize Firebase Messaging and obtain token using the public VAPID key
  const app = getFirebaseAppInstance();
  if (!app) {
    return {
      ok: false,
      status: 'unconfigured',
      permission: nextPermission,
      error: 'Firebase application is not initialized for Cloud Messaging.',
    };
  }

  try {
    const messaging = getMessaging(app);
    const token = await getToken(messaging, {
      vapidKey: vapidValidation.vapidKey,
      serviceWorkerRegistration: swResult.registration,
    });

    if (!token) {
      return {
        ok: false,
        status: 'error',
        permission: nextPermission,
        error: 'Firebase Cloud Messaging could not generate a device push registration token.',
      };
    }

    return {
      ok: true,
      status: 'registered',
      permission: nextPermission,
      token,
    };
  } catch (err) {
    const detail = err instanceof Error && err.message ? ` (${err.message})` : '';
    return {
      ok: false,
      status: 'error',
      permission: nextPermission,
      error: `Unable to complete Firebase Cloud Messaging registration${detail}.`,
    };
  }
}

export async function subscribeForegroundFcmMessages(
  onPayload: (payload: MessagePayload) => void
): Promise<(() => void) | null> {
  const browserSupport = await checkFcmBrowserSupport();
  if (!browserSupport.supported) return null;

  const app = getFirebaseAppInstance();
  if (!app) return null;

  try {
    const messaging = getMessaging(app);
    return onMessage(messaging, onPayload);
  } catch {
    return null;
  }
}
