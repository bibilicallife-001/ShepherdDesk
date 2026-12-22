import { z } from 'zod';
import {
  DelegatedAuthority,
  DelegationRecord,
  LeadershipAppointment,
  PermanentPosition,
  TaskPriority,
  TaskStatus,
  TemporaryAppointmentType,
  WeeklyService,
} from '../types/domain';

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

export const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PHONE_NATIONAL_REGEX = /^[0-9\s\-().]{5,20}$/;
export const DIAL_CODE_REGEX = /^\+\d{1,4}(-\d{1,4})?$/;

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

/**
 * Permanent positions that a Church Overseer may assign when approving a join request.
 * Church Overseer is strictly excluded — a join request may never create, replace, or
 * assign another Church Overseer.
 */
export const ALLOWED_JOIN_APPROVAL_POSITIONS = [
  PermanentPosition.AssistantPastor,
  PermanentPosition.Minister,
  PermanentPosition.GroupLeader,
  PermanentPosition.TeamLeader,
  PermanentPosition.TeamMember,
  PermanentPosition.Guest,
] as const;

export const joinRequestsListQuerySchema = z.object({
  churchId: z
    .string()
    .trim()
    .min(4, 'Church Workspace ID is required.')
    .max(128)
    .regex(/^[a-zA-Z0-9_-]+$/, 'Invalid Church Workspace ID.'),
  status: z.enum(['Pending', 'Approved', 'Declined', 'All']).optional().default('Pending'),
});

export const joinRequestDecisionSchema = z
  .object({
    churchId: z
      .string()
      .trim()
      .min(4, 'Church Workspace ID is required.')
      .max(128)
      .regex(/^[a-zA-Z0-9_-]+$/, 'Invalid Church Workspace ID.'),
    requestUid: z
      .string()
      .trim()
      .min(1, 'Applicant user ID is required.')
      .max(128)
      .regex(/^[a-zA-Z0-9_-]+$/, 'Invalid applicant user ID.'),
    decision: z.enum(['Approved', 'Declined']),
    permanentPosition: z.nativeEnum(PermanentPosition).optional(),
    reason: z.string().trim().max(240).optional().default(''),
  })
  .superRefine((data, ctx) => {
    if (data.decision === 'Approved') {
      const targetPosition = data.permanentPosition ?? PermanentPosition.TeamMember;
      if (targetPosition === PermanentPosition.ChurchOverseer) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['permanentPosition'],
          message: 'A join request can never create, replace, or assign a Church Overseer.',
        });
      } else if (
        !(ALLOWED_JOIN_APPROVAL_POSITIONS as readonly PermanentPosition[]).includes(targetPosition)
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['permanentPosition'],
          message: 'Select a valid non-Overseer permanent position.',
        });
      }
    }
  });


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

