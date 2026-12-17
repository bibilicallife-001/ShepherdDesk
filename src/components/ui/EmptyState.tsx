import React from 'react';
import { LucideIcon } from 'lucide-react';

interface EmptyStateProps {
  icon: LucideIcon;
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}

export const EmptyState: React.FC<EmptyStateProps> = ({
  icon: Icon,
  title,
  description,
  actionLabel,
  onAction,
}) => (
  <div className="flex flex-col items-center justify-center text-center py-12 px-6 rounded-xl border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#181C23]">
    <div className="w-12 h-12 rounded-xl bg-[#EAF3F6] dark:bg-[#075B78]/25 border border-[#D4AF37]/30 flex items-center justify-center text-[#075B78] dark:text-[#4BA7C5] mb-3.5">
      <Icon className="w-6 h-6" />
    </div>
    <h3 className="font-heading text-base font-bold text-[#111318] dark:text-[#FFFFFF]">
      {title}
    </h3>
    <p className="mt-1.5 text-sm text-[#68727D] dark:text-[#9BA3AE] max-w-md">
      {description}
    </p>
    {actionLabel && onAction && (
      <button
        type="button"
        onClick={onAction}
        className="mt-5 px-4 py-2 min-h-[40px] rounded-lg bg-[#075B78] text-white text-sm font-semibold hover:bg-[#043B50] transition-colors whitespace-nowrap"
      >
        {actionLabel}
      </button>
    )}
  </div>
);
