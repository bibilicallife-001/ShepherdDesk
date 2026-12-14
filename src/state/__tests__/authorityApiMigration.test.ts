import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  LeaderProfile,
  MonthlyServicePlan,
  PermanentPosition,
  TemporaryAppointmentType,
  WeeklyService,
} from '../../types/domain';

// Minimal deterministic synchronous React hook harness so ShepherdDeskProvider can be exercised directly in Node
const hookStates: unknown[] = [];
const hookEffects: Array<{ cb: () => unknown; deps?: unknown[] }> = [];
let hookCursor = 0;

function resetHookRuntime() {
  hookStates.length = 0;
  hookEffects.length = 0;
  hookCursor = 0;
}

let latestContextValue: Record<string, any> = {};

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  const useStateMock = (initial: unknown) => {
    const idx = hookCursor++;
    if (!(idx in hookStates)) {
      hookStates[idx] = typeof initial === 'function' ? (initial as () => unknown)() : initial;
    }
    const setState = (updater: unknown) => {
      hookStates[idx] =
        typeof updater === 'function' ? (updater as (prev: unknown) => unknown)(hookStates[idx]) : updater;
    };
    return [hookStates[idx], setState];
  };
  const useRefMock = (initial: unknown) => {
    const idx = hookCursor++;
    if (!(idx in hookStates)) {
      hookStates[idx] = { current: initial };
    }
    return hookStates[idx];
  };
  const useMemoMock = (factory: () => unknown) => {
    hookCursor++;
    return factory();
  };
  const useCallbackMock = (fn: unknown) => {
    hookCursor++;
    return fn;
  };
  const useEffectMock = (cb: () => unknown, deps?: unknown[]) => {
    hookCursor++;
    hookEffects.push({ cb, deps });
  };
  const createContextMock = (defaultVal: unknown) => ({
    Provider: ({ value }: { value: Record<string, any> }) => {
      latestContextValue = value;
      return null;
    },
    _defaultValue: defaultVal,
  });
  const useContextMock = () => latestContextValue;

  return {
    ...actual,
    default: {
      ...(actual as unknown as { default?: Record<string, unknown> }).default,
      useState: useStateMock,
      useRef: useRefMock,
      useMemo: useMemoMock,
      useCallback: useCallbackMock,
      useEffect: useEffectMock,
      createContext: createContextMock,
      useContext: useContextMock,
    },
    createContext: createContextMock,
    useContext: useContextMock,
    useState: useStateMock,
    useRef: useRefMock,
    useMemo: useMemoMock,
    useCallback: useCallbackMock,
    useEffect: useEffectMock,
  };
});

const CHURCH_ID = 'church-ui-01';
const OVERSEER_UID = 'uid-overseer-ui';

const seedLeaders: LeaderProfile[] = [
  {
    id: 'ldr-overseer',
    churchId: CHURCH_ID,
    linkedUid: OVERSEER_UID,
    fullName: 'Pastor Daniel',
    email: 'daniel@church.org',
    phone: '',
    permanentPosition: PermanentPosition.ChurchOverseer,
    isGuest: false,
    groupIds: [],
    responsibilities: [],
    bio: '',
    joinedDate: '2026-01-01',
    activeStatus: 'Active',
    assignmentHistory: [],
  },
  {
    id: 'ldr-minister',
    churchId: CHURCH_ID,
    linkedUid: 'uid-minister-ui',
    fullName: 'Minister Samuel',
    email: 'samuel@church.org',
    phone: '',
    permanentPosition: PermanentPosition.Minister,
    isGuest: false,
    groupIds: [],
    responsibilities: [],
    bio: '',
    joinedDate: '2026-01-01',
    activeStatus: 'Active',
    assignmentHistory: [],
  },
  {
    id: 'ldr-guest',
    churchId: CHURCH_ID,
    linkedUid: 'uid-guest-ui',
    fullName: 'Guest Ruth',
    email: 'ruth@guest.org',
    phone: '',
    permanentPosition: PermanentPosition.Guest,
    isGuest: true,
    groupIds: [],
    responsibilities: [],
    bio: '',
    joinedDate: '2026-01-01',
    activeStatus: 'Visiting',
    assignmentHistory: [],
  },
  {
    id: 'ldr-guest-2',
    churchId: CHURCH_ID,
    linkedUid: 'uid-guest-ui-2',
    fullName: 'Guest Caleb',
    email: 'caleb@guest.org',
    phone: '',
    permanentPosition: PermanentPosition.Guest,
    isGuest: true,
    groupIds: [],
    responsibilities: [],
    bio: '',
    joinedDate: '2026-01-01',
    activeStatus: 'Visiting',
    assignmentHistory: [],
  },
];

