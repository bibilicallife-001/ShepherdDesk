import React from 'react';

interface ShepherdDeskLogoProps {
  variant?: 'full' | 'compact' | 'icon';
  showTagline?: boolean;
  className?: string;
}

export const ShepherdDeskMark: React.FC<{ size?: number; className?: string }> = ({
  size = 36,
  className = '',
}) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 64 64"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
    className={`shrink-0 ${className}`}
  >
    <rect width="64" height="64" rx="15" fill="#245BDB" />
    <rect
      x="3.5"
      y="3.5"
      width="57"
      height="57"
      rx="12"
      stroke="#EAF2FF"
      strokeOpacity="0.35"
      strokeWidth="1.25"
    />
    <path
      d="M19 43V29C19 21.8203 24.8203 16 32 16C39.1797 16 45 21.8203 45 29V43"
      stroke="#FFFFFF"
      strokeWidth="3.5"
      strokeLinecap="round"
    />
    <path
      d="M30.5 43V26.5C30.5 23.4624 32.9624 21 36 21C39.0376 21 41.5 23.4624 41.5 26.5"
      stroke="#EAF2FF"
      strokeWidth="3.5"
      strokeLinecap="round"
    />
    <path d="M15.5 47H48.5" stroke="#FFFFFF" strokeWidth="3.5" strokeLinecap="round" />
  </svg>
);

export const ShepherdDeskLogo: React.FC<ShepherdDeskLogoProps> = ({
  variant = 'full',
  showTagline = false,
  className = '',
}) => {
  if (variant === 'icon') {
    return <ShepherdDeskMark size={36} className={className} />;
  }

  return (
    <div className={`flex items-center gap-3 min-w-0 ${className}`}>
      <ShepherdDeskMark size={variant === 'compact' ? 32 : 36} />
      <div className="min-w-0">
        <span className="block font-heading text-[17px] font-bold tracking-tight leading-none whitespace-nowrap text-[#26364A] dark:text-[#F1F5F9]">
          Shepherd<span className="text-[#245BDB] dark:text-[#60A5FA]">Desk</span>
        </span>
        {showTagline && (
          <span className="mt-1 block text-[11px] font-medium tracking-tight truncate text-[#64748B] dark:text-[#94A3B8]">
            Leadership. Coordination. Ministry.
          </span>
        )}
      </div>
    </div>
  );
};