export function isTimeRangeOrdered(startTime: string, endTime: string): boolean {
  const startMins = parseTimeToMinutes(startTime);
  const endMins = parseTimeToMinutes(endTime);
  if (startMins === null || endMins === null) return false;
  return endMins > startMins;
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
  customPositionTitle: z.string().trim().max(100).optional(),
  reportsToId: z
    .string()
    .trim()
    .max(128)
    .refine((v) => !v || VALID_ID_REGEX.test(v), 'Invalid supervisor ID.')
    .optional(),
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

// ── Phase 7B.2: Operational Validation Schemas (Synchronized with Firestore Rules) ──

const TIME_24_REGEX = /^([01]?\d|2[0-3]):([0-5]\d)$/;

export function isValidTime24(timeStr: string): boolean {
  return TIME_24_REGEX.test(timeStr.trim());
}

export const ANNOUNCEMENT_AUDIENCES = [
  'All Church Leadership',
  'Assistant Pastors',
  'Ministers',
  'Selected Groups',
  'Selected Leaders',
  'Specific Service Teams',
] as const;

export const announcementCreateSchema = z
  .object({
    churchId: z.string().trim().regex(VALID_ID_REGEX, 'Invalid church workspace ID.'),
    title: z.string().trim().min(2, 'Announcement headline is required.').max(140),
    body: z.string().trim().min(2, 'Announcement body is required.').max(3000),
    audience: z.enum(ANNOUNCEMENT_AUDIENCES),
    targetGroupIds: z
      .array(z.string().trim().regex(VALID_ID_REGEX, 'Invalid target group ID.'))
      .max(100)
      .optional()
      .default([]),
    targetLeaderIds: z
      .array(z.string().trim().regex(VALID_ID_REGEX, 'Invalid target leader ID.'))
      .max(100)
      .optional()
      .default([]),
    status: z.enum(['Published', 'Scheduled']),
    publishDate: z.string().trim().refine(isValidIsoDate, 'Enter a valid publish date (YYYY-MM-DD).'),
    expirationDate: z.string().trim().optional().default(''),
    isPinned: z.boolean().optional().default(false),
  })
  .superRefine((data, ctx) => {
    if (data.expirationDate) {
      if (!isValidIsoDate(data.expirationDate)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['expirationDate'],
          message: 'Enter a valid expiration date (YYYY-MM-DD).',
        });
      } else if (data.expirationDate < data.publishDate) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['expirationDate'],
          message: 'Expiration date cannot be earlier than publish date.',
        });
      }
    }
  });

export const announcementPinSchema = z.object({
  churchId: z.string().trim().regex(VALID_ID_REGEX, 'Invalid church workspace ID.'),
  announcementId: z.string().trim().regex(VALID_ID_REGEX, 'Invalid announcement ID.'),
  isPinned: z.boolean(),
});

export const taskCreateSchema = z.object({
  id: z.string().trim().regex(/^tsk-[a-zA-Z0-9_-]{4,80}$/, 'Invalid task ID format.').optional(),
  churchId: z.string().trim().regex(VALID_ID_REGEX, 'Invalid church workspace ID.'),
  title: z.string().trim().min(2, 'Task title is required.').max(140),
  description: z.string().trim().max(1200).optional().default(''),
  assigneeId: z.string().trim().max(128).refine((v) => !v || VALID_ID_REGEX.test(v), 'Invalid assignee ID.').optional().default(''),
  groupId: z.string().trim().max(128).refine((v) => !v || VALID_ID_REGEX.test(v), 'Invalid group ID.').optional().default(''),
  serviceId: z.string().trim().max(128).refine((v) => !v || VALID_ID_REGEX.test(v), 'Invalid service ID.').optional().default(''),
  eventId: z.string().trim().max(128).refine((v) => !v || VALID_ID_REGEX.test(v), 'Invalid event ID.').optional().default(''),
  deadline: z.string().trim().refine(isValidIsoDate, 'Enter a valid deadline (YYYY-MM-DD).'),
  priority: z.nativeEnum(TaskPriority),
  status: z.nativeEnum(TaskStatus).optional().default(TaskStatus.AcknowledgementPending),
  notes: z.string().trim().max(1200).optional().default(''),
});

export const taskProgressSchema = z.object({
  churchId: z.string().trim().regex(VALID_ID_REGEX, 'Invalid church workspace ID.'),
  taskId: z.string().trim().regex(VALID_ID_REGEX, 'Invalid task ID.'),
  action: z.enum(['acknowledge', 'status', 'note']),
  status: z.nativeEnum(TaskStatus).optional(),
  notes: z.string().trim().max(1200).optional(),
  expectedUpdatedAt: z.string().trim().max(64).optional(),
});

