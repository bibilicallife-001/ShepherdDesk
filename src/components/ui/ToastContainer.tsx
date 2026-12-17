import React from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import { useShepherdDesk } from '../../state/ShepherdDeskContext';

export const ToastContainer: React.FC = () => {
  const { toasts, dismissToast } = useShepherdDesk();

  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="fixed bottom-20 lg:bottom-5 right-4 z-50 flex flex-col gap-2 max-w-sm w-[calc(100vw-2rem)] sm:w-auto pointer-events-none"
    >
      {toasts.map((toast) => {
        const Icon =
          toast.variant === 'warning'
            ? AlertCircle
            : toast.variant === 'info'
            ? Info
            : CheckCircle2;
        const iconColor =
          toast.variant === 'warning'
            ? 'text-[#D99521]'
            : toast.variant === 'info'
            ? 'text-[#075B78] dark:text-[#4BA7C5]'
            : 'text-[#218653]';

        return (
          <div
            key={toast.id}
            className="pointer-events-auto flex items-start gap-3 rounded-xl bg-white dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] px-4 py-3 shadow-md"
          >
            <Icon className={`w-5 h-5 mt-0.5 shrink-0 ${iconColor}`} />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-[#111318] dark:text-[#FFFFFF]">
                {toast.title}
              </p>
              {toast.description && (
                <p className="mt-0.5 text-xs text-[#68727D] dark:text-[#9BA3AE] line-clamp-2">
                  {toast.description}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => dismissToast(toast.id)}
              aria-label="Dismiss notification"
              className="p-1 rounded text-[#68727D] hover:text-[#111318] dark:text-[#9BA3AE] dark:hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        );
      })}
    </div>
  );
};
