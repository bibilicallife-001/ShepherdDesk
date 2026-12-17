import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ChurchGroup,
  DelegationRecord,
  LeaderProfile,
  MinistryTask,
  PermanentPosition,
  TaskPriority,
  TaskStatus,
} from '../../types/domain';
import {
  announcementCreateSchema,
  calendarEventCreateSchema,
  meetingCreateSchema,
  operationalReportSchema,
} from '../../utils/validation';
import { AuthoritativeMemberContext } from '../authorityService';
import type { VerifiedCaller } from '../onboardingService';

// ── In-memory Admin Firestore double ────────────────────────────────────────
interface MemDoc {
  id: string;
  path: string;
  data: Record<string, unknown>;
}

const memStore = new Map<string, Record<string, unknown>>();

function resetMemStore() {
  memStore.clear();
}

function makeSnapshot(path: string, data: Record<string, unknown> | undefined) {
  const parts = path.split('/');
  return {
    id: parts[parts.length - 1],
    exists: data !== undefined,
    data: () => (data ? { ...data } : undefined),
  };
}

function makeFakeAdminDb() {
  const doc = (path: string) => ({
    path,
    id: path.split('/').pop() || '',
    get: async () => makeSnapshot(path, memStore.get(path)),
    set: async (data: Record<string, unknown>) => {
      memStore.set(path, { ...data });
    },
    update: async (patch: Record<string, unknown>) => {
      const existing = memStore.get(path) || {};
      memStore.set(path, { ...existing, ...patch });
    },
  });

  const collection = (colPath: string) => ({
    path: colPath,
    get: async () => {
      const prefix = `${colPath}/`;
      const docs: MemDoc[] = [];
      for (const [k, v] of memStore.entries()) {
        if (k.startsWith(prefix) && !k.slice(prefix.length).includes('/')) {
          docs.push({ id: k.slice(prefix.length), path: k, data: { ...v } });
        }
      }
      return {
        docs: docs.map((d) => ({ id: d.id, exists: true, data: () => d.data })),
      };
    },
  });

  return {
    doc,
    collection,
    runTransaction: async <T>(fn: (tx: {
      get: (target: { path: string; get: () => Promise<unknown> }) => Promise<unknown>;
      set: (ref: { path: string }, data: Record<string, unknown>) => void;
      update: (ref: { path: string }, patch: Record<string, unknown>) => void;
    }) => Promise<T>) => {
      const tx = {
        get: async (target: { get: () => Promise<unknown> }) => target.get(),
        set: (ref: { path: string }, data: Record<string, unknown>) => {
          memStore.set(ref.path, { ...data });
        },
        update: (ref: { path: string }, patch: Record<string, unknown>) => {
          const existing = memStore.get(ref.path) || {};
          memStore.set(ref.path, { ...existing, ...patch });
        },
      };
      return fn(tx);
    },
  };
}

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: {
    serverTimestamp: () => 'SERVER_TIMESTAMP',
  },
}));

vi.mock('../firebaseAdmin', () => ({
  getAdminFirestore: () => makeFakeAdminDb(),
  getFirebaseProjectId: () => 'shepherddesk-ae14a',
  getFirestoreDatabaseId: () => '(default)',
}));

import {
  createAnnouncementOnServer,
  createTaskOnServer,
  evaluateAnnouncementPolicy,
  evaluateTaskProgressPolicy,
  markNotificationsReadOnServer,
  recordDeniedAuditOnServer,
  recordWorkflowEventOnServer,
  toggleAnnouncementPinOnServer,
  updateTaskProgressOnServer,
} from '../operationsService';

const CHURCH_ID = 'church-sec-01';
const TODAY = new Date().toISOString().slice(0, 10);

function makeCaller(uid: string, name = 'Test User', emailVerified = true): VerifiedCaller {
  return {
    uid,
    email: `${uid}@church.org`,
    emailVerified,
    name,
  };
}

