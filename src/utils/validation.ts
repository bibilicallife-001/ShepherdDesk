import { z } from 'zod';
import {
  DelegatedAuthority,
  DelegationRecord,
  LeadershipAppointment,
  PermanentPosition,
  TemporaryAppointmentType,
  WeeklyService,
} from '../types/domain';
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

// ── Phase 4: Leadership, Appointments & Delegation Validation ───────────────

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export function isValidIsoDate(dateStr: string): boolean {
  if (!ISO_DATE_REGEX.test(dateStr.trim())) return false;
  const [y, m, d] = dateStr.trim().split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function isDateInMonthYear(dateIso: string, month: number, year: number): boolean {
  if (!isValidIsoDate(dateIso)) return false;
  const [y, m] = dateIso.trim().split('-').map(Number);
  return y === year && m === month;
}

export function parseTimeToMinutes(timeStr: string): number | null {
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(timeStr.trim());
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

export function doTimeRangesOverlap(
  startA: string,
  endA: string,
  startB: string,
  endB: string
): boolean {
  const a1 = parseTimeToMinutes(startA);
  const a2 = parseTimeToMinutes(endA);
  const b1 = parseTimeToMinutes(startB);
  const b2 = parseTimeToMinutes(endB);
  if (a1 === null || a2 === null || b1 === null || b2 === null) {
    // Conservatively treat unparseable ranges on same day as overlapping
    return true;
  }
  const endNormA = a2 > a1 ? a2 : a1 + 60;
  const endNormB = b2 > b1 ? b2 : b1 + 60;
  return a1 < endNormB && b1 < endNormA;
}

export function isDelegationCurrentlyActive(
  delegation: Pick<DelegationRecord, 'status' | 'startDate' | 'expiryDate'>,
  todayIso: string = new Date().toISOString().slice(0, 10)
): boolean {
  if (delegation.status !== 'Active') return false;
  if (!delegation.expiryDate || !isValidIsoDate(delegation.expiryDate)) return false;
  if (delegation.startDate && delegation.startDate > delegation.expiryDate) return false;
  if (delegation.startDate && delegation.startDate > todayIso) return false;
  if (delegation.expiryDate < todayIso) return false;
  return true;
}

export function findWeeklyServiceLeaderConflict(params: {
  candidateLeaderId: string;
  targetService: Pick<WeeklyService, 'id' | 'date' | 'startTime' | 'endTime' | 'title'>;
  allServices: WeeklyService[];
  appointments?: LeadershipAppointment[];
  excludeAppointmentId?: string;
}): {
  hasConflict: boolean;
  conflictingService?: WeeklyService;
  reason?: string;
} {
  const { candidateLeaderId, targetService, allServices, appointments = [], excludeAppointmentId } = params;
  if (!candidateLeaderId) {
    return { hasConflict: false };
  }

  for (const svc of allServices) {
    if (svc.id === targetService.id) continue;
    if (svc.date !== targetService.date) continue;

    const assignedOnService = svc.weeklyLeaderId === candidateLeaderId;
    const assignedViaActiveAppt = appointments.some(
      (a) =>
        a.id !== excludeAppointmentId &&
        a.status === 'Active' &&
        a.appointmentType === TemporaryAppointmentType.WeeklyServiceLeader &&
        a.targetLeaderId === candidateLeaderId &&
        a.serviceId === svc.id
    );

    if ((assignedOnService || assignedViaActiveAppt) &&
      doTimeRangesOverlap(
        targetService.startTime,
        targetService.endTime,
        svc.startTime,
        svc.endTime
      )
    ) {
      return {
        hasConflict: true,
        conflictingService: svc,
        reason: `Leader is already scheduled to lead "${svc.title}" on ${svc.date} (${svc.startTime}–${svc.endTime}).`,
      };
    }
  }

  return { hasConflict: false };
}

export const ALL_DELEGATED_AUTHORITIES: DelegatedAuthority[] = [
  'APPOINT_WEEKLY_LEADERS',
  'APPOINT_GUEST_LEADERS',
  'MANAGE_SERVICE_SCHEDULE',
  'MANAGE_GROUP_ACTIVITIES',
  'ASSIGN_TASKS',
  'CREATE_EVENTS',
  'SCHEDULE_MEETINGS',
  'PUBLISH_ANNOUNCEMENTS',
  'VIEW_REPORTS',
];

export const VALID_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;

export const permanentPositionUpdateSchema = z.object({
  churchId: z.string().trim().regex(VALID_ID_REGEX, 'Invalid church workspace ID.'),
  leaderId: z.string().trim().regex(VALID_ID_REGEX, 'Invalid leader profile ID.'),
  permanentPosition: z.nativeEnum(PermanentPosition),
  customPositionTitle: z.string().trim().max(100).optional().default(''),
  reportsToId: z
    .string()
    .trim()
    .max(128)
    .refine((v) => !v || VALID_ID_REGEX.test(v), 'Invalid supervisor ID.')
    .optional()
    .default(''),
  responsibilities: z.array(z.string().trim().min(1).max(160)).max(30).optional(),
  activeStatus: z.enum(['Active', 'On Leave', 'Visiting']).optional(),
});

export const appointmentStatusUpdateSchema = z.object({
  churchId: z.string().trim().regex(VALID_ID_REGEX, 'Invalid church workspace ID.'),
  appointmentId: z.string().trim().regex(VALID_ID_REGEX, 'Invalid appointment ID.'),
  status: z.enum(['Cancelled', 'Revoked', 'Completed']),
  reason: z.string().trim().max(280).optional().default(''),
});

export const delegationRevokeSchema = z.object({
  churchId: z.string().trim().regex(VALID_ID_REGEX, 'Invalid church workspace ID.'),
  delegationId: z.string().trim().regex(VALID_ID_REGEX, 'Invalid delegation ID.'),
  reason: z.string().trim().max(280).optional().default('Revoked immediately by church leadership.'),
});

export const monthlyPlanDelegationRevokeSchema = z
  .object({
    churchId: z.string().trim().regex(VALID_ID_REGEX, 'Invalid church workspace ID.'),
    planId: z.string().trim().regex(VALID_ID_REGEX, 'Invalid monthly plan ID.'),
    revokeWeeklyAuthority: z.boolean().optional().default(false),
    revokeGuestAuthority: z.boolean().optional().default(false),
    clearMonthlyLeader: z.boolean().optional().default(false),
    reason: z.string().trim().max(280).optional().default('Authority revoked by Church Overseer.'),
  })
  .superRefine((data, ctx) => {
    if (!data.revokeWeeklyAuthority && !data.revokeGuestAuthority && !data.clearMonthlyLeader) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['clearMonthlyLeader'],
        message: 'Specify at least one delegation or monthly leader authority to revoke.',
      });
    }
  });

