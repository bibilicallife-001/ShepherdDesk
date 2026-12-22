import React, { useEffect, useRef, useState } from 'react';
import { Bell, CheckCheck } from 'lucide-react';
import { useShepherdDesk } from '../../state/ShepherdDeskContext';

export const NotificationDropdown: React.FC = () => {
  const {
    activeChurch,
    notifications,
    markNotificationRead,
    markAllNotificationsRead,
    navigate,
  } = useShepherdDesk();

  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setOpen(false);
  }, [activeChurch.id]);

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
        className="relative min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#181C23] text-[#111318] dark:text-[#FFFFFF] hover:bg-[#EAF3F6] dark:hover:bg-white/10 transition-colors"
      >
        <Bell className="w-[18px] h-[18px]" />
        {unreadCount > 0 && (
          <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-[#D4AF37] text-[#111318] text-[10px] font-bold tabular-nums flex items-center justify-center shadow-xs">
            {unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 mt-2 w-[320px] sm:w-[360px] rounded-xl bg-white dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] shadow-lg z-50 overflow-hidden">
          <div className="flex items-center justify-between px-4 py-3 border-b border-[#E2E5E8] dark:border-[#2A303C]">
            <div>
              <h3 className="font-heading text-sm font-bold text-[#111318] dark:text-[#FFFFFF]">
                Notifications
              </h3>
              <p className="text-[11px] text-[#68727D] dark:text-[#9BA3AE] tabular-nums">
                {unreadCount} unread in workspace
              </p>
            </div>
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={markAllNotificationsRead}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#075B78] dark:text-[#4BA7C5] hover:underline"
              >
                <CheckCheck className="w-3.5 h-3.5" />
                Mark all read
              </button>
            )}
          </div>

          <div className="max-h-[340px] overflow-y-auto divide-y divide-[#E2E5E8]/70 dark:divide-[#2A303C]">
            {notifications.length === 0 ? (
              <div className="px-4 py-8 text-center">
                <p className="text-xs font-semibold text-[#111318] dark:text-[#FFFFFF]">
                  You&apos;re all caught up.
                </p>
                <p className="mt-1 text-[11px] text-[#68727D] dark:text-[#9BA3AE]">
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
                  className={`w-full text-left px-4 py-3 transition-colors hover:bg-[#F5F6F7] dark:hover:bg-white/5 ${
                    !n.isRead ? 'bg-[#EAF3F6]/70 dark:bg-[#075B78]/15' : ''
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-[11px] text-[#68727D] dark:text-[#9BA3AE]">
                    <span className="font-semibold text-[#075B78] dark:text-[#4BA7C5]">
                      {n.category}
                    </span>
                    <span className="tabular-nums">{n.timestamp}</span>
                  </div>
                  <p className="mt-1 text-xs font-semibold text-[#111318] dark:text-[#FFFFFF]">
                    {n.title}
                  </p>
                  <p className="mt-0.5 text-xs text-[#68727D] dark:text-[#9BA3AE] line-clamp-2">
                    {n.message}
                  </p>
                </button>
              ))
            )}
          </div>

          <div className="px-4 py-2.5 border-t border-[#E2E5E8] dark:border-[#2A303C] bg-[#F5F6F7] dark:bg-[#111318]/60">
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                navigate('notifications');
              }}
              className="w-full py-1.5 text-center text-xs font-semibold text-[#075B78] dark:text-[#4BA7C5] hover:underline"
            >
              Open Notification Centre
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
