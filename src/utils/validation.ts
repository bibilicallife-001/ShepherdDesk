import { z } from 'zod';
import { getCountryByIsoCode, isValidCountryAndSubdivision } from './locations';

export interface PasswordStrengthResult {
  score: 0 | 1 | 2 | 3 | 4;
  label: 'Too Weak' | 'Weak' | 'Fair' | 'Strong' | 'Very Strong';
  meetsMinimum: boolean;
  checks: {
    minLength: boolean;
    hasUppercase: boolean;
    hasLowercase: boolean;
    hasNumber: boolean;
    hasSpecial: boolean;
  };
}

export function evaluatePasswordStrength(password: string): PasswordStrengthResult {
  const checks = {
    minLength: password.length >= 8,
    hasUppercase: /[A-Z]/.test(password),
    hasLowercase: /[a-z]/.test(password),
    hasNumber: /\d/.test(password),
    hasSpecial: /[^A-Za-z0-9]/.test(password),
  };

  const passedCount = Object.values(checks).filter(Boolean).length;
  let score: 0 | 1 | 2 | 3 | 4 = 0;
  if (password.length >= 8) {
    if (passedCount <= 2) score = 1;
    else if (passedCount === 3) score = 2;
    else if (passedCount === 4) score = 3;
    else score = 4;
  }

  const labelMap: Record<0 | 1 | 2 | 3 | 4, PasswordStrengthResult['label']> = {
    0: 'Too Weak',
    1: 'Weak',
    2: 'Fair',
    3: 'Strong',
    4: 'Very Strong',
  };

  const meetsMinimum =
    checks.minLength &&
    checks.hasUppercase &&
    checks.hasLowercase &&
    checks.hasNumber &&
    checks.hasSpecial;

  return {
    score,
    label: labelMap[score],
    meetsMinimum,
    checks,
  };
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PHONE_NATIONAL_REGEX = /^[0-9\s\-().]{5,20}$/;
const DIAL_CODE_REGEX = /^\+\d{1,4}(-\d{1,4})?$/;

export function normalizeNationalPhone(raw: string): string {
  return raw.replace(/[^\d]/g, '');
}

export function isValidPhoneInput(dialCode: string, nationalNumber: string): boolean {
  if (!DIAL_CODE_REGEX.test(dialCode.trim())) return false;
  if (!PHONE_NATIONAL_REGEX.test(nationalNumber.trim())) return false;
  const digits = normalizeNationalPhone(nationalNumber);
  return digits.length >= 6 && digits.length <= 15;
}

export function combineInternationalPhone(dialCode: string, nationalNumber: string): string {
  const cleanDial = dialCode.trim().startsWith('+') ? dialCode.trim() : `+${dialCode.trim()}`;
  const digits = normalizeNationalPhone(nationalNumber).replace(/^0+/, '') || normalizeNationalPhone(nationalNumber);
  return `${cleanDial} ${digits}`.trim();
}

export function isSafeHttpUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function isSafeImageSource(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return true;
  if (isSafeHttpUrl(trimmed)) return true;
  if (
    /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/.test(trimmed) &&
    trimmed.length <= 110_000
  ) {
    return true;
  }
  return false;
}

export const personalInfoSchema = z
  .object({
    firstName: z.string().trim().min(1, 'First name is required.').max(60, 'First name is too long.'),
    lastName: z.string().trim().min(1, 'Last name is required.').max(60, 'Last name is too long.'),
    email: z
      .string()
      .trim()
      .min(1, 'Email address is required.')
      .max(254, 'Email address is too long.')
      .regex(EMAIL_REGEX, 'Please enter a valid email address.'),
    phoneDialCode: z
      .string()
      .trim()
      .regex(DIAL_CODE_REGEX, 'Select a valid international dialing code.'),
    phoneNumber: z.string().trim().min(5, 'Phone number is required.').max(25, 'Phone number is too long.'),
    countryCode: z.string().trim().length(2, 'Please select your country.'),
    countryName: z.string().trim().min(2, 'Please select your country.').max(100),
    subdivisionLabel: z.string().trim().min(2).max(60),
    subdivisionCode: z.string().trim().max(20).optional().default(''),
    subdivisionName: z.string().trim().min(2, 'Please select or enter your administrative region.').max(100),
    city: z.string().trim().min(1, 'City or town is required.').max(100, 'City or town is too long.'),
    addressLine: z
      .string()
      .trim()
      .min(3, 'Physical address or location is required.')
      .max(200, 'Address must be 200 characters or fewer.'),
    avatarUrl: z
      .string()
      .trim()
      .optional()
      .default('')
      .refine((v) => isSafeImageSource(v), 'Profile image must be a valid HTTPS URL or PNG/JPEG/WebP upload under 80KB.'),
    preferredLanguage: z.string().trim().max(40).optional().default('English'),
    timezone: z.string().trim().min(2, 'Time zone is required.').max(80),
  })
  .superRefine((data, ctx) => {
    if (!isValidPhoneInput(data.phoneDialCode, data.phoneNumber)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['phoneNumber'],
        message: 'Enter a valid phone number (6–15 digits) with dialing code.',
      });
    }
    const country = getCountryByIsoCode(data.countryCode);
    if (!country) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['countryCode'],
        message: 'Selected country is not recognized.',
      });
      return;
    }
    const subCheck = isValidCountryAndSubdivision(
      data.countryCode,
      data.subdivisionName,
      data.subdivisionCode
    );
    if (!subCheck.valid) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['subdivisionName'],
        message: subCheck.reason || 'Invalid administrative region for selected country.',
      });
    }
  });

