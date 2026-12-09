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
            ? 'text-[#E9A23B]'
            : toast.variant === 'info'
            ? 'text-[#245BDB] dark:text-[#60A5FA]'
            : 'text-[#16A36A]';

        return (
          <div
            key={toast.id}
            className="pointer-events-auto flex items-start gap-3 rounded-xl bg-white dark:bg-[#182235] border border-[#DCE6F5] dark:border-[#27354D] px-4 py-3 shadow-md"
          >
            <Icon className={`w-5 h-5 mt-0.5 shrink-0 ${iconColor}`} />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-[#26364A] dark:text-[#F1F5F9]">
                {toast.title}
              </p>
              {toast.description && (
                <p className="mt-0.5 text-xs text-[#64748B] dark:text-[#94A3B8] line-clamp-2">
                  {toast.description}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => dismissToast(toast.id)}
              aria-label="Dismiss notification"
              className="p-1 rounded text-[#64748B] hover:text-[#26364A] dark:text-[#94A3B8] dark:hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        );
      })}
    </div>
  );
};
