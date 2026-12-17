import { describe, expect, it } from 'vitest';
import {
  getAllCountriesAlphabetical,
  getAllDialCodes,
  getCountryByIsoCode,
  getSubdivisionLabel,
  getSubdivisionsForCountry,
  getSuggestedTimezoneForCountry,
  isValidCountryAndSubdivision,
} from '../locations';
import {
  combineInternationalPhone,
  evaluatePasswordStrength,
  isSafeHttpUrl,
  isSafeImageSource,
  isValidPhoneInput,
  joinChurchRequestSchema,
} from '../validation';
import {
  churchInfoSchema,
  onboardingSubmissionSchema,
  personalInfoSchema,
} from '../onboardingValidation';

describe('Global Country & Administrative Subdivision Dataset', () => {
  it('loads all countries sorted alphabetically without dummy entries', () => {
    const countries = getAllCountriesAlphabetical();
    expect(countries.length).toBeGreaterThanOrEqual(245);

    const names = countries.map((c) => c.name);
    const sorted = [...names].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }));
    expect(names).toEqual(sorted);

    expect(getCountryByIsoCode('KE')?.name).toBe('Kenya');
    expect(getCountryByIsoCode('US')?.name).toBe('United States');
    expect(getCountryByIsoCode('GB')?.name).toBe('United Kingdom');
    expect(getCountryByIsoCode('ZZ')).toBeUndefined();
  });

  it('includes all 47 Kenya counties accurately when Kenya is selected', () => {
    expect(getSubdivisionLabel('KE')).toBe('County');

    const kenyaCounties = getSubdivisionsForCountry('KE');
    expect(kenyaCounties).toHaveLength(47);

    const countyNames = kenyaCounties.map((c) => c.name.toLowerCase());
    expect(countyNames).toContain('mombasa');
    expect(countyNames).toContain('kwale');
    expect(countyNames).toContain('kilifi');
    expect(countyNames).toContain('kisumu');
    expect(countyNames).toContain('nakuru');
    expect(countyNames.some((n) => n.includes('nairobi'))).toBe(true);
    expect(countyNames).toContain('uasin gishu');
    expect(countyNames).toContain('kiambu');
  });

  it('uses accurate dynamic subdivision labels for major global countries', () => {
    expect(getSubdivisionLabel('US')).toBe('State');
    expect(getSubdivisionLabel('NG')).toBe('State');
    expect(getSubdivisionLabel('CA')).toBe('Province / Territory');
    expect(getSubdivisionLabel('ZA')).toBe('Province');
    expect(getSubdivisionLabel('GH')).toBe('Region');
    expect(getSubdivisionLabel('JP')).toBe('Prefecture');
    expect(getSubdivisionLabel('EG')).toBe('Governorate');
    expect(getSubdivisionLabel('UG')).toBe('District');
    expect(getSubdivisionLabel('CH')).toBe('Canton');
    expect(getSubdivisionLabel('AE')).toBe('Emirate');
    expect(getSubdivisionLabel('PL')).toBe('Voivodeship');
    expect(getSubdivisionLabel('JM')).toBe('Parish');
    expect(getSubdivisionLabel('CO')).toBe('Department');
  });

  it('rejects invalid country and subdivision combinations', () => {
    const mismatched = isValidCountryAndSubdivision('KE', 'California', 'CA');
    expect(mismatched.valid).toBe(false);

    const mismatchedReverse = isValidCountryAndSubdivision('US', 'Mombasa', '28');
    expect(mismatchedReverse.valid).toBe(false);

    const unknownCountry = isValidCountryAndSubdivision('XX', 'Any Region');
    expect(unknownCountry.valid).toBe(false);

    const validKenya = isValidCountryAndSubdivision('KE', 'Mombasa');
    expect(validKenya.valid).toBe(true);
    expect(validKenya.resolvedSubdivision?.name).toBe('Mombasa');

    const validUs = isValidCountryAndSubdivision('US', 'Texas', 'TX');
    expect(validUs.valid).toBe(true);
  });

  it('supports controlled manual text fallback for territories with zero dataset subdivisions', () => {
    const countries = getAllCountriesAlphabetical();
    const zeroSubCountry = countries.find((c) => !c.hasSubdivisions);
    expect(zeroSubCountry).toBeDefined();
    if (!zeroSubCountry) return;

    expect(isValidCountryAndSubdivision(zeroSubCountry.isoCode, 'Central District').valid).toBe(true);
    expect(isValidCountryAndSubdivision(zeroSubCountry.isoCode, 'A').valid).toBe(false);
  });

  it('provides international dialing codes and suggested timezones', () => {
    const dialCodes = getAllDialCodes();
    expect(dialCodes.some((d) => d.isoCode === 'KE' && d.dialCode === '+254')).toBe(true);
    expect(dialCodes.some((d) => d.isoCode === 'US' && d.dialCode === '+1')).toBe(true);

    expect(getSuggestedTimezoneForCountry('KE')).toBe('Africa/Nairobi');
    expect(getSuggestedTimezoneForCountry('US')).toBe('America/New_York');
    expect(getSuggestedTimezoneForCountry('GB')).toBe('Europe/London');
  });
});

