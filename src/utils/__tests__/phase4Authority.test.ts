import { describe, expect, it } from 'vitest';
import {
  Announcement,
  CalendarEvent,
  DelegationRecord,
  DemoRole,
  LeadershipAppointment,
  MinistryTask,
  MonthlyServicePlan,
  PERMANENT_HIERARCHY_TIERS,
  PermanentPosition,
  TaskPriority,
  TaskStatus,
  TemporaryAppointmentType,
  WeeklyService,
  getPermanentPositionTierLevel,
} from '../../types/domain';
import {
  canAppointWeeklyLeaderInScope,
  canAssignPermanentPosition,
  canDelegateAuthority,
  computeEffectiveWorkspaceCapabilities,
  filterAnnouncementsForViewer,
  filterCalendarEventsForViewer,
  filterServicesForViewer,
  filterTasksForViewer,
  getEffectiveDelegationStatus,
  getLeadershipAuthorityMatrix,
  isGuestOnlyForService,
  isGuestRoutePermitted,
} from '../permissions';
import {
  findWeeklyServiceLeaderConflict,
  isDateInMonthYear,
  isDelegationCurrentlyActive,
} from '../validation';

const CHURCH_ID = 'church-phase4-01';

const basePlan: MonthlyServicePlan = {
  id: 'plan-2026-12',
  churchId: CHURCH_ID,
  month: 12,
  year: 2026,
  theme: 'December Covenant Month',
  monthlyLeaderId: 'leader-minister-1',
  monthlyLeaderUid: 'uid-minister-1',
  appointedById: 'leader-overseer-1',
  delegatedWeeklyAuthority: false,
  allowGuestAppointmentByMonthlyLeader: false,
  publicationStatus: 'Published',
  notes: '',
  history: [],
};

const sundayMorning: WeeklyService = {
  id: 'svc-sun-1',
  churchId: CHURCH_ID,
  monthlyPlanId: basePlan.id,
  weekNumber: 1,
  title: 'Sunday Morning Worship',
  category: 'Sunday Service',
  date: '2026-12-06',
  startTime: '09:00',
  endTime: '11:00',
  venue: 'Main Sanctuary',
  monthlyLeaderId: 'leader-minister-1',
  monthlyLeaderUid: 'uid-minister-1',
  weeklyLeaderId: 'leader-team-1',
  weeklyLeaderUid: 'uid-team-1',
  guestLeaderIds: ['leader-guest-1'],
  guestLeaderUids: ['uid-guest-1'],
  assignedGroupIds: ['grp-worship'],
  description: '',
  checklist: [],
  status: 'Scheduled',
  appointmentStatus: 'Confirmed',
};

const sundayOverlapping: WeeklyService = {
  ...sundayMorning,
  id: 'svc-sun-2',
  title: 'Sunday Youth Fellowship',
  startTime: '10:30',
  endTime: '12:00',
  weeklyLeaderId: undefined,
  weeklyLeaderUid: undefined,
  guestLeaderIds: [],
  guestLeaderUids: [],
};

const sundayNonOverlapping: WeeklyService = {
  ...sundayMorning,
  id: 'svc-sun-3',
  title: 'Sunday Evening Prayer',
  startTime: '17:00',
  endTime: '18:30',
  weeklyLeaderId: undefined,
  weeklyLeaderUid: undefined,
  guestLeaderIds: [],
  guestLeaderUids: [],
};

