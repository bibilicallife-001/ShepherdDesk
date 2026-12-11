import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  hasBasicBrowserPushSupport,
  registerFcmWithUserAction,
  subscribeForegroundFcmMessages,
} from '../lib/fcm';
import { verifyWebPushVapidKey } from '../lib/firebase';
import { AppRoute } from '../types/domain';
import {
  getSavedPushOptIn,
  savePushOptIn,
  showServiceWorkerDeviceNotification,
} from '../utils/notificationPreferences';

export type DeviceNotificationPermission = NotificationPermission | 'unsupported';

export function usePushNotifications(actorUid: string) {
  const isBrowserSupported = hasBasicBrowserPushSupport();
  const vapidValidation = useMemo(() => verifyWebPushVapidKey(), []);

  const [permission, setPermission] = useState<DeviceNotificationPermission>(() =>
    typeof window !== 'undefined' && 'Notification' in window
      ? Notification.permission
      : 'unsupported'
  );
  const [isOptedIn, setIsOptedIn] = useState<boolean>(() => getSavedPushOptIn(actorUid));
  const [isUpdating, setIsUpdating] = useState(false);
  const [pushError, setPushError] = useState<string | null>(null);

  useEffect(() => {
    setIsOptedIn(getSavedPushOptIn(actorUid));
    if (typeof window !== 'undefined' && 'Notification' in window) {
      setPermission(Notification.permission);
    }
  }, [actorUid]);

  // Attach foreground Cloud Messaging listener only after user opt-in, permission grant, and valid public VAPID config
  useEffect(() => {
    if (
      !isBrowserSupported ||
      !vapidValidation.isConfigured ||
      permission !== 'granted' ||
      !isOptedIn
    ) {
      return;
    }

    let unsubscribe: (() => void) | null = null;
    let cancelled = false;

    void subscribeForegroundFcmMessages((payload) => {
      if (cancelled || !getSavedPushOptIn(actorUid)) return;
      const title =
        payload.notification?.title ||
        (payload.data?.title as string | undefined) ||
        'ShepherdDesk Update';
      const body =
        payload.notification?.body ||
        (payload.data?.body as string | undefined) ||
        'New operational activity in your church workspace.';
      const route = (payload.data?.route as AppRoute | undefined) || 'notifications';
      const recordId = payload.data?.recordId as string | undefined;
      void showServiceWorkerDeviceNotification({
        title,
        body,
        route,
        recordId,
        tag: payload.messageId || `shepherddesk-fcm-${Date.now()}`,
      });
    }).then((unsub) => {
      if (cancelled) {
        if (unsub) unsub();
      } else {
        unsubscribe = unsub;
      }
    });

    return () => {
      cancelled = true;
      if (unsubscribe) unsubscribe();
    };
  }, [actorUid, isBrowserSupported, isOptedIn, permission, vapidValidation.isConfigured]);

  const enablePush = useCallback(async (): Promise<{
    ok: boolean;
    permission: DeviceNotificationPermission;
    token?: string;
    error?: string;
  }> => {
    setIsUpdating(true);
    setPushError(null);
    try {
      const result = await registerFcmWithUserAction({
        vapidValidation,
      });
      setPermission(result.permission);

      if (!result.ok) {
        if (result.status === 'permission-denied') {
          savePushOptIn(actorUid, false);
          setIsOptedIn(false);
        }
        const errorMessage = result.error || 'Unable to activate Firebase Cloud Messaging.';
        setPushError(errorMessage);
        return {
          ok: false,
          permission: result.permission,
          error: errorMessage,
        };
      }

      savePushOptIn(actorUid, true);
      setIsOptedIn(true);
      setPushError(null);
      return {
        ok: true,
        permission: result.permission,
        token: result.token,
      };
    } finally {
      setIsUpdating(false);
    }
  }, [actorUid, vapidValidation]);

  const disablePush = useCallback(() => {
    savePushOptIn(actorUid, false);
    setIsOptedIn(false);
    setPushError(null);
  }, [actorUid]);

  const sendTestNotification = useCallback(async (): Promise<{
    ok: boolean;
    error?: string;
  }> => {
    if (!isBrowserSupported) {
      return {
        ok: false,
        error: 'Device notifications are not supported in this browser.',
      };
    }
    if (Notification.permission !== 'granted') {
      return {
        ok: false,
        error: 'Enable device notification permission first before sending a test alert.',
      };
    }
    const displayed = await showServiceWorkerDeviceNotification({
      title: 'ShepherdDesk Alerts Active',
      body: 'You will receive alerts for appointments, duties, deadlines, and announcements.',
      route: 'notifications',
      tag: 'shepherddesk-test-alert',
    });
    if (!displayed) {
      return {
        ok: false,
        error: 'Your browser prevented displaying the notification.',
      };
    }
    return { ok: true };
  }, [isBrowserSupported]);

  return {
    isSupported: isBrowserSupported,
    isFcmConfigured: vapidValidation.isConfigured,
    configurationError: vapidValidation.isConfigured ? null : vapidValidation.error ?? null,
    pushError,
    permission,
    isOptedIn,
    isActive: isBrowserSupported && vapidValidation.isConfigured && permission === 'granted' && isOptedIn,
    isUpdating,
    enablePush,
    disablePush,
    sendTestNotification,
  };
}
