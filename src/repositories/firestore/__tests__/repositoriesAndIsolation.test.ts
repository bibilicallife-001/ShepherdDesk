import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ChurchGroup,
  LeaderProfile,
  LeadershipAppointment,
  MinistryTask,
  MonthlyServicePlan,
  OperationalReportRecord,
  PermanentPosition,
  TaskPriority,
  TaskStatus,
  TemporaryAppointmentType,
} from '../../../types/domain';
import { OperationType } from '../../../lib/firebase';

const mockBatchSet = vi.fn();
const mockBatchUpdate = vi.fn();
const mockBatchDelete = vi.fn();
const mockBatchCommit = vi.fn(async () => undefined);
const mockGetDoc = vi.fn();
const mockGetDocs = vi.fn();
const mockOnSnapshot = vi.fn();
const mockSetDoc = vi.fn(async (_ref: unknown, _data: unknown) => undefined);
const mockQuery = vi.fn((...args: unknown[]) => ({ _type: 'query', args }));
const mockOrderBy = vi.fn((field: string, dir: string) => ({ _type: 'orderBy', field, dir }));
const mockLimit = vi.fn((n: number) => ({ _type: 'limit', n }));
const mockStartAfter = vi.fn((cursor: unknown) => ({ _type: 'startAfter', cursor }));
const mockCollection = vi.fn((...segments: unknown[]) => ({ _type: 'collection', segments }));
const mockDoc = vi.fn((...segments: unknown[]) => ({ _type: 'doc', segments }));
const mockServerTimestamp = vi.fn(() => ({ _type: 'serverTimestamp' }));

const mockHandleFirestoreError = vi.fn((err: unknown, op: OperationType, path: string | null) => {
  throw new Error(
    JSON.stringify({
      error: err instanceof Error ? err.message : String(err),
      operationType: op,
      path,
    })
  );
});

let mockDbAvailable = true;

vi.mock('firebase/firestore', () => ({
  Timestamp: class MockTimestamp {
    private d: Date;
    constructor(d = new Date('2026-12-01T00:00:00.000Z')) {
      this.d = d;
    }
    toDate() {
      return this.d;
    }
  },
  collection: (...args: unknown[]) => mockCollection(...args),
  doc: (...args: unknown[]) => mockDoc(...args),
  getDoc: (arg: unknown) => mockGetDoc(arg),
  getDocs: (arg: unknown) => mockGetDocs(arg),
  limit: (n: number) => mockLimit(n),
  onSnapshot: (q: unknown, nextCb: unknown, errCb: unknown) => mockOnSnapshot(q, nextCb, errCb),
  orderBy: (f: string, d: string) => mockOrderBy(f, d),
  query: (...args: unknown[]) => mockQuery(...args),
  serverTimestamp: () => mockServerTimestamp(),
  setDoc: (ref: unknown, data: unknown) => mockSetDoc(ref, data),
  startAfter: (c: unknown) => mockStartAfter(c),
  writeBatch: () => ({
    set: mockBatchSet,
    update: mockBatchUpdate,
    delete: mockBatchDelete,
    commit: mockBatchCommit,
  }),
}));

vi.mock('../../../lib/firebase', async () => {
  const actual = await vi.importActual<typeof import('../../../lib/firebase')>('../../../lib/firebase');
  return {
    ...actual,
    getFirestoreInstance: () => (mockDbAvailable ? ({ _fakeDb: true } as unknown) : null),
    handleFirestoreError: (err: unknown, op: OperationType, path: string | null) =>
      mockHandleFirestoreError(err, op, path),
  };
});

import {
  firestoreAppointmentRepository,
  firestoreAuditLogRepository,
  firestoreGroupRepository,
  firestoreLeaderRepository,
  firestoreReportRepository,
  firestoreServicePlanRepository,
  firestoreTaskRepository,
} from '../index';
import {
  assertChurchMatch,
  assertValidChurchId,
  clampPageSize,
  listPagedSubcollection,
  MAX_PAGE_SIZE,
  subscribeSubcollection,
} from '../firestoreHelpers';

