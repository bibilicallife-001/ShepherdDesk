import fs from 'fs';
import http from 'http';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PermanentPosition,
  TaskPriority,
  TaskStatus,
} from '../../types/domain';

const mockVerifyIdToken = vi.fn();
const mockRunTransaction = vi.fn();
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
    __resetMockApps: () => {
      apps.length = 0;
    },
  };
});

vi.mock('firebase-admin/auth', () => ({
  getAuth: () => ({
    verifyIdToken: (...args: unknown[]) => mockVerifyIdToken(...args),
  }),
}));

vi.mock('firebase-admin/firestore', () => {
  class MockTimestamp {
    private readonly date: Date;
    constructor(ms: number) {
      this.date = new Date(ms);
    }
    toDate(): Date {
      return this.date;
    }
    static fromMillis(ms: number): MockTimestamp {
      return new MockTimestamp(ms);
    }
    static fromDate(d: Date): MockTimestamp {
      return new MockTimestamp(d.getTime());
    }
  }

  return {
    Timestamp: MockTimestamp,
    FieldValue: {
      serverTimestamp: () => new MockTimestamp(Date.now()),
    },
    getFirestore: () => ({
      doc: (docPath: string) =>
        customDocFactory
          ? customDocFactory(docPath)
          : {
              path: docPath,
              get: async () => ({ exists: false, id: docPath.split('/').pop() || '', data: () => undefined }),
            },
      collection: (colPath: string) =>
        customCollectionFactory
          ? customCollectionFactory(colPath)
          : {
              path: colPath,
              where: (field: string, _op: string, val: unknown) => ({
                path: colPath,
                _filter: { field, val },
              }),
            },
      runTransaction: (cb: unknown) => mockRunTransaction(cb),
    }),
  };
});

import * as firebaseAdminAppModule from 'firebase-admin/app';
import { createApiApp } from '../app';
import { resetAdminFirebaseCacheForTests } from '../firebaseAdmin';
import {
  FirestoreRateLimitStore,
  InMemoryRateLimitStore,
  RATE_LIMIT_POLICIES,
  RateLimitStorageUnavailableError,
  resetRateLimiterForTests,
  setRateLimitStoreForTests,
} from '../rateLimiter';

const CHURCH_ID = 'church-7b4-01';
const OTHER_CHURCH_ID = 'church-7b4-other';
const OVERSEER_UID = 'uid-overseer-7b4';
const MINISTER_UID = 'uid-minister-7b4';
const GROUP_LEADER_UID = 'uid-grp-lead-7b4';
const TEAM_MEMBER_UID = 'uid-team-member-7b4';
const GUEST_UID = 'uid-guest-7b4';

async function withTestServer(
  handler: http.RequestListener,
  run: (baseUrl: string) => Promise<void>
): Promise<void> {
  const server = http.createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  if (!address || typeof address === 'string') {
    server.close();
    throw new Error('Failed to bind ephemeral test port');
  }
  const baseUrl = `http://127.0.0.1:${address.port}`;
  try {
    await run(baseUrl);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

function makeInMemoryFirestore(initialEntries: Array<[string, Record<string, unknown>]>) {
  const store = new Map<string, Record<string, unknown>>(
    initialEntries.map(([k, v]) => [k, { ...v }])
  );

  const readRef = (refOrQuery: { path: string; _filter?: { field: string; val: unknown } }) => {
    if (refOrQuery.path.split('/').length % 2 === 0) {
      const data = store.get(refOrQuery.path);
      return {
        exists: Boolean(data),
        id: refOrQuery.path.split('/').pop() || '',
        ref: { path: refOrQuery.path },
        data: () => (data ? { ...data } : undefined),
      };
    }
    const prefix = `${refOrQuery.path}/`;
    const docs = Array.from(store.entries())
      .filter(([k]) => k.startsWith(prefix) && !k.slice(prefix.length).includes('/'))
      .map(([k, v]) => ({
        id: k.slice(prefix.length),
        ref: { path: k },
        data: () => ({ ...v }),
      }))
      .filter(
        (d) =>
          !refOrQuery._filter ||
          d.data()[refOrQuery._filter.field] === refOrQuery._filter.val
      );
    return { docs };
  };

  customDocFactory = (docPath: string) => ({
    path: docPath,
    get: async () => readRef({ path: docPath }),
  });

  customCollectionFactory = (colPath: string) => ({
    path: colPath,
    where: (field: string, _op: string, val: unknown) => ({
      path: colPath,
      _filter: { field, val },
      limit: () => ({
        get: async () => readRef({ path: colPath, _filter: { field, val } }),
      }),
    }),
    limit: () => ({
      get: async () => readRef({ path: colPath }),
    }),
  });

  const resolveFieldValues = (data: Record<string, unknown>): Record<string, unknown> => {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(data)) {
      if (v && typeof v === 'object' && 'toDate' in v && typeof (v as { toDate: () => Date }).toDate === 'function') {
        out[k] = (v as { toDate: () => Date }).toDate().toISOString();
      } else {
        out[k] = v;
      }
    }
    return out;
  };

  mockRunTransaction.mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) => {
    const tx = {
      get: async (refOrQuery: { path: string; _filter?: { field: string; val: unknown } }) =>
        readRef(refOrQuery),
      set: (ref: { path: string }, data: Record<string, unknown>) => {
        store.set(ref.path, resolveFieldValues(data));
      },
      update: (ref: { path: string }, patch: Record<string, unknown>) => {
        const cur = store.get(ref.path) || {};
        store.set(ref.path, { ...cur, ...resolveFieldValues(patch) });
      },
      delete: (ref: { path: string }) => {
        store.delete(ref.path);
      },
    };
    return cb(tx);
  });

  return store;
}

