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
  <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-5 border-b border-[#DCE6F5] dark:border-[#27354D]">
    <div className="min-w-0">
      {contextLabel && (
        <p className="text-xs font-semibold text-[#245BDB] dark:text-[#60A5FA] mb-1">
          {contextLabel}
        </p>
      )}
      <h1 className="font-heading text-2xl sm:text-[28px] font-bold tracking-tight text-[#26364A] dark:text-[#F1F5F9]">
        {title}
      </h1>
      <p className="mt-1 text-sm text-[#64748B] dark:text-[#94A3B8] max-w-2xl">
        {description}
      </p>
    </div>
    {actions && (
      <div className="flex flex-wrap items-center gap-2.5 shrink-0">{actions}</div>
    )}
  </div>
);
