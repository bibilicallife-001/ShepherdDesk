import React from 'react';

interface PageHeaderProps {
  title: string;
  description: string;
  contextLabel?: string;
  actions?: React.ReactNode;
}

export const PageHeader: React.FC<PageHeaderProps> = ({
  title,
  description,
  contextLabel,
  actions,
}) => (
  <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-5 border-b border-[#E2E5E8] dark:border-[#2A303C]">
    <div className="min-w-0">
      {contextLabel && (
        <p className="text-xs font-semibold text-[#075B78] dark:text-[#4BA7C5] mb-1">
          {contextLabel}
        </p>
      )}
      <h1 className="font-heading text-2xl sm:text-[28px] font-bold tracking-tight text-[#111318] dark:text-[#FFFFFF]">
        {title}
      </h1>
      <p className="mt-1 text-sm text-[#68727D] dark:text-[#9BA3AE] max-w-2xl">
        {description}
      </p>
    </div>
    {actions && (
      <div className="flex flex-wrap items-center gap-2.5 shrink-0">{actions}</div>
    )}
  </div>
);
