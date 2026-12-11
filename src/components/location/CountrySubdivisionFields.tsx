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
    'w-full min-h-[42px] rounded-lg border border-[#DCE6F5] dark:border-[#27354D] bg-white dark:bg-[#0F172A] px-3 py-2 text-sm text-[#26364A] dark:text-[#F1F5F9] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#245BDB]';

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
            <label className="block text-xs font-semibold text-[#26364A] dark:text-[#E2E8F0] mb-1.5">
              {subdivisionLabel}
              {required && <span className="text-[#DC4545] ml-0.5">*</span>}
            </label>
            <input
              disabled
              value=""
              placeholder="Select a country first..."
              className={`${inputCls} bg-[#F5F8FC] dark:bg-[#0F172A]/60 text-[#94A3B8] cursor-not-allowed`}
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
            <label className="block text-xs font-semibold text-[#26364A] dark:text-[#E2E8F0] mb-1.5">
              {subdivisionLabel} (Manual Entry)
              {required && <span className="text-[#DC4545] ml-0.5">*</span>}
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
              className={`${inputCls} ${errors?.subdivisionName ? 'border-[#DC4545]' : ''}`}
            />
            {errors?.subdivisionName && (
              <p className="mt-1 text-xs text-[#DC4545]">{errors.subdivisionName}</p>
            )}
          </div>
        )}
      </div>

      <div className={includeAddressLine ? 'grid grid-cols-1 sm:grid-cols-2 gap-3.5' : ''}>
        <div>
          <label className="block text-xs font-semibold text-[#26364A] dark:text-[#E2E8F0] mb-1.5">
            {cityLabel}
            {required && <span className="text-[#DC4545] ml-0.5">*</span>}
          </label>
          <input
            type="text"
            disabled={disabled}
            value={value.city}
            onChange={(e) => onChange({ ...value, city: e.target.value })}
            placeholder="Enter city or town"
            className={`${inputCls} ${disabled ? 'opacity-65 cursor-not-allowed' : ''} ${errors?.city ? 'border-[#DC4545]' : ''}`}
          />
          {errors?.city && <p className="mt-1 text-xs text-[#DC4545]">{errors.city}</p>}
        </div>

        {includeAddressLine && (
          <div>
            <label className="block text-xs font-semibold text-[#26364A] dark:text-[#E2E8F0] mb-1.5">
              {addressLabel}
              {required && <span className="text-[#DC4545] ml-0.5">*</span>}
            </label>
            <input
              type="text"
              disabled={disabled}
              value={value.addressLine || ''}
              onChange={(e) => onChange({ ...value, addressLine: e.target.value })}
              placeholder={addressPlaceholder}
              className={`${inputCls} ${disabled ? 'opacity-65 cursor-not-allowed' : ''} ${errors?.addressLine ? 'border-[#DC4545]' : ''}`}
            />
            {errors?.addressLine && (
              <p className="mt-1 text-xs text-[#DC4545]">{errors.addressLine}</p>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
