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
  <div className="flex flex-col items-center justify-center text-center py-12 px-6 rounded-xl border border-[#DCE6F5] dark:border-[#27354D] bg-white dark:bg-[#182235]">
    <div className="w-12 h-12 rounded-xl bg-[#EAF2FF] dark:bg-[#245BDB]/20 flex items-center justify-center text-[#245BDB] dark:text-[#60A5FA] mb-3.5">
      <Icon className="w-6 h-6" />
    </div>
    <h3 className="font-heading text-base font-bold text-[#26364A] dark:text-[#F1F5F9]">
      {title}
    </h3>
    <p className="mt-1.5 text-sm text-[#64748B] dark:text-[#94A3B8] max-w-md">
      {description}
    </p>
    {actionLabel && onAction && (
      <button
        type="button"
        onClick={onAction}
        className="mt-5 px-4 py-2 min-h-[40px] rounded-lg bg-[#245BDB] text-white text-sm font-semibold hover:bg-[#1D4BB8] transition-colors whitespace-nowrap"
      >
        {actionLabel}
      </button>
    )}
  </div>
);