function seedBaselineChurchEntries(): Array<[string, Record<string, unknown>]> {
  return [
    [
      `churches/${CHURCH_ID}`,
      {
        id: CHURCH_ID,
        name: 'Grace Chapel International',
        shortName: 'Grace Chapel',
        overseerId: 'ldr-overseer',
        overseerUid: OVERSEER_UID,
      },
    ],
    [
      `churches/${CHURCH_ID}/members/${OVERSEER_UID}`,
      {
        uid: OVERSEER_UID,
        churchId: CHURCH_ID,
        displayName: 'Pastor Daniel',
        permanentPosition: PermanentPosition.ChurchOverseer,
        status: 'Active',
      },
    ],
    [
      `churches/${CHURCH_ID}/members/${MINISTER_UID}`,
      {
        uid: MINISTER_UID,
        churchId: CHURCH_ID,
        displayName: 'Minister Samuel',
        permanentPosition: PermanentPosition.Minister,
        status: 'Active',
      },
    ],
    [
      `churches/${CHURCH_ID}/members/${GROUP_LEADER_UID}`,
      {
        uid: GROUP_LEADER_UID,
        churchId: CHURCH_ID,
        displayName: 'Leader Martha',
        permanentPosition: PermanentPosition.GroupLeader,
        status: 'Active',
      },
    ],
    [
      `churches/${CHURCH_ID}/members/${TEAM_MEMBER_UID}`,
      {
        uid: TEAM_MEMBER_UID,
        churchId: CHURCH_ID,
        displayName: 'Member Paul',
        permanentPosition: PermanentPosition.TeamMember,
        status: 'Active',
      },
    ],
    [
      `churches/${CHURCH_ID}/members/${GUEST_UID}`,
      {
        uid: GUEST_UID,
        churchId: CHURCH_ID,
        displayName: 'Guest Ruth',
        permanentPosition: PermanentPosition.Guest,
        status: 'Active',
      },
    ],
    [
      `churches/${CHURCH_ID}/leaders/ldr-overseer`,
      {
        id: 'ldr-overseer',
        churchId: CHURCH_ID,
        linkedUid: OVERSEER_UID,
        fullName: 'Pastor Daniel',
        email: 'daniel@church.org',
        permanentPosition: PermanentPosition.ChurchOverseer,
        customPositionTitle: 'Senior Overseer',
        reportsToId: '',
        isGuest: false,
        groupIds: [],
        responsibilities: [],
        joinedDate: '2025-01-01',
        activeStatus: 'Active',
        assignmentHistory: [],
        updatedAt: '2026-12-01T10:00:00.000Z',
      },
    ],
    [
      `churches/${CHURCH_ID}/leaders/ldr-minister`,
      {
        id: 'ldr-minister',
        churchId: CHURCH_ID,
        linkedUid: MINISTER_UID,
        fullName: 'Minister Samuel',
        email: 'samuel@church.org',
        permanentPosition: PermanentPosition.Minister,
        customPositionTitle: 'Missions Minister',
        reportsToId: 'ldr-overseer',
        isGuest: false,
        groupIds: ['grp-worship'],
        responsibilities: [],
        joinedDate: '2025-02-01',
        activeStatus: 'Active',
        assignmentHistory: [],
        updatedAt: '2026-12-01T10:00:00.000Z',
      },
    ],
    [
      `churches/${CHURCH_ID}/leaders/ldr-group-lead`,
      {
        id: 'ldr-group-lead',
        churchId: CHURCH_ID,
        linkedUid: GROUP_LEADER_UID,
        fullName: 'Leader Martha',
        email: 'martha@church.org',
        permanentPosition: PermanentPosition.GroupLeader,
        customPositionTitle: 'Choir Coordinator',
        reportsToId: 'ldr-minister',
        isGuest: false,
        groupIds: ['grp-worship'],
        responsibilities: [],
        joinedDate: '2025-03-01',
        activeStatus: 'Active',
        assignmentHistory: [],
        updatedAt: '2026-12-01T10:00:00.000Z',
      },
    ],
    [
      `churches/${CHURCH_ID}/leaders/ldr-member`,
      {
        id: 'ldr-member',
        churchId: CHURCH_ID,
        linkedUid: TEAM_MEMBER_UID,
        fullName: 'Member Paul',
        email: 'paul@church.org',
        permanentPosition: PermanentPosition.TeamMember,
        reportsToId: 'ldr-group-lead',
        isGuest: false,
        groupIds: [],
        responsibilities: [],
        joinedDate: '2025-04-01',
        activeStatus: 'Active',
        assignmentHistory: [],
        updatedAt: '2026-12-01T10:00:00.000Z',
      },
    ],
    [
      `churches/${CHURCH_ID}/leaders/ldr-guest`,
      {
        id: 'ldr-guest',
        churchId: CHURCH_ID,
        linkedUid: GUEST_UID,
        fullName: 'Guest Ruth',
        email: 'ruth@guest.org',
        permanentPosition: PermanentPosition.Guest,
        isGuest: true,
        guestOrganization: 'Bethel Ministries',
        groupIds: [],
        responsibilities: [],
        joinedDate: '2026-01-01',
        activeStatus: 'Visiting',
        assignmentHistory: [],
        updatedAt: '2026-12-01T10:00:00.000Z',
      },
    ],
    [
      `churches/${OTHER_CHURCH_ID}/leaders/ldr-foreign`,
      {
        id: 'ldr-foreign',
        churchId: OTHER_CHURCH_ID,
        linkedUid: 'uid-foreign-1',
        fullName: 'Foreign Leader',
        permanentPosition: PermanentPosition.Minister,
        isGuest: false,
        groupIds: [],
        responsibilities: [],
        joinedDate: '2025-01-01',
        activeStatus: 'Active',
        assignmentHistory: [],
      },
    ],
    [
      `churches/${OTHER_CHURCH_ID}/groups/grp-foreign`,
      {
        id: 'grp-foreign',
        churchId: OTHER_CHURCH_ID,
        name: 'Foreign Group',
        category: 'Worship',
        leaderId: 'ldr-foreign',
        memberIds: [],
        activities: [],
        status: 'Active',
      },
    ],
    [
      `churches/${CHURCH_ID}/groups/grp-worship`,
      {
        id: 'grp-worship',
        churchId: CHURCH_ID,
        name: 'Worship Team',
        category: 'Worship',
        description: 'Sanctuary worship',
        leaderId: 'ldr-group-lead',
        leaderUid: GROUP_LEADER_UID,
        assistantLeaderId: 'ldr-minister',
        memberIds: ['ldr-group-lead', 'ldr-minister'],
        activities: [],
        status: 'Active',
        createdAt: '2026-01-01',
        updatedAt: '2026-12-01T10:00:00.000Z',
      },
    ],
    [
      `churches/${CHURCH_ID}/groups/grp-worship/members/grp-worship-ldr-group-lead`,
      {
        id: 'grp-worship-ldr-group-lead',
        churchId: CHURCH_ID,
        groupId: 'grp-worship',
        leaderId: 'ldr-group-lead',
        memberUid: GROUP_LEADER_UID,
        role: 'Group Leader',
        status: 'Active',
      },
    ],
    [
      `churches/${CHURCH_ID}/groups/grp-worship/members/grp-worship-ldr-minister`,
      {
        id: 'grp-worship-ldr-minister',
        churchId: CHURCH_ID,
        groupId: 'grp-worship',
        leaderId: 'ldr-minister',
        memberUid: MINISTER_UID,
        role: 'Assistant Leader',
        status: 'Active',
      },
    ],
    [
      `churches/${CHURCH_ID}/monthlyPlans/plan-church-7b4-01-2026-12`,
      {
        id: 'plan-church-7b4-01-2026-12',
        churchId: CHURCH_ID,
        month: 12,
        year: 2026,
        theme: 'December Thanksgiving',
        monthlyLeaderId: 'ldr-minister',
        monthlyLeaderUid: MINISTER_UID,
        appointedById: 'ldr-overseer',
        delegatedWeeklyAuthority: true,
        allowGuestAppointmentByMonthlyLeader: false,
        publicationStatus: 'Published',
        notes: '',
        history: [],
        updatedAt: '2026-12-01T10:00:00.000Z',
      },
    ],
    [
      `churches/${CHURCH_ID}/services/svc-1`,
      {
        id: 'svc-1',
        churchId: CHURCH_ID,
        monthlyPlanId: 'plan-church-7b4-01-2026-12',
        weekNumber: 1,
        title: 'Sunday Morning Service',
        category: 'Sunday Service',
        date: '2026-12-06',
        startTime: '09:00',
        endTime: '11:30',
        venue: 'Main Sanctuary',
        monthlyLeaderId: 'ldr-minister',
        monthlyLeaderUid: MINISTER_UID,
        weeklyLeaderId: 'ldr-minister',
        weeklyLeaderUid: MINISTER_UID,
        guestLeaderIds: [],
        guestLeaderUids: [],
        assignedGroupIds: ['grp-worship'],
        description: 'First Sunday service',
        checklist: [
          { id: 'chk-1', label: 'Soundcheck', completed: true },
          { id: 'chk-2', label: 'Stage lighting', completed: false },
        ],
        status: 'Scheduled',
        appointmentStatus: 'Confirmed',
        createdByUid: OVERSEER_UID,
        updatedAt: '2026-12-01T10:00:00.000Z',
      },
    ],
    [
      `churches/${CHURCH_ID}/calendarEvents/evt-svc-1`,
      {
        id: 'evt-svc-1',
        churchId: CHURCH_ID,
        title: 'Sunday Morning Service',
        type: 'Regular Service',
        date: '2026-12-06',
        startTime: '09:00',
        endTime: '11:30',
        venue: 'Main Sanctuary',
        organizerId: 'ldr-minister',
        organizerUid: MINISTER_UID,
        relatedServiceId: 'svc-1',
        description: 'First Sunday service',
        status: 'Scheduled',
        createdByUid: OVERSEER_UID,
        updatedAt: '2026-12-01T10:00:00.000Z',
      },
    ],
    [
      `churches/${CHURCH_ID}/tasks/tsk-cancelled`,
      {
        id: 'tsk-cancelled',
        churchId: CHURCH_ID,
        title: 'Cancelled Duty',
        description: '',
        assigneeId: 'ldr-member',
        assigneeUid: TEAM_MEMBER_UID,
        assigningLeaderId: 'ldr-group-lead',
        assigningLeaderUid: GROUP_LEADER_UID,
        deadline: '2026-12-15',
        priority: TaskPriority.Medium,
        status: TaskStatus.Cancelled,
        notes: '',
        history: [],
        createdByUid: GROUP_LEADER_UID,
        updatedAt: '2026-12-01T10:00:00.000Z',
      },
    ],
    [
      `churches/${CHURCH_ID}/tasks/tsk-active`,
      {
        id: 'tsk-active',
        churchId: CHURCH_ID,
        title: 'Prepare Communion Elements',
        description: 'Setup table',
        assigneeId: 'ldr-member',
        assigneeUid: TEAM_MEMBER_UID,
        assigningLeaderId: 'ldr-group-lead',
        assigningLeaderUid: GROUP_LEADER_UID,
        deadline: '2026-12-06',
        priority: TaskPriority.High,
        status: TaskStatus.Completed,
        notes: '',
        history: [],
        createdByUid: GROUP_LEADER_UID,
        updatedAt: '2026-12-01T10:00:00.000Z',
      },
    ],
    [
      `churches/${CHURCH_ID}/meetings/mtg-1`,
      {
        id: 'mtg-1',
        churchId: CHURCH_ID,
        title: 'Leadership Sync',
        description: 'Monthly briefing',
        date: '2026-12-04',
        startTime: '18:00',
        endTime: '19:30',
        venue: 'Room A',
        organizerId: 'ldr-minister',
        organizerUid: MINISTER_UID,
        participantIds: ['ldr-overseer', 'ldr-minister'],
        agenda: ['Review calendar'],
        minutes: '',
        actionItems: [],
        status: 'Scheduled',
        createdByUid: MINISTER_UID,
        updatedAt: '2026-12-01T10:00:00.000Z',
      },
    ],
    [
      `churches/${CHURCH_ID}/calendarEvents/evt-mtg-1`,
      {
        id: 'evt-mtg-1',
        churchId: CHURCH_ID,
        title: 'Leadership Sync',
        type: 'Meeting',
        date: '2026-12-04',
        startTime: '18:00',
        endTime: '19:30',
        venue: 'Room A',
        organizerId: 'ldr-minister',
        organizerUid: MINISTER_UID,
        relatedMeetingId: 'mtg-1',
        description: 'Monthly briefing',
        attendeeCount: 2,
        status: 'Scheduled',
        createdByUid: MINISTER_UID,
        updatedAt: '2026-12-01T10:00:00.000Z',
      },
    ],
  ];
}