export const taskUpdateSchema = z.object({
  churchId: z.string().trim().regex(VALID_ID_REGEX, 'Invalid church workspace ID.'),
  taskId: z.string().trim().regex(VALID_ID_REGEX, 'Invalid task ID.'),
  title: z.string().trim().min(2, 'Task title is required.').max(140).optional(),
  description: z.string().trim().max(1200).optional(),
  assigneeId: z.string().trim().max(128).refine((v) => !v || VALID_ID_REGEX.test(v), 'Invalid assignee ID.').optional(),
  groupId: z.string().trim().max(128).refine((v) => !v || VALID_ID_REGEX.test(v), 'Invalid group ID.').optional(),
  serviceId: z.string().trim().max(128).refine((v) => !v || VALID_ID_REGEX.test(v), 'Invalid service ID.').optional(),
  eventId: z.string().trim().max(128).refine((v) => !v || VALID_ID_REGEX.test(v), 'Invalid event ID.').optional(),
  deadline: z.string().trim().refine(isValidIsoDate, 'Enter a valid deadline (YYYY-MM-DD).').optional(),
  priority: z.nativeEnum(TaskPriority).optional(),
  status: z.nativeEnum(TaskStatus).optional(),
  notes: z.string().trim().max(1200).optional(),
  expectedUpdatedAt: z.string().trim().max(64).optional(),
});

export const taskDeleteSchema = z.object({
  churchId: z.string().trim().regex(VALID_ID_REGEX, 'Invalid church workspace ID.'),
  taskId: z.string().trim().regex(VALID_ID_REGEX, 'Invalid task ID.'),
  reason: z.string().trim().max(280).optional().default('Removed by authorized leader.'),
  expectedUpdatedAt: z.string().trim().max(64).optional(),
});

export const CALENDAR_ENTRY_TYPES = [
  'Regular Service',
  'Midweek Service',
  'Special Service',
  'Conference',
  'Meeting',
  'Rehearsal',
  'Group Activity',
  'Leadership Appointment',
  'Task Deadline',
  'Guest Engagement',
] as const;

export const calendarEventCreateSchema = z
  .object({
    id: z.string().trim().regex(/^evt-[a-zA-Z0-9_-]{4,80}$/, 'Invalid calendar event ID format.').optional(),
    churchId: z.string().trim().regex(VALID_ID_REGEX, 'Invalid church workspace ID.'),
    title: z.string().trim().min(2).max(140),
    type: z.enum(CALENDAR_ENTRY_TYPES),
    date: z.string().trim().refine(isValidIsoDate, 'Enter a valid event date (YYYY-MM-DD).'),
    startTime: z.string().trim().refine(isValidTime24, 'Enter a valid start time (HH:MM).'),
    endTime: z.string().trim().refine(isValidTime24, 'Enter a valid end time (HH:MM).'),
    venue: z.string().trim().max(160).optional().default(''),
    organizerId: z.string().trim().max(128).refine((v) => !v || VALID_ID_REGEX.test(v), 'Invalid organizer ID.').optional().default(''),
    relatedGroupId: z.string().trim().max(128).refine((v) => !v || VALID_ID_REGEX.test(v), 'Invalid related group ID.').optional().default(''),
    relatedServiceId: z.string().trim().max(128).refine((v) => !v || VALID_ID_REGEX.test(v), 'Invalid related service ID.').optional().default(''),
    description: z.string().trim().max(1000).optional().default(''),
    attendeeCount: z.number().int().min(0).max(100000).optional(),
    status: z.enum(['Scheduled', 'Completed', 'Cancelled']).optional().default('Scheduled'),
  })
  .superRefine((data, ctx) => {
    if (!isTimeRangeOrdered(data.startTime, data.endTime)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['endTime'],
        message: 'End time must be later than start time.',
      });
    }
  });