const seedPlans: MonthlyServicePlan[] = [
  {
    id: 'plan-church-ui-01-2026-12',
    churchId: CHURCH_ID,
    month: 12,
    year: 2026,
    theme: 'December Praise',
    monthlyLeaderId: 'ldr-minister',
    monthlyLeaderUid: 'uid-minister-ui',
    appointedById: 'ldr-overseer',
    delegatedWeeklyAuthority: true,
    allowGuestAppointmentByMonthlyLeader: true,
    publicationStatus: 'Published',
    notes: '',
    history: [],
  },
];

const seedServices: WeeklyService[] = [
  {
    id: 'svc-ui-1',
    churchId: CHURCH_ID,
    monthlyPlanId: 'plan-church-ui-01-2026-12',
    weekNumber: 1,
    title: 'Sunday Worship',
    category: 'Sunday Service',
    date: '2026-12-06',
    startTime: '09:00',
    endTime: '11:00',
    venue: 'Main Sanctuary',
    monthlyLeaderId: 'ldr-minister',
    monthlyLeaderUid: 'uid-minister-ui',
    weeklyLeaderId: 'ldr-minister',
    weeklyLeaderUid: 'uid-minister-ui',
    guestLeaderIds: ['ldr-guest'],
    guestLeaderUids: ['uid-guest-ui'],
    assignedGroupIds: [],
    description: '',
    checklist: [],
    status: 'Scheduled',
    appointmentStatus: 'Confirmed',
  },
];

const mockApptUpsert = vi.fn<(...args: unknown[]) => Promise<void>>(async () => undefined);
const mockApptRevoke = vi.fn<(...args: unknown[]) => Promise<void>>(async () => undefined);
const mockDelUpsert = vi.fn<(...args: unknown[]) => Promise<void>>(async () => undefined);
const mockDelRevoke = vi.fn<(...args: unknown[]) => Promise<void>>(async () => undefined);
const mockPlanUpsert = vi.fn<(...args: unknown[]) => Promise<void>>(async () => undefined);
const mockServiceUpsert = vi.fn<(...args: unknown[]) => Promise<void>>(async () => undefined);
const mockLeaderUpdate = vi.fn<(...args: unknown[]) => Promise<void>>(async () => undefined);

vi.mock('../AuthContext', () => ({
  useAuth: () => ({
    status: 'authenticated',
    firebaseUser: { uid: OVERSEER_UID, email: 'daniel@church.org', emailVerified: true },
    userAccount: {
      uid: OVERSEER_UID,
      firstName: 'Daniel',
      lastName: 'Mensah',
      displayName: 'Pastor Daniel',
      avatarUrl: '',
      preferredLanguage: 'en',
      timezone: 'UTC',
      activeChurchId: CHURCH_ID,
      onboardingStatus: 'completed',
      termsAcceptedAt: '2026-01-01T00:00:00Z',
    },
    privateProfile: null,
    memberships: [
      {
        uid: OVERSEER_UID,
        churchId: CHURCH_ID,
        churchName: 'Grace Chapel',
        churchShortName: 'Grace',
        churchCity: 'Accra',
        churchCountry: 'Ghana',
        permanentPosition: PermanentPosition.ChurchOverseer,
        status: 'Active',
        joinedAt: '2026-01-01',
      },
    ],
    workspaces: [
      {
        id: CHURCH_ID,
        name: 'Grace Chapel',
        shortName: 'Grace',
        overseerId: 'ldr-overseer',
        overseerUid: OVERSEER_UID,
        location: 'Accra, Ghana',
        timezone: 'UTC',
        establishedYear: 2020,
        settings: {
          tagline: 'Serve with grace',
          timezone: 'UTC',
          weekStartsOn: 'Sunday',
          defaultServiceDurationMins: 120,
          allowMonthlyLeaderGuestAppointment: true,
          requireTaskAcknowledgement: true,
          serviceCategories: ['Sunday Service'],
          groupCategories: ['Worship'],
          notificationPreferences: {
            appointments: true,
            taskAssignments: true,
            taskAcknowledgements: true,
            deadlines: true,
            announcements: true,
            scheduleChanges: true,
          },
        },
      },
    ],
    activeChurch: null,
    activeMembership: {
      uid: OVERSEER_UID,
      churchId: CHURCH_ID,
      churchName: 'Grace Chapel',
      churchShortName: 'Grace',
      churchCity: 'Accra',
      churchCountry: 'Ghana',
      permanentPosition: PermanentPosition.ChurchOverseer,
      status: 'Active',
      joinedAt: '2026-01-01',
    },
    activeChurchSettings: null,
    sessionError: null,
    isBusy: false,
  }),
}));