const CHURCH_A = 'church-alpha-01';
const CHURCH_B = 'church-beta-99';
const ACTOR_UID = 'uid-overseer-01';

describe('Phase 3 Firestore Repositories, Multi-Tenant Isolation & Audit Atomicity', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockDbAvailable = true;
    mockBatchCommit.mockResolvedValue(undefined);
    mockGetDoc.mockResolvedValue({ exists: () => false });
  });

  it('rejects cross-tenant writes and malformed tenant IDs before calling Firestore', async () => {
    const foreignLeader: LeaderProfile = {
      id: 'leader-1',
      churchId: CHURCH_B,
      fullName: 'Grace M.',
      email: 'grace@example.org',
      phone: '+1-555-0100',
      permanentPosition: PermanentPosition.Minister,
      isGuest: false,
      groupIds: [],
      responsibilities: [],
      bio: '',
      joinedDate: '2026-12-01',
      activeStatus: 'Active',
      assignmentHistory: [],
    };

    await expect(
      firestoreLeaderRepository.create(CHURCH_A, foreignLeader, ACTOR_UID)
    ).rejects.toThrow(/Cross-tenant access blocked/);
    expect(mockBatchCommit).not.toHaveBeenCalled();

    expect(() => assertValidChurchId('../bad')).toThrow(/Invalid tenant workspace identifier/);
    expect(() => assertChurchMatch(CHURCH_A, CHURCH_B)).toThrow(/Cross-tenant access blocked/);
  });

  it('writes leader, monthly plan, task, group, and operational report with paired atomic auditLogs entry', async () => {
    const leader: LeaderProfile = {
      id: 'leader-01',
      churchId: CHURCH_A,
      linkedUid: 'uid-leader-01',
      fullName: 'Daniel Mensah',
      email: 'daniel@example.org',
      phone: '+233-555-0192',
      permanentPosition: PermanentPosition.AssistantPastor,
      isGuest: false,
      groupIds: [],
      responsibilities: ['Worship'],
      bio: '',
      joinedDate: '2026-12-01',
      activeStatus: 'Active',
      assignmentHistory: [],
    };

    await firestoreLeaderRepository.create(CHURCH_A, leader, ACTOR_UID);
    expect(mockBatchSet).toHaveBeenCalledTimes(2);
    expect(mockBatchCommit).toHaveBeenCalledTimes(1);

    const auditCall = mockBatchSet.mock.calls[1];
    expect(auditCall[0].segments.slice(1)).toEqual([
      'churches',
      CHURCH_A,
      'auditLogs',
      expect.stringMatching(/^audit-/),
    ]);
    expect(auditCall[0].segments[2]).toBe(CHURCH_A);
    expect(auditCall[0].segments[3]).toBe('auditLogs');
    expect(auditCall[1]).toMatchObject({
      churchId: CHURCH_A,
      action: 'LEADER_ADDED',
      actorUid: ACTOR_UID,
      targetCollection: 'leaders',
      targetRecordId: 'leader-01',
      targetUid: 'uid-leader-01',
    });

    vi.clearAllMocks();
    mockGetDoc.mockResolvedValueOnce({ exists: () => false });
    const plan: MonthlyServicePlan = {
      id: 'plan-2026-12',
      churchId: CHURCH_A,
      month: 12,
      year: 2026,
      theme: 'Year-End Thanksgiving',
      monthlyLeaderId: 'leader-01',
      monthlyLeaderUid: 'uid-leader-01',
      appointedById: 'leader-overseer',
      delegatedWeeklyAuthority: true,
      allowGuestAppointmentByMonthlyLeader: false,
      publicationStatus: 'Published',
      notes: '',
      history: [],
    };

    await firestoreServicePlanRepository.upsertPlan(CHURCH_A, plan, {
      actorUid: ACTOR_UID,
      action: 'MONTHLY_PLAN_UPDATED',
      summary: 'Appointed Monthly Leader',
    });
    expect(mockBatchSet).toHaveBeenCalledTimes(2);
    expect(mockBatchSet.mock.calls[1][1]).toMatchObject({
      targetCollection: 'monthlyPlans',
      targetRecordId: 'plan-2026-12',
      action: 'MONTHLY_PLAN_UPDATED',
    });

    vi.clearAllMocks();
    mockGetDoc.mockResolvedValueOnce({ exists: () => false });
    const task: MinistryTask = {
      id: 'task-01',
      churchId: CHURCH_A,
      title: 'Prepare Sound Check',
      description: 'Verify microphones before rehearsal',
      assigneeId: 'leader-01',
      assigneeUid: 'uid-leader-01',
      assigningLeaderId: 'leader-overseer',
      assigningLeaderUid: ACTOR_UID,
      createdAt: '2026-12-01T00:00:00.000Z',
      deadline: '2026-12-12',
      priority: TaskPriority.High,
      status: TaskStatus.AcknowledgementPending,
      notes: '',
      history: [],
    };
    await firestoreTaskRepository.upsert(CHURCH_A, task, {
      actorUid: ACTOR_UID,
      action: 'TASK_CREATED',
      summary: 'Assigned task',
    });
    expect(mockBatchSet.mock.calls[1][1]).toMatchObject({
      targetCollection: 'tasks',
      targetRecordId: 'task-01',
    });

    vi.clearAllMocks();
    mockGetDoc.mockResolvedValueOnce({ exists: () => false });
    const group: ChurchGroup = {
      id: 'grp-01',
      churchId: CHURCH_A,
      name: 'Media Team',
      category: 'Technical & Media',
      description: 'Audio & livestream',
      leaderId: 'leader-01',
      leaderUid: 'uid-leader-01',
      memberIds: ['leader-01'],
      meetingSchedule: 'Saturdays 4 PM',
      activities: [],
      createdAt: '2026-12-01T00:00:00.000Z',
    };
    await firestoreGroupRepository.upsert(CHURCH_A, group, {
      actorUid: ACTOR_UID,
      action: 'GROUP_CREATED',
      summary: 'Created Media Team',
    });
    expect(mockBatchSet.mock.calls[1][1]).toMatchObject({
      targetCollection: 'groups',
      targetRecordId: 'grp-01',
    });

    vi.clearAllMocks();
    mockGetDoc.mockResolvedValueOnce({ exists: () => false });
    const report: OperationalReportRecord = {
      id: 'rep-01',
      churchId: CHURCH_A,
      title: 'December Readiness Snapshot',
      periodLabel: '2026-12',
      status: 'Generated',
      summaryMetrics: {
        totalLeaders: 4,
        activeGroups: 2,
        totalServices: 4,
        servicesWithWeeklyLead: 3,
        serviceReadinessPct: 85,
        totalTasks: 10,
        completedTasks: 8,
        overdueTasks: 0,
        ackPendingTasks: 2,
        upcomingEvents: 3,
        meetingsCount: 2,
      },
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
      createdByUid: ACTOR_UID,
    };
    await firestoreReportRepository.saveReport(CHURCH_A, report, ACTOR_UID);
    expect(mockBatchSet.mock.calls[1][1]).toMatchObject({
      targetCollection: 'reports',
      targetRecordId: 'rep-01',
      action: 'OPERATIONAL_REPORT_SAVED',
    });
  });

  it('revokes temporary appointments atomically and records audit log', async () => {
    await firestoreAppointmentRepository.revoke(
      CHURCH_A,
      'appt-monthly-01',
      ACTOR_UID,
      'Monthly cycle handed back to Overseer'
    );

    expect(mockBatchUpdate).toHaveBeenCalledTimes(1);
    expect(mockBatchUpdate.mock.calls[0][1]).toMatchObject({
      status: 'Revoked',
      delegatedWeeklyAuthority: false,
      allowGuestAppointment: false,
      revokedByUid: ACTOR_UID,
      revocationReason: 'Monthly cycle handed back to Overseer',
    });

    expect(mockBatchSet).toHaveBeenCalledTimes(1);
    expect(mockBatchSet.mock.calls[0][1]).toMatchObject({
      churchId: CHURCH_A,
      action: 'APPOINTMENT_REVOKED',
      targetCollection: 'appointments',
      targetRecordId: 'appt-monthly-01',
    });
    expect(mockBatchCommit).toHaveBeenCalledTimes(1);
  });

  it('supports bounded paginated queries and blocks cross-tenant documents in query/subscription results', async () => {
    expect(clampPageSize(undefined)).toBe(50);
    expect(clampPageSize(250)).toBe(MAX_PAGE_SIZE);

    const fakeDocs = [
      { id: 'item-1', data: () => ({ id: 'item-1', churchId: CHURCH_A, name: 'A' }) },
      { id: 'item-2', data: () => ({ id: 'item-2', churchId: CHURCH_A, name: 'B' }) },
      { id: 'item-3', data: () => ({ id: 'item-3', churchId: CHURCH_A, name: 'C' }) },
    ];
    mockGetDocs.mockResolvedValueOnce({ docs: fakeDocs });

    const page = await listPagedSubcollection<{ id: string; churchId: string }>(
      CHURCH_A,
      'groups',
      'name',
      'asc',
      { pageSize: 2 }
    );
    expect(mockLimit).toHaveBeenCalledWith(3); // size + 1 lookahead
    expect(page.items).toHaveLength(2);
    expect(page.hasMore).toBe(true);
    expect(page.nextCursor).toBe(fakeDocs[1]);

    // Real-time subscription bounds query and traps cross-tenant document injection
    const onData = vi.fn();
    const onError = vi.fn();
    const fakeUnsub = vi.fn();
    mockOnSnapshot.mockImplementationOnce((_q, nextCb: (s: unknown) => void) => {
      nextCb({
        docs: [{ id: 'tampered', data: () => ({ id: 'tampered', churchId: CHURCH_B }) }],
      });
      return fakeUnsub;
    });

    const unsub = subscribeSubcollection(CHURCH_A, 'tasks', 'createdAt', 'desc', onData, onError, 500);
    expect(mockLimit).toHaveBeenCalledWith(MAX_PAGE_SIZE);
    expect(onData).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringMatching(/Cross-tenant access blocked/) }));
    unsub();
    expect(fakeUnsub).toHaveBeenCalledTimes(1);
  });

  it('routes permission-denied and offline errors through handleFirestoreError cleanly', async () => {
    mockBatchCommit.mockRejectedValueOnce(new Error('PERMISSION_DENIED: Missing or insufficient permissions.'));
    const appt: LeadershipAppointment = {
      id: 'appt-1',
      churchId: CHURCH_A,
      appointmentType: TemporaryAppointmentType.WeeklyServiceLeader,
      targetLeaderId: 'leader-2',
      targetLeaderName: 'Ruth',
      planId: 'plan-1',
      serviceId: 'svc-1',
      delegatedWeeklyAuthority: false,
      allowGuestAppointment: false,
      appointedByUid: ACTOR_UID,
      appointedByName: 'Overseer',
      validFrom: '2026-12-01',
      status: 'Active',
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
      createdByUid: ACTOR_UID,
    };

    await expect(
      firestoreAppointmentRepository.upsert(CHURCH_A, appt, {
        actorUid: ACTOR_UID,
        action: 'WEEKLY_LEADER_APPOINTED',
        summary: 'Appoint weekly leader',
      })
    ).rejects.toThrow(/Missing or insufficient permissions/);
    expect(mockHandleFirestoreError).toHaveBeenCalledWith(
      expect.any(Error),
      OperationType.WRITE,
      `churches/${CHURCH_A}/appointments/appt-1`
    );

    mockDbAvailable = false;
    await expect(
      firestoreAuditLogRepository.record(CHURCH_A, {
        id: 'audit-1',
        churchId: CHURCH_A,
        action: 'TEST',
        actorUid: ACTOR_UID,
        targetCollection: 'services',
        targetRecordId: 'svc-1',
        targetUid: '',
        summary: 'Test',
        createdAt: '2026-12-01T00:00:00.000Z',
      })
    ).rejects.toThrow(/Cloud persistence is currently unavailable or offline/);
  });
});
