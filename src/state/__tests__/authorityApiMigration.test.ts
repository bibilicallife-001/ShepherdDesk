import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  LeaderProfile,
  MonthlyServicePlan,
  PermanentPosition,
  TaskPriority,
  TaskStatus,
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
const mockTaskUpsert = vi.fn<(...args: unknown[]) => Promise<void>>(async () => undefined);
const mockNotifCreate = vi.fn<(...args: unknown[]) => Promise<void>>(async () => undefined);
const mockActivityAppend = vi.fn<(...args: unknown[]) => Promise<void>>(async () => undefined);
const mockAuditRecord = vi.fn<(...args: unknown[]) => Promise<void>>(async () => undefined);
const mockAnnouncementUpsert = vi.fn<(...args: unknown[]) => Promise<void>>(async () => undefined);
const mockChurchUpdateWorkspace = vi.fn<(...args: unknown[]) => Promise<void>>(async () => undefined);
const mockChurchUpdateSettings = vi.fn<(...args: unknown[]) => Promise<void>>(async () => undefined);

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
  firestoreTaskRepository: { subscribeByChurch: (_c: string, d: (x: unknown[]) => void) => (d([]), () => undefined), upsert: (...args: unknown[]) => mockTaskUpsert(...args) },
  firestoreNotificationRepository: {
    subscribeByChurch: (_c: string, d: (x: unknown[]) => void) => (
      d([
        {
          id: 'ntf-ui-1',
          churchId: CHURCH_ID,
          recipientUid: OVERSEER_UID,
          category: 'Announcements',
          title: 'Notice',
          message: 'Please review schedule.',
          timestamp: 'Just now',
          isRead: false,
          status: 'Unread',
          targetRoute: 'announcements',
          createdByUid: 'uid-minister-ui',
        },
      ]),
      () => undefined
    ),
    create: (...args: unknown[]) => mockNotifCreate(...args),
  },
  firestoreAnnouncementRepository: {
    subscribeByChurch: (_c: string, d: (x: unknown[]) => void) => (
      d([
        {
          id: 'ann-ui-1',
          churchId: CHURCH_ID,
          title: 'Leadership Briefing',
          body: 'Sunday briefing at 8am.',
          authorId: 'ldr-overseer',
          authorUid: OVERSEER_UID,
          audience: 'All Church Leadership',
          status: 'Published',
          publishDate: '2026-12-01',
          isPinned: false,
          createdAt: '2026-12-01',
          createdByUid: OVERSEER_UID,
        },
      ]),
      () => undefined
    ),
    upsert: (...args: unknown[]) => mockAnnouncementUpsert(...args),
  },
  firestoreMeetingRepository: { subscribeByChurch: (_c: string, d: (x: unknown[]) => void) => (d([]), () => undefined) },
  firestoreActivityFeedRepository: { subscribeByChurch: (_c: string, d: (x: unknown[]) => void) => (d([]), () => undefined), append: (...args: unknown[]) => mockActivityAppend(...args) },
  firestoreReportRepository: { subscribeByChurch: (_c: string, d: (x: unknown[]) => void) => (d([]), () => undefined) },
  firestoreAuditLogRepository: { subscribeByChurch: (_c: string, d: (x: unknown[]) => void) => (d([]), () => undefined), record: (...args: unknown[]) => mockAuditRecord(...args) },
  firestoreChurchRepository: {
    updateWorkspace: (...args: unknown[]) => mockChurchUpdateWorkspace(...args),
    updateSettings: (...args: unknown[]) => mockChurchUpdateSettings(...args),
  },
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

  it('routes updateLeader, createWeeklyService, and updateService exclusively through backend API endpoints with stripped authority fields and zero direct Firestore writes', async () => {
    const apiRequests: Array<{ url: string; body: Record<string, unknown> }> = [];
    const fetchMock = vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
      apiRequests.push({ url, body });

      if (url === '/api/authority/positions') {
        return new Response(
          JSON.stringify({ ok: true, leaderId: 'ldr-minister', permanentPosition: PermanentPosition.AssistantPastor }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url === '/api/leaders/ldr-minister/update') {
        return new Response(
          JSON.stringify({ ...seedLeaders[1], fullName: 'Minister Samuel Updated', permanentPosition: PermanentPosition.AssistantPastor }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url === '/api/services') {
        return new Response(
          JSON.stringify({
            service: {
              ...seedServices[0],
              id: body.id || 'svc-created-1',
              title: 'Midweek Prayer',
              category: 'Midweek Service',
              weeklyLeaderId: '',
              guestLeaderIds: [],
              appointmentStatus: 'Unassigned',
            },
            calendarEvent: {
              id: 'evt-synced-1',
              churchId: CHURCH_ID,
              title: 'Midweek Prayer',
              type: 'Midweek Service',
              date: '2026-12-09',
              startTime: '18:00',
              endTime: '20:00',
              venue: 'Chapel',
              organizerId: 'ldr-minister',
              relatedServiceId: String(body.id || 'svc-created-1'),
              description: '',
              status: 'Scheduled',
            },
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({ ...seedServices[0], venue: 'Upper Hall' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });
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

    await new Promise((resolve) => setTimeout(resolve, 15));
    expect(apiRequests.map((r) => r.url)).toEqual([
      '/api/authority/positions',
      '/api/leaders/ldr-minister/update',
    ]);
    expect(apiRequests[1].body).toEqual({
      churchId: CHURCH_ID,
      fullName: 'Minister Samuel Updated',
    });
    expect(mockLeaderUpdate).not.toHaveBeenCalled();

    const createdSvc = ctx.createWeeklyService({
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

    await new Promise((resolve) => setTimeout(resolve, 15));
    expect(createdSvc?.monthlyLeaderId).toBe('ldr-minister');
    expect(createdSvc?.weeklyLeaderId).toBe('');
    expect(createdSvc?.guestLeaderIds).toEqual([]);
    expect(createdSvc?.appointmentStatus).toBe('Unassigned');
    expect(mockServiceUpsert).not.toHaveBeenCalled();

    ctx.updateService('svc-ui-1', {
      venue: 'Upper Hall',
      weeklyLeaderId: 'spoofed-weekly',
      guestLeaderIds: ['spoofed-guest'],
      appointmentStatus: 'Pending Confirmation',
    });

    await new Promise((resolve) => setTimeout(resolve, 15));
    expect(apiRequests.map((r) => r.url)).toEqual([
      '/api/authority/positions',
      '/api/leaders/ldr-minister/update',
      '/api/services',
      '/api/services/svc-ui-1/update',
    ]);
    expect(apiRequests[2].body).not.toHaveProperty('weeklyLeaderId');
    expect(apiRequests[2].body).not.toHaveProperty('guestLeaderIds');
    expect(apiRequests[2].body).not.toHaveProperty('appointmentStatus');
    expect(apiRequests[3].body).toEqual({
      churchId: CHURCH_ID,
      venue: 'Upper Hall',
    });
    expect(mockServiceUpsert).not.toHaveBeenCalled();
  });

  it('routes Phase 7B.2 operational mutations (announcements, tasks, notification reads, denied audits) exclusively through backend endpoints with rollback on 403', async () => {
    const fetchCalls: Array<{ url: string; body: Record<string, unknown> }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL, init?: RequestInit) => {
        fetchCalls.push({
          url: String(input),
          body: init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {},
        });
        return new Response(
          JSON.stringify({ code: 'OPERATION_DENIED', error: 'Server rejected operation.' }),
          { status: 403, headers: { 'Content-Type': 'application/json' } }
        );
      })
    );

    const ctx = mountProvider();

    ctx.createAnnouncement({
      title: 'Sunday Rehearsal',
      body: 'All teams arrive 30 mins early.',
      authorId: 'ldr-overseer',
      audience: 'All Church Leadership',
      status: 'Published',
      publishDate: '2026-12-01',
      isPinned: false,
    });

    ctx.toggleAnnouncementPin('ann-ui-1');

    ctx.createTask({
      title: 'Check Livestream Audio',
      description: 'Verify XLR channels before service',
      assigneeId: 'ldr-minister',
      assigningLeaderId: 'ldr-overseer',
      deadline: '2026-12-10',
      priority: TaskPriority.High,
      status: TaskStatus.AcknowledgementPending,
      notes: '',
    });

    ctx.markNotificationRead('ntf-ui-1');
    ctx.recordDeniedAuthorityAction('announcements', 'ann-ui-1', 'Denied test action');

    await new Promise((resolve) => setTimeout(resolve, 25));
    renderProviderPass();

    expect(fetchCalls.map((c) => c.url)).toEqual([
      '/api/announcements',
      '/api/announcements/ann-ui-1/pin',
      '/api/tasks',
      '/api/notifications/mark-read',
      '/api/audit/denied',
    ]);

    expect(mockAnnouncementUpsert).not.toHaveBeenCalled();
    expect(mockTaskUpsert).not.toHaveBeenCalled();
    expect(mockNotifCreate).not.toHaveBeenCalled();
    expect(mockActivityAppend).not.toHaveBeenCalled();
    expect(mockAuditRecord).not.toHaveBeenCalled();

    // Verify optimistic announcements/tasks/notifications rolled back cleanly on 403
    expect(latestContextValue.announcements).toHaveLength(1);
    expect(latestContextValue.announcements[0].isPinned).toBe(false);
    expect(latestContextValue.tasks).toHaveLength(0);
    expect(latestContextValue.notifications[0].isRead).toBe(false);
  });

  it('automatically refreshes the Firebase ID token once and retries on HTTP 401 inside callAuthorityEndpoint', async () => {
    let attempt = 0;
    const fetchMock = vi.fn(async (_input: string | URL, init?: RequestInit) => {
      attempt += 1;
      if (attempt === 1) {
        return new Response(
          JSON.stringify({ code: 'AUTH_INVALID', error: 'Token expired' }),
          { status: 401, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({
          id: 'rpt-server-1',
          churchId: CHURCH_ID,
          title: 'Monthly Snapshot',
          periodLabel: '2026-12',
          status: 'Generated',
          summaryMetrics: {
            totalLeaders: 4,
            activeGroups: 0,
            totalServices: 1,
            servicesWithWeeklyLead: 1,
            serviceReadinessPct: 0,
            totalTasks: 0,
            completedTasks: 0,
            overdueTasks: 0,
            ackPendingTasks: 0,
            upcomingEvents: 0,
            meetingsCount: 0,
          },
          createdAt: '2026-12-15T00:00:00Z',
          updatedAt: '2026-12-15T00:00:00Z',
          createdByUid: OVERSEER_UID,
        }),
        { status: 201, headers: { 'Content-Type': 'application/json' } }
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    const ctx = mountProvider();
    ctx.saveOperationalReportSnapshot('Monthly Snapshot', '2026-12');

    await new Promise((resolve) => setTimeout(resolve, 25));
    renderProviderPass();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(latestContextValue.reports).toHaveLength(1);
    expect(latestContextValue.reports[0].id).toBe('rpt-server-1');
    expect(latestContextValue.workspaceDataError).toBeNull();
  });

  it('rolls back updateChurchProfile and updateChurchSettings optimistic state when Firestore persistence fails', async () => {
    mockChurchUpdateWorkspace.mockRejectedValueOnce(new Error('Missing or insufficient permissions'));
    mockChurchUpdateSettings.mockRejectedValueOnce(new Error('Missing or insufficient permissions'));

    const ctx = mountProvider();
    expect(ctx.activeChurch.name).toBe('Grace Chapel');
    expect(ctx.activeChurch.settings.defaultServiceDurationMins).toBe(120);

    ctx.updateChurchProfile({ name: 'Hijacked Name', shortName: 'Hijacked' });
    await new Promise((resolve) => setTimeout(resolve, 25));
    renderProviderPass();

    expect(mockChurchUpdateWorkspace).toHaveBeenCalledTimes(1);
    expect(latestContextValue.activeChurch.name).toBe('Grace Chapel');

    latestContextValue.updateChurchSettings({ defaultServiceDurationMins: 180 });
    await new Promise((resolve) => setTimeout(resolve, 25));
    renderProviderPass();

    expect(mockChurchUpdateSettings).toHaveBeenCalledTimes(1);
    expect(latestContextValue.activeChurch.settings.defaultServiceDurationMins).toBe(120);
  });
});