vi.mock('../../lib/firebase', async () => {
  const actual = await vi.importActual<typeof import('../../lib/firebase')>('../../lib/firebase');
  return {
    ...actual,
    getFirebaseAuthInstance: () => ({
      currentUser: {
        uid: OVERSEER_UID,
        getIdToken: async () => 'mock-id-token',
      },
    }),
    getFirestoreInstance: () => ({ _mockDb: true }),
  };
});

vi.mock('../../repositories/firestore', () => ({
  churchCollection: vi.fn(),
  mapSnapshotDoc: vi.fn(),
  firestoreLeaderRepository: {
    subscribeByChurch: (_cid: string, onData: (items: LeaderProfile[]) => void) => {
      onData(seedLeaders);
      return () => undefined;
    },
    create: vi.fn(),
    update: (...args: unknown[]) => mockLeaderUpdate(...args),
  },
  firestoreGroupRepository: {
    subscribeByChurch: (_cid: string, onData: (items: unknown[]) => void) => {
      onData([]);
      return () => undefined;
    },
    upsert: vi.fn(),
  },
  firestoreServicePlanRepository: {
    subscribePlansByChurch: (_cid: string, onData: (items: MonthlyServicePlan[]) => void) => {
      onData(seedPlans);
      return () => undefined;
    },
    subscribeServicesByChurch: (_cid: string, onData: (items: WeeklyService[]) => void) => {
      onData(seedServices);
      return () => undefined;
    },
    upsertPlan: (...args: unknown[]) => mockPlanUpsert(...args),
    upsertService: (...args: unknown[]) => mockServiceUpsert(...args),
  },
  firestoreAppointmentRepository: {
    subscribeByChurch: (_cid: string, onData: (items: unknown[]) => void) => {
      onData([
        {
          id: 'appt-active-1',
          churchId: CHURCH_ID,
          appointmentType: TemporaryAppointmentType.WeeklyServiceLeader,
          targetLeaderId: 'ldr-minister',
          targetLeaderName: 'Minister Samuel',
          planId: 'plan-church-ui-01-2026-12',
          serviceId: 'svc-ui-1',
          delegatedWeeklyAuthority: false,
          allowGuestAppointment: false,
          appointedByUid: OVERSEER_UID,
          appointedByName: 'Pastor Daniel',
          validFrom: '2026-12-06',
          status: 'Active',
          createdAt: '2026-12-01T00:00:00Z',
          updatedAt: '2026-12-01T00:00:00Z',
          createdByUid: OVERSEER_UID,
        },
      ]);
      return () => undefined;
    },
    upsert: (...args: unknown[]) => mockApptUpsert(...args),
    revoke: (...args: unknown[]) => mockApptRevoke(...args),
  },
  firestoreDelegationRepository: {
    subscribeByChurch: (_cid: string, onData: (items: unknown[]) => void) => {
      onData([
        {
          id: 'del-active-1',
          churchId: CHURCH_ID,
          delegatorLeaderId: 'ldr-overseer',
          delegatorUid: OVERSEER_UID,
          delegatorName: 'Pastor Daniel',
          delegateeLeaderId: 'ldr-minister',
          delegateeUid: 'uid-minister-ui',
          delegateeName: 'Minister Samuel',
          authority: 'ASSIGN_TASKS',
          authorities: ['ASSIGN_TASKS'],
          scopeType: 'Monthly Cycle',
          scopeId: 'plan-church-ui-01-2026-12',
          scopeLabel: 'December Praise',
          startDate: '2026-12-01',
          expiryDate: '2026-12-31',
          status: 'Active',
          canSubdelegate: false,
          overseerApprovedSubdelegation: false,
          notes: '',
          createdAt: '2026-12-01T00:00:00Z',
          updatedAt: '2026-12-01T00:00:00Z',
          createdByUid: OVERSEER_UID,
        },
      ]);
      return () => undefined;
    },
    upsert: (...args: unknown[]) => mockDelUpsert(...args),
    revoke: (...args: unknown[]) => mockDelRevoke(...args),
  },
  firestoreCalendarRepository: { subscribeByChurch: (_c: string, d: (x: unknown[]) => void) => (d([]), () => undefined), upsert: vi.fn(async () => undefined) },
  firestoreTaskRepository: { subscribeByChurch: (_c: string, d: (x: unknown[]) => void) => (d([]), () => undefined), upsert: vi.fn(async () => undefined) },
  firestoreNotificationRepository: { subscribeByChurch: (_c: string, d: (x: unknown[]) => void) => (d([]), () => undefined), create: vi.fn(async () => undefined) },
  firestoreAnnouncementRepository: { subscribeByChurch: (_c: string, d: (x: unknown[]) => void) => (d([]), () => undefined) },
  firestoreMeetingRepository: { subscribeByChurch: (_c: string, d: (x: unknown[]) => void) => (d([]), () => undefined) },
  firestoreActivityFeedRepository: { subscribeByChurch: (_c: string, d: (x: unknown[]) => void) => (d([]), () => undefined), append: vi.fn(async () => undefined) },
  firestoreReportRepository: { subscribeByChurch: (_c: string, d: (x: unknown[]) => void) => (d([]), () => undefined) },
  firestoreAuditLogRepository: { subscribeByChurch: (_c: string, d: (x: unknown[]) => void) => (d([]), () => undefined), record: vi.fn(async () => undefined) },
  firestoreChurchRepository: { updateChurchProfile: vi.fn(async () => undefined), updateChurchSettings: vi.fn(async () => undefined) },
}));

