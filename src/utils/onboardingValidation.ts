import { z } from 'zod';
import { getCountryByIsoCode, isValidCountryAndSubdivision } from './locations';
import {
  DIAL_CODE_REGEX,
  EMAIL_REGEX,
  isSafeHttpUrl,
  isSafeImageSource,
  isValidPhoneInput,
} from './validation';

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

export type PersonalInfoInput = z.infer<typeof personalInfoSchema>;
export type ChurchInfoInput = z.infer<typeof churchInfoSchema>;
export type OnboardingSubmissionInput = z.infer<typeof onboardingSubmissionSchema>;
