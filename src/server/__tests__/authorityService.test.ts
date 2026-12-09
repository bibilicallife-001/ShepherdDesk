import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DelegationRecord,
  LeaderProfile,
  MonthlyServicePlan,
  PermanentPosition,
  TemporaryAppointmentType,
  WeeklyService,
} from '../../types/domain';
import {
  appointmentStatusUpdateSchema,
  delegationRevokeSchema,
} from '../../utils/validation';
import {
  AuthoritativeMemberContext,
  evaluateAppointmentPolicy,
  evaluateDelegationPolicy,
  evaluatePermanentPositionPolicy,
  restListCollection,
} from '../authorityService';

const CHURCH_ID = 'church-srv-01';

const overseerActor: AuthoritativeMemberContext = {
  uid: 'uid-overseer',
  churchId: CHURCH_ID,
  displayName: 'Pastor Daniel',
  permanentPosition: PermanentPosition.ChurchOverseer,
  status: 'Active',
  leaderId: 'ldr-overseer',
};

const assistantActor: AuthoritativeMemberContext = {
  uid: 'uid-ap',
  churchId: CHURCH_ID,
  displayName: 'Pastor Naomi',
  permanentPosition: PermanentPosition.AssistantPastor,
  status: 'Active',
  leaderId: 'ldr-ap',
};

const overseerLeader: LeaderProfile = {
  id: 'ldr-overseer',
  churchId: CHURCH_ID,
  linkedUid: 'uid-overseer',
  fullName: 'Pastor Daniel',
  email: 'daniel@example.org',
  phone: '',
  permanentPosition: PermanentPosition.ChurchOverseer,
  isGuest: false,
  groupIds: [],
  responsibilities: [],
  bio: '',
  joinedDate: '2026-01-01',
  activeStatus: 'Active',
  assignmentHistory: [],
};

const ministerLeader: LeaderProfile = {
  id: 'ldr-min',
  churchId: CHURCH_ID,
  linkedUid: 'uid-min',
  fullName: 'Minister Samuel',
  email: 'samuel@example.org',
  phone: '',
  permanentPosition: PermanentPosition.Minister,
  isGuest: false,
  groupIds: [],
  responsibilities: [],
  bio: '',
  joinedDate: '2026-01-01',
  activeStatus: 'Active',
  assignmentHistory: [],
};

const guestLeader: LeaderProfile = {
  ...ministerLeader,
  id: 'ldr-guest',
  linkedUid: 'uid-guest',
  fullName: 'Guest Speaker John',
  permanentPosition: PermanentPosition.Guest,
  isGuest: true,
};

const decPlan: MonthlyServicePlan = {
  id: 'plan-dec',
  churchId: CHURCH_ID,
  month: 12,
  year: 2026,
  theme: 'Thanksgiving',
  monthlyLeaderId: 'ldr-ap',
  monthlyLeaderUid: 'uid-ap',
  appointedById: 'ldr-overseer',
  delegatedWeeklyAuthority: false,
  allowGuestAppointmentByMonthlyLeader: false,
  publicationStatus: 'Published',
  notes: '',
  history: [],
};

const svcMorning: WeeklyService = {
  id: 'svc-1',
  churchId: CHURCH_ID,
  monthlyPlanId: 'plan-dec',
  weekNumber: 1,
  title: 'Sunday Morning Service',
  category: 'Sunday Service',
  date: '2026-12-06',
  startTime: '09:00',
  endTime: '11:00',
  venue: 'Sanctuary',
  monthlyLeaderId: 'ldr-ap',
  weeklyLeaderId: 'ldr-min',
  weeklyLeaderUid: 'uid-min',
  guestLeaderIds: [],
  assignedGroupIds: [],
  description: '',
  checklist: [],
  status: 'Scheduled',
  appointmentStatus: 'Confirmed',
};

const svcOverlapping: WeeklyService = {
  ...svcMorning,
  id: 'svc-2',
  title: 'Midday Overflow Service',
  startTime: '10:00',
  endTime: '12:00',
  weeklyLeaderId: undefined,
  weeklyLeaderUid: undefined,
};

const svcOutOfMonth: WeeklyService = {
  ...svcMorning,
  id: 'svc-3',
  date: '2027-01-03',
  weeklyLeaderId: undefined,
  weeklyLeaderUid: undefined,
};