import { ShepherdDeskProvider } from '../ShepherdDeskContext';

const providerProps = {
  children: null,
  actorUid: OVERSEER_UID,
  userProfile: {
    uid: OVERSEER_UID,
    firstName: 'Daniel',
    lastName: 'Mensah',
    displayName: 'Pastor Daniel',
    email: 'daniel@church.org',
    phoneDialCode: '+233',
    phoneNumber: '5550101',
    fullPhone: '+2335550101',
    countryCode: 'GH',
    countryName: 'Ghana',
    subdivisionLabel: 'Region',
    subdivisionCode: 'AA',
    subdivisionName: 'Greater Accra',
    city: 'Accra',
    addressLine: '12 Faith Ave',
    avatarUrl: '',
    preferredLanguage: 'en',
    timezone: 'UTC',
    activeChurchId: CHURCH_ID,
    onboardingStatus: 'completed' as const,
    termsAcceptedAt: '2026-01-01T00:00:00Z',
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  },
  memberships: [
    {
      uid: OVERSEER_UID,
      churchId: CHURCH_ID,
      churchName: 'Grace Chapel',
      churchShortName: 'Grace',
      churchCity: 'Accra',
      churchCountry: 'Ghana',
      permanentPosition: PermanentPosition.ChurchOverseer,
      status: 'Active' as const,
      joinedAt: '2026-01-01',
      updatedAt: '2026-01-01',
    },
  ],
  authorizedWorkspaces: [
    {
      id: CHURCH_ID,
      name: 'Grace Chapel',
      shortName: 'Grace',
      overseerId: 'ldr-overseer',
      overseerUid: OVERSEER_UID,
      city: 'Accra',
      country: 'Ghana',
      location: 'Accra, Ghana',
      denominationOrNetwork: 'Independent',
      primaryVenue: 'Main Sanctuary',
      motto: 'Serve with grace',
      timezone: 'UTC',
      establishedYear: 2020,
      settings: {
        churchId: CHURCH_ID,
        tagline: 'Serve with grace',
        timezone: 'UTC',
        weekStartsOn: 'Sunday' as const,
        defaultServiceDurationMins: 120,
        allowMonthlyLeaderGuestAppointment: true,
        requireTaskAcknowledgement: true,
        serviceCategories: ['Sunday Service'],
        groupCategories: ['Worship'],
        hierarchyTiers: [],
        notificationPreferences: {
          appointments: true,
          taskAssignments: true,
          taskAcknowledgements: true,
          deadlines: true,
          announcements: true,
          scheduleChanges: true,
        },
      },
    },
  ],
};

