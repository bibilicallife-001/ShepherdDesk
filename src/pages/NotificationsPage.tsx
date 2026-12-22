import React, { useEffect, useMemo, useState } from 'react';
import { ArrowUpRight, Bell, BellRing, CheckCheck } from 'lucide-react';
import { EmptyState } from '../components/ui/EmptyState';
import { PageHeader } from '../components/ui/PageHeader';
import { usePushNotifications } from '../hooks/usePushNotifications';
import { useShepherdDesk } from '../state/ShepherdDeskContext';
import { NotificationCategory } from '../types/domain';

const CATEGORIES: NotificationCategory[] = [
  'Appointments',
  'Task Assignments',
  'Acknowledgements',
  'Deadlines',
  'Schedule Changes',
  'Events',
  'Announcements',
  'Completed Duties',
];

export const NotificationsPage: React.FC = () => {
  const {
    activeChurch,
    actorUid,
    notifications,
    markNotificationRead,
    markAllNotificationsRead,
    pushToast,
    navigate,
  } = useShepherdDesk();

  const {
    isSupported: pushSupported,
    isFcmConfigured,
    configurationError,
    pushError,
    permission: pushPermission,
    isActive: pushActive,
    isUpdating: pushUpdating,
    enablePush,
  } = usePushNotifications(actorUid);

  const [readFilter, setReadFilter] = useState<'ALL' | 'UNREAD'>('ALL');
  const [catFilter, setCatFilter] = useState<string>('ALL');

  useEffect(() => {
    setReadFilter('ALL');
    setCatFilter('ALL');
  }, [activeChurch.id]);

  const unreadCount = notifications.filter((n) => !n.isRead).length;

  const filtered = useMemo(() => {
    return notifications.filter((n) => {
      const mRead = readFilter === 'ALL' || !n.isRead;
      const mCat = catFilter === 'ALL' || n.category === catFilter;
      return mRead && mCat;
    });
  }, [notifications, readFilter, catFilter]);

  return (
    <div className="space-y-6">
      <PageHeader
        contextLabel={`${activeChurch.name} · Alerts & Activity`}
        title="Notification Centre"
        description="Track leadership appointments, task assignments, acknowledgements, schedule updates, and deadlines."
        actions={
          unreadCount > 0 ? (
            <button
              type="button"
              onClick={markAllNotificationsRead}
              className="inline-flex items-center gap-2 rounded-lg bg-[#075B78] px-4 py-2 min-h-[40px] text-xs font-semibold text-white hover:bg-[#043B50] whitespace-nowrap"
            >
              <CheckCheck className="w-4 h-4" />
              Mark All as Read ({unreadCount})
            </button>
          ) : null
        }
      />

      {pushSupported && !pushActive && pushPermission !== 'denied' && (
        <div className="rounded-xl bg-[#EAF3F6] dark:bg-[#075B78]/15 border border-[#E2E5E8] dark:border-[#075B78]/30 px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <BellRing className="w-4 h-4 text-[#075B78] dark:text-[#4BA7C5] shrink-0 mt-0.5" />
            <div>
              <p className="text-xs font-semibold text-[#111318] dark:text-[#FFFFFF]">
                Enable device alerts for ShepherdDesk
              </p>
              <p className="text-xs text-[#68727D] dark:text-[#9BA3AE]">
                Get timely device notifications for new appointments, duties, deadlines, and urgent church notices.
              </p>
              {(!isFcmConfigured && configurationError) || pushError ? (
                <p className="mt-1 text-xs font-medium text-[#C74343] dark:text-[#FCA5A5]">
                  {pushError || configurationError}
                </p>
              ) : null}
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={pushUpdating}
              onClick={async () => {
                const res = await enablePush();
                if (res.ok) {
                  pushToast(
                    'Device alerts enabled',
                    'Manage specific alert categories anytime in Settings.',
                    'success'
                  );
                } else if (res.error) {
                  pushToast('Push notification setup', res.error, 'warning');
                }
              }}
              className="rounded-lg bg-[#075B78] disabled:opacity-50 px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#043B50] whitespace-nowrap"
            >
              {pushUpdating ? 'Enabling...' : 'Enable Device Alerts'}
            </button>
            <button
              type="button"
              onClick={() => navigate('settings')}
              className="rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#181C23] px-3 py-2 text-xs font-semibold hover:bg-[#F5F6F7]"
            >
              Preferences
            </button>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#EAF3F6] dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C]">
          <button
            type="button"
            onClick={() => setReadFilter('ALL')}
            className={`px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors ${
              readFilter === 'ALL'
                ? 'bg-white dark:bg-[#075B78] text-[#075B78] dark:text-white shadow-sm'
                : 'text-[#68727D] dark:text-[#9BA3AE]'
            }`}
          >
            All ({notifications.length})
          </button>
          <button
            type="button"
            onClick={() => setReadFilter('UNREAD')}
            className={`px-3.5 py-1.5 rounded-md text-xs font-semibold tabular-nums transition-colors ${
              readFilter === 'UNREAD'
                ? 'bg-white dark:bg-[#075B78] text-[#075B78] dark:text-white shadow-sm'
                : 'text-[#68727D] dark:text-[#9BA3AE]'
            }`}
          >
            Unread ({unreadCount})
          </button>
        </div>

        <select
          aria-label="Filter notifications by category"
          value={catFilter}
          onChange={(e) => setCatFilter(e.target.value)}
          className="rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#181C23] px-3 py-2 text-xs font-medium text-[#111318] dark:text-[#FFFFFF]"
        >
          <option value="ALL">All Categories</option>
          {CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          icon={Bell}
          title="You're all caught up."
          description="Notifications about leadership appointments, tasks, meetings, and announcements will appear here."
        />
      ) : (
        <div className="rounded-xl bg-white dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] divide-y divide-[#E2E5E8] dark:divide-[#2A303C] overflow-hidden">
          {filtered.map((n) => (
            <div
              key={n.id}
              className={`px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                !n.isRead ? 'bg-[#EAF3F6]/65 dark:bg-[#075B78]/15' : ''
              }`}
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-semibold text-[#075B78] dark:text-[#4BA7C5]">
                    {n.category}
                  </span>
                  <span aria-hidden="true" className="text-[#E2E5E8] dark:text-[#2A303C]">
                    ·
                  </span>
                  <span className="text-[#68727D] dark:text-[#9BA3AE] tabular-nums">
                    {n.timestamp}
                  </span>
                  {!n.isRead && (
                    <>
                      <span aria-hidden="true" className="text-[#E2E5E8] dark:text-[#2A303C]">
                        ·
                      </span>
                      <span className="font-semibold text-[#D99521]">
                        Unread
                      </span>
                    </>
                  )}
                </div>
                <h3 className="mt-1 font-heading text-sm font-bold text-[#111318] dark:text-[#FFFFFF]">
                  {n.title}
                </h3>
                <p className="mt-0.5 text-xs text-[#68727D] dark:text-[#9BA3AE]">
                  {n.message}
                </p>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {!n.isRead && (
                  <button
                    type="button"
                    onClick={() => markNotificationRead(n.id)}
                    className="rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] px-3 py-1.5 text-xs font-medium hover:bg-[#EAF3F6] dark:hover:bg-[#075B78]/20"
                  >
                    Mark Read
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    markNotificationRead(n.id);
                    navigate(n.targetRoute, n.targetRecordId);
                  }}
                  className="inline-flex items-center gap-1 rounded-lg bg-[#EAF3F6] dark:bg-[#075B78]/25 px-3 py-1.5 text-xs font-semibold text-[#075B78] dark:text-[#4BA7C5] hover:bg-[#075B78] hover:text-white transition-colors"
                >
                  Open Record
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