describe('Server Authority Policy Evaluators (Phase 4)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('enforces Church Overseer exclusivity and Active status protection for permanent position governance', () => {
    const nonOverseer = evaluatePermanentPositionPolicy({
      actorPosition: PermanentPosition.AssistantPastor,
      targetLeader: ministerLeader,
      nextPosition: PermanentPosition.GroupLeader,
    });
    expect(nonOverseer.allowed).toBe(false);

    const promoteToOverseer = evaluatePermanentPositionPolicy({
      actorPosition: PermanentPosition.ChurchOverseer,
      targetLeader: ministerLeader,
      nextPosition: PermanentPosition.ChurchOverseer,
    });
    expect(promoteToOverseer.allowed).toBe(false);

    const deactivateOverseer = evaluatePermanentPositionPolicy({
      actorPosition: PermanentPosition.ChurchOverseer,
      targetLeader: overseerLeader,
      nextPosition: PermanentPosition.ChurchOverseer,
      nextActiveStatus: 'On Leave',
    });
    expect(deactivateOverseer.allowed).toBe(false);

    const validPromotion = evaluatePermanentPositionPolicy({
      actorPosition: PermanentPosition.ChurchOverseer,
      targetLeader: ministerLeader,
      nextPosition: PermanentPosition.AssistantPastor,
    });
    expect(validPromotion.allowed).toBe(true);
  });

  it('rejects Monthly/Weekly appointments that violate Overseer exclusivity, month bounds, or overlap rules', () => {
    const nonOverseerMonthly = evaluateAppointmentPolicy({
      actor: assistantActor,
      appointmentType: TemporaryAppointmentType.MonthlyServiceLeader,
      targetLeader: ministerLeader,
      plan: decPlan,
      allServices: [svcMorning],
      appointments: [],
      delegations: [],
    });
    expect(nonOverseerMonthly.allowed).toBe(false);
    expect(nonOverseerMonthly.code).toBe('OVERSEER_REQUIRED');

    const guestWeekly = evaluateAppointmentPolicy({
      actor: overseerActor,
      appointmentType: TemporaryAppointmentType.WeeklyServiceLeader,
      targetLeader: guestLeader,
      plan: decPlan,
      service: svcOverlapping,
      allServices: [svcMorning, svcOverlapping],
      appointments: [],
      delegations: [],
    });
    expect(guestWeekly.allowed).toBe(false);
    expect(guestWeekly.code).toBe('GUEST_INELIGIBLE');

    const outOfMonth = evaluateAppointmentPolicy({
      actor: overseerActor,
      appointmentType: TemporaryAppointmentType.WeeklyServiceLeader,
      targetLeader: ministerLeader,
      plan: decPlan,
      service: svcOutOfMonth,
      allServices: [svcMorning, svcOutOfMonth],
      appointments: [],
      delegations: [],
    });
    expect(outOfMonth.allowed).toBe(false);
    expect(outOfMonth.code).toBe('OUT_OF_MONTH_SCOPE');

    const overlapping = evaluateAppointmentPolicy({
      actor: overseerActor,
      appointmentType: TemporaryAppointmentType.WeeklyServiceLeader,
      targetLeader: ministerLeader,
      plan: decPlan,
      service: svcOverlapping,
      allServices: [svcMorning, svcOverlapping],
      appointments: [],
      delegations: [],
    });
    expect(overlapping.allowed).toBe(false);
    expect(overlapping.code).toBe('SCHEDULE_CONFLICT');
  });

  it('blocks self-delegation, guest delegation, inactive delegatees, missing church scope, and subdelegation bypasses', () => {
    const selfDelegation = evaluateDelegationPolicy({
      actor: overseerActor,
      delegateeLeader: { ...ministerLeader, linkedUid: overseerActor.uid },
      authorities: ['ASSIGN_TASKS'],
      scopeType: 'Church-wide',
      canSubdelegate: false,
      overseerApprovedSubdelegation: false,
      delegations: [],
    });
    expect(selfDelegation.allowed).toBe(false);
    expect(selfDelegation.code).toBe('SELF_DELEGATION_FORBIDDEN');

    const guestDelegation = evaluateDelegationPolicy({
      actor: overseerActor,
      delegateeLeader: guestLeader,
      authorities: ['ASSIGN_TASKS'],
      scopeType: 'Service',
      scopeId: 'svc-1',
      scopeExistsInChurch: true,
      canSubdelegate: false,
      overseerApprovedSubdelegation: false,
      delegations: [],
    });
    expect(guestDelegation.allowed).toBe(false);
    expect(guestDelegation.code).toBe('GUEST_DELEGATION_FORBIDDEN');

    const inactiveMemberDelegation = evaluateDelegationPolicy({
      actor: overseerActor,
      delegateeLeader: ministerLeader,
      delegateeMemberStatus: 'Suspended',
      authorities: ['ASSIGN_TASKS'],
      scopeType: 'Church-wide',
      canSubdelegate: false,
      overseerApprovedSubdelegation: false,
      delegations: [],
    });
    expect(inactiveMemberDelegation.allowed).toBe(false);
    expect(inactiveMemberDelegation.code).toBe('DELEGATEE_INACTIVE');

    const crossChurchScope = evaluateDelegationPolicy({
      actor: overseerActor,
      delegateeLeader: ministerLeader,
      delegateeMemberStatus: 'Active',
      authorities: ['ASSIGN_TASKS'],
      scopeType: 'Service',
      scopeId: 'foreign-church-svc',
      scopeExistsInChurch: false,
      canSubdelegate: false,
      overseerApprovedSubdelegation: false,
      delegations: [],
    });
    expect(crossChurchScope.allowed).toBe(false);
    expect(crossChurchScope.code).toBe('SCOPE_NOT_FOUND');

    const existingDelegation: DelegationRecord = {
      id: 'del-existing',
      churchId: CHURCH_ID,
      delegatorLeaderId: 'ldr-overseer',
      delegatorUid: 'uid-overseer',
      delegatorName: 'Pastor Daniel',
      delegateeLeaderId: 'ldr-ap',
      delegateeUid: 'uid-ap',
      delegateeName: 'Pastor Naomi',
      authority: 'APPOINT_WEEKLY_LEADERS',
      authorities: ['APPOINT_WEEKLY_LEADERS'],
      scopeType: 'Monthly Cycle',
      scopeId: 'plan-dec',
      scopeLabel: 'December 2026',
      startDate: '2026-12-01',
      expiryDate: '2026-12-31',
      status: 'Active',
      canSubdelegate: false,
      overseerApprovedSubdelegation: false,
      notes: '',
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
      createdByUid: 'uid-overseer',
    };

    const blockedSub = evaluateDelegationPolicy({
      actor: assistantActor,
      delegateeLeader: ministerLeader,
      authorities: ['APPOINT_WEEKLY_LEADERS'],
      scopeType: 'Monthly Cycle',
      scopeId: 'plan-dec',
      scopeExistsInChurch: true,
      canSubdelegate: true,
      overseerApprovedSubdelegation: false,
      delegations: [existingDelegation],
      todayIso: '2026-12-10',
    });
    expect(blockedSub.allowed).toBe(false);
    expect(blockedSub.code).toBe('SUBDELEGATION_FORBIDDEN');

    const mismatchedFlagSub = evaluateDelegationPolicy({
      actor: assistantActor,
      delegateeLeader: ministerLeader,
      authorities: ['APPOINT_WEEKLY_LEADERS'],
      scopeType: 'Monthly Cycle',
      scopeId: 'plan-dec',
      scopeExistsInChurch: true,
      canSubdelegate: false,
      overseerApprovedSubdelegation: false,
      delegations: [{ ...existingDelegation, overseerApprovedSubdelegation: true, canSubdelegate: false }],
      todayIso: '2026-12-10',
    });
    expect(mismatchedFlagSub.allowed).toBe(false);
    expect(mismatchedFlagSub.code).toBe('AUTHORITY_EXCEEDS_SCOPE');

    const exceedingExpirySub = evaluateDelegationPolicy({
      actor: assistantActor,
      delegateeLeader: ministerLeader,
      authorities: ['APPOINT_WEEKLY_LEADERS'],
      scopeType: 'Monthly Cycle',
      scopeId: 'plan-dec',
      expiryDate: '2027-01-15',
      scopeExistsInChurch: true,
      canSubdelegate: false,
      overseerApprovedSubdelegation: false,
      delegations: [{ ...existingDelegation, overseerApprovedSubdelegation: true, canSubdelegate: true }],
      todayIso: '2026-12-10',
    });
    expect(exceedingExpirySub.allowed).toBe(false);
    expect(exceedingExpirySub.code).toBe('AUTHORITY_EXCEEDS_SCOPE');
  });

  it('validates appointment status transitions and delegation revocation payloads strictly', () => {
    expect(
      appointmentStatusUpdateSchema.safeParse({
        churchId: CHURCH_ID,
        appointmentId: 'appt-1',
        status: 'Active',
      }).success
    ).toBe(false);

    expect(
      appointmentStatusUpdateSchema.safeParse({
        churchId: '../other-church',
        appointmentId: 'appt-1',
        status: 'Revoked',
      }).success
    ).toBe(false);

    expect(
      appointmentStatusUpdateSchema.safeParse({
        churchId: CHURCH_ID,
        appointmentId: 'appt-1',
        status: 'Revoked',
        reason: 'Ended by Church Overseer',
      }).success
    ).toBe(true);

    expect(
      delegationRevokeSchema.safeParse({
        churchId: CHURCH_ID,
        delegationId: 'bad/id',
      }).success
    ).toBe(false);
  });

  it('throws OnboardingApiError instead of returning empty arrays when Firestore REST list fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 403,
        text: async () => 'PERMISSION_DENIED',
      })
    );

    await expect(restListCollection(`churches/${CHURCH_ID}/delegations`, 'token')).rejects.toMatchObject({
      status: 403,
      code: 'PERMISSION_DENIED',
    });
  });
});

