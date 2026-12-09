import { Country, State, ICountry, IState } from 'country-state-city';

export interface CountryOption {
  isoCode: string;
  name: string;
  phonecode: string;
  dialCode: string;
  flag: string;
  subdivisionLabel: string;
  hasSubdivisions: boolean;
  timezones: string[];
  defaultTimezone: string;
}

export interface SubdivisionOption {
  isoCode: string;
  name: string;
  countryCode: string;
}

const SUBDIVISION_LABELS_BY_COUNTRY: Record<string, string> = {
  // Counties
  KE: 'County',
  LR: 'County',
  HR: 'County',
  HU: 'County',
  NO: 'County',
  RO: 'County',
  SE: 'County',
  EE: 'County',
  LT: 'County',
  TW: 'County',

  // States / Federal States
  US: 'State',
  NG: 'State',
  BR: 'State',
  MX: 'State',
  MY: 'State',
  DE: 'State',
  AT: 'State',
  MM: 'State / Region',
  VE: 'State',
  FM: 'State',
  PW: 'State',
  AU: 'State / Territory',
  IN: 'State / Union Territory',
  SD: 'State',
  SS: 'State',

  // Provinces / Territories
  CA: 'Province / Territory',
  ZA: 'Province',
  CN: 'Province / Municipality',
  AR: 'Province',
  BE: 'Province / Region',
  CL: 'Region',
  CO: 'Department',
  CR: 'Province',
  CU: 'Province',
  DO: 'Province',
  EC: 'Province',
  ES: 'Province / Autonomous Community',
  FI: 'Region',
  ID: 'Province',
  IE: 'County / Province',
  IR: 'Province',
  IT: 'Province / Region',
  KZ: 'Region',
  LA: 'Province',
  NL: 'Province',
  PA: 'Province',
  PE: 'Region / Department',
  PH: 'Province',
  PK: 'Province / Territory',
  TH: 'Province',
  TR: 'Province',
  VN: 'Province / Municipality',
  ZM: 'Province',
  ZW: 'Province',
  RW: 'Province',
  BI: 'Province',
  CD: 'Province',
  CG: 'Department',
  AO: 'Province',
  MZ: 'Province',
  MG: 'Region',
  DZ: 'Province (Wilaya)',
  AF: 'Province',
  KH: 'Province',
  LK: 'Province',
  BY: 'Region (Oblast)',
  UA: 'Oblast',
  RU: 'Region / Republic',

  // Regions
  GH: 'Region',
  TZ: 'Region',
  ET: 'Region',
  FR: 'Region',
  NZ: 'Region',
  DK: 'Region',
  GR: 'Region',
  MA: 'Region',
  ML: 'Region',
  NE: 'Region',
  SN: 'Region',
  TG: 'Region',
  CI: 'District / Region',
  CM: 'Region',
  NA: 'Region',
  ER: 'Region',
  SO: 'Region',
  SK: 'Region',
  CZ: 'Region',
  GB: 'Nation / County / Council Area',

  // Prefectures
  JP: 'Prefecture',
  CF: 'Prefecture',
  TD: 'Province / Region',
  GN: 'Region / Prefecture',

  // Governorates
  EG: 'Governorate',
  BH: 'Governorate',
  IQ: 'Governorate',
  JO: 'Governorate',
  KW: 'Governorate',
  LB: 'Governorate',
  LY: 'District',
  OM: 'Governorate',
  PS: 'Governorate',
  SA: 'Province / Emirate',
  SY: 'Governorate',
  TN: 'Governorate',
  YE: 'Governorate',

  // Districts
  UG: 'District',
  MW: 'District',
  BW: 'District',
  CY: 'District',
  LU: 'Canton / District',
  MU: 'District',
  NP: 'Province / District',
  PT: 'District',
  SL: 'Province / District',
  SZ: 'Region',
  SG: 'District',
  SC: 'District',
  BN: 'District',
  BT: 'District',

  // Cantons / Emirates / Voivodeships / Parishes / Departments
  CH: 'Canton',
  BA: 'Canton / Entity',
  AE: 'Emirate',
  PL: 'Voivodeship',
  JM: 'Parish',
  BB: 'Parish',
  GD: 'Parish',
  AG: 'Parish',
  DM: 'Parish',
  KN: 'Parish',
  LC: 'Quarter',
  VC: 'Parish',
  BO: 'Department',
  GT: 'Department',
  HN: 'Department',
  HT: 'Department',
  NI: 'Department',
  PY: 'Department',
  SV: 'Department',
  UY: 'Department',
  BJ: 'Department',
  BF: 'Region',
  GA: 'Province',
  KR: 'Province / Special City',
  IL: 'District',
  QA: 'Municipality',
};

const PREFERRED_DEFAULT_TIMEZONES: Record<string, string> = {
  US: 'America/New_York',
  CA: 'America/Toronto',
  AU: 'Australia/Sydney',
  BR: 'America/Sao_Paulo',
  MX: 'America/Mexico_City',
  RU: 'Europe/Moscow',
  ID: 'Asia/Jakarta',
  GB: 'Europe/London',
  KE: 'Africa/Nairobi',
  NG: 'Africa/Lagos',
  ZA: 'Africa/Johannesburg',
  GH: 'Africa/Accra',
  UG: 'Africa/Kampala',
  TZ: 'Africa/Dar_es_Salaam',
  IN: 'Asia/Kolkata',
  JP: 'Asia/Tokyo',
  CN: 'Asia/Shanghai',
  DE: 'Europe/Berlin',
  FR: 'Europe/Paris',
};