describe('Phase 4 — Six-Tier Permanent Hierarchy & Church Overseer Supremacy', () => {
  it('defines the canonical six-tier hierarchy with Church Overseer at Tier 1', () => {
    expect(PERMANENT_HIERARCHY_TIERS).toHaveLength(6);
    expect(PERMANENT_HIERARCHY_TIERS.map((t) => t.position)).toEqual([
      PermanentPosition.ChurchOverseer,
      PermanentPosition.AssistantPastor,
      PermanentPosition.Minister,
      PermanentPosition.GroupLeader,
      PermanentPosition.TeamLeader,
      PermanentPosition.TeamMember,
    ]);
    expect(getPermanentPositionTierLevel(PermanentPosition.ChurchOverseer)).toBe(1);
    expect(getPermanentPositionTierLevel(PermanentPosition.TeamMember)).toBe(6);
  });

  it('prevents non-Overseers from assigning positions and protects Church Overseer from demotion or silent promotion', () => {
    expect(
      canAssignPermanentPosition({
        actorPosition: PermanentPosition.AssistantPastor,
        currentTargetPosition: PermanentPosition.TeamMember,
        nextPosition: PermanentPosition.GroupLeader,
      }).allowed
    ).toBe(false);

    expect(
      canAssignPermanentPosition({
        actorPosition: PermanentPosition.ChurchOverseer,
        currentTargetPosition: PermanentPosition.ChurchOverseer,
        nextPosition: PermanentPosition.AssistantPastor,
      }).allowed
    ).toBe(false);

    expect(
      canAssignPermanentPosition({
        actorPosition: PermanentPosition.ChurchOverseer,
        currentTargetPosition: PermanentPosition.AssistantPastor,
        nextPosition: PermanentPosition.ChurchOverseer,
      }).allowed
    ).toBe(false);

    expect(
      canAssignPermanentPosition({
        actorPosition: PermanentPosition.ChurchOverseer,
        currentTargetPosition: PermanentPosition.ChurchOverseer,
        nextPosition: PermanentPosition.ChurchOverseer,
        nextActiveStatus: 'On Leave',
      }).allowed
    ).toBe(false);

    expect(
      canAssignPermanentPosition({
        actorPosition: PermanentPosition.ChurchOverseer,
        currentTargetPosition: PermanentPosition.TeamMember,
        nextPosition: PermanentPosition.GroupLeader,
      }).allowed
    ).toBe(true);
  });
});

describe('Phase 4 — Weekly Month Bounds & Overlapping Service Conflict Detection', () => {
  it('validates that weekly services belong to the assigned monthly plan year and month', () => {
    expect(isDateInMonthYear('2026-12-06', 12, 2026)).toBe(true);
    expect(isDateInMonthYear('2026-11-30', 12, 2026)).toBe(false);
    expect(isDateInMonthYear('2027-01-03', 12, 2026)).toBe(false);
  });

  it('blocks appointing the same Weekly Service Leader to overlapping same-day services while allowing non-overlapping services', () => {
    const conflict = findWeeklyServiceLeaderConflict({
      candidateLeaderId: 'leader-team-1',
      targetService: sundayOverlapping,
      allServices: [sundayMorning, sundayOverlapping, sundayNonOverlapping],
      appointments: [],
    });
    expect(conflict.hasConflict).toBe(true);
    expect(conflict.conflictingService?.id).toBe(sundayMorning.id);

    const noConflict = findWeeklyServiceLeaderConflict({
      candidateLeaderId: 'leader-team-1',
      targetService: sundayNonOverlapping,
      allServices: [sundayMorning, sundayOverlapping, sundayNonOverlapping],
      appointments: [],
    });
    expect(noConflict.hasConflict).toBe(false);
  });
});