export const serviceAppointmentRevokeSchema = z
  .object({
    churchId: z.string().trim().regex(VALID_ID_REGEX, 'Invalid church workspace ID.'),
    serviceId: z.string().trim().regex(VALID_ID_REGEX, 'Invalid service ID.'),
    targetType: z.enum(['weekly', 'guest']),
    guestLeaderId: z
      .string()
      .trim()
      .max(128)
      .refine((v) => !v || VALID_ID_REGEX.test(v), 'Invalid guest leader ID.')
      .optional(),
    reason: z.string().trim().max(280).optional().default('Appointment revoked by leadership'),
  })
  .superRefine((data, ctx) => {
    if (data.targetType === 'guest' && !data.guestLeaderId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['guestLeaderId'],
        message: 'Specify the Guest Leader ID to remove from this service.',
      });
    }
  });

export const appointmentCreateSchema = z
  .object({
    churchId: z.string().trim().regex(VALID_ID_REGEX, 'Invalid church workspace ID.'),
    appointmentType: z.nativeEnum(TemporaryAppointmentType),
    targetLeaderId: z.string().trim().regex(VALID_ID_REGEX, 'Select a valid leader to appoint.'),
    planId: z
      .string()
      .trim()
      .max(128)
      .refine((v) => !v || VALID_ID_REGEX.test(v), 'Invalid monthly plan ID.')
      .optional()
      .default(''),
    serviceId: z
      .string()
      .trim()
      .max(128)
      .refine((v) => !v || VALID_ID_REGEX.test(v), 'Invalid service ID.')
      .optional()
      .default(''),
    month: z.number().int().min(1).max(12).optional(),
    year: z.number().int().min(2000).max(2100).optional(),
    theme: z.string().trim().max(160).optional(),
    delegatedWeeklyAuthority: z.boolean().optional().default(false),
    allowGuestAppointment: z.boolean().optional().default(false),
    validFrom: z.string().trim().refine(isValidIsoDate, 'Enter a valid start date (YYYY-MM-DD).'),
    validUntil: z.string().trim().optional().default(''),
    responsibilities: z.array(z.string().trim().min(1).max(160)).max(25).optional().default([]),
    permissions: z.array(z.string().trim().min(1).max(100)).max(25).optional().default([]),
    scopeLabel: z.string().trim().max(160).optional().default(''),
  })
  .superRefine((data, ctx) => {
    if (data.validUntil) {
      if (!isValidIsoDate(data.validUntil)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['validUntil'],
          message: 'Enter a valid end date (YYYY-MM-DD).',
        });
      } else if (data.validUntil < data.validFrom) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['validUntil'],
          message: 'End date cannot be earlier than the appointment start date.',
        });
      }
    }
    if (data.appointmentType === TemporaryAppointmentType.MonthlyServiceLeader && !data.planId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['planId'],
        message: 'Monthly Service Leader appointments must reference a monthly plan.',
      });
    }
    if (
      (data.appointmentType === TemporaryAppointmentType.WeeklyServiceLeader ||
        data.appointmentType === TemporaryAppointmentType.GuestLeader) &&
      !data.serviceId
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['serviceId'],
        message: 'Service leadership appointments must be linked to a specific service.',
      });
    }
  });