export const calendarEventUpdateSchema = z
  .object({
    churchId: z.string().trim().regex(VALID_ID_REGEX, 'Invalid church workspace ID.'),
    eventId: z.string().trim().regex(VALID_ID_REGEX, 'Invalid event ID.'),
    title: z.string().trim().min(2).max(140).optional(),
    type: z.enum(CALENDAR_ENTRY_TYPES).optional(),
    date: z.string().trim().refine(isValidIsoDate, 'Enter a valid event date (YYYY-MM-DD).').optional(),
    startTime: z.string().trim().refine(isValidTime24, 'Enter a valid start time (HH:MM).').optional(),
    endTime: z.string().trim().refine(isValidTime24, 'Enter a valid end time (HH:MM).').optional(),
    venue: z.string().trim().max(160).optional(),
    organizerId: z.string().trim().max(128).refine((v) => !v || VALID_ID_REGEX.test(v), 'Invalid organizer ID.').optional(),
    relatedGroupId: z.string().trim().max(128).refine((v) => !v || VALID_ID_REGEX.test(v), 'Invalid related group ID.').optional(),
    relatedServiceId: z.string().trim().max(128).refine((v) => !v || VALID_ID_REGEX.test(v), 'Invalid related service ID.').optional(),
    description: z.string().trim().max(1000).optional(),
    attendeeCount: z.number().int().min(0).max(100000).optional(),
    status: z.enum(['Scheduled', 'Completed', 'Cancelled']).optional(),
    expectedUpdatedAt: z.string().trim().max(64).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.startTime && data.endTime && !isTimeRangeOrdered(data.startTime, data.endTime)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['endTime'],
        message: 'End time must be later than start time.',
      });
    }
  });

export const meetingActionItemSchema = z.object({
  id: z.string().trim().regex(VALID_ID_REGEX, 'Invalid action item ID.'),
  title: z.string().trim().min(1).max(180),
  ownerId: z.string().trim().max(128).refine((v) => !v || VALID_ID_REGEX.test(v), 'Invalid action owner ID.'),
  dueDate: z.string().trim().refine(isValidIsoDate, 'Enter a valid action item due date.'),
  completed: z.boolean(),
  linkedTaskId: z.string().trim().max(128).refine((v) => !v || VALID_ID_REGEX.test(v), 'Invalid linked task ID.').optional(),
});

export const meetingCreateSchema = z
  .object({
    id: z.string().trim().regex(/^mtg-[a-zA-Z0-9_-]{4,80}$/, 'Invalid meeting ID format.').optional(),
    churchId: z.string().trim().regex(VALID_ID_REGEX, 'Invalid church workspace ID.'),
    title: z.string().trim().min(2).max(140),
    description: z.string().trim().max(1000).optional().default(''),
    date: z.string().trim().refine(isValidIsoDate, 'Enter a valid meeting date (YYYY-MM-DD).'),
    startTime: z.string().trim().refine(isValidTime24, 'Enter a valid start time (HH:MM).'),
    endTime: z.string().trim().refine(isValidTime24, 'Enter a valid end time (HH:MM).'),
    venue: z.string().trim().max(160).optional().default(''),
    organizerId: z.string().trim().max(128).refine((v) => !v || VALID_ID_REGEX.test(v), 'Invalid organizer ID.').optional().default(''),
    participantIds: z.array(z.string().trim().regex(VALID_ID_REGEX)).max(100).optional().default([]),
    agenda: z.array(z.string().trim().min(1).max(240)).max(50).optional().default([]),
    minutes: z.string().trim().max(5000).optional().default(''),
    actionItems: z.array(meetingActionItemSchema).max(60).optional().default([]),
    status: z.enum(['Scheduled', 'In Progress', 'Completed', 'Cancelled']).optional().default('Scheduled'),
  })
  .superRefine((data, ctx) => {
    if (!isTimeRangeOrdered(data.startTime, data.endTime)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['endTime'],
        message: 'Meeting end time must be later than start time.',
      });
    }
  });

