import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Search, X } from 'lucide-react';

export interface SearchableSelectOption {
  value: string;
  label: string;
  secondaryLabel?: string;
  searchText?: string;
}

interface SearchableSelectProps {
  label: string;
  value: string;
  options: SearchableSelectOption[];
  placeholder?: string;
  searchPlaceholder?: string;
  emptyMessage?: string;
  disabled?: boolean;
  required?: boolean;
  error?: string;
  onChange: (value: string, option?: SearchableSelectOption) => void;
}

export const SearchableSelect: React.FC<SearchableSelectProps> = ({
  label,
  value,
  options,
  placeholder = 'Select an option...',
  searchPlaceholder = 'Search...',
  emptyMessage = 'No matching options found.',
  disabled = false,
  required = false,
  error,
  onChange,
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const controlId = useId();

  const selectedOption = useMemo(
    () => options.find((opt) => opt.value === value),
    [options, value]
  );

  const filteredOptions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((opt) => {
      const hay = `${opt.label} ${opt.secondaryLabel || ''} ${opt.searchText || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [options, query]);

  useEffect(() => {
    if (!open) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [open]);

  useEffect(() => {
    if (open) {
      setActiveIndex(0);
      setTimeout(() => searchInputRef.current?.focus(), 20);
    } else {
      setQuery('');
    }
  }, [open]);

  const handleSelect = (option: SearchableSelectOption) => {
    onChange(option.value, option);
    setOpen(false);
  };

  return (
    <div ref={containerRef} className="relative">
      <label
        htmlFor={controlId}
        className="block text-xs font-semibold text-[#111318] dark:text-[#E2E5E8] mb-1.5"
      >
        {label}
        {required && <span className="text-[#C74343] ml-0.5">*</span>}
      </label>

      <button
        id={controlId}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => !disabled && setOpen((prev) => !prev)}
        className={`w-full min-h-[42px] flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-sm transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#075B78] ${
          disabled
            ? 'bg-[#F5F6F7] dark:bg-[#111318]/60 text-[#68727D] cursor-not-allowed border-[#E2E5E8] dark:border-[#2A303C]'
            : error
              ? 'bg-white dark:bg-[#111318] border-[#C74343] text-[#111318] dark:text-[#FFFFFF]'
              : 'bg-white dark:bg-[#111318] border-[#E2E5E8] dark:border-[#2A303C] hover:border-[#075B78]/60 text-[#111318] dark:text-[#FFFFFF]'
        }`}
      >
        <span className={`truncate ${selectedOption ? '' : 'text-[#68727D] dark:text-[#9BA3AE]'}`}>
          {selectedOption ? selectedOption.label : placeholder}
        </span>
        <ChevronDown
          className={`w-4 h-4 shrink-0 text-[#68727D] transition-transform ${
            open ? 'rotate-180 text-[#075B78] dark:text-[#4BA7C5]' : ''
          }`}
        />
      </button>

      {open && (
        <div
          role="listbox"
          aria-label={label}
          className="absolute z-50 mt-1.5 w-full rounded-xl border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#181C23] shadow-lg overflow-hidden"
        >
          <div className="p-2 border-b border-[#E2E5E8] dark:border-[#2A303C] bg-[#F5F6F7] dark:bg-[#111318]">
            <div className="relative">
              <Search className="w-4 h-4 text-[#68727D] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                ref={searchInputRef}
                type="text"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setActiveIndex(0);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    setActiveIndex((prev) => Math.min(prev + 1, Math.max(filteredOptions.length - 1, 0)));
                  } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    setActiveIndex((prev) => Math.max(prev - 1, 0));
                  } else if (e.key === 'Enter' && filteredOptions[activeIndex]) {
                    e.preventDefault();
                    handleSelect(filteredOptions[activeIndex]);
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    setOpen(false);
                  }
                }}
                placeholder={searchPlaceholder}
                className="w-full rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#181C23] pl-8 pr-8 py-1.5 text-xs text-[#111318] dark:text-[#FFFFFF] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#075B78]"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label="Clear search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-[#68727D] hover:text-[#111318]"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          <ul className="max-h-60 overflow-y-auto py-1">
            {filteredOptions.length === 0 ? (
              <li className="px-3 py-3 text-xs text-[#68727D] dark:text-[#9BA3AE] text-center">
                {emptyMessage}
              </li>
            ) : (
              filteredOptions.map((option, idx) => {
                const isSelected = option.value === value;
                const isHighlighted = idx === activeIndex;
                return (
                  <li key={`${option.value}-${option.label}`}>
                    <button
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => handleSelect(option)}
                      className={`w-full min-h-[38px] px-3 py-2 text-left text-xs flex items-center justify-between gap-2 transition-colors ${
                        isSelected
                          ? 'bg-[#EAF3F6] dark:bg-[#075B78]/25 text-[#075B78] dark:text-[#4BA7C5] font-semibold'
                          : isHighlighted
                            ? 'bg-[#F5F6F7] dark:bg-white/5 text-[#111318] dark:text-[#FFFFFF]'
                            : 'text-[#111318] dark:text-[#E2E5E8]'
                      }`}
                    >
                      <span className="truncate">{option.label}</span>
                      <span className="flex items-center gap-1.5 shrink-0">
                        {option.secondaryLabel && (
                          <span className="text-[11px] font-mono text-[#68727D] dark:text-[#9BA3AE] tabular-nums">
                            {option.secondaryLabel}
                          </span>
                        )}
                        {isSelected && <Check className="w-3.5 h-3.5 text-[#075B78] dark:text-[#4BA7C5]" />}
                      </span>
                    </button>
                  </li>
                );
              })
            )}
          </ul>
        </div>
      )}

      {error && <p className="mt-1 text-xs text-[#C74343]">{error}</p>}
    </div>
  );
};