describe('Phase 4 — Scoped Delegation, Expiry, Immediate Revocation & Anti-Subdelegation', () => {
  const activeWeeklyDelegation: DelegationRecord = {
    id: 'del-1',
    churchId: CHURCH_ID,
    delegatorLeaderId: 'leader-overseer-1',
    delegatorUid: 'uid-overseer-1',
    delegatorName: 'Pastor Daniel',
    delegateeLeaderId: 'leader-minister-1',
    delegateeUid: 'uid-minister-1',
    delegateeName: 'Minister Grace',
    authority: 'APPOINT_WEEKLY_LEADERS',
    authorities: ['APPOINT_WEEKLY_LEADERS'],
    scopeType: 'Monthly Cycle',
    scopeId: basePlan.id,
    scopeLabel: 'December 2026',
    startDate: '2026-12-01',
    expiryDate: '2026-12-31',
    status: 'Active',
    canSubdelegate: false,
    overseerApprovedSubdelegation: false,
    notes: '',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    createdByUid: 'uid-overseer-1',
  };

  it('grants scoped delegation before expiry, disables it automatically after expiry, and disables immediately on revocation', () => {
    expect(isDelegationCurrentlyActive(activeWeeklyDelegation, '2026-12-15')).toBe(true);
    expect(getEffectiveDelegationStatus(activeWeeklyDelegation, '2026-12-15')).toBe('Active');

    expect(
      canAppointWeeklyLeaderInScope({
        permanentPosition: PermanentPosition.Minister,
        uid: 'uid-minister-1',
        leaderId: 'leader-minister-1',
        plan: basePlan,
        appointments: [],
        delegations: [activeWeeklyDelegation],
        todayIso: '2026-12-15',
      })
    ).toBe(true);

    // Expired on 2027-01-01
    expect(isDelegationCurrentlyActive(activeWeeklyDelegation, '2027-01-01')).toBe(false);
    expect(getEffectiveDelegationStatus(activeWeeklyDelegation, '2027-01-01')).toBe('Expired');
    expect(
      canAppointWeeklyLeaderInScope({
        permanentPosition: PermanentPosition.Minister,
        uid: 'uid-minister-1',
        leaderId: 'leader-minister-1',
        plan: basePlan,
        appointments: [],
        delegations: [activeWeeklyDelegation],
        todayIso: '2027-01-01',
      })
    ).toBe(false);

    // Immediately revoked
    const revoked: DelegationRecord = {
      ...activeWeeklyDelegation,
      status: 'Revoked',
      revokedAt: '2026-12-15',
    };
    const capsAfterRevoke = computeEffectiveWorkspaceCapabilities({
      role: DemoRole.Minister,
      permanentPosition: PermanentPosition.Minister,
      uid: 'uid-minister-1',
      leaderId: 'leader-minister-1',
      monthlyPlans: [basePlan],
      services: [sundayMorning],
      appointments: [],
      delegations: [revoked],
      todayIso: '2026-12-15',
    });
    expect(capsAfterRevoke.canAppointWeeklyLeader).toBe(false);
  });

  it('prevents subdelegation unless explicitly approved by Church Overseer', () => {
    const blockedSubdelegation = canDelegateAuthority({
      permanentPosition: PermanentPosition.Minister,
      uid: 'uid-minister-1',
      leaderId: 'leader-minister-1',
      authority: 'APPOINT_WEEKLY_LEADERS',
      scopeType: 'Monthly Cycle',
      scopeId: basePlan.id,
      requestedSubdelegate: true,
      delegations: [activeWeeklyDelegation],
      todayIso: '2026-12-15',
    });
    expect(blockedSubdelegation.allowed).toBe(false);

    // Inverted startDate > expiryDate must never authorize
    expect(
      isDelegationCurrentlyActive(
        { ...activeWeeklyDelegation, startDate: '2026-12-31', expiryDate: '2026-12-01' },
        '2026-12-15'
      )
    ).toBe(false);

    // Requires BOTH canSubdelegate and overseerApprovedSubdelegation, plus bounded expiry
    expect(
      canDelegateAuthority({
        permanentPosition: PermanentPosition.Minister,
        uid: 'uid-minister-1',
        leaderId: 'leader-minister-1',
        authority: 'APPOINT_WEEKLY_LEADERS',
        scopeType: 'Monthly Cycle',
        scopeId: basePlan.id,
        requestedSubdelegate: true,
        delegations: [{ ...activeWeeklyDelegation, overseerApprovedSubdelegation: true, canSubdelegate: false }],
        todayIso: '2026-12-15',
      }).allowed
    ).toBe(false);

    const approvedRecord: DelegationRecord = {
      ...activeWeeklyDelegation,
      canSubdelegate: true,
      overseerApprovedSubdelegation: true,
    };
    expect(
      canDelegateAuthority({
        permanentPosition: PermanentPosition.Minister,
        uid: 'uid-minister-1',
        leaderId: 'leader-minister-1',
        authority: 'APPOINT_WEEKLY_LEADERS',
        scopeType: 'Monthly Cycle',
        scopeId: basePlan.id,
        requestedSubdelegate: true,
        requestedExpiryDate: '2027-02-01',
        delegations: [approvedRecord],
        todayIso: '2026-12-15',
      }).allowed
    ).toBe(false);

    const approvedSubdelegation = canDelegateAuthority({
      permanentPosition: PermanentPosition.Minister,
      uid: 'uid-minister-1',
      leaderId: 'leader-minister-1',
      authority: 'APPOINT_WEEKLY_LEADERS',
      scopeType: 'Monthly Cycle',
      scopeId: basePlan.id,
      requestedSubdelegate: true,
      requestedExpiryDate: '2026-12-28',
      delegations: [approvedRecord],
      todayIso: '2026-12-15',
    });
    expect(approvedSubdelegation.allowed).toBe(true);
  });
});