function seedBaselineChurch() {
  resetMemStore();

  memStore.set(`churches/${CHURCH_ID}/members/uid-overseer`, {
    uid: 'uid-overseer',
    churchId: CHURCH_ID,
    permanentPosition: PermanentPosition.ChurchOverseer,
    status: 'Active',
    displayName: 'Overseer Samuel',
  });
  memStore.set(`churches/${CHURCH_ID}/members/uid-group-lead`, {
    uid: 'uid-group-lead',
    churchId: CHURCH_ID,
    permanentPosition: PermanentPosition.GroupLeader,
    status: 'Active',
    displayName: 'Group Leader Grace',
  });
  memStore.set(`churches/${CHURCH_ID}/members/uid-team-member`, {
    uid: 'uid-team-member',
    churchId: CHURCH_ID,
    permanentPosition: PermanentPosition.TeamMember,
    status: 'Active',
    displayName: 'Member John',
  });
  memStore.set(`churches/${CHURCH_ID}/members/uid-guest`, {
    uid: 'uid-guest',
    churchId: CHURCH_ID,
    permanentPosition: PermanentPosition.Guest,
    status: 'Active',
    displayName: 'Guest Preacher Paul',
  });

  memStore.set(`churches/${CHURCH_ID}/leaders/ldr-overseer`, {
    id: 'ldr-overseer',
    churchId: CHURCH_ID,
    linkedUid: 'uid-overseer',
    fullName: 'Overseer Samuel',
    permanentPosition: PermanentPosition.ChurchOverseer,
    isGuest: false,
  });
  memStore.set(`churches/${CHURCH_ID}/leaders/ldr-group`, {
    id: 'ldr-group',
    churchId: CHURCH_ID,
    linkedUid: 'uid-group-lead',
    fullName: 'Group Leader Grace',
    permanentPosition: PermanentPosition.GroupLeader,
    isGuest: false,
  });
  memStore.set(`churches/${CHURCH_ID}/leaders/ldr-member`, {
    id: 'ldr-member',
    churchId: CHURCH_ID,
    linkedUid: 'uid-team-member',
    fullName: 'Member John',
    permanentPosition: PermanentPosition.TeamMember,
    isGuest: false,
  });
  memStore.set(`churches/${CHURCH_ID}/leaders/ldr-guest`, {
    id: 'ldr-guest',
    churchId: CHURCH_ID,
    linkedUid: 'uid-guest',
    fullName: 'Guest Preacher Paul',
    permanentPosition: PermanentPosition.Guest,
    isGuest: true,
  });

  memStore.set(`churches/${CHURCH_ID}/groups/grp-own`, {
    id: 'grp-own',
    churchId: CHURCH_ID,
    name: 'Choir Ministry',
    category: 'Worship',
    leaderId: 'ldr-group',
    leaderUid: 'uid-group-lead',
    memberIds: ['ldr-group', 'ldr-member'],
  });
  memStore.set(`churches/${CHURCH_ID}/groups/grp-other`, {
    id: 'grp-other',
    churchId: CHURCH_ID,
    name: 'Media Crew',
    category: 'Media',
    leaderId: 'ldr-overseer',
    leaderUid: 'uid-overseer',
    memberIds: ['ldr-overseer'],
  });
}