describe('Password, Phone, URL, Personal & Church Validation', () => {
  it('enforces strong password policy', () => {
    expect(evaluatePasswordStrength('short').meetsMinimum).toBe(false);
    expect(evaluatePasswordStrength('alllowercase123!').meetsMinimum).toBe(false);
    expect(evaluatePasswordStrength('NoSpecialChar123').meetsMinimum).toBe(false);
    expect(evaluatePasswordStrength('NoNumbersHere!!').meetsMinimum).toBe(false);

    const strong = evaluatePasswordStrength('Shepherd#2026!');
    expect(strong.meetsMinimum).toBe(true);
    expect(strong.score).toBe(4);
  });

  it('validates international phone inputs and formats E.164-style output', () => {
    expect(isValidPhoneInput('+254', '712345678')).toBe(true);
    expect(isValidPhoneInput('+1', '202-555-0142')).toBe(true);
    expect(isValidPhoneInput('+254', '123')).toBe(false);
    expect(isValidPhoneInput('254', '712345678')).toBe(false);

    expect(combineInternationalPhone('+254', '0712 345 678')).toBe('+254 712345678');
  });

  it('blocks unsafe URLs and oversized/malformed image URIs', () => {
    expect(isSafeHttpUrl('https://gracechapel.org')).toBe(true);
    expect(isSafeHttpUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeHttpUrl('data:text/html,<script>alert(1)</script>')).toBe(false);

    expect(isSafeImageSource('https://cdn.example.org/logo.png')).toBe(true);
    expect(isSafeImageSource('data:image/svg+xml;base64,PHN2Zz4=')).toBe(false);
    expect(isSafeImageSource('data:image/jpeg;base64,/9j/4AAQSkZJRg==')).toBe(true);
  });

  it('validates complete personal and church onboarding schemas independently', () => {
    const validPayload = {
      idempotencyKey: 'onb-user1234-abcd1234',
      termsAccepted: true as const,
      personal: {
        firstName: 'David',
        lastName: 'Kamau',
        email: 'david.kamau@example.org',
        phoneDialCode: '+254',
        phoneNumber: '712345678',
        countryCode: 'KE',
        countryName: 'Kenya',
        subdivisionLabel: 'County',
        subdivisionCode: '28',
        subdivisionName: 'Mombasa',
        city: 'Mombasa',
        addressLine: 'Links Road, Nyali',
        avatarUrl: '',
        preferredLanguage: 'English',
        timezone: 'Africa/Nairobi',
      },
      church: {
        churchName: 'Harbor Grace Fellowship',
        countryCode: 'US',
        countryName: 'United States',
        subdivisionLabel: 'State',
        subdivisionCode: 'TX',
        subdivisionName: 'Texas',
        city: 'Austin',
        addressLine: '410 Congress Ave',
        contactDialCode: '+1',
        contactPhone: '5125550199',
        contactEmail: 'office@harborgrace.example.org',
        website: 'https://harborgrace.example.org',
        logoUrl: '',
        denominationOrNetwork: 'Independent',
        locationNotes: 'Main sanctuary entrance on 4th St.',
      },
    };

    expect(personalInfoSchema.safeParse(validPayload.personal).success).toBe(true);
    expect(churchInfoSchema.safeParse(validPayload.church).success).toBe(true);
    expect(onboardingSubmissionSchema.safeParse(validPayload).success).toBe(true);

    // Reject unaccepted terms
    expect(
      onboardingSubmissionSchema.safeParse({
        ...validPayload,
        termsAccepted: false,
      }).success
    ).toBe(false);

    // Reject mismatched subdivision on church record
    expect(
      churchInfoSchema.safeParse({
        ...validPayload.church,
        countryCode: 'KE',
        countryName: 'Kenya',
        subdivisionName: 'Texas',
      }).success
    ).toBe(false);

    // Reject unsafe join request church IDs
    expect(
      joinChurchRequestSchema.safeParse({
        churchId: '../admin',
        fullName: 'Grace Osei',
        note: '',
      }).success
    ).toBe(false);

    expect(
      joinChurchRequestSchema.safeParse({
        churchId: 'church-abc12345',
        fullName: 'Grace Osei',
        note: 'Serving in hospitality',
      }).success
    ).toBe(true);
  });
});
