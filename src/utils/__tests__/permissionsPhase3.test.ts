import { describe, expect, it } from 'vitest';
import {
  DemoRole,
  LeadershipAppointment,
  MonthlyServicePlan,
  PermanentPosition,
  TemporaryAppointmentType,
  WeeklyService,
} from '../../types/domain';
import {
  canAppointGuestLeaderInScope,
  canAppointWeeklyLeaderInScope,
  canEditServiceInScope,
  canManageGroupInScope,
  canManageMonthlyPlanInScope,
  computeEffectiveWorkspaceCapabilities,
  getRoleCapabilities,
  isGuestOnlyForService,
} from '../permissions';

const CHURCH_ID = 'church-alpha-01';

const basePlan: MonthlyServicePlan = {
  id: 'plan-dec',
  churchId: CHURCH_ID,
  month: 12,
  year: 2026,
  theme: 'December Thanksgiving',
  monthlyLeaderId: 'leader-ap-1',
  monthlyLeaderUid: 'uid-ap-1',
  appointedById: 'leader-overseer',
  delegatedWeeklyAuthority: false,
  allowGuestAppointmentByMonthlyLeader: false,
  publicationStatus: 'Published',
  notes: '',
  history: [],
};

const baseService: WeeklyService = {
  id: 'svc-week-1',
  churchId: CHURCH_ID,
  monthlyPlanId: 'plan-dec',
  weekNumber: 1,
  title: 'First Sunday Service',
  category: 'Sunday Service',
  date: '2026-12-06',
  startTime: '09:00',
  endTime: '11:00',
  venue: 'Main Sanctuary',
  monthlyLeaderId: 'leader-ap-1',
  monthlyLeaderUid: 'uid-ap-1',
  weeklyLeaderId: 'leader-wk-1',
  weeklyLeaderUid: 'uid-wk-1',
  guestLeaderIds: ['leader-guest-1'],
  guestLeaderUids: ['uid-guest-1'],
  assignedGroupIds: ['grp-worship'],
  description: '',
  checklist: [],
  status: 'Scheduled',
  appointmentStatus: 'Confirmed',
};

const activeMonthlyAppt: LeadershipAppointment = {
  id: 'appt-m-1',
  churchId: CHURCH_ID,
  appointmentType: TemporaryAppointmentType.MonthlyServiceLeader,
  targetLeaderId: 'leader-ap-1',
  targetLeaderName: 'Assistant Pastor',
  targetUid: 'uid-ap-1',
  planId: 'plan-dec',
  month: 12,
  year: 2026,
  delegatedWeeklyAuthority: true,
  allowGuestAppointment: true,
  appointedByUid: 'uid-overseer',
  appointedByName: 'Overseer',
  validFrom: '2026-12-01',
  status: 'Active',
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  createdByUid: 'uid-overseer',
};