export const churchInfoSchema = z
  .object({
    churchName: z
      .string()
      .trim()
      .min(2, 'Official church name is required.')
      .max(120, 'Church name must be 120 characters or fewer.'),
    countryCode: z.string().trim().length(2, 'Please select the church country.'),
    countryName: z.string().trim().min(2, 'Please select the church country.').max(100),
    subdivisionLabel: z.string().trim().min(2).max(60),
    subdivisionCode: z.string().trim().max(20).optional().default(''),
    subdivisionName: z.string().trim().min(2, 'Please select or enter the church region.').max(100),
    city: z.string().trim().min(1, 'Church city or town is required.').max(100),
    addressLine: z
      .string()
      .trim()
      .min(3, 'Physical church address is required.')
      .max(200, 'Address must be 200 characters or fewer.'),
    contactDialCode: z
      .string()
      .trim()
      .regex(DIAL_CODE_REGEX, 'Select a valid church dialing code.'),
    contactPhone: z
      .string()
      .trim()
      .min(5, 'Church contact phone number is required.')
      .max(25),
    contactEmail: z
      .string()
      .trim()
      .max(254)
      .optional()
      .default('')
      .refine((v) => !v || EMAIL_REGEX.test(v), 'Please enter a valid church email address.'),
    website: z
      .string()
      .trim()
      .max(200)
      .optional()
      .default('')
      .refine((v) => isSafeHttpUrl(v), 'Website must start with https:// or http://'),
    logoUrl: z
      .string()
      .trim()
      .optional()
      .default('')
      .refine((v) => isSafeImageSource(v), 'Church logo must be a valid HTTPS URL or PNG/JPEG/WebP upload under 80KB.'),
    denominationOrNetwork: z.string().trim().max(120).optional().default(''),
    locationNotes: z.string().trim().max(300).optional().default(''),
  })
  .superRefine((data, ctx) => {
    if (!isValidPhoneInput(data.contactDialCode, data.contactPhone)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['contactPhone'],
        message: 'Enter a valid church phone number (6–15 digits).',
      });
    }
    const subCheck = isValidCountryAndSubdivision(
      data.countryCode,
      data.subdivisionName,
      data.subdivisionCode
    );
    if (!subCheck.valid) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['subdivisionName'],
        message: subCheck.reason || 'Invalid administrative region for church country.',
      });
    }
  });

export const onboardingSubmissionSchema = z.object({
  idempotencyKey: z
    .string()
    .trim()
    .min(8)
    .max(64)
    .regex(/^[a-zA-Z0-9_-]+$/, 'Invalid idempotency key.'),
  termsAccepted: z.literal(true, {
    message: 'You must accept the Terms of Service and Privacy Policy.',
  }),
  personal: personalInfoSchema,
  church: churchInfoSchema,
});

export const joinChurchRequestSchema = z.object({
  churchId: z
    .string()
    .trim()
    .min(4, 'Enter the Church Workspace ID provided by your Church Overseer.')
    .max(128)
    .regex(/^[a-zA-Z0-9_-]+$/, 'Church ID may only contain letters, numbers, hyphens, and underscores.'),
  fullName: z.string().trim().min(2, 'Full name is required.').max(120),
  note: z.string().trim().max(300).optional().default(''),
});

export type PersonalInfoInput = z.infer<typeof personalInfoSchema>;
export type ChurchInfoInput = z.infer<typeof churchInfoSchema>;
export type OnboardingSubmissionInput = z.infer<typeof onboardingSubmissionSchema>;
