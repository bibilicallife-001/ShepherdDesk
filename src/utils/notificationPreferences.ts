import { AppRoute, ChurchSettings, NotificationCategory } from '../types/domain';

export type NotificationPreferences = ChurchSettings['notificationPreferences'];

export const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferences = {
  appointments: true,
  taskAssignments: true,
  taskAcknowledgements: true,
  deadlines: true,
  announcements: true,
  scheduleChanges: true,
};

const PREFS_KEY_PREFIX = 'shepherddesk-notif-prefs';
const PUSH_OPT_IN_KEY_PREFIX = 'shepherddesk-push-optin';

function prefsStorageKey(uid: string, churchId: string): string {
  return `${PREFS_KEY_PREFIX}:${uid || 'guest'}:${churchId || 'default'}`;
}

function pushOptInStorageKey(uid: string): string {
  return `${PUSH_OPT_IN_KEY_PREFIX}:${uid || 'guest'}`;
}

export function isNotificationCategoryEnabled(
  category: NotificationCategory,
  prefs: NotificationPreferences
): boolean {
  switch (category) {
    case 'Appointments':
      return prefs.appointments;
    case 'Task Assignments':
    case 'Completed Duties':
      return prefs.taskAssignments;
    case 'Acknowledgements':
      return prefs.taskAcknowledgements;
    case 'Deadlines':
      return prefs.deadlines;
    case 'Announcements':
      return prefs.announcements;
    case 'Schedule Changes':
    case 'Events':
      return prefs.scheduleChanges;
    default:
      return true;
  }
}

export function loadUserNotificationPreferences(
  uid: string,
  churchId: string,
  fallback: NotificationPreferences = DEFAULT_NOTIFICATION_PREFERENCES
): NotificationPreferences {
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = localStorage.getItem(prefsStorageKey(uid, churchId));
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<NotificationPreferences>;
    return {
      appointments:
        typeof parsed.appointments === 'boolean' ? parsed.appointments : fallback.appointments,
      taskAssignments:
        typeof parsed.taskAssignments === 'boolean'
          ? parsed.taskAssignments
          : fallback.taskAssignments,
      taskAcknowledgements:
        typeof parsed.taskAcknowledgements === 'boolean'
          ? parsed.taskAcknowledgements
          : fallback.taskAcknowledgements,
      deadlines: typeof parsed.deadlines === 'boolean' ? parsed.deadlines : fallback.deadlines,
      announcements:
        typeof parsed.announcements === 'boolean' ? parsed.announcements : fallback.announcements,
      scheduleChanges:
        typeof parsed.scheduleChanges === 'boolean'
          ? parsed.scheduleChanges
          : fallback.scheduleChanges,
    };
  } catch {
    return fallback;
  }
}

export function saveUserNotificationPreferences(
  uid: string,
  churchId: string,
  prefs: NotificationPreferences
): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(prefsStorageKey(uid, churchId), JSON.stringify(prefs));
  } catch {
    // Ignore storage quota / privacy mode failures
  }
}

export function getSavedPushOptIn(uid: string): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return localStorage.getItem(pushOptInStorageKey(uid)) === 'true';
  } catch {
    return false;
  }
}

export function savePushOptIn(uid: string, enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(pushOptInStorageKey(uid), enabled ? 'true' : 'false');
  } catch {
    // Ignore storage issues
  }
}

export async function showServiceWorkerDeviceNotification(params: {
  title: string;
  body: string;
  tag?: string;
  route?: AppRoute;
  recordId?: string;
}): Promise<boolean> {
  if (typeof window === 'undefined' || !('Notification' in window)) return false;
  if (Notification.permission !== 'granted') return false;

  const { title, body, tag, route, recordId } = params;
  const payload: NotificationOptions = {
    body,
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    tag: tag || `shepherddesk-${Date.now()}`,
    data: {
      route: route || 'notifications',
      recordId: recordId || '',
    },
  };

  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(title, payload);
        return true;
      }
    }
    new Notification(title, payload);
    return true;
  } catch {
    return false;
  }
}