function renderProviderPass() {
  hookCursor = 0;
  hookEffects.length = 0;
  const el = ShepherdDeskProvider(providerProps) as unknown as {
    type?: (props: Record<string, any>) => unknown;
    props?: Record<string, any>;
  } | null;
  if (el && typeof el.type === 'function' && el.props) {
    el.type(el.props);
  }
}

function mountProvider() {
  resetHookRuntime();
  renderProviderPass();
  // Run subscription effect so seed data loads into state
  for (const eff of hookEffects) {
    eff.cb();
  }
  renderProviderPass();
  return latestContextValue;
}

describe('Phase 7B.1 — ShepherdDeskContext Authority API Migration & Non-Fallback', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('window', {
      location: { search: '', href: 'https://shepherddesk.test/' },
      history: { replaceState: vi.fn() },
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      scrollTo: vi.fn(),
    });
    vi.stubGlobal('document', {
      documentElement: { classList: { add: vi.fn(), remove: vi.fn() } },
    });
    vi.stubGlobal('localStorage', {
      getItem: vi.fn(() => null),
      setItem: vi.fn(),
      removeItem: vi.fn(),
    });
  });

  it('routes all 8 authority mutations exclusively through /api/authority/* and never falls back to direct Firestore writes when denied', async () => {
    const fetchCalls: Array<{ url: string; body: Record<string, unknown> }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL, init?: RequestInit) => {
        fetchCalls.push({
          url: String(input),
          body: init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {},
        });
        return new Response(
          JSON.stringify({ code: 'AUTHORITY_DENIED', error: 'Server rejected authority mutation.' }),
          { status: 403, headers: { 'Content-Type': 'application/json' } }
        );
      })
    );

    const ctx = mountProvider();
    expect(ctx.monthlyPlans).toHaveLength(1);
    expect(ctx.services).toHaveLength(1);
    expect(ctx.appointments).toHaveLength(1);
    expect(ctx.delegations).toHaveLength(1);

    // 1. appointMonthlyLeader
    ctx.appointMonthlyLeader('plan-church-ui-01-2026-12', 'ldr-minister', false, false, {
      month: 12,
      year: 2026,
      theme: 'Updated Theme',
    });
    // 2. revokeMonthlyPlanDelegation
    ctx.revokeMonthlyPlanDelegation('plan-church-ui-01-2026-12', {
      revokeWeeklyAuthority: true,
      clearMonthlyLeader: true,
      reason: 'Revoking plan authority',
    });
    // 3. appointWeeklyLeader
    ctx.appointWeeklyLeader('svc-ui-1', 'ldr-minister');
    // 4. appointGuestLeader
    ctx.appointGuestLeader('svc-ui-1', 'ldr-guest-2');
    // 5. revokeServiceAppointment
    ctx.revokeServiceAppointment('svc-ui-1', 'weekly', undefined, 'Revoking weekly');
    // 6. cancelOrRevokeAppointment
    ctx.cancelOrRevokeAppointment('appt-active-1', 'Revoked', 'Revoking appointment');
    // 7. createDelegation
    ctx.createDelegation({
      delegateeLeaderId: 'ldr-minister',
      authority: 'ASSIGN_TASKS',
      authorities: ['ASSIGN_TASKS'],
      scopeType: 'Monthly Cycle',
      scopeId: 'plan-church-ui-01-2026-12',
      scopeLabel: 'December Praise',
      startDate: '2026-12-01',
      expiryDate: '2026-12-31',
      canSubdelegate: false,
      overseerApprovedSubdelegation: false,
      notes: 'Test delegation',
    });
    // 8. revokeDelegation
    ctx.revokeDelegation('del-active-1', 'Ending delegation');

    // Allow async API calls & rollback promises to flush
    await new Promise((resolve) => setTimeout(resolve, 25));
    renderProviderPass();

    expect(fetchCalls.map((c) => c.url)).toEqual([
      '/api/authority/appointments',
      '/api/authority/plans/plan-church-ui-01-2026-12/delegation',
      '/api/authority/appointments',
      '/api/authority/appointments',
      '/api/authority/services/svc-ui-1/appointments/revoke',
      '/api/authority/appointments/appt-active-1/status',
      '/api/authority/delegations',
      '/api/authority/delegations/del-active-1/revoke',
    ]);

    // Zero direct client Firestore authority repository writes may occur
    expect(mockApptUpsert).not.toHaveBeenCalled();
    expect(mockApptRevoke).not.toHaveBeenCalled();
    expect(mockDelUpsert).not.toHaveBeenCalled();
    expect(mockDelRevoke).not.toHaveBeenCalled();
    expect(mockPlanUpsert).not.toHaveBeenCalled();
    expect(mockServiceUpsert).not.toHaveBeenCalled();
    expect(mockLeaderUpdate).not.toHaveBeenCalled();

    // Optimistic state rolled back cleanly to pre-API snapshot on 403 error
    expect(latestContextValue.monthlyPlans[0].delegatedWeeklyAuthority).toBe(true);
    expect(latestContextValue.monthlyPlans[0].monthlyLeaderId).toBe('ldr-minister');
    expect(latestContextValue.services[0].weeklyLeaderId).toBe('ldr-minister');
    expect(latestContextValue.appointments[0].status).toBe('Active');
    expect(latestContextValue.delegations[0].status).toBe('Active');
    expect(latestContextValue.workspaceDataError).toContain('Server rejected authority mutation');
  });

  it('strips authority fields from updateLeader, createWeeklyService, and updateService direct client writes', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ ok: true, leaderId: 'ldr-minister', permanentPosition: PermanentPosition.AssistantPastor }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    vi.stubGlobal('fetch', fetchMock);

    const ctx = mountProvider();

    ctx.updateLeader('ldr-minister', {
      fullName: 'Minister Samuel Updated',
      permanentPosition: PermanentPosition.AssistantPastor,
      activeStatus: 'On Leave',
      isGuest: true,
      linkedUid: 'tampered-uid',
      assignmentHistory: [],
    });

    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/authority/positions',
      expect.objectContaining({ method: 'POST' })
    );
    expect(mockLeaderUpdate).toHaveBeenCalledTimes(1);
    const leaderUpdatePatch = mockLeaderUpdate.mock.calls[0][2] as Record<string, unknown>;
    expect(leaderUpdatePatch).toEqual({ fullName: 'Minister Samuel Updated' });

    ctx.createWeeklyService({
      monthlyPlanId: 'plan-church-ui-01-2026-12',
      weekNumber: 2,
      title: 'Midweek Prayer',
      category: 'Midweek Service',
      date: '2026-12-09',
      startTime: '18:00',
      endTime: '20:00',
      venue: 'Chapel',
      monthlyLeaderId: 'spoofed-leader',
      weeklyLeaderId: 'spoofed-weekly',
      weeklyLeaderUid: 'spoofed-weekly-uid',
      guestLeaderIds: ['spoofed-guest'],
      guestLeaderUids: ['spoofed-guest-uid'],
      assignedGroupIds: [],
      description: '',
      checklist: [],
      status: 'Scheduled',
      appointmentStatus: 'Confirmed',
    });

    expect(mockServiceUpsert).toHaveBeenCalledTimes(1);
    const createdSvc = mockServiceUpsert.mock.calls[0][1] as WeeklyService;
    expect(createdSvc.monthlyLeaderId).toBe('ldr-minister');
    expect(createdSvc.weeklyLeaderId).toBe('');
    expect(createdSvc.guestLeaderIds).toEqual([]);
    expect(createdSvc.appointmentStatus).toBe('Unassigned');

    ctx.updateService('svc-ui-1', {
      venue: 'Upper Hall',
      weeklyLeaderId: 'spoofed-weekly',
      guestLeaderIds: ['spoofed-guest'],
      appointmentStatus: 'Pending Confirmation',
    });
    expect(mockServiceUpsert).toHaveBeenCalledTimes(2);
    const updatedSvc = mockServiceUpsert.mock.calls[1][1] as WeeklyService;
    expect(updatedSvc.venue).toBe('Upper Hall');
    expect(updatedSvc.weeklyLeaderId).toBe('ldr-minister');
    expect(updatedSvc.guestLeaderIds).toEqual(['ldr-guest']);
    expect(updatedSvc.appointmentStatus).toBe('Confirmed');
  });
});