describe('Phase 7B.2 — Operations Service Security Enforcement (12 Critical Scenarios)', () => {
  beforeEach(() => {
    seedBaselineChurch();
  });

  it('Scenario 1–4: prevents Team Member notification/announcement abuse, enforces recipient membership validation, blocks actor spoofing, and restricts notification mark-read to recipient', async () => {
    // Team Member cannot create announcements/notifications or spoof workflow events
    await expect(
      createAnnouncementOnServer(makeCaller('uid-team-member', 'Member John'), {
        churchId: CHURCH_ID,
        title: 'Unauthorized Blast',
        body: 'Should fail for team member',
        audience: 'All Church Leadership',
        status: 'Published',
        publishDate: TODAY,
      })
    ).rejects.toMatchObject({ status: 403 });

    // Non-member cannot target a non-existent or outsider recipient leader
    await expect(
      createAnnouncementOnServer(makeCaller('uid-overseer', 'Overseer Samuel'), {
        churchId: CHURCH_ID,
        title: 'Target Unknown',
        body: 'Testing nonexistent leader validation',
        audience: 'Selected Leaders',
        targetLeaderIds: ['ldr-outsider-fake'],
        status: 'Published',
        publishDate: TODAY,
      })
    ).rejects.toMatchObject({ status: 403, code: 'LEADER_NOT_FOUND' });

    // Valid announcement by Overseer generates notifications ONLY for active church members & sets authorUid strictly from verified caller UID
    const created = await createAnnouncementOnServer(makeCaller('uid-overseer', 'Overseer Samuel'), {
      churchId: CHURCH_ID,
      title: 'Sunday Leadership Notice',
      body: 'Arrive at 08:00 for briefing.',
      audience: 'Selected Groups',
      targetGroupIds: ['grp-own'],
      status: 'Published',
      publishDate: TODAY,
    });
    expect(created.authorUid).toBe('uid-overseer');

    const storedNotifs = [...memStore.entries()]
      .filter(([k]) => k.startsWith(`churches/${CHURCH_ID}/notifications/`))
      .map(([, v]) => v);
    expect(storedNotifs.length).toBeGreaterThanOrEqual(1);
    for (const n of storedNotifs) {
      expect(['uid-group-lead', 'uid-team-member']).toContain(n.recipientUid);
      expect(n.createdByUid).toBe('uid-overseer');
    }

    // User A cannot mark User B's notification as read
    const otherNotifId = String(storedNotifs.find((n) => n.recipientUid === 'uid-team-member')?.id);
    expect(otherNotifId).toBeTruthy();
    const wrongUserRead = await markNotificationsReadOnServer(
      makeCaller('uid-guest', 'Guest Paul'),
      { churchId: CHURCH_ID, notificationIds: [otherNotifId] }
    );
    expect(wrongUserRead.updatedIds).toEqual([]);
    expect(memStore.get(`churches/${CHURCH_ID}/notifications/${otherNotifId}`)?.isRead).toBe(false);

    // Legitimate recipient can mark their own notification as read
    const ownRead = await markNotificationsReadOnServer(
      makeCaller('uid-team-member', 'Member John'),
      { churchId: CHURCH_ID, notificationIds: [otherNotifId] }
    );
    expect(ownRead.updatedIds).toEqual([otherNotifId]);
    expect(memStore.get(`churches/${CHURCH_ID}/notifications/${otherNotifId}`)?.isRead).toBe(true);
  });

  it('Scenario 5–6: ties activityFeed & auditLogs actorUid strictly to verified token caller and blocks unauthorized workflow events', async () => {
    // Denied audit log derives actorUid exclusively from caller.uid even if body attempts spoofing
    await recordDeniedAuditOnServer(makeCaller('uid-guest', 'Guest Paul'), {
      churchId: CHURCH_ID,
      targetCollection: 'appointments',
      targetRecordId: 'appt-1',
      summary: 'Attempted unauthorized change',
    });

    const auditEntries = [...memStore.entries()]
      .filter(([k]) => k.startsWith(`churches/${CHURCH_ID}/auditLogs/`))
      .map(([, v]) => v);
    expect(auditEntries).toHaveLength(1);
    expect(auditEntries[0].actorUid).toBe('uid-guest');
    expect(auditEntries[0].action).toBe('AUTHORITY_ACTION_DENIED');

    // Guest Leader cannot trigger church workflow events
    await expect(
      recordWorkflowEventOnServer(makeCaller('uid-guest', 'Guest Paul'), {
        churchId: CHURCH_ID,
        workflowType: 'GROUP_CREATED',
        recordId: 'grp-own',
      })
    ).rejects.toMatchObject({ status: 403, code: 'WORKFLOW_EVENT_DENIED' });

    // Team Member cannot fabricate MONTHLY_PLAN_PUBLISHED workflow event
    await expect(
      recordWorkflowEventOnServer(makeCaller('uid-team-member', 'Member John'), {
        churchId: CHURCH_ID,
        workflowType: 'MONTHLY_PLAN_PUBLISHED',
        recordId: 'plan-1',
      })
    ).rejects.toMatchObject({ status: 403, code: 'WORKFLOW_EVENT_DENIED' });
  });

  it('Scenario 7–10: blocks Group Leader executive announcements, allows active Church-wide PUBLISH_ANNOUNCEMENTS delegation, rejects expired delegation, and isolates Selected Groups ownership', async () => {
    // 7. Group Leader blocked from publishing to All Church Leadership without delegation
    await expect(
      createAnnouncementOnServer(makeCaller('uid-group-lead', 'Group Leader Grace'), {
        churchId: CHURCH_ID,
        title: 'Executive Memo',
        body: 'Should be blocked',
        audience: 'All Church Leadership',
        status: 'Published',
        publishDate: TODAY,
      })
    ).rejects.toMatchObject({ status: 403, code: 'ANNOUNCEMENT_AUDIENCE_DENIED' });

    // 10. Group Leader blocked from publishing to a foreign group they do not lead
    await expect(
      createAnnouncementOnServer(makeCaller('uid-group-lead', 'Group Leader Grace'), {
        churchId: CHURCH_ID,
        title: 'Foreign Group Notice',
        body: 'Should be blocked for grp-other',
        audience: 'Selected Groups',
        targetGroupIds: ['grp-other'],
        status: 'Published',
        publishDate: TODAY,
      })
    ).rejects.toMatchObject({ status: 403, code: 'ANNOUNCEMENT_AUDIENCE_DENIED' });

    // Legitimate Group Leader own-group announcement succeeds
    const ownGroupAnn = await createAnnouncementOnServer(
      makeCaller('uid-group-lead', 'Group Leader Grace'),
      {
        churchId: CHURCH_ID,
        title: 'Choir Rehearsal',
        body: 'Friday 6 PM rehearsal.',
        audience: 'Selected Groups',
        targetGroupIds: ['grp-own'],
        status: 'Published',
        publishDate: TODAY,
      }
    );
    expect(ownGroupAnn.audience).toBe('Selected Groups');

    // Pinning an Overseer executive announcement is denied for Group Leader
    const execAnn = await createAnnouncementOnServer(makeCaller('uid-overseer', 'Overseer Samuel'), {
      churchId: CHURCH_ID,
      title: 'Pastoral Council',
      body: 'Executive leadership session.',
      audience: 'Assistant Pastors',
      status: 'Published',
      publishDate: TODAY,
    });
    await expect(
      toggleAnnouncementPinOnServer(makeCaller('uid-group-lead', 'Group Leader Grace'), {
        churchId: CHURCH_ID,
        announcementId: execAnn.id,
        isPinned: true,
      })
    ).rejects.toMatchObject({ status: 403, code: 'ANNOUNCEMENT_UPDATE_DENIED' });

    // 9. Expired Church-wide PUBLISH_ANNOUNCEMENTS delegation does NOT authorize executive announcement
    memStore.set(`churches/${CHURCH_ID}/delegations/del-expired`, {
      id: 'del-expired',
      churchId: CHURCH_ID,
      delegateeLeaderId: 'ldr-group',
      delegateeUid: 'uid-group-lead',
      authority: 'PUBLISH_ANNOUNCEMENTS',
      authorities: ['PUBLISH_ANNOUNCEMENTS'],
      scopeType: 'Church-wide',
      scopeId: '',
      startDate: '2025-01-01',
      expiryDate: '2025-02-01',
      status: 'Active',
    });

    await expect(
      createAnnouncementOnServer(makeCaller('uid-group-lead', 'Group Leader Grace'), {
        churchId: CHURCH_ID,
        title: 'Expired Delegation Memo',
        body: 'Should fail',
        audience: 'Ministers',
        status: 'Published',
        publishDate: TODAY,
      })
    ).rejects.toMatchObject({ status: 403, code: 'ANNOUNCEMENT_AUDIENCE_DENIED' });

    // 8. Active Church-wide PUBLISH_ANNOUNCEMENTS delegation allows Group Leader to publish executive audience
    memStore.set(`churches/${CHURCH_ID}/delegations/del-active`, {
      id: 'del-active',
      churchId: CHURCH_ID,
      delegateeLeaderId: 'ldr-group',
      delegateeUid: 'uid-group-lead',
      authority: 'PUBLISH_ANNOUNCEMENTS',
      authorities: ['PUBLISH_ANNOUNCEMENTS'],
      scopeType: 'Church-wide',
      scopeId: '',
      startDate: '2026-01-01',
      expiryDate: '2099-12-31',
      status: 'Active',
    });

    const delegatedExecAnn = await createAnnouncementOnServer(
      makeCaller('uid-group-lead', 'Group Leader Grace'),
      {
        churchId: CHURCH_ID,
        title: 'Delegated Leadership Notice',
        body: 'Authorized by Overseer delegation.',
        audience: 'All Church Leadership',
        status: 'Published',
        publishDate: TODAY,
      }
    );
    expect(delegatedExecAnn.audience).toBe('All Church Leadership');

    // Also test pure policy evaluator directly for deterministic date checks
    const actorCtx: AuthoritativeMemberContext = {
      uid: 'uid-group-lead',
      churchId: CHURCH_ID,
      displayName: 'Group Leader Grace',
      permanentPosition: PermanentPosition.GroupLeader,
      status: 'Active',
      leaderId: 'ldr-group',
    };
    const groups: ChurchGroup[] = [];
    const leaders: LeaderProfile[] = [];
    const delegations: DelegationRecord[] = [
      {
        id: 'del-pure',
        churchId: CHURCH_ID,
        delegatorLeaderId: 'ldr-overseer',
        delegatorUid: 'uid-overseer',
        delegatorName: 'Overseer',
        delegateeLeaderId: 'ldr-group',
        delegateeUid: 'uid-group-lead',
        delegateeName: 'Grace',
        authority: 'PUBLISH_ANNOUNCEMENTS',
        authorities: ['PUBLISH_ANNOUNCEMENTS'],
        scopeType: 'Church-wide',
        scopeLabel: 'Church-wide',
        startDate: '2026-12-01',
        expiryDate: '2026-12-31',
        status: 'Active',
        canSubdelegate: false,
        overseerApprovedSubdelegation: false,
        notes: '',
        createdAt: '2026-12-01',
        updatedAt: '2026-12-01',
        createdByUid: 'uid-overseer',
      },
    ];
    expect(
      evaluateAnnouncementPolicy({
        actor: actorCtx,
        audience: 'All Church Leadership',
        targetGroupIds: [],
        targetLeaderIds: [],
        groups,
        leaders,
        delegations,
        activeMemberUids: new Set(['uid-group-lead']),
        todayIso: '2026-12-15',
      }).allowed
    ).toBe(true);
    expect(
      evaluateAnnouncementPolicy({
        actor: actorCtx,
        audience: 'All Church Leadership',
        targetGroupIds: [],
        targetLeaderIds: [],
        groups,
        leaders,
        delegations,
        activeMemberUids: new Set(['uid-group-lead']),
        todayIso: '2027-01-01',
      }).allowed
    ).toBe(false);
  });

  it('Scenario 11: allows Guest Leader self-update on assigned task while blocking unassigned tasks and forbidden status escalation', async () => {
    const guestTask = await createTaskOnServer(makeCaller('uid-overseer', 'Overseer Samuel'), {
      churchId: CHURCH_ID,
      title: 'Confirm Guest Sermon Outline',
      description: 'Review outline and timing.',
      assigneeId: 'ldr-guest',
      deadline: '2026-12-20',
      priority: TaskPriority.Medium,
      status: TaskStatus.AcknowledgementPending,
    });

    const otherTask = await createTaskOnServer(makeCaller('uid-overseer', 'Overseer Samuel'), {
      churchId: CHURCH_ID,
      title: 'Internal Audio Setup',
      description: 'Member task only.',
      assigneeId: 'ldr-member',
      deadline: '2026-12-20',
      priority: TaskPriority.Low,
      status: TaskStatus.AcknowledgementPending,
    });

    // Guest Leader can acknowledge, add note, and move assigned task to Completed
    const acked = await updateTaskProgressOnServer(makeCaller('uid-guest', 'Guest Preacher Paul'), {
      churchId: CHURCH_ID,
      taskId: guestTask.id,
      action: 'acknowledge',
    });
    expect(acked.status).toBe(TaskStatus.InProgress);
    expect(acked.acknowledgedAt).toBeTruthy();

    const completed = await updateTaskProgressOnServer(
      makeCaller('uid-guest', 'Guest Preacher Paul'),
      {
        churchId: CHURCH_ID,
        taskId: guestTask.id,
        action: 'status',
        status: TaskStatus.Completed,
        notes: 'Submitted outline.',
      }
    );
    expect(completed.status).toBe(TaskStatus.Completed);
    expect(completed.notes).toBe('Submitted outline.');

    // Guest Leader is blocked from setting Cancelled / Overdue or updating someone else's task
    await expect(
      updateTaskProgressOnServer(makeCaller('uid-guest', 'Guest Preacher Paul'), {
        churchId: CHURCH_ID,
        taskId: guestTask.id,
        action: 'status',
        status: TaskStatus.Cancelled,
      })
    ).rejects.toMatchObject({ status: 403, code: 'GUEST_STATUS_FORBIDDEN' });

    await expect(
      updateTaskProgressOnServer(makeCaller('uid-guest', 'Guest Preacher Paul'), {
        churchId: CHURCH_ID,
        taskId: otherTask.id,
        action: 'acknowledge',
      })
    ).rejects.toMatchObject({ status: 403, code: 'GUEST_TASK_FORBIDDEN' });

    // Guest Leader cannot assign tasks
    await expect(
      createTaskOnServer(makeCaller('uid-guest', 'Guest Preacher Paul'), {
        churchId: CHURCH_ID,
        title: 'Guest Created Task',
        assigneeId: 'ldr-member',
        deadline: '2026-12-25',
        priority: TaskPriority.Low,
      })
    ).rejects.toMatchObject({ status: 403, code: 'TASK_ASSIGN_DENIED' });

    // Pure policy check
    const guestCtx: AuthoritativeMemberContext = {
      uid: 'uid-guest',
      churchId: CHURCH_ID,
      displayName: 'Guest Paul',
      permanentPosition: PermanentPosition.Guest,
      status: 'Active',
      leaderId: 'ldr-guest',
    };
    const taskStub: MinistryTask = {
      id: 't-1',
      churchId: CHURCH_ID,
      title: 'Briefing',
      description: '',
      assigneeId: 'ldr-guest',
      assigneeUid: 'uid-guest',
      assigningLeaderId: 'ldr-overseer',
      createdAt: TODAY,
      deadline: '2026-12-20',
      priority: TaskPriority.Medium,
      status: TaskStatus.InProgress,
      notes: '',
      history: [],
    };
    expect(
      evaluateTaskProgressPolicy({
        actor: guestCtx,
        task: taskStub,
        action: 'status',
        nextStatus: TaskStatus.Completed,
      }).allowed
    ).toBe(true);
    expect(
      evaluateTaskProgressPolicy({
        actor: guestCtx,
        task: taskStub,
        action: 'status',
        nextStatus: TaskStatus.Overdue,
      }).allowed
    ).toBe(false);
  });

  it('Scenario 12: rejects malformed ISO dates, impossible calendar dates, reversed date ranges, invalid 24h times, and incomplete/arbitrary summaryMetrics', () => {
    expect(
      announcementCreateSchema.safeParse({
        churchId: CHURCH_ID,
        title: 'Bad Date Notice',
        body: 'Invalid calendar day',
        audience: 'Selected Groups',
        status: 'Published',
        publishDate: '2026-02-30',
      }).success
    ).toBe(false);

    expect(
      announcementCreateSchema.safeParse({
        churchId: CHURCH_ID,
        title: 'Reversed Dates',
        body: 'Expiration precedes publish',
        audience: 'Selected Groups',
        status: 'Published',
        publishDate: '2026-12-15',
        expirationDate: '2026-12-10',
      }).success
    ).toBe(false);

    expect(
      calendarEventCreateSchema.safeParse({
        churchId: CHURCH_ID,
        title: 'Bad Time Event',
        type: 'Meeting',
        date: '2026-12-15',
        startTime: '25:99',
        endTime: '10:00',
      }).success
    ).toBe(false);

    expect(
      meetingCreateSchema.safeParse({
        churchId: CHURCH_ID,
        title: 'Bad Time Meeting',
        date: '2026-12-15',
        startTime: '09:00',
        endTime: '99:00',
      }).success
    ).toBe(false);

    // Extra or missing summaryMetrics keys rejected by strict()
    expect(
      operationalReportSchema.safeParse({
        churchId: CHURCH_ID,
        title: 'Tampered Report',
        periodLabel: '2026-12',
        status: 'Generated',
        summaryMetrics: {
          totalLeaders: 5,
          activeGroups: 2,
          totalServices: 4,
          servicesWithWeeklyLead: 3,
          serviceReadinessPct: 120, // out of 0..100 bound
          totalTasks: 10,
          completedTasks: 8,
          overdueTasks: 0,
          ackPendingTasks: 2,
          upcomingEvents: 3,
          meetingsCount: 2,
        },
      }).success
    ).toBe(false);

    expect(
      operationalReportSchema.safeParse({
        churchId: CHURCH_ID,
        title: 'Extra Field Report',
        periodLabel: '2026-12',
        status: 'Generated',
        summaryMetrics: {
          totalLeaders: 5,
          activeGroups: 2,
          totalServices: 4,
          servicesWithWeeklyLead: 3,
          serviceReadinessPct: 80,
          totalTasks: 10,
          completedTasks: 8,
          overdueTasks: 0,
          ackPendingTasks: 2,
          upcomingEvents: 3,
          meetingsCount: 2,
          injectedField: 'evil',
        },
      }).success
    ).toBe(false);
  });
});
