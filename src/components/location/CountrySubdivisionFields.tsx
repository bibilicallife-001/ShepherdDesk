import React, { useMemo } from 'react';
import {
  CountryOption,
  getAllCountriesAlphabetical,
  getCountryByIsoCode,
  getSubdivisionLabel,
  getSubdivisionsForCountry,
} from '../../utils/locations';
import { SearchableSelect, SearchableSelectOption } from './SearchableSelect';

export interface LocationFieldsValue {
  countryCode: string;
  countryName: string;
  subdivisionLabel: string;
  subdivisionCode: string;
  subdivisionName: string;
  city: string;
  addressLine?: string;
}

interface CountrySubdivisionFieldsProps {
  value: LocationFieldsValue;
  onChange: (next: LocationFieldsValue, selectedCountry?: CountryOption) => void;
  includeAddressLine?: boolean;
  addressLabel?: string;
  addressPlaceholder?: string;
  cityLabel?: string;
  required?: boolean;
  disabled?: boolean;
  errors?: {
    countryCode?: string;
    subdivisionName?: string;
    city?: string;
    addressLine?: string;
  };
}

export const CountrySubdivisionFields: React.FC<CountrySubdivisionFieldsProps> = ({
  value,
  onChange,
  includeAddressLine = true,
  addressLabel = 'Physical Address / Street Location',
  addressPlaceholder = 'Street address, building, or landmark',
  cityLabel = 'City / Town',
  required = true,
  disabled = false,
  errors,
}) => {
  const countries = useMemo(() => getAllCountriesAlphabetical(), []);

  const countryOptions: SearchableSelectOption[] = useMemo(
    () =>
      countries.map((c) => ({
        value: c.isoCode,
        label: c.name,
        secondaryLabel: c.dialCode,
        searchText: `${c.isoCode} ${c.dialCode}`,
      })),
    [countries]
  );

  const selectedCountry = useMemo(
    () => (value.countryCode ? getCountryByIsoCode(value.countryCode) : undefined),
    [value.countryCode]
  );

  const subdivisions = useMemo(
    () => (value.countryCode ? getSubdivisionsForCountry(value.countryCode) : []),
    [value.countryCode]
  );

  const subdivisionOptions: SearchableSelectOption[] = useMemo(
    () =>
      subdivisions.map((s) => ({
        value: s.name,
        label: s.name,
        secondaryLabel: s.isoCode,
        searchText: `${s.isoCode} ${s.name}`,
      })),
    [subdivisions]
  );

  const subdivisionLabel = value.countryCode
    ? getSubdivisionLabel(value.countryCode)
    : 'Administrative Region';

  const inputCls =
    'w-full min-h-[42px] rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#111318] px-3 py-2 text-sm text-[#111318] dark:text-[#FFFFFF] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#075B78]';

  return (
    <div className="space-y-3.5">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
        <SearchableSelect
          label="Country"
          required={required}
          disabled={disabled}
          value={value.countryCode}
          options={countryOptions}
          placeholder="Select country..."
          searchPlaceholder="Search 250 countries..."
          emptyMessage="No matching country found."
          error={errors?.countryCode}
          onChange={(isoCode) => {
            const country = getCountryByIsoCode(isoCode);
            const nextLabel = getSubdivisionLabel(isoCode);
            // Strictly clear previous subdivision when country changes
            onChange(
              {
                ...value,
                countryCode: isoCode,
                countryName: country?.name || '',
                subdivisionLabel: nextLabel,
                subdivisionCode: '',
                subdivisionName: '',
              },
              country
            );
          }}
        />

        {!value.countryCode ? (
          <div>
            <label className="block text-xs font-semibold text-[#111318] dark:text-[#E2E5E8] mb-1.5">
              {subdivisionLabel}
              {required && <span className="text-[#C74343] ml-0.5">*</span>}
            </label>
            <input
              disabled
              value=""
              placeholder="Select a country first..."
              className={`${inputCls} bg-[#F5F6F7] dark:bg-[#111318]/60 text-[#68727D] cursor-not-allowed`}
            />
          </div>
        ) : subdivisions.length > 0 ? (
          <SearchableSelect
            label={subdivisionLabel}
            required={required}
            disabled={disabled}
            value={value.subdivisionName}
            options={subdivisionOptions}
            placeholder={`Select ${subdivisionLabel.toLowerCase()}...`}
            searchPlaceholder={`Search ${subdivisionLabel.toLowerCase()}...`}
            emptyMessage={`No matching ${subdivisionLabel.toLowerCase()} found.`}
            error={errors?.subdivisionName}
            onChange={(subName) => {
              const matched = subdivisions.find((s) => s.name === subName);
              onChange({
                ...value,
                subdivisionLabel,
                subdivisionCode: matched?.isoCode || '',
                subdivisionName: subName,
              });
            }}
          />
        ) : (
          <div>
            <label className="block text-xs font-semibold text-[#111318] dark:text-[#E2E5E8] mb-1.5">
              {subdivisionLabel} (Manual Entry)
              {required && <span className="text-[#C74343] ml-0.5">*</span>}
            </label>
            <input
              type="text"
              disabled={disabled}
              value={value.subdivisionName}
              onChange={(e) =>
                onChange({
                  ...value,
                  subdivisionLabel,
                  subdivisionCode: '',
                  subdivisionName: e.target.value,
                })
              }
              placeholder={`Enter ${subdivisionLabel.toLowerCase()} for ${selectedCountry?.name || 'country'}`}
              className={`${inputCls} ${errors?.subdivisionName ? 'border-[#C74343]' : ''}`}
            />
            {errors?.subdivisionName && (
              <p className="mt-1 text-xs text-[#C74343]">{errors.subdivisionName}</p>
            )}
          </div>
        )}
      </div>

      <div className={includeAddressLine ? 'grid grid-cols-1 sm:grid-cols-2 gap-3.5' : ''}>
        <div>
          <label className="block text-xs font-semibold text-[#111318] dark:text-[#E2E5E8] mb-1.5">
            {cityLabel}
            {required && <span className="text-[#C74343] ml-0.5">*</span>}
          </label>
          <input
            type="text"
            disabled={disabled}
            value={value.city}
            onChange={(e) => onChange({ ...value, city: e.target.value })}
            placeholder="Enter city or town"
            className={`${inputCls} ${disabled ? 'opacity-65 cursor-not-allowed' : ''} ${errors?.city ? 'border-[#C74343]' : ''}`}
          />
          {errors?.city && <p className="mt-1 text-xs text-[#C74343]">{errors.city}</p>}
        </div>

        {includeAddressLine && (
          <div>
            <label className="block text-xs font-semibold text-[#111318] dark:text-[#E2E5E8] mb-1.5">
              {addressLabel}
              {required && <span className="text-[#C74343] ml-0.5">*</span>}
            </label>
            <input
              type="text"
              disabled={disabled}
              value={value.addressLine || ''}
              onChange={(e) => onChange({ ...value, addressLine: e.target.value })}
              placeholder={addressPlaceholder}
              className={`${inputCls} ${disabled ? 'opacity-65 cursor-not-allowed' : ''} ${errors?.addressLine ? 'border-[#C74343]' : ''}`}
            />
            {errors?.addressLine && (
              <p className="mt-1 text-xs text-[#C74343]">{errors.addressLine}</p>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