export const delegationCreateSchema = z
  .object({
    churchId: z.string().trim().regex(VALID_ID_REGEX, 'Invalid church workspace ID.'),
    delegateeLeaderId: z.string().trim().regex(VALID_ID_REGEX, 'Select a valid leader to delegate authority to.'),
    authorities: z
      .array(
        z.enum([
          'APPOINT_WEEKLY_LEADERS',
          'APPOINT_GUEST_LEADERS',
          'MANAGE_SERVICE_SCHEDULE',
          'MANAGE_GROUP_ACTIVITIES',
          'ASSIGN_TASKS',
          'CREATE_EVENTS',
          'SCHEDULE_MEETINGS',
          'PUBLISH_ANNOUNCEMENTS',
          'VIEW_REPORTS',
        ])
      )
      .min(1, 'Select at least one authority to delegate.')
      .max(9),
    scopeType: z.enum(['Church-wide', 'Monthly Cycle', 'Service', 'Ministry Group']),
    scopeId: z
      .string()
      .trim()
      .max(128)
      .refine((v) => !v || VALID_ID_REGEX.test(v), 'Invalid delegation scope ID.')
      .optional()
      .default(''),
    scopeLabel: z.string().trim().min(2, 'Specify a clear scope label.').max(160),
    startDate: z.string().trim().refine(isValidIsoDate, 'Enter a valid delegation start date.'),
    expiryDate: z.string().trim().refine(isValidIsoDate, 'Enter a valid delegation expiry date.'),
    canSubdelegate: z.boolean().optional().default(false),
    overseerApprovedSubdelegation: z.boolean().optional().default(false),
    notes: z.string().trim().max(400).optional().default(''),
  })
  .superRefine((data, ctx) => {
    if (data.expiryDate < data.startDate) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['expiryDate'],
        message: 'Expiry date must be on or after the delegation start date.',
      });
    }
    if (data.scopeType !== 'Church-wide' && !data.scopeId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['scopeId'],
        message: `Select a specific ${data.scopeType.toLowerCase()} record for this scoped delegation.`,
      });
    }
    if (data.canSubdelegate && !data.overseerApprovedSubdelegation) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['canSubdelegate'],
        message: 'Subdelegation is prohibited unless explicitly approved by the Church Overseer.',
      });
    }
  });