export const meetingUpdateSchema = z
  .object({
    churchId: z.string().trim().regex(VALID_ID_REGEX, 'Invalid church workspace ID.'),
    meetingId: z.string().trim().regex(VALID_ID_REGEX, 'Invalid meeting ID.'),
    title: z.string().trim().min(2).max(140).optional(),
    description: z.string().trim().max(1000).optional(),
    date: z.string().trim().refine(isValidIsoDate, 'Enter a valid meeting date (YYYY-MM-DD).').optional(),
    startTime: z.string().trim().refine(isValidTime24, 'Enter a valid start time (HH:MM).').optional(),
    endTime: z.string().trim().refine(isValidTime24, 'Enter a valid end time (HH:MM).').optional(),
    venue: z.string().trim().max(160).optional(),
    organizerId: z.string().trim().max(128).refine((v) => !v || VALID_ID_REGEX.test(v), 'Invalid organizer ID.').optional(),
    participantIds: z.array(z.string().trim().regex(VALID_ID_REGEX)).max(100).optional(),
    agenda: z.array(z.string().trim().min(1).max(240)).max(50).optional(),
    minutes: z.string().trim().max(5000).optional(),
    actionItems: z.array(meetingActionItemSchema).max(60).optional(),
    status: z.enum(['Scheduled', 'In Progress', 'Completed', 'Cancelled']).optional(),
    expectedUpdatedAt: z.string().trim().max(64).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.startTime && data.endTime && !isTimeRangeOrdered(data.startTime, data.endTime)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['endTime'],
        message: 'Meeting end time must be later than start time.',
      });
    }
  });

export const monthlyPlanEnsureSchema = z.object({
  churchId: z.string().trim().regex(VALID_ID_REGEX, 'Invalid church workspace ID.'),
  month: z.number().int().min(1).max(12),
  year: z.number().int().min(2000).max(2100),
  theme: z.string().trim().max(160).optional(),
});

export const monthlyPlanPublishSchema = z.object({
  churchId: z.string().trim().regex(VALID_ID_REGEX, 'Invalid church workspace ID.'),
  planId: z.string().trim().regex(VALID_ID_REGEX, 'Invalid monthly plan ID.'),
  expectedUpdatedAt: z.string().trim().max(64).optional(),
});

export const serviceChecklistItemSchema = z.object({
  id: z.string().trim().regex(VALID_ID_REGEX, 'Invalid checklist item ID.'),
  label: z.string().trim().min(1).max(180),
  assignedGroupId: z.string().trim().max(128).refine((v) => !v || VALID_ID_REGEX.test(v), 'Invalid assigned group ID.').optional(),
  completed: z.boolean(),
});

export const weeklyServiceCreateSchema = z
  .object({
    id: z.string().trim().regex(/^svc-[a-zA-Z0-9_-]{4,80}$/, 'Invalid service ID format.').optional(),
    churchId: z.string().trim().regex(VALID_ID_REGEX, 'Invalid church workspace ID.'),
    monthlyPlanId: z.string().trim().regex(VALID_ID_REGEX, 'Invalid monthly plan ID.'),
    weekNumber: z.number().int().min(1).max(6),
    title: z.string().trim().min(2).max(140),
    category: z.string().trim().min(1).max(80),
    date: z.string().trim().refine(isValidIsoDate, 'Enter a valid service date (YYYY-MM-DD).'),
    startTime: z.string().trim().refine(isValidTime24, 'Enter a valid service start time (HH:MM).'),
    endTime: z.string().trim().refine(isValidTime24, 'Enter a valid service end time (HH:MM).'),
    venue: z.string().trim().max(160).optional().default(''),
    assignedGroupIds: z.array(z.string().trim().regex(VALID_ID_REGEX)).max(40).optional().default([]),
    description: z.string().trim().max(1200).optional().default(''),
    checklist: z.array(serviceChecklistItemSchema).max(60).optional().default([]),
    status: z.enum(['Draft', 'Scheduled', 'Confirmed', 'Completed']).optional().default('Scheduled'),
  })
  .superRefine((data, ctx) => {
    if (!isTimeRangeOrdered(data.startTime, data.endTime)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['endTime'],
        message: 'Service end time must be later than start time.',
      });
    }
  });

