import React, { useMemo, useState } from 'react';
import { ArrowUpRight, Bell, CheckCheck } from 'lucide-react';
import { EmptyState } from '../components/ui/EmptyState';
import { PageHeader } from '../components/ui/PageHeader';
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
    notifications,
    markNotificationRead,
    markAllNotificationsRead,
    navigate,
  } = useShepherdDesk();

  const [readFilter, setReadFilter] = useState<'ALL' | 'UNREAD'>('ALL');
  const [catFilter, setCatFilter] = useState<string>('ALL');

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
              className="inline-flex items-center gap-2 rounded-lg bg-[#245BDB] px-4 py-2 min-h-[40px] text-xs font-semibold text-white hover:bg-[#1D4BB8] whitespace-nowrap"
            >
              <CheckCheck className="w-4 h-4" />
              Mark All as Read ({unreadCount})
            </button>
          ) : null
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#EAF2FF] dark:bg-[#182235] border border-[#DCE6F5] dark:border-[#27354D]">
          <button
            type="button"
            onClick={() => setReadFilter('ALL')}
            className={`px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors ${
              readFilter === 'ALL'
                ? 'bg-white dark:bg-[#245BDB] text-[#245BDB] dark:text-white shadow-sm'
                : 'text-[#64748B] dark:text-[#94A3B8]'
            }`}
          >
            All ({notifications.length})
          </button>
          <button
            type="button"
            onClick={() => setReadFilter('UNREAD')}
            className={`px-3.5 py-1.5 rounded-md text-xs font-semibold tabular-nums transition-colors ${
              readFilter === 'UNREAD'
                ? 'bg-white dark:bg-[#245BDB] text-[#245BDB] dark:text-white shadow-sm'
                : 'text-[#64748B] dark:text-[#94A3B8]'
            }`}
          >
            Unread ({unreadCount})
          </button>
        </div>

        <select
          aria-label="Filter notifications by category"
          value={catFilter}
          onChange={(e) => setCatFilter(e.target.value)}
          className="rounded-lg border border-[#DCE6F5] dark:border-[#27354D] bg-white dark:bg-[#182235] px-3 py-2 text-xs font-medium text-[#26364A] dark:text-[#F1F5F9]"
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
        <div className="rounded-xl bg-white dark:bg-[#182235] border border-[#DCE6F5] dark:border-[#27354D] divide-y divide-[#DCE6F5] dark:divide-[#27354D] overflow-hidden">
          {filtered.map((n) => (
            <div
              key={n.id}
              className={`px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                !n.isRead ? 'bg-[#EAF2FF]/65 dark:bg-[#245BDB]/15' : ''
              }`}
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-semibold text-[#245BDB] dark:text-[#60A5FA]">
                    {n.category}
                  </span>
                  <span aria-hidden="true" className="text-[#DCE6F5] dark:text-[#27354D]">
                    ·
                  </span>
                  <span className="text-[#64748B] dark:text-[#94A3B8] tabular-nums">
                    {n.timestamp}
                  </span>
                  {!n.isRead && (
                    <>
                      <span aria-hidden="true" className="text-[#DCE6F5] dark:text-[#27354D]">
                        ·
                      </span>
                      <span className="font-semibold text-[#E9A23B]">
                        Unread
                      </span>
                    </>
                  )}
                </div>
                <h3 className="mt-1 font-heading text-sm font-bold text-[#26364A] dark:text-[#F1F5F9]">
                  {n.title}
                </h3>
                <p className="mt-0.5 text-xs text-[#64748B] dark:text-[#94A3B8]">
                  {n.message}
                </p>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {!n.isRead && (
                  <button
                    type="button"
                    onClick={() => markNotificationRead(n.id)}
                    className="rounded-lg border border-[#DCE6F5] dark:border-[#27354D] px-3 py-1.5 text-xs font-medium hover:bg-[#EAF2FF] dark:hover:bg-[#245BDB]/20"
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
                  className="inline-flex items-center gap-1 rounded-lg bg-[#EAF2FF] dark:bg-[#245BDB]/25 px-3 py-1.5 text-xs font-semibold text-[#245BDB] dark:text-[#93C5FD] hover:bg-[#245BDB] hover:text-white transition-colors"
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