function normalizeDialCode(rawPhoneCode: string): string {
  const cleaned = rawPhoneCode.trim();
  if (!cleaned) return '+1';
  const primary = cleaned.split(',')[0].trim();
  const digits = primary.replace(/[^\d-]/g, '');
  if (!digits) return '+1';
  return primary.startsWith('+') ? `+${digits}` : `+${digits}`;
}

export function getSubdivisionLabel(countryIsoCode: string): string {
  const code = countryIsoCode.trim().toUpperCase();
  return SUBDIVISION_LABELS_BY_COUNTRY[code] || 'Administrative Region';
}

let cachedCountries: CountryOption[] | null = null;
const cachedSubdivisions = new Map<string, SubdivisionOption[]>();

export function getAllCountriesAlphabetical(): CountryOption[] {
  if (cachedCountries) return cachedCountries;

  const all: ICountry[] = Country.getAllCountries();
  cachedCountries = all
    .map((c) => {
      const subs = State.getStatesOfCountry(c.isoCode);
      const tzList = (c.timezones || []).map((t) => t.zoneName).filter(Boolean);
      const preferredTz = PREFERRED_DEFAULT_TIMEZONES[c.isoCode];
      const defaultTimezone =
        (preferredTz && tzList.includes(preferredTz) ? preferredTz : tzList[0]) || 'UTC';

      return {
        isoCode: c.isoCode,
        name: c.name,
        phonecode: c.phonecode,
        dialCode: normalizeDialCode(c.phonecode),
        flag: c.flag || '',
        subdivisionLabel: getSubdivisionLabel(c.isoCode),
        hasSubdivisions: subs.length > 0,
        timezones: tzList,
        defaultTimezone,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));

  return cachedCountries;
}

export function getCountryByIsoCode(isoCode: string): CountryOption | undefined {
  const normalized = isoCode.trim().toUpperCase();
  if (!normalized) return undefined;
  return getAllCountriesAlphabetical().find((c) => c.isoCode === normalized);
}

export function getCountryByName(name: string): CountryOption | undefined {
  const normalized = name.trim().toLowerCase();
  if (!normalized) return undefined;
  return getAllCountriesAlphabetical().find((c) => c.name.toLowerCase() === normalized);
}

export function getSubdivisionsForCountry(countryIsoCode: string): SubdivisionOption[] {
  const code = countryIsoCode.trim().toUpperCase();
  if (!code) return [];
  const cached = cachedSubdivisions.get(code);
  if (cached) return cached;

  const states: IState[] = State.getStatesOfCountry(code);
  const mapped = states
    .map((s) => ({
      isoCode: s.isoCode,
      name: s.name,
      countryCode: s.countryCode,
    }))
    .sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));

  cachedSubdivisions.set(code, mapped);
  return mapped;
}

export function isValidCountryAndSubdivision(
  countryIsoCode: string,
  subdivisionName: string,
  subdivisionCode?: string
): { valid: boolean; reason?: string; resolvedSubdivision?: SubdivisionOption } {
  const country = getCountryByIsoCode(countryIsoCode);
  if (!country) {
    return { valid: false, reason: 'Please select a valid country from the list.' };
  }

  const trimmedName = subdivisionName.trim();
  const subdivisions = getSubdivisionsForCountry(country.isoCode);

  if (subdivisions.length === 0) {
    if (trimmedName.length < 2 || trimmedName.length > 100) {
      return {
        valid: false,
        reason: `Please enter a valid ${country.subdivisionLabel.toLowerCase()} (2–100 characters).`,
      };
    }
    return { valid: true };
  }

  const codeTrimmed = subdivisionCode?.trim().toLowerCase();
  const match = subdivisions.find((s) => {
    const nameMatches = s.name.toLowerCase() === trimmedName.toLowerCase();
    if (!nameMatches) return false;
    return !codeTrimmed || s.isoCode.toLowerCase() === codeTrimmed;
  });

  if (!match) {
    return {
      valid: false,
      reason: `Selected ${country.subdivisionLabel.toLowerCase()} is not valid for ${country.name}.`,
    };
  }

  return { valid: true, resolvedSubdivision: match };
}

export function getAllDialCodes(): Array<{ isoCode: string; countryName: string; dialCode: string; label: string }> {
  return getAllCountriesAlphabetical().map((c) => ({
    isoCode: c.isoCode,
    countryName: c.name,
    dialCode: c.dialCode,
    label: `${c.dialCode} (${c.name})`,
  }));
}

export function getAllTimezones(): string[] {
  const fromIntl =
    typeof Intl !== 'undefined' && typeof (Intl as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf === 'function'
      ? (Intl as unknown as { supportedValuesOf: (key: string) => string[] }).supportedValuesOf('timeZone')
      : [];

  if (fromIntl.length > 0) return fromIntl;

  const set = new Set<string>(['UTC']);
  for (const c of getAllCountriesAlphabetical()) {
    for (const tz of c.timezones) {
      set.add(tz);
    }
  }
  return Array.from(set).sort();
}

export function getSuggestedTimezoneForCountry(countryIsoCode: string): string {
  const country = getCountryByIsoCode(countryIsoCode);
  if (country?.defaultTimezone) return country.defaultTimezone;
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}