export const weeklyServiceUpdateSchema = z
  .object({
    churchId: z.string().trim().regex(VALID_ID_REGEX, 'Invalid church workspace ID.'),
    serviceId: z.string().trim().regex(VALID_ID_REGEX, 'Invalid service ID.'),
    weekNumber: z.number().int().min(1).max(6).optional(),
    title: z.string().trim().min(2).max(140).optional(),
    category: z.string().trim().min(1).max(80).optional(),
    date: z.string().trim().refine(isValidIsoDate, 'Enter a valid service date (YYYY-MM-DD).').optional(),
    startTime: z.string().trim().refine(isValidTime24, 'Enter a valid service start time (HH:MM).').optional(),
    endTime: z.string().trim().refine(isValidTime24, 'Enter a valid service end time (HH:MM).').optional(),
    venue: z.string().trim().max(160).optional(),
    assignedGroupIds: z.array(z.string().trim().regex(VALID_ID_REGEX)).max(40).optional(),
    description: z.string().trim().max(1200).optional(),
    checklist: z.array(serviceChecklistItemSchema).max(60).optional(),
    status: z.enum(['Draft', 'Scheduled', 'Confirmed', 'Completed']).optional(),
    expectedUpdatedAt: z.string().trim().max(64).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.startTime && data.endTime && !isTimeRangeOrdered(data.startTime, data.endTime)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['endTime'],
        message: 'Service end time must be later than start time.',
      });
    }
  });

export const weeklyServiceChecklistToggleSchema = z.object({
  churchId: z.string().trim().regex(VALID_ID_REGEX, 'Invalid church workspace ID.'),
  serviceId: z.string().trim().regex(VALID_ID_REGEX, 'Invalid service ID.'),
  itemId: z.string().trim().regex(VALID_ID_REGEX, 'Invalid checklist item ID.'),
  expectedUpdatedAt: z.string().trim().max(64).optional(),
});

export const weeklyServiceChecklistAddSchema = z.object({
  churchId: z.string().trim().regex(VALID_ID_REGEX, 'Invalid church workspace ID.'),
  serviceId: z.string().trim().regex(VALID_ID_REGEX, 'Invalid service ID.'),
  label: z.string().trim().min(1, 'Checklist item label is required.').max(180),
  assignedGroupId: z.string().trim().max(128).refine((v) => !v || VALID_ID_REGEX.test(v), 'Invalid assigned group ID.').optional(),
  expectedUpdatedAt: z.string().trim().max(64).optional(),
});

export const groupCreateSchema = z.object({
  id: z.string().trim().regex(/^grp-[a-zA-Z0-9_-]{4,80}$/, 'Invalid group ID format.').optional(),
  churchId: z.string().trim().regex(VALID_ID_REGEX, 'Invalid church workspace ID.'),
  name: z.string().trim().min(2, 'Group name is required.').max(120),
  category: z.string().trim().min(1).max(80),
  description: z.string().trim().max(1000).optional().default(''),
  leaderId: z.string().trim().regex(VALID_ID_REGEX, 'Select a valid group leader.'),
  assistantLeaderId: z.string().trim().max(128).refine((v) => !v || VALID_ID_REGEX.test(v), 'Invalid assistant leader ID.').optional().default(''),
  memberIds: z.array(z.string().trim().regex(VALID_ID_REGEX)).max(250).optional().default([]),
  meetingSchedule: z.string().trim().max(200).optional().default(''),
});

