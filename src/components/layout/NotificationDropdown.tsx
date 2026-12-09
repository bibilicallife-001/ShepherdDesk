import React, { useEffect, useRef, useState } from 'react';
import { Bell, CheckCheck } from 'lucide-react';
import { useShepherdDesk } from '../../state/ShepherdDeskContext';

export const NotificationDropdown: React.FC = () => {
  const {
    notifications,
    markNotificationRead,
    markAllNotificationsRead,
    navigate,
  } = useShepherdDesk();

  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const unreadCount = notifications.filter((n) => !n.isRead).length;

  useEffect(() => {
    if (!open) return;
    const handleClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleClick);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleClick);
      document.removeEventListener('keydown', handleKey);
    };
  }, [open]);

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label={`Notifications (${unreadCount} unread)`}
        aria-expanded={open}
        className="relative min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg border border-[#DCE6F5] dark:border-[#27354D] bg-white dark:bg-[#182235] text-[#26364A] dark:text-[#F1F5F9] hover:bg-[#EAF2FF] dark:hover:bg-white/10 transition-colors"
      >
        <Bell className="w-[18px] h-[18px]" />
        {unreadCount > 0 && (
          <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-[#245BDB] text-white text-[10px] font-bold tabular-nums flex items-center justify-center">
            {unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 mt-2 w-[320px] sm:w-[360px] rounded-xl bg-white dark:bg-[#182235] border border-[#DCE6F5] dark:border-[#27354D] shadow-lg z-50 overflow-hidden">
          <div className="flex items-center justify-between px-4 py-3 border-b border-[#DCE6F5] dark:border-[#27354D]">
            <div>
              <h3 className="font-heading text-sm font-bold text-[#26364A] dark:text-[#F1F5F9]">
                Notifications
              </h3>
              <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8] tabular-nums">
                {unreadCount} unread in workspace
              </p>
            </div>
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={markAllNotificationsRead}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#245BDB] dark:text-[#60A5FA] hover:underline"
              >
                <CheckCheck className="w-3.5 h-3.5" />
                Mark all read
              </button>
            )}
          </div>

          <div className="max-h-[340px] overflow-y-auto divide-y divide-[#DCE6F5]/70 dark:divide-[#27354D]">
            {notifications.length === 0 ? (
              <div className="px-4 py-8 text-center">
                <p className="text-xs font-semibold text-[#26364A] dark:text-[#F1F5F9]">
                  You&apos;re all caught up.
                </p>
                <p className="mt-1 text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                  New appointments, assignments, and updates will appear here.
                </p>
              </div>
            ) : (
              notifications.slice(0, 6).map((n) => (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => {
                    markNotificationRead(n.id);
                    setOpen(false);
                    navigate(n.targetRoute, n.targetRecordId);
                  }}
                  className={`w-full text-left px-4 py-3 transition-colors hover:bg-[#F5F8FC] dark:hover:bg-white/5 ${
                    !n.isRead ? 'bg-[#EAF2FF]/65 dark:bg-[#245BDB]/15' : ''
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                    <span className="font-semibold text-[#245BDB] dark:text-[#60A5FA]">
                      {n.category}
                    </span>
                    <span className="tabular-nums">{n.timestamp}</span>
                  </div>
                  <p className="mt-1 text-xs font-semibold text-[#26364A] dark:text-[#F1F5F9]">
                    {n.title}
                  </p>
                  <p className="mt-0.5 text-xs text-[#64748B] dark:text-[#94A3B8] line-clamp-2">
                    {n.message}
                  </p>
                </button>
              ))
            )}
          </div>

          <div className="px-4 py-2.5 border-t border-[#DCE6F5] dark:border-[#27354D] bg-[#F5F8FC] dark:bg-[#0F172A]/60">
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                navigate('notifications');
              }}
              className="w-full py-1.5 text-center text-xs font-semibold text-[#245BDB] dark:text-[#60A5FA] hover:underline"
            >
              Open Notification Centre
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