function setTokenActor(uid: string) {
  mockVerifyIdToken.mockResolvedValue({
    uid,
    email: `${uid}@church.org`,
    email_verified: true,
    name: uid,
    auth_time: Math.floor(Date.now() / 1000) - 60,
  });
}

describe('Phase 7B.4 — Operational Data Integrity, Rate-Limit Fail-Closed, & Security Hardening', () => {
  const originalFetch = globalThis.fetch;
  const savedEnv = { ...process.env };

  beforeEach(() => {
    vi.clearAllMocks();
    customDocFactory = null;
    customCollectionFactory = null;
    (firebaseAdminAppModule as unknown as { __resetMockApps: () => void }).__resetMockApps();
    resetAdminFirebaseCacheForTests();
    setRateLimitStoreForTests(new InMemoryRateLimitStore());
    resetRateLimiterForTests();

    delete process.env.FIREBASE_PROJECT_ID;
    delete process.env.FIREBASE_CONFIG;
    delete process.env.GCLOUD_PROJECT;
    delete process.env.GOOGLE_CLOUD_PROJECT;
    delete process.env.FIREBASE_FIRESTORE_DATABASE_ID;
    delete process.env.VITE_FIREBASE_PROJECT_ID;
    delete process.env.VITE_FIREBASE_FIRESTORE_DATABASE_ID;
    process.env.NODE_ENV = 'test';
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    setRateLimitStoreForTests();
    resetRateLimiterForTests();
    process.env = { ...savedEnv };
  });

  describe('1. Operational Reports: Server-Aggregated Metrics Integrity', () => {
    it('ignores fabricated summaryMetrics in POST /api/reports and computes real metrics from Firestore', async () => {
      makeInMemoryFirestore(seedBaselineChurchEntries());
      setTokenActor(OVERSEER_UID);
      const app = createApiApp();

      await withTestServer(app, async (baseUrl) => {
        const res = await originalFetch(`${baseUrl}/api/reports`, {
          method: 'POST',
          headers: {
            Authorization: 'Bearer valid-overseer',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            churchId: CHURCH_ID,
            title: 'December Executive Audit',
            periodLabel: '2026-12',
            status: 'Archived',
            summaryMetrics: {
              totalLeaders: 9999,
              activeGroups: 888,
              totalServices: 777,
              servicesWithWeeklyLead: 777,
              serviceReadinessPct: 100,
              totalTasks: 999,
              completedTasks: 999,
              overdueTasks: 0,
              ackPendingTasks: 0,
              upcomingEvents: 500,
              meetingsCount: 500,
            },
          }),
        });

        expect(res.status).toBe(201);
        const body = (await res.json()) as Record<string, unknown>;
        expect(body.status).toBe('Generated');
        expect(body.summaryMetrics).toEqual({
          totalLeaders: 5,
          activeGroups: 1,
          totalServices: 1,
          servicesWithWeeklyLead: 1,
          serviceReadinessPct: 50, // 1 of 2 checklist items complete
          totalTasks: 2,
          completedTasks: 1,
          overdueTasks: 0,
          ackPendingTasks: 0,
          upcomingEvents: 2,
          meetingsCount: 1,
        });
      });
    });
  });

  describe('2. Tasks: Full Edit, Delete, Cancelled Reopen Denial, & Optimistic Concurrency', () => {
    it('blocks non-Senior Leadership from reopening Cancelled tasks, rejects cross-church links, and enforces 409 CONCURRENT_CONFLICT', async () => {
      const store = makeInMemoryFirestore(seedBaselineChurchEntries());
      const app = createApiApp();

      await withTestServer(app, async (baseUrl) => {
        // Group Leader cannot reopen Cancelled task
        setTokenActor(GROUP_LEADER_UID);
        const reopenRes = await originalFetch(`${baseUrl}/api/tasks/tsk-cancelled/update`, {
          method: 'POST',
          headers: { Authorization: 'Bearer tok', 'Content-Type': 'application/json' },
          body: JSON.stringify({
            churchId: CHURCH_ID,
            status: TaskStatus.InProgress,
          }),
        });
        expect(reopenRes.status).toBe(403);

        // Team Member cannot reassign or edit task definition
        setTokenActor(TEAM_MEMBER_UID);
        const memberEditRes = await originalFetch(`${baseUrl}/api/tasks/tsk-active/update`, {
          method: 'POST',
          headers: { Authorization: 'Bearer tok', 'Content-Type': 'application/json' },
          body: JSON.stringify({
            churchId: CHURCH_ID,
            title: 'Tampered Task Title',
          }),
        });
        expect(memberEditRes.status).toBe(403);

        // Cross-church groupId rejected with 404
        setTokenActor(OVERSEER_UID);
        const crossTenantRes = await originalFetch(`${baseUrl}/api/tasks`, {
          method: 'POST',
          headers: { Authorization: 'Bearer tok', 'Content-Type': 'application/json' },
          body: JSON.stringify({
            churchId: CHURCH_ID,
            title: 'Cross Church Link',
            assigneeId: 'ldr-member',
            groupId: 'grp-foreign',
            deadline: '2026-12-20',
            priority: TaskPriority.Low,
          }),
        });
        expect(crossTenantRes.status).toBe(404);
        expect(await crossTenantRes.json()).toMatchObject({ code: 'GROUP_NOT_FOUND' });

        // Stale expectedUpdatedAt returns 409 CONCURRENT_CONFLICT
        const staleRes = await originalFetch(`${baseUrl}/api/tasks/tsk-active/update`, {
          method: 'POST',
          headers: { Authorization: 'Bearer tok', 'Content-Type': 'application/json' },
          body: JSON.stringify({
            churchId: CHURCH_ID,
            title: 'Updated Title',
            expectedUpdatedAt: '2025-01-01T00:00:00.000Z',
          }),
        });
        expect(staleRes.status).toBe(409);
        expect(await staleRes.json()).toMatchObject({ code: 'CONCURRENT_CONFLICT' });

        // Overseer can delete task atomically with matching expectedUpdatedAt
        const delRes = await originalFetch(`${baseUrl}/api/tasks/tsk-active/delete`, {
          method: 'POST',
          headers: { Authorization: 'Bearer tok', 'Content-Type': 'application/json' },
          body: JSON.stringify({
            churchId: CHURCH_ID,
            reason: 'Duplicate duty',
            expectedUpdatedAt: '2026-12-01T10:00:00.000Z',
          }),
        });
        expect(delRes.status).toBe(200);
        expect(store.has(`churches/${CHURCH_ID}/tasks/tsk-active`)).toBe(false);
      });
    });
  });

  describe('3. Services, Calendar Events & Meetings: Time Ordering, Out-of-Month, Concurrency & Calendar Sync', () => {
    it('enforces endTime > startTime, out-of-month service date rejection, 409 conflict, and atomic meeting calendar sync', async () => {
      const store = makeInMemoryFirestore(seedBaselineChurchEntries());
      const app = createApiApp();

      await withTestServer(app, async (baseUrl) => {
        setTokenActor(OVERSEER_UID);

        // endTime <= startTime rejected
        const badTimeEvt = await originalFetch(`${baseUrl}/api/calendar-events`, {
          method: 'POST',
          headers: { Authorization: 'Bearer tok', 'Content-Type': 'application/json' },
          body: JSON.stringify({
            churchId: CHURCH_ID,
            title: 'Invalid Time Event',
            type: 'Conference',
            date: '2026-12-18',
            startTime: '15:00',
            endTime: '14:00',
            organizerId: 'ldr-overseer',
          }),
        });
        expect(badTimeEvt.status).toBe(400);

        // Out-of-month service date rejected with 400 OUT_OF_MONTH_SCOPE
        const outOfMonthSvc = await originalFetch(`${baseUrl}/api/services`, {
          method: 'POST',
          headers: { Authorization: 'Bearer tok', 'Content-Type': 'application/json' },
          body: JSON.stringify({
            churchId: CHURCH_ID,
            monthlyPlanId: 'plan-church-7b4-01-2026-12',
            weekNumber: 1,
            title: 'Wrong Month Service',
            category: 'Sunday Service',
            date: '2027-01-03',
            startTime: '09:00',
            endTime: '11:00',
          }),
        });
        expect(outOfMonthSvc.status).toBe(400);
        expect(await outOfMonthSvc.json()).toMatchObject({ code: 'OUT_OF_MONTH_SCOPE' });

        // Stale service update rejected with 409 CONCURRENT_CONFLICT
        const staleSvcRes = await originalFetch(`${baseUrl}/api/services/svc-1/update`, {
          method: 'POST',
          headers: { Authorization: 'Bearer tok', 'Content-Type': 'application/json' },
          body: JSON.stringify({
            churchId: CHURCH_ID,
            venue: 'Old Hall',
            expectedUpdatedAt: '2020-01-01T00:00:00.000Z',
          }),
        });
        expect(staleSvcRes.status).toBe(409);

        // Meeting update atomically updates synced calendar event
        setTokenActor(MINISTER_UID);
        const mtgRes = await originalFetch(`${baseUrl}/api/meetings/mtg-1/update`, {
          method: 'POST',
          headers: { Authorization: 'Bearer tok', 'Content-Type': 'application/json' },
          body: JSON.stringify({
            churchId: CHURCH_ID,
            title: 'Expanded Leadership Sync',
            venue: 'Main Boardroom',
            expectedUpdatedAt: '2026-12-01T10:00:00.000Z',
          }),
        });
        expect(mtgRes.status).toBe(200);
        const syncedEvt = store.get(`churches/${CHURCH_ID}/calendarEvents/evt-mtg-1`);
        expect(syncedEvt?.title).toBe('Expanded Leadership Sync');
        expect(syncedEvt?.venue).toBe('Main Boardroom');
      });
    });
  });

  describe('4. Groups & Leaders: Guest Rejection, Role Scoping, Hierarchy Cycles, & Membership Sync', () => {
    it('blocks Guest group membership, Group Leader leadership overrides, non-Overseer structural edits, and reporting cycles', async () => {
      const store = makeInMemoryFirestore(seedBaselineChurchEntries());
      const app = createApiApp();

      await withTestServer(app, async (baseUrl) => {
        setTokenActor(OVERSEER_UID);

        // Reject Guest member in group creation
        const guestGroupRes = await originalFetch(`${baseUrl}/api/groups`, {
          method: 'POST',
          headers: { Authorization: 'Bearer tok', 'Content-Type': 'application/json' },
          body: JSON.stringify({
            churchId: CHURCH_ID,
            name: 'Media Team',
            category: 'Media',
            leaderId: 'ldr-group-lead',
            memberIds: ['ldr-guest'],
          }),
        });
        expect(guestGroupRes.status).toBe(400);
        expect(await guestGroupRes.json()).toMatchObject({ code: 'GUEST_INELIGIBLE' });

        // Group Leader blocked from changing group leaderId
        setTokenActor(GROUP_LEADER_UID);
        const hijackGroupRes = await originalFetch(`${baseUrl}/api/groups/grp-worship/update`, {
          method: 'POST',
          headers: { Authorization: 'Bearer tok', 'Content-Type': 'application/json' },
          body: JSON.stringify({
            churchId: CHURCH_ID,
            leaderId: 'ldr-member',
          }),
        });
        expect(hijackGroupRes.status).toBe(403);

        // Overseer updates group membership -> syncs groups/{id}/members and leaders.groupIds
        setTokenActor(OVERSEER_UID);
        const updateGrpRes = await originalFetch(`${baseUrl}/api/groups/grp-worship/update`, {
          method: 'POST',
          headers: { Authorization: 'Bearer tok', 'Content-Type': 'application/json' },
          body: JSON.stringify({
            churchId: CHURCH_ID,
            assistantLeaderId: '',
            memberIds: ['ldr-group-lead', 'ldr-member'],
            expectedUpdatedAt: '2026-12-01T10:00:00.000Z',
          }),
        });
        expect(updateGrpRes.status).toBe(200);
        expect(
          store.has(`churches/${CHURCH_ID}/groups/grp-worship/members/grp-worship-ldr-minister`)
        ).toBe(false);
        expect(
          store.has(`churches/${CHURCH_ID}/groups/grp-worship/members/grp-worship-ldr-member`)
        ).toBe(true);
        expect(store.get(`churches/${CHURCH_ID}/leaders/ldr-minister`)?.groupIds).toEqual([]);
        expect(store.get(`churches/${CHURCH_ID}/leaders/ldr-member`)?.groupIds).toEqual(['grp-worship']);

        // Non-Overseer (Group Leader) cannot alter customPositionTitle or reportsToId on updateLeader
        setTokenActor(GROUP_LEADER_UID);
        const nonOverseerLeaderEdit = await originalFetch(`${baseUrl}/api/leaders/ldr-member/update`, {
          method: 'POST',
          headers: { Authorization: 'Bearer tok', 'Content-Type': 'application/json' },
          body: JSON.stringify({
            churchId: CHURCH_ID,
            reportsToId: 'ldr-overseer',
          }),
        });
        expect(nonOverseerLeaderEdit.status).toBe(403);

        // Overseer reporting cycle (ldr-overseer -> ldr-group-lead -> ldr-minister -> ldr-overseer) rejected
        setTokenActor(OVERSEER_UID);
        const cycleRes = await originalFetch(`${baseUrl}/api/leaders/ldr-overseer/update`, {
          method: 'POST',
          headers: { Authorization: 'Bearer tok', 'Content-Type': 'application/json' },
          body: JSON.stringify({
            churchId: CHURCH_ID,
            reportsToId: 'ldr-group-lead',
          }),
        });
        expect(cycleRes.status).toBe(400);

        // Reporting cycle also blocked in /api/authority/positions
        const posCycleRes = await originalFetch(`${baseUrl}/api/authority/positions`, {
          method: 'POST',
          headers: { Authorization: 'Bearer tok', 'Content-Type': 'application/json' },
          body: JSON.stringify({
            churchId: CHURCH_ID,
            leaderId: 'ldr-minister',
            permanentPosition: PermanentPosition.AssistantPastor,
            reportsToId: 'ldr-group-lead',
          }),
        });
        expect(posCycleRes.status).toBe(400);
      });
    });
  });

  describe('5. Rate Limiter Fail-Closed Policy on Sensitive Mutations', () => {
    it('throws RateLimitStorageUnavailableError (HTTP 503) on sensitive mutations when Firestore rate store fails, while degrading reads gracefully', async () => {
      makeInMemoryFirestore(seedBaselineChurchEntries());
      setTokenActor(OVERSEER_UID);

      const firestoreStore = new FirestoreRateLimitStore();
      setRateLimitStoreForTests(firestoreStore);

      // Force transaction failures during rate limiting
      mockRunTransaction.mockRejectedValueOnce(new Error('Simulated Firestore store outage'));
      await expect(
        firestoreStore.consume(
          'rl-key-mut',
          RATE_LIMIT_POLICIES.operationsMutation.maxRequests,
          RATE_LIMIT_POLICIES.operationsMutation.windowMs,
          Date.now(),
          { failClosedOnStoreError: true }
        )
      ).rejects.toBeInstanceOf(RateLimitStorageUnavailableError);

      // Read endpoints degrade gracefully when failClosedOnStoreError is false
      mockRunTransaction.mockRejectedValueOnce(new Error('Simulated Firestore read outage'));
      const degradedRead = await firestoreStore.consume(
        'rl-key-read',
        RATE_LIMIT_POLICIES.sessionRead.maxRequests,
        RATE_LIMIT_POLICIES.sessionRead.windowMs,
        Date.now(),
        { failClosedOnStoreError: false }
      );
      expect(degradedRead.allowed).toBe(true);

      // Verify Express endpoint maps RateLimitStorageUnavailableError to HTTP 503 RATE_LIMIT_UNAVAILABLE
      mockRunTransaction.mockRejectedValue(new Error('Firestore rate limiter down'));
      const app = createApiApp();
      await withTestServer(app, async (baseUrl) => {
        const res = await originalFetch(`${baseUrl}/api/tasks`, {
          method: 'POST',
          headers: { Authorization: 'Bearer tok', 'Content-Type': 'application/json' },
          body: JSON.stringify({
            churchId: CHURCH_ID,
            title: 'Fail Closed Check',
            deadline: '2026-12-20',
            priority: TaskPriority.Medium,
          }),
        });
        expect(res.status).toBe(503);
        expect(await res.json()).toMatchObject({ code: 'RATE_LIMIT_UNAVAILABLE' });
      });
    });

    it('falls back to bounded in-memory limiter in non-production when Admin ADC is unavailable, while failing closed in production', async () => {
      const firestoreStore = new FirestoreRateLimitStore();
      const prevNodeEnv = process.env.NODE_ENV;
      const prevFnTarget = process.env.FUNCTION_TARGET;

      try {
        process.env.NODE_ENV = 'development';
        delete process.env.FUNCTION_TARGET;
        mockRunTransaction.mockRejectedValueOnce(new Error('Could not load the default credentials.'));

        const devDecision = await firestoreStore.consume(
          'rl-dev-adc-missing',
          RATE_LIMIT_POLICIES.onboardingComplete.maxRequests,
          RATE_LIMIT_POLICIES.onboardingComplete.windowMs,
          Date.now(),
          { failClosedOnStoreError: true }
        );
        expect(devDecision.allowed).toBe(true);

        process.env.NODE_ENV = 'production';
        mockRunTransaction.mockRejectedValueOnce(new Error('Could not load the default credentials.'));
        await expect(
          firestoreStore.consume(
            'rl-prod-adc-missing',
            RATE_LIMIT_POLICIES.onboardingComplete.maxRequests,
            RATE_LIMIT_POLICIES.onboardingComplete.windowMs,
            Date.now(),
            { failClosedOnStoreError: true }
          )
        ).rejects.toBeInstanceOf(RateLimitStorageUnavailableError);
      } finally {
        process.env.NODE_ENV = prevNodeEnv;
        if (prevFnTarget === undefined) delete process.env.FUNCTION_TARGET;
        else process.env.FUNCTION_TARGET = prevFnTarget;
      }
    });
  });

  describe('6. Firestore Rules & CSP Externalization Static Verification', () => {
    it('confirms operational Firestore collections are locked against client writes and index.html uses external /theme-init.js', () => {
      const rules = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
      const indexHtml = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8');
      const themeInit = fs.readFileSync(path.resolve(process.cwd(), 'public/theme-init.js'), 'utf8');

      // Ensure operational collection blocks deny create/update/delete from clients
      for (const marker of [
        'match /leaders/{leaderId}',
        'match /groups/{groupId}',
        'match /members/{membershipId}',
        'match /monthlyPlans/{planId}',
        'match /services/{serviceId}',
        'match /calendarEvents/{eventId}',
        'match /tasks/{taskId}',
        'match /meetings/{meetingId}',
        'match /reports/{reportId}',
      ]) {
        const idx = rules.indexOf(marker);
        expect(idx).toBeGreaterThan(-1);
        const slice = rules.slice(idx, idx + 1200);
        expect(slice).toContain('allow create, update, delete: if false;');
      }

      // Guest equality isolation remains intact on services & appointments
      expect(rules).toContain("request.auth.uid in existing().guestLeaderUids");
      expect(rules).toContain("existing().targetUid == request.auth.uid");

      // index.html contains no inline <script> body and references external /theme-init.js
      expect(indexHtml).toContain('<script src="/theme-init.js"></script>');
      expect(indexHtml).not.toMatch(/<script(?![^>]*src=)[^>]*>/i);
      expect(themeInit).toContain('shepherddesk-theme');
    });
  });
});