describe('Phase 3 Scoped RBAC, Delegation & Revocation Enforcement', () => {
  it('denies weekly and guest leader appointment to Assistant Pastor and Minister by default', () => {
    const apCaps = getRoleCapabilities(DemoRole.AssistantPastor);
    const minCaps = getRoleCapabilities(DemoRole.Minister);
    expect(apCaps.canAppointMonthlyLeader).toBe(false);
    expect(apCaps.canAppointWeeklyLeader).toBe(false);
    expect(apCaps.canRevokeDelegations).toBe(false);
    expect(apCaps.canEditChurchSettings).toBe(false);
    expect(minCaps.canAppointMonthlyLeader).toBe(false);
    expect(minCaps.canAppointWeeklyLeader).toBe(false);
    expect(minCaps.canCreateLeader).toBe(false);
  });

  it('prevents an assigned Monthly Leader from appointing Weekly or Guest leaders without explicit delegation', () => {
    expect(
      canManageMonthlyPlanInScope({
        permanentPosition: PermanentPosition.AssistantPastor,
        uid: 'uid-ap-1',
        leaderId: 'leader-ap-1',
        plan: basePlan,
        appointments: [],
        todayIso: '2026-12-10',
      })
    ).toBe(true);

    expect(
      canAppointWeeklyLeaderInScope({
        permanentPosition: PermanentPosition.AssistantPastor,
        uid: 'uid-ap-1',
        leaderId: 'leader-ap-1',
        plan: basePlan,
        appointments: [],
        todayIso: '2026-12-10',
      })
    ).toBe(false);

    expect(
      canAppointGuestLeaderInScope({
        permanentPosition: PermanentPosition.AssistantPastor,
        uid: 'uid-ap-1',
        leaderId: 'leader-ap-1',
        plan: basePlan,
        appointments: [],
        todayIso: '2026-12-10',
      })
    ).toBe(false);
  });

  it('grants weekly/guest authority only when delegated flags and active appointment agree, and revokes immediately', () => {
    const delegatedPlan: MonthlyServicePlan = {
      ...basePlan,
      delegatedWeeklyAuthority: true,
      allowGuestAppointmentByMonthlyLeader: true,
    };

    expect(
      canAppointWeeklyLeaderInScope({
        permanentPosition: PermanentPosition.Minister,
        uid: 'uid-ap-1',
        leaderId: 'leader-ap-1',
        plan: delegatedPlan,
        appointments: [activeMonthlyAppt],
        todayIso: '2026-12-10',
      })
    ).toBe(true);

    expect(
      canAppointGuestLeaderInScope({
        permanentPosition: PermanentPosition.Minister,
        uid: 'uid-ap-1',
        leaderId: 'leader-ap-1',
        plan: delegatedPlan,
        appointments: [activeMonthlyAppt],
        todayIso: '2026-12-10',
      })
    ).toBe(true);

    // Revoking via plan flag immediately removes weekly/guest appointment ability
    expect(
      canAppointWeeklyLeaderInScope({
        permanentPosition: PermanentPosition.Minister,
        uid: 'uid-ap-1',
        leaderId: 'leader-ap-1',
        plan: { ...delegatedPlan, delegatedWeeklyAuthority: false },
        appointments: [activeMonthlyAppt],
        todayIso: '2026-12-10',
      })
    ).toBe(false);

    // Revoking explicit appointment record strips delegated weekly capability in workspace
    const revokedAppt: LeadershipAppointment = {
      ...activeMonthlyAppt,
      status: 'Revoked',
      delegatedWeeklyAuthority: false,
      allowGuestAppointment: false,
    };
    const effectiveAfterRevoke = computeEffectiveWorkspaceCapabilities({
      role: DemoRole.Minister,
      permanentPosition: PermanentPosition.Minister,
      uid: 'uid-ap-1',
      leaderId: 'leader-ap-1',
      monthlyPlans: [{ ...basePlan, delegatedWeeklyAuthority: false }],
      services: [],
      appointments: [revokedAppt],
    });
    expect(effectiveAfterRevoke.canAppointWeeklyLeader).toBe(false);
  });

  it('scopes Weekly Leader editing strictly to assigned services and blocks unrelated services', () => {
    const otherService: WeeklyService = {
      ...baseService,
      id: 'svc-week-2',
      weeklyLeaderId: 'leader-someone-else',
      weeklyLeaderUid: 'uid-someone-else',
    };

    expect(
      canEditServiceInScope({
        permanentPosition: PermanentPosition.TeamLeader,
        uid: 'uid-wk-1',
        leaderId: 'leader-wk-1',
        service: baseService,
        plan: basePlan,
        appointments: [],
      })
    ).toBe(true);

    expect(
      canEditServiceInScope({
        permanentPosition: PermanentPosition.TeamLeader,
        uid: 'uid-wk-1',
        leaderId: 'leader-wk-1',
        service: otherService,
        plan: basePlan,
        appointments: [],
      })
    ).toBe(false);
  });

  it('scopes Group Leader authority strictly to their led/assisted group and isolates Guest access', () => {
    expect(
      canManageGroupInScope({
        permanentPosition: PermanentPosition.GroupLeader,
        uid: 'uid-gl-1',
        leaderId: 'leader-gl-1',
        group: {
          id: 'grp-1',
          churchId: CHURCH_ID,
          name: 'Choir',
          category: 'Worship & Music',
          description: '',
          leaderId: 'leader-gl-1',
          leaderUid: 'uid-gl-1',
          memberIds: [],
          meetingSchedule: '',
          activities: [],
          createdAt: '2026-12-01T00:00:00.000Z',
        },
      })
    ).toBe(true);

    expect(
      canManageGroupInScope({
        permanentPosition: PermanentPosition.GroupLeader,
        uid: 'uid-gl-1',
        leaderId: 'leader-gl-1',
        group: {
          id: 'grp-2',
          churchId: CHURCH_ID,
          name: 'Media',
          category: 'Technical & Media',
          description: '',
          leaderId: 'leader-gl-2',
          leaderUid: 'uid-gl-2',
          memberIds: [],
          meetingSchedule: '',
          activities: [],
          createdAt: '2026-12-01T00:00:00.000Z',
        },
      })
    ).toBe(false);

    expect(
      isGuestOnlyForService({
        permanentPosition: PermanentPosition.Guest,
        uid: 'uid-guest-1',
        leaderId: 'leader-guest-1',
        service: baseService,
      })
    ).toBe(true);

    const guestEffective = computeEffectiveWorkspaceCapabilities({
      role: DemoRole.GuestLeader,
      permanentPosition: PermanentPosition.Guest,
      uid: 'uid-guest-1',
      leaderId: 'leader-guest-1',
      monthlyPlans: [basePlan],
      services: [baseService],
      appointments: [],
    });
    expect(guestEffective.canEditChurchSettings).toBe(false);
    expect(guestEffective.canManageGroups).toBe(false);
    expect(guestEffective.canAppointWeeklyLeader).toBe(false);
    expect(guestEffective.canViewReports).toBe(false);
    expect(guestEffective.visibleNavRoutes).not.toContain('monthly-workspace');
  });
});