export const groupUpdateSchema = z.object({
  churchId: z.string().trim().regex(VALID_ID_REGEX, 'Invalid church workspace ID.'),
  groupId: z.string().trim().regex(VALID_ID_REGEX, 'Invalid group ID.'),
  name: z.string().trim().min(2).max(120).optional(),
  category: z.string().trim().min(1).max(80).optional(),
  description: z.string().trim().max(1000).optional(),
  leaderId: z.string().trim().regex(VALID_ID_REGEX, 'Invalid group leader ID.').optional(),
  assistantLeaderId: z.string().trim().max(128).refine((v) => !v || VALID_ID_REGEX.test(v), 'Invalid assistant leader ID.').optional(),
  memberIds: z.array(z.string().trim().regex(VALID_ID_REGEX)).max(250).optional(),
  meetingSchedule: z.string().trim().max(200).optional(),
  status: z.enum(['Active', 'Archived']).optional(),
  expectedUpdatedAt: z.string().trim().max(64).optional(),
});

export const groupActivityCreateSchema = z
  .object({
    churchId: z.string().trim().regex(VALID_ID_REGEX, 'Invalid church workspace ID.'),
    groupId: z.string().trim().regex(VALID_ID_REGEX, 'Invalid group ID.'),
    title: z.string().trim().min(2, 'Activity title is required.').max(140),
    date: z.string().trim().refine(isValidIsoDate, 'Enter a valid activity date (YYYY-MM-DD).'),
    time: z.string().trim().refine(isValidTime24, 'Enter a valid activity start time (HH:MM).'),
    endTime: z.string().trim().refine(isValidTime24, 'Enter a valid activity end time (HH:MM).').optional(),
    venue: z.string().trim().max(160).optional().default(''),
    coordinatorId: z.string().trim().max(128).refine((v) => !v || VALID_ID_REGEX.test(v), 'Invalid coordinator ID.').optional().default(''),
    notes: z.string().trim().max(1000).optional().default(''),
    status: z.enum(['Scheduled', 'Completed']).optional().default('Scheduled'),
    expectedUpdatedAt: z.string().trim().max(64).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.endTime && !isTimeRangeOrdered(data.time, data.endTime)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['endTime'],
        message: 'Activity end time must be later than start time.',
      });
    }
  });

export const leaderCreateSchema = z.object({
  id: z.string().trim().regex(/^ldr-[a-zA-Z0-9_-]{4,80}$/, 'Invalid leader ID format.').optional(),
  churchId: z.string().trim().regex(VALID_ID_REGEX, 'Invalid church workspace ID.'),
  fullName: z.string().trim().min(2, 'Full name is required.').max(120),
  email: z.string().trim().max(254).refine((v) => !v || EMAIL_REGEX.test(v), 'Enter a valid email address.').optional().default(''),
  phone: z.string().trim().max(40).optional().default(''),
  avatarUrl: z.string().trim().optional().default('').refine((v) => isSafeImageSource(v), 'Invalid avatar image.'),
  permanentPosition: z.nativeEnum(PermanentPosition),
  customPositionTitle: z.string().trim().max(100).optional().default(''),
  reportsToId: z.string().trim().max(128).refine((v) => !v || VALID_ID_REGEX.test(v), 'Invalid supervisor ID.').optional().default(''),
  isGuest: z.boolean().optional().default(false),
  guestOrganization: z.string().trim().max(140).optional().default(''),
  groupIds: z.array(z.string().trim().regex(VALID_ID_REGEX)).max(100).optional().default([]),
  responsibilities: z.array(z.string().trim().min(1).max(160)).max(30).optional().default([]),
  bio: z.string().trim().max(800).optional().default(''),
  joinedDate: z.string().trim().refine(isValidIsoDate, 'Enter a valid joined date (YYYY-MM-DD).'),
  activeStatus: z.enum(['Active', 'On Leave', 'Visiting']).optional().default('Active'),
  linkedUid: z.string().trim().max(128).refine((v) => !v || VALID_ID_REGEX.test(v), 'Invalid linked user ID.').optional(),
});

