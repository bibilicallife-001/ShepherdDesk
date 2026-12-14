import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockRunTransaction = vi.fn();
const mockDocSet = vi.fn(async () => undefined);
let customDocFactory: ((path: string) => unknown) | null = null;
let customCollectionFactory: ((path: string) => unknown) | null = null;

vi.mock('firebase-admin/app', () => {
  const apps: Array<{ name: string; options: { projectId?: string } }> = [];
  return {
    getApps: () => apps,
    getApp: () => apps[0],
    initializeApp: (options: { projectId?: string }) => {
      const app = { name: '[DEFAULT]', options };
      apps.push(app);
      return app;
    },
  };
});

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: {
    serverTimestamp: () => 'SERVER_TIMESTAMP',
  },
  getFirestore: () => ({
    doc: (path: string) =>
      customDocFactory
        ? customDocFactory(path)
        : {
            path,
            set: mockDocSet,
          },
    collection: (path: string) =>
      customCollectionFactory
        ? customCollectionFactory(path)
        : {
            path,
            where: () => ({ limit: () => ({ path }) }),
          },
    runTransaction: (cb: unknown) => mockRunTransaction(cb),
  }),
}));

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
  revokeMonthlyPlanDelegationOnServer,
  revokeServiceAppointmentOnServer,
  updatePermanentPositionOnServer,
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
  beforeEach(() => {
    vi.clearAllMocks();
    customDocFactory = null;
    customCollectionFactory = null;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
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

  it('fails closed with FIRESTORE_LIST_TRUNCATED when REST collection pagination exceeds safe limit', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          documents: [{ fields: { id: { stringValue: 'doc-1' } }, updateTime: '2026-12-01T00:00:00Z' }],
          nextPageToken: 'always-more-pages',
        }),
      })
    );

    await expect(restListCollection(`churches/${CHURCH_ID}/services`, 'token')).rejects.toMatchObject({
      status: 502,
      code: 'FIRESTORE_LIST_TRUNCATED',
    });
  });

  it('blocks Group Leader and Team Leader from issuing ASSIGN_TASKS delegations on the server', () => {
    const groupActor: AuthoritativeMemberContext = {
      uid: 'uid-group',
      churchId: CHURCH_ID,
      displayName: 'Group Leader Grace',
      permanentPosition: PermanentPosition.GroupLeader,
      status: 'Active',
      leaderId: 'ldr-group',
    };
    const teamActor: AuthoritativeMemberContext = {
      uid: 'uid-team',
      churchId: CHURCH_ID,
      displayName: 'Team Leader Sam',
      permanentPosition: PermanentPosition.TeamLeader,
      status: 'Active',
      leaderId: 'ldr-team',
    };

    const groupCheck = evaluateDelegationPolicy({
      actor: groupActor,
      delegateeLeader: ministerLeader,
      delegateeMemberStatus: 'Active',
      authorities: ['ASSIGN_TASKS'],
      scopeType: 'Monthly Cycle',
      scopeId: 'plan-dec',
      scopeExistsInChurch: true,
      canSubdelegate: false,
      overseerApprovedSubdelegation: false,
      delegations: [],
    });
    expect(groupCheck.allowed).toBe(false);
    expect(groupCheck.code).toBe('AUTHORITY_EXCEEDS_SCOPE');

    const teamCheck = evaluateDelegationPolicy({
      actor: teamActor,
      delegateeLeader: ministerLeader,
      delegateeMemberStatus: 'Active',
      authorities: ['ASSIGN_TASKS'],
      scopeType: 'Service',
      scopeId: 'svc-1',
      scopeExistsInChurch: true,
      canSubdelegate: false,
      overseerApprovedSubdelegation: false,
      delegations: [],
    });
    expect(teamCheck.allowed).toBe(false);
    expect(teamCheck.code).toBe('AUTHORITY_EXCEEDS_SCOPE');
  });

  it('enforces Monthly appointment month/date bounds, active status checks, and duplicate Guest rejection', () => {
    const outOfCycleMonthly = evaluateAppointmentPolicy({
      actor: overseerActor,
      appointmentType: TemporaryAppointmentType.MonthlyServiceLeader,
      targetLeader: ministerLeader,
      targetMemberStatus: 'Active',
      plan: decPlan,
      requestedMonth: 11,
      requestedYear: 2026,
      allServices: [svcMorning],
      appointments: [],
      delegations: [],
    });
    expect(outOfCycleMonthly.allowed).toBe(false);
    expect(outOfCycleMonthly.code).toBe('OUT_OF_MONTH_SCOPE');

    const inactiveLeaderCheck = evaluateAppointmentPolicy({
      actor: overseerActor,
      appointmentType: TemporaryAppointmentType.WeeklyServiceLeader,
      targetLeader: { ...ministerLeader, activeStatus: 'On Leave' },
      targetMemberStatus: 'Active',
      plan: decPlan,
      service: svcOverlapping,
      allServices: [svcOverlapping],
      appointments: [],
      delegations: [],
    });
    expect(inactiveLeaderCheck.allowed).toBe(false);
    expect(inactiveLeaderCheck.code).toBe('APPOINTEE_INACTIVE');

    const duplicateGuest = evaluateAppointmentPolicy({
      actor: overseerActor,
      appointmentType: TemporaryAppointmentType.GuestLeader,
      targetLeader: guestLeader,
      targetMemberStatus: 'Active',
      plan: decPlan,
      service: { ...svcMorning, guestLeaderIds: [guestLeader.id] },
      allServices: [svcMorning],
      appointments: [
        {
          id: 'appt-guest-existing',
          churchId: CHURCH_ID,
          appointmentType: TemporaryAppointmentType.GuestLeader,
          targetLeaderId: guestLeader.id,
          targetLeaderName: guestLeader.fullName,
          planId: decPlan.id,
          serviceId: svcMorning.id,
          delegatedWeeklyAuthority: false,
          allowGuestAppointment: false,
          appointedByUid: 'uid-overseer',
          appointedByName: 'Pastor Daniel',
          validFrom: '2026-12-06',
          status: 'Active',
          createdAt: '2026-12-01T00:00:00Z',
          updatedAt: '2026-12-01T00:00:00Z',
          createdByUid: 'uid-overseer',
        },
      ],
      delegations: [],
    });
    expect(duplicateGuest.allowed).toBe(false);
    expect(duplicateGuest.code).toBe('DUPLICATE_APPOINTMENT');
  });

  it('preserves primary church.overseerUid demotion protection in REST fallback for updatePermanentPositionOnServer', async () => {
    mockRunTransaction.mockRejectedValueOnce(new Error('Could not load the default credentials'));

    const toRestFields = (obj: Record<string, unknown>) => {
      const fields: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(obj)) {
        if (typeof v === 'string') fields[k] = { stringValue: v };
        else if (typeof v === 'boolean') fields[k] = { booleanValue: v };
        else if (Array.isArray(v)) fields[k] = { arrayValue: { values: [] } };
      }
      return fields;
    };

    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = String(input);
      if (url.endsWith(`/churches/${CHURCH_ID}`)) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            fields: toRestFields({ id: CHURCH_ID, name: 'Faith Chapel', overseerUid: 'uid-founder-overseer' }),
            updateTime: '2026-12-01T00:00:00Z',
          }),
        };
      }
      if (url.endsWith(`/churches/${CHURCH_ID}/members/uid-overseer`)) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            fields: toRestFields({
              uid: 'uid-overseer',
              churchId: CHURCH_ID,
              displayName: 'Pastor Daniel',
              permanentPosition: PermanentPosition.ChurchOverseer,
              status: 'Active',
            }),
            updateTime: '2026-12-01T00:00:00Z',
          }),
        };
      }
      if (url.includes(`/churches/${CHURCH_ID}/leaders/ldr-founder`)) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            fields: toRestFields({
              id: 'ldr-founder',
              churchId: CHURCH_ID,
              linkedUid: 'uid-founder-overseer',
              fullName: 'Founder Overseer',
              permanentPosition: PermanentPosition.Minister, // simulate stale/mismatched leader doc
              isGuest: false,
              activeStatus: 'Active',
              assignmentHistory: [],
            }),
            updateTime: '2026-12-01T00:00:00Z',
          }),
        };
      }
      if (url.includes(`/churches/${CHURCH_ID}/leaders?`)) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ documents: [] }),
        };
      }
      if (url.includes(':commit')) {
        return { ok: true, status: 200, json: async () => ({}) };
      }
      return { ok: true, status: 200, json: async () => ({ documents: [] }) };
    });
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      updatePermanentPositionOnServer(
        { uid: 'uid-overseer', email: 'overseer@church.org', name: 'Pastor Daniel', emailVerified: true },
        {
          churchId: CHURCH_ID,
          leaderId: 'ldr-founder',
          permanentPosition: PermanentPosition.GroupLeader,
        },
        'caller-token'
      )
    ).rejects.toMatchObject({
      status: 403,
      code: 'POSITION_CHANGE_DENIED',
    });
  });

  it('revokes monthly plan delegation and service appointments cleanly via server transactions and enforces REST updateTime preconditions', async () => {
    const store = new Map<string, Record<string, unknown>>([
      [
        `churches/${CHURCH_ID}/members/uid-overseer`,
        {
          uid: 'uid-overseer',
          churchId: CHURCH_ID,
          displayName: 'Pastor Daniel',
          permanentPosition: PermanentPosition.ChurchOverseer,
          status: 'Active',
        },
      ],
      [
        `churches/${CHURCH_ID}/members/uid-ap`,
        {
          uid: 'uid-ap',
          churchId: CHURCH_ID,
          displayName: 'Pastor Naomi',
          permanentPosition: PermanentPosition.AssistantPastor,
          status: 'Active',
        },
      ],
      [`churches/${CHURCH_ID}/monthlyPlans/${decPlan.id}`, { ...decPlan, delegatedWeeklyAuthority: true }],
      [`churches/${CHURCH_ID}/services/${svcMorning.id}`, { ...svcMorning }],
      [`churches/${CHURCH_ID}/leaders/${ministerLeader.id}`, { ...ministerLeader }],
      [
        `churches/${CHURCH_ID}/appointments/appt-monthly-1`,
        {
          id: 'appt-monthly-1',
          churchId: CHURCH_ID,
          appointmentType: TemporaryAppointmentType.MonthlyServiceLeader,
          targetLeaderId: 'ldr-ap',
          planId: decPlan.id,
          delegatedWeeklyAuthority: true,
          allowGuestAppointment: false,
          status: 'Active',
        },
      ],
      [
        `churches/${CHURCH_ID}/appointments/appt-weekly-1`,
        {
          id: 'appt-weekly-1',
          churchId: CHURCH_ID,
          appointmentType: TemporaryAppointmentType.WeeklyServiceLeader,
          targetLeaderId: ministerLeader.id,
          planId: decPlan.id,
          serviceId: svcMorning.id,
          status: 'Active',
        },
      ],
    ]);

    const readRef = (refOrQuery: { path: string }) => {
      if (refOrQuery.path.split('/').length % 2 === 0) {
        const d = store.get(refOrQuery.path);
        return { exists: Boolean(d), id: refOrQuery.path.split('/').pop() || '', data: () => (d ? { ...d } : undefined) };
      }
      const prefix = `${refOrQuery.path}/`;
      return {
        docs: Array.from(store.entries())
          .filter(([k]) => k.startsWith(prefix) && !k.slice(prefix.length).includes('/'))
          .map(([k, v]) => ({ id: k.slice(prefix.length), data: () => ({ ...v }) })),
      };
    };

    customDocFactory = (path: string) => ({ path, set: mockDocSet });
    customCollectionFactory = (path: string) => ({
      path,
      where: () => ({ limit: () => ({ path }) }),
    });
    mockRunTransaction.mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) =>
      cb({
        get: async (ref: { path: string }) => readRef(ref),
        set: (ref: { path: string }, data: Record<string, unknown>) => store.set(ref.path, data),
        update: (ref: { path: string }, patch: Record<string, unknown>) =>
          store.set(ref.path, { ...(store.get(ref.path) || {}), ...patch }),
      })
    );

    await expect(
      revokeMonthlyPlanDelegationOnServer(
        { uid: 'uid-ap', email: 'ap@church.org', name: 'Pastor Naomi', emailVerified: true },
        { churchId: CHURCH_ID, planId: decPlan.id, clearMonthlyLeader: true, reason: 'Unauthorized test' },
        'tok'
      )
    ).rejects.toMatchObject({ status: 403, code: 'OVERSEER_REQUIRED' });

    const planRevokeRes = await revokeMonthlyPlanDelegationOnServer(
      { uid: 'uid-overseer', email: 'overseer@church.org', name: 'Pastor Daniel', emailVerified: true },
      { churchId: CHURCH_ID, planId: decPlan.id, clearMonthlyLeader: true, reason: 'Resetting plan lead' },
      'tok'
    );
    expect(planRevokeRes.monthlyLeaderId).toBe('');
    expect(planRevokeRes.revokedAppointmentIds).toEqual(['appt-monthly-1']);

    const svcRevokeRes = await revokeServiceAppointmentOnServer(
      { uid: 'uid-overseer', email: 'overseer@church.org', name: 'Pastor Daniel', emailVerified: true },
      { churchId: CHURCH_ID, serviceId: svcMorning.id, targetType: 'weekly', reason: 'Reassigning week 1' },
      'tok'
    );
    expect(svcRevokeRes.revokedAppointmentIds).toEqual(['appt-weekly-1']);

    // REST fallback must fail closed with 409 CONCURRENT_CONFLICT if updateTime is missing
    mockRunTransaction.mockRejectedValueOnce(new Error('Could not load the default credentials'));
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL) => {
        const url = String(input);
        if (url.endsWith(`/churches/${CHURCH_ID}`)) {
          return { ok: true, status: 200, json: async () => ({ fields: { id: { stringValue: CHURCH_ID }, overseerUid: { stringValue: 'uid-overseer' } } }) };
        }
        if (url.endsWith(`/churches/${CHURCH_ID}/members/uid-overseer`)) {
          return { ok: true, status: 200, json: async () => ({ fields: { uid: { stringValue: 'uid-overseer' }, churchId: { stringValue: CHURCH_ID }, permanentPosition: { stringValue: PermanentPosition.ChurchOverseer }, status: { stringValue: 'Active' }, displayName: { stringValue: 'Pastor Daniel' } } }) };
        }
        if (url.endsWith(`/churches/${CHURCH_ID}/monthlyPlans/${decPlan.id}`)) {
          return { ok: true, status: 200, json: async () => ({ fields: { id: { stringValue: decPlan.id }, month: { integerValue: '12' }, year: { integerValue: '2026' } } }) };
        }
        return { ok: true, status: 200, json: async () => ({ documents: [] }) };
      })
    );

    await expect(
      revokeMonthlyPlanDelegationOnServer(
        { uid: 'uid-overseer', email: 'overseer@church.org', name: 'Pastor Daniel', emailVerified: true },
        { churchId: CHURCH_ID, planId: decPlan.id, revokeWeeklyAuthority: true, reason: 'Missing updateTime check' },
        'tok'
      )
    ).rejects.toMatchObject({ status: 409, code: 'CONCURRENT_CONFLICT' });
  });
});