describe('Phase 4 — Strict Visiting Guest Leader Isolation & Authority Matrix', () => {
  const guestAppointment: LeadershipAppointment = {
    id: 'appt-guest-1',
    churchId: CHURCH_ID,
    appointmentType: TemporaryAppointmentType.GuestLeader,
    targetLeaderId: 'leader-guest-1',
    targetLeaderName: 'Evangelist Ruth',
    targetUid: 'uid-guest-1',
    planId: basePlan.id,
    serviceId: sundayMorning.id,
    delegatedWeeklyAuthority: false,
    allowGuestAppointment: false,
    appointedByUid: 'uid-overseer-1',
    appointedByName: 'Pastor Daniel',
    validFrom: '2026-12-01',
    validUntil: '2026-12-07',
    status: 'Active',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    createdByUid: 'uid-overseer-1',
  };

  it('isolates Guests from church-wide routes, unrelated services, church tasks, and general announcements', () => {
    expect(isGuestRoutePermitted(PermanentPosition.Guest, 'leadership')).toBe(false);
    expect(isGuestRoutePermitted(PermanentPosition.Guest, 'monthly-planning')).toBe(false);
    expect(isGuestRoutePermitted(PermanentPosition.Guest, 'groups')).toBe(false);
    expect(isGuestRoutePermitted(PermanentPosition.Guest, 'reports')).toBe(false);
    expect(isGuestRoutePermitted(PermanentPosition.Guest, 'services')).toBe(true);

    const visibleServices = filterServicesForViewer({
      services: [sundayMorning, sundayOverlapping],
      permanentPosition: PermanentPosition.Guest,
      uid: 'uid-guest-1',
      leaderId: 'leader-guest-1',
      appointments: [guestAppointment],
      todayIso: '2026-12-06',
    });
    expect(visibleServices.map((s) => s.id)).toEqual([sundayMorning.id]);

    // Loses service access immediately after expiry date
    const visibleAfterExpiry = filterServicesForViewer({
      services: [sundayMorning, sundayOverlapping],
      permanentPosition: PermanentPosition.Guest,
      uid: 'uid-guest-1',
      leaderId: 'leader-guest-1',
      appointments: [guestAppointment],
      todayIso: '2026-12-09',
    });
    expect(visibleAfterExpiry).toHaveLength(0);

    // Loses access immediately upon revocation
    expect(
      isGuestOnlyForService({
        permanentPosition: PermanentPosition.Guest,
        uid: 'uid-guest-1',
        leaderId: 'leader-guest-1',
        service: sundayMorning,
        appointments: [{ ...guestAppointment, status: 'Revoked' }],
        todayIso: '2026-12-06',
      })
    ).toBe(false);

    const guestTask: MinistryTask = {
      id: 't-guest',
      churchId: CHURCH_ID,
      title: 'Send sermon scripture notes',
      description: '',
      assigneeId: 'leader-guest-1',
      assigneeUid: 'uid-guest-1',
      assigningLeaderId: 'leader-overseer-1',
      serviceId: sundayMorning.id,
      createdAt: '2026-12-02',
      deadline: '2026-12-05',
      priority: TaskPriority.Medium,
      status: TaskStatus.NotStarted,
      notes: '',
      history: [],
    };
    const internalTask: MinistryTask = {
      ...guestTask,
      id: 't-internal',
      assigneeId: 'leader-team-1',
      assigneeUid: 'uid-team-1',
    };
    expect(
      filterTasksForViewer({
        tasks: [guestTask, internalTask],
        permanentPosition: PermanentPosition.Guest,
        uid: 'uid-guest-1',
        leaderId: 'leader-guest-1',
        assignedServiceIds: new Set([sundayMorning.id]),
      }).map((t) => t.id)
    ).toEqual(['t-guest']);

    const guestEvt: CalendarEvent = {
      id: 'evt-guest',
      churchId: CHURCH_ID,
      title: 'Sunday Worship Service',
      type: 'Regular Service',
      date: '2026-12-06',
      startTime: '09:00',
      endTime: '11:00',
      venue: 'Main Sanctuary',
      organizerId: 'leader-overseer-1',
      relatedServiceId: sundayMorning.id,
      description: '',
    };
    const internalEvt: CalendarEvent = {
      ...guestEvt,
      id: 'evt-internal',
      relatedServiceId: sundayOverlapping.id,
    };
    expect(
      filterCalendarEventsForViewer({
        events: [guestEvt, internalEvt],
        permanentPosition: PermanentPosition.Guest,
        uid: 'uid-guest-1',
        leaderId: 'leader-guest-1',
        assignedServiceIds: new Set([sundayMorning.id]),
      }).map((e) => e.id)
    ).toEqual(['evt-guest']);

    const churchWideAnn: Announcement = {
      id: 'ann-all',
      churchId: CHURCH_ID,
      title: 'Elders Financial Briefing',
      body: '',
      authorId: 'leader-overseer-1',
      audience: 'All Church Leadership',
      status: 'Published',
      publishDate: '2026-12-01',
      isPinned: false,
      createdAt: '2026-12-01',
    };
    const targetedAnn: Announcement = {
      ...churchWideAnn,
      id: 'ann-guest',
      title: 'Guest Arrival Logistics',
      audience: 'Selected Leaders',
      targetLeaderIds: ['leader-guest-1'],
      targetLeaderUids: ['uid-guest-1'],
    };
    const otherLeaderAnn: Announcement = {
      ...churchWideAnn,
      id: 'ann-other',
      title: 'Internal Selected Leaders Note',
      audience: 'Selected Leaders',
      targetLeaderIds: ['leader-team-1'],
      targetLeaderUids: ['uid-team-1'],
    };
    expect(
      filterAnnouncementsForViewer({
        announcements: [churchWideAnn, targetedAnn, otherLeaderAnn],
        permanentPosition: PermanentPosition.Guest,
        uid: 'uid-guest-1',
        leaderId: 'leader-guest-1',
      }).map((a) => a.id)
    ).toEqual(['ann-guest']);
  });

  it('publishes a complete 9-row Leadership Authority Matrix covering 6 permanent tiers, temporary roles, and Guest Leader', () => {
    const matrix = getLeadershipAuthorityMatrix();
    expect(matrix).toHaveLength(9);
    expect(matrix[0].roleLabel).toContain('Church Overseer');
    expect(matrix[8].roleLabel).toContain('Guest Leader');
  });

  it('denies formal authority delegation for Group Leader and Team Leader despite canAssignTasks, and enforces Minister scope bounds', () => {
    const groupCaps = computeEffectiveWorkspaceCapabilities({
      role: DemoRole.GroupLeader,
      permanentPosition: PermanentPosition.GroupLeader,
      uid: 'uid-group-1',
      leaderId: 'leader-group-1',
      monthlyPlans: [basePlan],
      services: [sundayMorning],
      appointments: [],
      delegations: [],
    });
    expect(groupCaps.canAssignTasks).toBe(true);

    expect(
      canDelegateAuthority({
        permanentPosition: PermanentPosition.GroupLeader,
        uid: 'uid-group-1',
        leaderId: 'leader-group-1',
        authority: 'ASSIGN_TASKS',
        scopeType: 'Ministry Group',
        scopeId: 'grp-1',
        delegations: [],
      }).allowed
    ).toBe(false);

    expect(
      canDelegateAuthority({
        permanentPosition: PermanentPosition.TeamLeader,
        uid: 'uid-team-1',
        leaderId: 'leader-team-1',
        authority: 'ASSIGN_TASKS',
        scopeType: 'Service',
        scopeId: sundayMorning.id,
        delegations: [],
      }).allowed
    ).toBe(false);

    // Minister cannot delegate Church-wide or PUBLISH_ANNOUNCEMENTS, but can delegate ASSIGN_TASKS within Ministry Group
    expect(
      canDelegateAuthority({
        permanentPosition: PermanentPosition.Minister,
        uid: 'uid-minister-1',
        leaderId: 'leader-minister-1',
        authority: 'ASSIGN_TASKS',
        scopeType: 'Church-wide',
        delegations: [],
      }).allowed
    ).toBe(false);

    expect(
      canDelegateAuthority({
        permanentPosition: PermanentPosition.Minister,
        uid: 'uid-minister-1',
        leaderId: 'leader-minister-1',
        authority: 'PUBLISH_ANNOUNCEMENTS',
        scopeType: 'Ministry Group',
        scopeId: 'grp-1',
        delegations: [],
      }).allowed
    ).toBe(false);

    expect(
      canDelegateAuthority({
        permanentPosition: PermanentPosition.Minister,
        uid: 'uid-minister-1',
        leaderId: 'leader-minister-1',
        authority: 'ASSIGN_TASKS',
        scopeType: 'Ministry Group',
        scopeId: 'grp-1',
        delegations: [],
      }).allowed
    ).toBe(true);

    // Assistant Pastor may delegate operational authorities Church-wide, excluding governance authorities
    expect(
      canDelegateAuthority({
        permanentPosition: PermanentPosition.AssistantPastor,
        uid: 'uid-ap-1',
        leaderId: 'leader-ap-1',
        authority: 'PUBLISH_ANNOUNCEMENTS',
        scopeType: 'Church-wide',
        delegations: [],
      }).allowed
    ).toBe(true);
  });
});