export const leaderUpdateSchema = z.object({
  churchId: z.string().trim().regex(VALID_ID_REGEX, 'Invalid church workspace ID.'),
  leaderId: z.string().trim().regex(VALID_ID_REGEX, 'Invalid leader ID.'),
  fullName: z.string().trim().min(2).max(120).optional(),
  email: z.string().trim().max(254).refine((v) => !v || EMAIL_REGEX.test(v), 'Enter a valid email address.').optional(),
  phone: z.string().trim().max(40).optional(),
  avatarUrl: z.string().trim().refine((v) => isSafeImageSource(v), 'Invalid avatar image.').optional(),
  customPositionTitle: z.string().trim().max(100).optional(),
  reportsToId: z.string().trim().max(128).refine((v) => !v || VALID_ID_REGEX.test(v), 'Invalid supervisor ID.').optional(),
  guestOrganization: z.string().trim().max(140).optional(),
  groupIds: z.array(z.string().trim().regex(VALID_ID_REGEX)).max(100).optional(),
  responsibilities: z.array(z.string().trim().min(1).max(160)).max(30).optional(),
  bio: z.string().trim().max(800).optional(),
  joinedDate: z.string().trim().refine(isValidIsoDate, 'Enter a valid joined date (YYYY-MM-DD).').optional(),
  expectedUpdatedAt: z.string().trim().max(64).optional(),
});

export const operationalReportCreateSchema = z.object({
  churchId: z.string().trim().regex(VALID_ID_REGEX, 'Invalid church workspace ID.'),
  title: z.string().trim().min(2, 'Report title is required.').max(160),
  periodLabel: z.string().trim().min(2, 'Report period is required.').max(80),
});

export const operationalReportSchema = z.object({
  churchId: z.string().trim().regex(VALID_ID_REGEX, 'Invalid church workspace ID.'),
  title: z.string().trim().min(2).max(160),
  periodLabel: z.string().trim().min(2).max(80),
  status: z.enum(['Generated', 'Archived']),
  summaryMetrics: z
    .object({
      totalLeaders: z.number().int().min(0).max(100000),
      activeGroups: z.number().int().min(0).max(100000),
      totalServices: z.number().int().min(0).max(100000),
      servicesWithWeeklyLead: z.number().int().min(0).max(100000),
      serviceReadinessPct: z.number().int().min(0).max(100),
      totalTasks: z.number().int().min(0).max(1000000),
      completedTasks: z.number().int().min(0).max(1000000),
      overdueTasks: z.number().int().min(0).max(1000000),
      ackPendingTasks: z.number().int().min(0).max(1000000),
      upcomingEvents: z.number().int().min(0).max(100000),
      meetingsCount: z.number().int().min(0).max(100000),
    })
    .strict(),
});

export const notificationMarkReadSchema = z.object({
  churchId: z.string().trim().regex(VALID_ID_REGEX, 'Invalid church workspace ID.'),
  notificationIds: z
    .array(z.string().trim().regex(VALID_ID_REGEX, 'Invalid notification ID.'))
    .min(1, 'Provide at least one notification ID.')
    .max(100),
});

export const deniedAuditSchema = z.object({
  churchId: z.string().trim().regex(VALID_ID_REGEX, 'Invalid church workspace ID.'),
  targetCollection: z.string().trim().min(2).max(80),
  targetRecordId: z.string().trim().min(1).max(128),
  summary: z.string().trim().min(2).max(280),
});

export const workflowEventSchema = z.object({
  churchId: z.string().trim().regex(VALID_ID_REGEX, 'Invalid church workspace ID.'),
  workflowType: z.enum([
    'LEADER_ADDED',
    'GROUP_CREATED',
    'MONTHLY_PLAN_PUBLISHED',
    'SERVICE_CREATED',
    'EVENT_CREATED',
    'MEETING_CREATED',
  ]),
  recordId: z.string().trim().regex(VALID_ID_REGEX, 'Invalid record ID.'),
});


