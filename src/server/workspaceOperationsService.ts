import crypto from 'crypto';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import {
  CalendarEvent,
  ChurchGroup,
  DelegationRecord,
  GroupActivity,
  LeaderProfile,
  Meeting,
  MinistryTask,
  MonthlyServicePlan,
  OperationalReportRecord,
  PermanentPosition,
  TaskPriority,
  TaskStatus,
  WeeklyService,
} from '../types/domain';
import {
  canEditCalendarEventInScope,
  canEditMeetingInScope,
  canEditServiceInScope,
  canManageGroupInScope,
  canManageMonthlyPlanInScope,
  hasActiveDelegationFor,
} from '../utils/permissions';
import {
  calendarEventCreateSchema,
  calendarEventUpdateSchema,
  findWeeklyServiceLeaderConflict,
  groupActivityCreateSchema,
  groupCreateSchema,
  groupUpdateSchema,
  isDateInMonthYear,
  isTimeRangeOrdered,
  leaderCreateSchema,
  leaderUpdateSchema,
  meetingCreateSchema,
  meetingUpdateSchema,
  monthlyPlanEnsureSchema,
  monthlyPlanPublishSchema,
  operationalReportCreateSchema,
  parseTimeToMinutes,
  taskDeleteSchema,
  taskUpdateSchema,
  weeklyServiceChecklistAddSchema,
  weeklyServiceChecklistToggleSchema,
  weeklyServiceCreateSchema,
  weeklyServiceUpdateSchema,
} from '../utils/validation';
import {
  AuthoritativeMemberContext,
  validateReportingLine,
} from './authorityService';
import { getAdminFirestore } from './firebaseAdmin';
import {
  assertExpectedServerProject,
  isAdminIamUnavailable,
  OnboardingApiError,
  VerifiedCaller,
} from './onboardingService';

function isTransientFirestoreError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code)
      : '';
  return (
    code === '14' ||
    code === '4' ||
    code === 'unavailable' ||
    code === 'deadline-exceeded' ||
    code === 'aborted' ||
    code === 'resource-exhausted' ||
    msg.includes('unavailable') ||
    msg.includes('deadline_exceeded') ||
    msg.includes('etimedout') ||
    msg.includes('econnreset')
  );
}

function handleOperationsBackendFailure(err: unknown): never {
  if (err instanceof OnboardingApiError) throw err;
  if (isAdminIamUnavailable(err) || isTransientFirestoreError(err)) {
    console.warn('[workspaceOperationsService] Admin Firestore unavailable or transient failure');
    throw new OnboardingApiError(
      503,
      'SERVICE_UNAVAILABLE',
      'Workspace operations service is temporarily unavailable. Please try again shortly.'
    );
  }
  throw err;
}

async function writeDenialLogSafely(params: {
  churchId: string;
  actorUid: string;
  targetCollection: string;
  targetRecordId: string;
  summary: string;
}): Promise<void> {
  try {
    const adminDb = getAdminFirestore();
    const auditId = `audit-${crypto.randomUUID().slice(0, 12)}`;
    await adminDb.doc(`churches/${params.churchId}/auditLogs/${auditId}`).set({
      id: auditId,
      churchId: params.churchId,
      action: 'AUTHORITY_ACTION_DENIED',
      actorUid: params.actorUid,
      targetCollection: params.targetCollection.slice(0, 80),
      targetRecordId: (params.targetRecordId || params.churchId).slice(0, 128),
      targetUid: params.actorUid,
      summary: params.summary.slice(0, 280),
      createdAt: FieldValue.serverTimestamp(),
    });
  } catch {
    // Do not mask primary authorization response if denial logging cannot run
  }
}

export function normalizeTimestampToIso(value: unknown): string | undefined {
  if (!value) return undefined;
  if (typeof value === 'string') return value;
  if (value instanceof Date) return value.toISOString();
  if (value instanceof Timestamp) return value.toDate().toISOString();
  if (
    typeof value === 'object' &&
    value !== null &&
    'toDate' in value &&
    typeof (value as { toDate?: () => Date }).toDate === 'function'
  ) {
    return (value as { toDate: () => Date }).toDate().toISOString();
  }
  if (
    typeof value === 'object' &&
    value !== null &&
    'seconds' in value &&
    typeof (value as { seconds?: unknown }).seconds === 'number'
  ) {
    const secs = (value as { seconds: number }).seconds;
    const nanos =
      'nanoseconds' in value && typeof (value as { nanoseconds?: unknown }).nanoseconds === 'number'
        ? (value as { nanoseconds: number }).nanoseconds
        : 0;
    return new Date(secs * 1000 + Math.floor(nanos / 1_000_000)).toISOString();
  }
  return undefined;
}

export function assertNotStale(
  existingData: Record<string, unknown> | undefined,
  expectedUpdatedAt?: string
): void {
  if (!expectedUpdatedAt) return;
  const currentUpdatedAt = normalizeTimestampToIso(existingData?.updatedAt);
  if (currentUpdatedAt && currentUpdatedAt !== expectedUpdatedAt) {
    throw new OnboardingApiError(
      409,
      'CONCURRENT_CONFLICT',
      'This record was updated by another leader. Refresh to review the latest changes.'
    );
  }
}

function isSeniorLeadership(position: PermanentPosition): boolean {
  return (
    position === PermanentPosition.ChurchOverseer ||
    position === PermanentPosition.AssistantPastor ||
    position === PermanentPosition.Minister
  );
}

function isMinistryLeadership(position: PermanentPosition): boolean {
  return (
    isSeniorLeadership(position) ||
    position === PermanentPosition.GroupLeader ||
    position === PermanentPosition.TeamLeader
  );
}

function buildActorContext(
  caller: VerifiedCaller,
  churchId: string,
  memberData: Record<string, unknown>,
  leaders: LeaderProfile[]
): AuthoritativeMemberContext {
  const selfLeader = leaders.find((l) => l.linkedUid === caller.uid);
  return {
    uid: caller.uid,
    churchId,
    displayName: String(memberData.displayName || caller.name || 'Church Leader'),
    permanentPosition: memberData.permanentPosition as PermanentPosition,
    status: String(memberData.status || ''),
    leaderId: selfLeader?.id,
  };
}

function stripServerDates<T extends object>(doc: T): T {
  const out = { ...(doc as Record<string, unknown>) };
  if ('createdAt' in out) {
    const normalized = normalizeTimestampToIso(out.createdAt);
    if (normalized) out.createdAt = normalized;
  }
  if ('updatedAt' in out) {
    const normalized = normalizeTimestampToIso(out.updatedAt);
    if (normalized) out.updatedAt = normalized;
  }
  return out as T;
}

function computeDefaultEndTime(startTime: string): string {
  const mins = parseTimeToMinutes(startTime);
  if (mins === null) return '20:00';
  const target = Math.min(23 * 60 + 59, mins + 60);
  if (target <= mins) return '23:59';
  const hh = String(Math.floor(target / 60)).padStart(2, '0');
  const mm = String(target % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

// ── Tasks: Full Edit & Delete ───────────────────────────────────────────────

export async function updateTaskOnServer(
  caller: VerifiedCaller,
  rawBody: unknown
): Promise<MinistryTask> {
  assertExpectedServerProject();
  if (!caller.emailVerified) {
    throw new OnboardingApiError(403, 'EMAIL_NOT_VERIFIED', 'Verified email is required.');
  }
  const parsed = taskUpdateSchema.safeParse(rawBody);
  if (!parsed.success) {
    throw new OnboardingApiError(
      400,
      'VALIDATION_ERROR',
      parsed.error.issues[0]?.message || 'Invalid task update payload.'
    );
  }

  const input = parsed.data;
  const nowIsoFull = new Date().toISOString();
  const nowStamp = nowIsoFull.slice(0, 16).replace('T', ' ');
  let denialReason: string | null = null;
  let updatedTask: MinistryTask | null = null;

  try {
    const adminDb = getAdminFirestore();
    await adminDb.runTransaction(async (tx) => {
      const memberRef = adminDb.doc(`churches/${input.churchId}/members/${caller.uid}`);
      const taskRef = adminDb.doc(`churches/${input.churchId}/tasks/${input.taskId}`);
      const leadersCol = adminDb.collection(`churches/${input.churchId}/leaders`);
      const membersCol = adminDb.collection(`churches/${input.churchId}/members`);
      const groupRef = input.groupId ? adminDb.doc(`churches/${input.churchId}/groups/${input.groupId}`) : null;
      const serviceRef = input.serviceId ? adminDb.doc(`churches/${input.churchId}/services/${input.serviceId}`) : null;
      const eventRef = input.eventId ? adminDb.doc(`churches/${input.churchId}/calendarEvents/${input.eventId}`) : null;

      const [memberSnap, taskSnap, leadersSnap, membersSnap, groupSnap, serviceSnap, eventSnap] =
        await Promise.all([
          tx.get(memberRef),
          tx.get(taskRef),
          tx.get(leadersCol),
          tx.get(membersCol),
          groupRef ? tx.get(groupRef) : Promise.resolve(null),
          serviceRef ? tx.get(serviceRef) : Promise.resolve(null),
          eventRef ? tx.get(eventRef) : Promise.resolve(null),
        ]);

      if (!memberSnap.exists || memberSnap.data()?.status !== 'Active') {
        throw new OnboardingApiError(403, 'NOT_CHURCH_MEMBER', 'Active church membership is required.');
      }
      if (!taskSnap.exists) {
        throw new OnboardingApiError(404, 'TASK_NOT_FOUND', 'Task record was not found.');
      }

      const rawTaskData = taskSnap.data() || {};
      assertNotStale(rawTaskData, input.expectedUpdatedAt);

      const memberData = memberSnap.data() || {};
      const leaders = leadersSnap.docs.map((d) => ({ id: d.id, ...d.data() } as LeaderProfile));
      const actor = buildActorContext(caller, input.churchId, memberData, leaders);
      const existingTask = stripServerDates({ id: taskSnap.id, ...rawTaskData } as MinistryTask);

      if (actor.permanentPosition === PermanentPosition.Guest) {
        denialReason = 'Guest Leaders cannot modify task definitions or reassignments.';
        return;
      }

      const canEdit =
        isSeniorLeadership(actor.permanentPosition) ||
        existingTask.createdByUid === actor.uid ||
        existingTask.assigningLeaderUid === actor.uid ||
        Boolean(actor.leaderId && existingTask.assigningLeaderId === actor.leaderId);

      if (!canEdit) {
        denialReason = 'Only senior leadership or the assigning leader may edit this task.';
        return;
      }

      if (
        existingTask.status === TaskStatus.Cancelled &&
        input.status !== undefined &&
        input.status !== TaskStatus.Cancelled &&
        !isSeniorLeadership(actor.permanentPosition)
      ) {
        denialReason = 'Cancelled tasks can only be reopened by senior church leadership.';
        return;
      }

      if (groupRef && (!groupSnap || !groupSnap.exists)) {
        throw new OnboardingApiError(404, 'GROUP_NOT_FOUND', 'Linked ministry group was not found in this church.');
      }
      if (serviceRef && (!serviceSnap || !serviceSnap.exists)) {
        throw new OnboardingApiError(404, 'SERVICE_NOT_FOUND', 'Linked service was not found in this church.');
      }
      if (eventRef && (!eventSnap || !eventSnap.exists)) {
        throw new OnboardingApiError(404, 'EVENT_NOT_FOUND', 'Linked calendar event was not found in this church.');
      }

      const activeMemberUids = new Set(
        membersSnap.docs.filter((d) => d.data().status === 'Active').map((d) => d.id)
      );

      let nextAssigneeId = existingTask.assigneeId;
      let nextAssigneeUid = existingTask.assigneeUid || '';
      if (input.assigneeId !== undefined) {
        nextAssigneeId = input.assigneeId;
        if (!input.assigneeId) {
          nextAssigneeUid = '';
        } else {
          const assignee = leaders.find((l) => l.id === input.assigneeId);
          if (!assignee) {
            throw new OnboardingApiError(404, 'ASSIGNEE_NOT_FOUND', 'Selected task assignee was not found in this church.');
          }
          nextAssigneeUid =
            assignee.linkedUid && activeMemberUids.has(assignee.linkedUid) ? assignee.linkedUid : '';
        }
      }

      const nextTitle = input.title ?? existingTask.title;
      const nextStatus = input.status ?? existingTask.status;
      const assigneeChanged = nextAssigneeId !== existingTask.assigneeId;
      const nextHistory = [
        {
          id: `th-${crypto.randomUUID().slice(0, 8)}`,
          timestamp: nowStamp,
          actorName: actor.displayName,
          action: assigneeChanged ? 'Updated task details & assignee' : 'Updated task details',
        },
        ...(existingTask.history || []).slice(0, 99),
      ];

      const nowTs = FieldValue.serverTimestamp();
      const patch: Record<string, unknown> = {
        title: nextTitle,
        description: input.description ?? existingTask.description,
        assigneeId: nextAssigneeId,
        assigneeUid: nextAssigneeUid,
        ...(input.groupId !== undefined ? { groupId: input.groupId || '' } : {}),
        ...(input.serviceId !== undefined ? { serviceId: input.serviceId || '' } : {}),
        ...(input.eventId !== undefined ? { eventId: input.eventId || '' } : {}),
        deadline: input.deadline ?? existingTask.deadline,
        priority: (input.priority ?? existingTask.priority) as TaskPriority,
        status: nextStatus,
        notes: input.notes ?? existingTask.notes ?? '',
        history: nextHistory,
        updatedAt: nowTs,
        updatedByUid: caller.uid,
      };

      tx.update(taskRef, patch);

      updatedTask = {
        ...existingTask,
        ...(patch as Partial<MinistryTask>),
        updatedAt: nowIsoFull,
      };

      if (assigneeChanged && nextAssigneeUid && activeMemberUids.has(nextAssigneeUid)) {
        const ntfId = `ntf-${crypto.randomUUID().slice(0, 10)}`;
        tx.set(adminDb.doc(`churches/${input.churchId}/notifications/${ntfId}`), {
          id: ntfId,
          churchId: input.churchId,
          recipientUid: nextAssigneeUid,
          category: 'Task Assignments',
          title: `Task Assigned: ${nextTitle}`.slice(0, 140),
          message: `You were assigned "${nextTitle}" (Due ${patch.deadline}).`.slice(0, 500),
          timestamp: 'Just now',
          isRead: false,
          status: 'Unread',
          targetRoute: 'tasks',
          targetRecordId: input.taskId,
          createdByUid: caller.uid,
          createdAt: nowTs,
          updatedAt: nowTs,
        });
      }

      const auditId = `audit-${crypto.randomUUID().slice(0, 12)}`;
      tx.set(adminDb.doc(`churches/${input.churchId}/auditLogs/${auditId}`), {
        id: auditId,
        churchId: input.churchId,
        action: 'TASK_UPDATED',
        actorUid: caller.uid,
        targetCollection: 'tasks',
        targetRecordId: input.taskId,
        targetUid: nextAssigneeUid,
        summary: `Updated task "${nextTitle}".`.slice(0, 280),
        createdAt: nowTs,
      });
    });
  } catch (err) {
    handleOperationsBackendFailure(err);
  }

  if (denialReason) {
    await writeDenialLogSafely({
      churchId: input.churchId,
      actorUid: caller.uid,
      targetCollection: 'tasks',
      targetRecordId: input.taskId,
      summary: `Denied task edit on ${input.taskId}: ${denialReason}`,
    });
    throw new OnboardingApiError(403, 'TASK_UPDATE_DENIED', denialReason);
  }

  if (!updatedTask) {
    throw new OnboardingApiError(500, 'INTERNAL_ERROR', 'Failed to update task.');
  }

  return updatedTask;
}

export async function deleteTaskOnServer(
  caller: VerifiedCaller,
  rawBody: unknown
): Promise<{ taskId: string; deleted: true }> {
  assertExpectedServerProject();
  if (!caller.emailVerified) {
    throw new OnboardingApiError(403, 'EMAIL_NOT_VERIFIED', 'Verified email is required.');
  }
  const parsed = taskDeleteSchema.safeParse(rawBody);
  if (!parsed.success) {
    throw new OnboardingApiError(
      400,
      'VALIDATION_ERROR',
      parsed.error.issues[0]?.message || 'Invalid task delete payload.'
    );
  }

  const input = parsed.data;
  let denialReason: string | null = null;

  try {
    const adminDb = getAdminFirestore();
    await adminDb.runTransaction(async (tx) => {
      const memberRef = adminDb.doc(`churches/${input.churchId}/members/${caller.uid}`);
      const taskRef = adminDb.doc(`churches/${input.churchId}/tasks/${input.taskId}`);
      const leadersCol = adminDb.collection(`churches/${input.churchId}/leaders`);

      const [memberSnap, taskSnap, leadersSnap] = await Promise.all([
        tx.get(memberRef),
        tx.get(taskRef),
        tx.get(leadersCol),
      ]);

      if (!memberSnap.exists || memberSnap.data()?.status !== 'Active') {
        throw new OnboardingApiError(403, 'NOT_CHURCH_MEMBER', 'Active church membership is required.');
      }
      if (!taskSnap.exists) {
        throw new OnboardingApiError(404, 'TASK_NOT_FOUND', 'Task record was not found.');
      }

      const rawTaskData = taskSnap.data() || {};
      assertNotStale(rawTaskData, input.expectedUpdatedAt);

      const leaders = leadersSnap.docs.map((d) => ({ id: d.id, ...d.data() } as LeaderProfile));
      const actor = buildActorContext(caller, input.churchId, memberSnap.data() || {}, leaders);
      const task = { id: taskSnap.id, ...rawTaskData } as MinistryTask;

      const canDelete =
        actor.permanentPosition !== PermanentPosition.Guest &&
        (isSeniorLeadership(actor.permanentPosition) ||
          task.createdByUid === actor.uid ||
          task.assigningLeaderUid === actor.uid ||
          Boolean(actor.leaderId && task.assigningLeaderId === actor.leaderId));

      if (!canDelete) {
        denialReason = 'Only senior leadership or the assigning leader may remove this task.';
        return;
      }

      tx.delete(taskRef);
      const auditId = `audit-${crypto.randomUUID().slice(0, 12)}`;
      tx.set(adminDb.doc(`churches/${input.churchId}/auditLogs/${auditId}`), {
        id: auditId,
        churchId: input.churchId,
        action: 'TASK_DELETED',
        actorUid: caller.uid,
        targetCollection: 'tasks',
        targetRecordId: input.taskId,
        targetUid: task.assigneeUid || '',
        summary: `Removed task "${task.title}": ${input.reason}`.slice(0, 280),
        createdAt: FieldValue.serverTimestamp(),
      });
    });
  } catch (err) {
    handleOperationsBackendFailure(err);
  }

  if (denialReason) {
    await writeDenialLogSafely({
      churchId: input.churchId,
      actorUid: caller.uid,
      targetCollection: 'tasks',
      targetRecordId: input.taskId,
      summary: `Denied task delete on ${input.taskId}: ${denialReason}`,
    });
    throw new OnboardingApiError(403, 'TASK_DELETE_DENIED', denialReason);
  }

  return { taskId: input.taskId, deleted: true };
}

// ── Monthly Plans & Weekly Services ─────────────────────────────────────────

export async function ensureMonthlyPlanOnServer(
  caller: VerifiedCaller,
  rawBody: unknown
): Promise<MonthlyServicePlan> {
  assertExpectedServerProject();
  if (!caller.emailVerified) {
    throw new OnboardingApiError(403, 'EMAIL_NOT_VERIFIED', 'Verified email is required.');
  }
  const parsed = monthlyPlanEnsureSchema.safeParse(rawBody);
  if (!parsed.success) {
    throw new OnboardingApiError(
      400,
      'VALIDATION_ERROR',
      parsed.error.issues[0]?.message || 'Invalid monthly plan payload.'
    );
  }

  const input = parsed.data;
  const planId = `plan-${input.churchId}-${input.year}-${String(input.month).padStart(2, '0')}`;
  const nowIsoFull = new Date().toISOString();
  let denialReason: string | null = null;
  let resultPlan: MonthlyServicePlan | null = null;

  try {
    const adminDb = getAdminFirestore();
    await adminDb.runTransaction(async (tx) => {
      const memberRef = adminDb.doc(`churches/${input.churchId}/members/${caller.uid}`);
      const planRef = adminDb.doc(`churches/${input.churchId}/monthlyPlans/${planId}`);
      const churchRef = adminDb.doc(`churches/${input.churchId}`);
      const leadersCol = adminDb.collection(`churches/${input.churchId}/leaders`);

      const [memberSnap, planSnap, churchSnap, leadersSnap] = await Promise.all([
        tx.get(memberRef),
        tx.get(planRef),
        tx.get(churchRef),
        tx.get(leadersCol),
      ]);

      if (!memberSnap.exists || memberSnap.data()?.status !== 'Active') {
        throw new OnboardingApiError(403, 'NOT_CHURCH_MEMBER', 'Active church membership is required.');
      }

      const actorPosition = memberSnap.data()?.permanentPosition as PermanentPosition;
      if (actorPosition === PermanentPosition.Guest || !isSeniorLeadership(actorPosition)) {
        denialReason = 'Only senior leadership may initialize a monthly service plan.';
        return;
      }

      if (planSnap.exists) {
        resultPlan = stripServerDates({ id: planSnap.id, ...planSnap.data() } as MonthlyServicePlan);
        return;
      }

      const leaders = leadersSnap.docs.map((d) => ({ id: d.id, ...d.data() } as LeaderProfile));
      const selfLeader = leaders.find((l) => l.linkedUid === caller.uid);
      const overseerId = String(churchSnap.data()?.overseerId || selfLeader?.id || caller.uid);
      const nowTs = FieldValue.serverTimestamp();

      const created: MonthlyServicePlan = {
        id: planId,
        churchId: input.churchId,
        month: input.month,
        year: input.year,
        theme: input.theme?.trim() || 'Monthly Service Plan',
        appointedById: overseerId,
        delegatedWeeklyAuthority: false,
        allowGuestAppointmentByMonthlyLeader: false,
        publicationStatus: 'Draft',
        notes: 'Draft monthly plan ready for leadership appointments and service scheduling.',
        history: [],
        createdByUid: caller.uid,
        updatedAt: nowIsoFull,
      };
      resultPlan = created;

      tx.set(planRef, {
        ...created,
        createdAt: nowTs,
        updatedAt: nowTs,
        updatedByUid: caller.uid,
      });

      const auditId = `audit-${crypto.randomUUID().slice(0, 12)}`;
      tx.set(adminDb.doc(`churches/${input.churchId}/auditLogs/${auditId}`), {
        id: auditId,
        churchId: input.churchId,
        action: 'MONTHLY_PLAN_INITIALIZED',
        actorUid: caller.uid,
        targetCollection: 'monthlyPlans',
        targetRecordId: planId,
        targetUid: '',
        summary: `Initialized ${input.month}/${input.year} monthly service plan.`.slice(0, 280),
        createdAt: nowTs,
      });
    });
  } catch (err) {
    handleOperationsBackendFailure(err);
  }

  if (denialReason) {
    await writeDenialLogSafely({
      churchId: input.churchId,
      actorUid: caller.uid,
      targetCollection: 'monthlyPlans',
      targetRecordId: planId,
      summary: `Denied initializing monthly plan ${planId}: ${denialReason}`,
    });
    throw new OnboardingApiError(403, 'PLAN_INIT_DENIED', denialReason);
  }

  if (!resultPlan) {
    throw new OnboardingApiError(500, 'INTERNAL_ERROR', 'Failed to initialize monthly service plan.');
  }

  return resultPlan;
}

export async function publishMonthlyPlanOnServer(
  caller: VerifiedCaller,
  rawBody: unknown
): Promise<MonthlyServicePlan> {
  assertExpectedServerProject();
  if (!caller.emailVerified) {
    throw new OnboardingApiError(403, 'EMAIL_NOT_VERIFIED', 'Verified email is required.');
  }
  const parsed = monthlyPlanPublishSchema.safeParse(rawBody);
  if (!parsed.success) {
    throw new OnboardingApiError(
      400,
      'VALIDATION_ERROR',
      parsed.error.issues[0]?.message || 'Invalid publish monthly plan payload.'
    );
  }

  const input = parsed.data;
  const nowIsoFull = new Date().toISOString();
  const todayIso = nowIsoFull.slice(0, 10);
  const nowStamp = nowIsoFull.slice(0, 16).replace('T', ' ');
  let denialReason: string | null = null;
  let publishedPlan: MonthlyServicePlan | null = null;

  try {
    const adminDb = getAdminFirestore();
    await adminDb.runTransaction(async (tx) => {
      const memberRef = adminDb.doc(`churches/${input.churchId}/members/${caller.uid}`);
      const planRef = adminDb.doc(`churches/${input.churchId}/monthlyPlans/${input.planId}`);
      const membersCol = adminDb.collection(`churches/${input.churchId}/members`);

      const [memberSnap, planSnap, membersSnap] = await Promise.all([
        tx.get(memberRef),
        tx.get(planRef),
        tx.get(membersCol),
      ]);

      if (!memberSnap.exists || memberSnap.data()?.status !== 'Active') {
        throw new OnboardingApiError(403, 'NOT_CHURCH_MEMBER', 'Active church membership is required.');
      }
      if (!planSnap.exists) {
        throw new OnboardingApiError(404, 'MONTHLY_PLAN_NOT_FOUND', 'Monthly service plan was not found.');
      }

      const rawPlanData = planSnap.data() || {};
      assertNotStale(rawPlanData, input.expectedUpdatedAt);

      const memberData = memberSnap.data() || {};
      const actorPosition = memberData.permanentPosition as PermanentPosition;
      const actorName = String(memberData.displayName || caller.name || 'Church Overseer');

      if (actorPosition !== PermanentPosition.ChurchOverseer) {
        denialReason = 'Only the Church Overseer can publish a monthly service plan.';
        return;
      }

      const existingPlan = stripServerDates({ id: planSnap.id, ...rawPlanData } as MonthlyServicePlan);
      const nextHistory = [
        {
          id: `mph-${crypto.randomUUID().slice(0, 8)}`,
          action: 'Published Monthly Service Plan',
          actorName,
          targetName: `${existingPlan.month}/${existingPlan.year} Service Plan`,
          timestamp: nowStamp,
        },
        ...(existingPlan.history || []).slice(0, 49),
      ];

      const nowTs = FieldValue.serverTimestamp();
      tx.update(planRef, {
        publicationStatus: 'Published',
        publishedAt: todayIso,
        history: nextHistory,
        updatedAt: nowTs,
        updatedByUid: caller.uid,
      });

      publishedPlan = {
        ...existingPlan,
        publicationStatus: 'Published',
        publishedAt: todayIso,
        history: nextHistory,
        updatedAt: nowIsoFull,
      };

      const afId = `af-${crypto.randomUUID().slice(0, 10)}`;
      tx.set(adminDb.doc(`churches/${input.churchId}/activityFeed/${afId}`), {
        id: afId,
        churchId: input.churchId,
        type: 'schedule',
        title: 'Monthly Service Plan Published',
        detail: `${existingPlan.month}/${existingPlan.year} service schedule published across leadership workspaces.`,
        actorName: actorName.slice(0, 120),
        timestamp: 'Just now',
        route: 'monthly-planning',
        createdByUid: caller.uid,
        createdAt: nowTs,
      });

      const activeNonGuestUids = membersSnap.docs
        .filter((d) => d.data().status === 'Active' && d.data().permanentPosition !== PermanentPosition.Guest)
        .map((d) => d.id);
      const recipients = activeNonGuestUids.filter((u) => u !== caller.uid).slice(0, 100);
      for (const recipientUid of recipients) {
        const ntfId = `ntf-${crypto.randomUUID().slice(0, 10)}`;
        tx.set(adminDb.doc(`churches/${input.churchId}/notifications/${ntfId}`), {
          id: ntfId,
          churchId: input.churchId,
          recipientUid,
          category: 'Schedule Changes',
          title: 'Monthly Service Plan Published',
          message: `The ${existingPlan.month}/${existingPlan.year} monthly service schedule is now live.`.slice(0, 500),
          timestamp: 'Just now',
          isRead: false,
          status: 'Unread',
          targetRoute: 'monthly-planning',
          targetRecordId: input.planId,
          createdByUid: caller.uid,
          createdAt: nowTs,
          updatedAt: nowTs,
        });
      }

      const auditId = `audit-${crypto.randomUUID().slice(0, 12)}`;
      tx.set(adminDb.doc(`churches/${input.churchId}/auditLogs/${auditId}`), {
        id: auditId,
        churchId: input.churchId,
        action: 'MONTHLY_PLAN_PUBLISHED',
        actorUid: caller.uid,
        targetCollection: 'monthlyPlans',
        targetRecordId: input.planId,
        targetUid: '',
        summary: `Published ${existingPlan.month}/${existingPlan.year} monthly service plan.`.slice(0, 280),
        createdAt: nowTs,
      });
    });
  } catch (err) {
    handleOperationsBackendFailure(err);
  }

  if (denialReason) {
    await writeDenialLogSafely({
      churchId: input.churchId,
      actorUid: caller.uid,
      targetCollection: 'monthlyPlans',
      targetRecordId: input.planId,
      summary: `Denied publishing monthly plan ${input.planId}: ${denialReason}`,
    });
    throw new OnboardingApiError(403, 'OVERSEER_REQUIRED', denialReason);
  }

  if (!publishedPlan) {
    throw new OnboardingApiError(500, 'INTERNAL_ERROR', 'Failed to publish monthly service plan.');
  }

  return publishedPlan;
}

export async function createWeeklyServiceOnServer(
  caller: VerifiedCaller,
  rawBody: unknown
): Promise<{ service: WeeklyService; calendarEvent: CalendarEvent }> {
  assertExpectedServerProject();
  if (!caller.emailVerified) {
    throw new OnboardingApiError(403, 'EMAIL_NOT_VERIFIED', 'Verified email is required.');
  }
  const parsed = weeklyServiceCreateSchema.safeParse(rawBody);
  if (!parsed.success) {
    throw new OnboardingApiError(
      400,
      'VALIDATION_ERROR',
      parsed.error.issues[0]?.message || 'Invalid weekly service payload.'
    );
  }

  const input = parsed.data;
  const serviceId = input.id || `svc-${crypto.randomUUID().slice(0, 10)}`;
  const evtId = `evt-${crypto.randomUUID().slice(0, 10)}`;
  const nowIsoFull = new Date().toISOString();
  let denialReason: string | null = null;
  let createdResult: { service: WeeklyService; calendarEvent: CalendarEvent } | null = null;

  try {
    const adminDb = getAdminFirestore();
    await adminDb.runTransaction(async (tx) => {
      const memberRef = adminDb.doc(`churches/${input.churchId}/members/${caller.uid}`);
      const planRef = adminDb.doc(`churches/${input.churchId}/monthlyPlans/${input.monthlyPlanId}`);
      const svcRef = adminDb.doc(`churches/${input.churchId}/services/${serviceId}`);
      const leadersCol = adminDb.collection(`churches/${input.churchId}/leaders`);
      const groupsCol = adminDb.collection(`churches/${input.churchId}/groups`);
      const appointmentsCol = adminDb.collection(`churches/${input.churchId}/appointments`);
      const delegationsCol = adminDb.collection(`churches/${input.churchId}/delegations`);

      const [
        memberSnap,
        planSnap,
        existingSvcSnap,
        leadersSnap,
        groupsSnap,
        apptsSnap,
        delegationsSnap,
      ] = await Promise.all([
        tx.get(memberRef),
        tx.get(planRef),
        tx.get(svcRef),
        tx.get(leadersCol),
        tx.get(groupsCol),
        tx.get(appointmentsCol),
        tx.get(delegationsCol),
      ]);

      if (!memberSnap.exists || memberSnap.data()?.status !== 'Active') {
        throw new OnboardingApiError(403, 'NOT_CHURCH_MEMBER', 'Active church membership is required.');
      }
      if (existingSvcSnap.exists) {
        throw new OnboardingApiError(409, 'CONCURRENT_CONFLICT', 'A service with this ID already exists.');
      }
      if (!planSnap.exists) {
        throw new OnboardingApiError(404, 'MONTHLY_PLAN_NOT_FOUND', 'Referenced monthly service plan was not found.');
      }

      const leaders = leadersSnap.docs.map((d) => ({ id: d.id, ...d.data() } as LeaderProfile));
      const actor = buildActorContext(caller, input.churchId, memberSnap.data() || {}, leaders);
      const plan = { id: planSnap.id, ...planSnap.data() } as MonthlyServicePlan;
      const appointments = apptsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
      const delegations = delegationsSnap.docs.map((d) => ({ id: d.id, ...d.data() } as DelegationRecord));

      if (actor.permanentPosition === PermanentPosition.Guest) {
        denialReason = 'Guest Leaders cannot create or schedule church services.';
        return;
      }

      const canSchedule =
        canManageMonthlyPlanInScope({
          permanentPosition: actor.permanentPosition,
          uid: actor.uid,
          leaderId: actor.leaderId,
          plan,
          appointments: appointments as never[],
          delegations,
        }) ||
        hasActiveDelegationFor({
          delegations,
          uid: actor.uid,
          leaderId: actor.leaderId,
          authority: 'MANAGE_SERVICE_SCHEDULE',
          scopeType: 'Monthly Cycle',
          scopeId: plan.id,
        });

      if (!canSchedule) {
        denialReason = 'Scheduling services requires senior leadership, Monthly Leader authority, or MANAGE_SERVICE_SCHEDULE delegation.';
        return;
      }

      if (!isDateInMonthYear(input.date, plan.month, plan.year)) {
        throw new OnboardingApiError(
          400,
          'OUT_OF_MONTH_SCOPE',
          `Service date ${input.date} falls outside the ${plan.month}/${plan.year} monthly cycle.`
        );
      }

      const groupIdsInChurch = new Set(groupsSnap.docs.map((d) => d.id));
      for (const gid of input.assignedGroupIds) {
        if (!groupIdsInChurch.has(gid)) {
          throw new OnboardingApiError(404, 'GROUP_NOT_FOUND', `Ministry group (${gid}) was not found in this church.`);
        }
      }
      for (const item of input.checklist) {
        if (item.assignedGroupId && !groupIdsInChurch.has(item.assignedGroupId)) {
          throw new OnboardingApiError(
            404,
            'GROUP_NOT_FOUND',
            `Checklist group (${item.assignedGroupId}) was not found in this church.`
          );
        }
      }

      const nowTs = FieldValue.serverTimestamp();
      const createdService: WeeklyService = {
        id: serviceId,
        churchId: input.churchId,
        monthlyPlanId: plan.id,
        weekNumber: input.weekNumber,
        title: input.title,
        category: input.category,
        date: input.date,
        startTime: input.startTime,
        endTime: input.endTime,
        venue: input.venue,
        monthlyLeaderId: plan.monthlyLeaderId || '',
        monthlyLeaderUid: plan.monthlyLeaderUid || '',
        weeklyLeaderId: '',
        weeklyLeaderUid: '',
        guestLeaderIds: [],
        guestLeaderUids: [],
        assignedGroupIds: input.assignedGroupIds,
        description: input.description,
        checklist: input.checklist,
        status: input.status,
        appointmentStatus: 'Unassigned',
        createdByUid: caller.uid,
        updatedAt: nowIsoFull,
      };

      const isMidweek =
        input.category.includes('Midweek') ||
        input.category.includes('Wednesday') ||
        input.category.includes('Friday') ||
        input.category.includes('Prayer');

      const createdEvt: CalendarEvent = {
        id: evtId,
        churchId: input.churchId,
        title: input.title,
        type: isMidweek ? 'Midweek Service' : 'Regular Service',
        date: input.date,
        startTime: input.startTime,
        endTime: input.endTime,
        venue: input.venue,
        organizerId: plan.monthlyLeaderId || '',
        organizerUid: plan.monthlyLeaderUid || '',
        relatedServiceId: serviceId,
        description: input.description,
        status: 'Scheduled',
        createdByUid: caller.uid,
        updatedAt: nowIsoFull,
      };

      createdResult = { service: createdService, calendarEvent: createdEvt };

      tx.set(svcRef, {
        ...createdService,
        createdAt: nowTs,
        updatedAt: nowTs,
        updatedByUid: caller.uid,
      });

      tx.set(adminDb.doc(`churches/${input.churchId}/calendarEvents/${evtId}`), {
        ...createdEvt,
        createdAt: nowTs,
        updatedAt: nowTs,
        updatedByUid: caller.uid,
      });

      const afId = `af-${crypto.randomUUID().slice(0, 10)}`;
      tx.set(adminDb.doc(`churches/${input.churchId}/activityFeed/${afId}`), {
        id: afId,
        churchId: input.churchId,
        type: 'schedule',
        title: `Service Scheduled: ${input.title}`.slice(0, 140),
        detail: `${input.date} · ${input.startTime}–${input.endTime}`.slice(0, 400),
        actorName: actor.displayName.slice(0, 120),
        timestamp: 'Just now',
        route: 'services',
        createdByUid: caller.uid,
        createdAt: nowTs,
      });

      const auditId = `audit-${crypto.randomUUID().slice(0, 12)}`;
      tx.set(adminDb.doc(`churches/${input.churchId}/auditLogs/${auditId}`), {
        id: auditId,
        churchId: input.churchId,
        action: 'SERVICE_CREATED',
        actorUid: caller.uid,
        targetCollection: 'services',
        targetRecordId: serviceId,
        targetUid: '',
        summary: `Scheduled service "${input.title}" on ${input.date}.`.slice(0, 280),
        createdAt: nowTs,
      });
    });
  } catch (err) {
    handleOperationsBackendFailure(err);
  }

  if (denialReason) {
    await writeDenialLogSafely({
      churchId: input.churchId,
      actorUid: caller.uid,
      targetCollection: 'services',
      targetRecordId: input.monthlyPlanId,
      summary: `Denied creating service "${input.title}": ${denialReason}`,
    });
    throw new OnboardingApiError(403, 'SERVICE_CREATE_DENIED', denialReason);
  }

  if (!createdResult) {
    throw new OnboardingApiError(500, 'INTERNAL_ERROR', 'Failed to create weekly service.');
  }

  return createdResult;
}

export async function updateWeeklyServiceOnServer(
  caller: VerifiedCaller,
  rawBody: unknown
): Promise<WeeklyService> {
  assertExpectedServerProject();
  if (!caller.emailVerified) {
    throw new OnboardingApiError(403, 'EMAIL_NOT_VERIFIED', 'Verified email is required.');
  }
  const parsed = weeklyServiceUpdateSchema.safeParse(rawBody);
  if (!parsed.success) {
    throw new OnboardingApiError(
      400,
      'VALIDATION_ERROR',
      parsed.error.issues[0]?.message || 'Invalid service update payload.'
    );
  }

  const input = parsed.data;
  const nowIsoFull = new Date().toISOString();
  let denialReason: string | null = null;
  let updatedService: WeeklyService | null = null;

  try {
    const adminDb = getAdminFirestore();
    await adminDb.runTransaction(async (tx) => {
      const memberRef = adminDb.doc(`churches/${input.churchId}/members/${caller.uid}`);
      const svcRef = adminDb.doc(`churches/${input.churchId}/services/${input.serviceId}`);
      const leadersCol = adminDb.collection(`churches/${input.churchId}/leaders`);
      const groupsCol = adminDb.collection(`churches/${input.churchId}/groups`);
      const servicesCol = adminDb.collection(`churches/${input.churchId}/services`);
      const apptsCol = adminDb.collection(`churches/${input.churchId}/appointments`);
      const delegationsCol = adminDb.collection(`churches/${input.churchId}/delegations`);
      const calEventsCol = adminDb.collection(`churches/${input.churchId}/calendarEvents`);

      const [
        memberSnap,
        svcSnap,
        leadersSnap,
        groupsSnap,
        servicesSnap,
        apptsSnap,
        delegationsSnap,
        relatedEventsSnap,
      ] = await Promise.all([
        tx.get(memberRef),
        tx.get(svcRef),
        tx.get(leadersCol),
        tx.get(groupsCol),
        tx.get(servicesCol),
        tx.get(apptsCol),
        tx.get(delegationsCol),
        tx.get(calEventsCol.where('relatedServiceId', '==', input.serviceId)),
      ]);

      if (!memberSnap.exists || memberSnap.data()?.status !== 'Active') {
        throw new OnboardingApiError(403, 'NOT_CHURCH_MEMBER', 'Active church membership is required.');
      }
      if (!svcSnap.exists) {
        throw new OnboardingApiError(404, 'SERVICE_NOT_FOUND', 'Weekly service record was not found.');
      }

      const rawSvcData = svcSnap.data() || {};
      assertNotStale(rawSvcData, input.expectedUpdatedAt);

      const existingSvc = stripServerDates({ id: svcSnap.id, ...rawSvcData } as WeeklyService);
      const planSnap = existingSvc.monthlyPlanId
        ? await tx.get(adminDb.doc(`churches/${input.churchId}/monthlyPlans/${existingSvc.monthlyPlanId}`))
        : null;
      const plan = planSnap?.exists ? ({ id: planSnap.id, ...planSnap.data() } as MonthlyServicePlan) : undefined;

      const leaders = leadersSnap.docs.map((d) => ({ id: d.id, ...d.data() } as LeaderProfile));
      const actor = buildActorContext(caller, input.churchId, memberSnap.data() || {}, leaders);
      const appointments = apptsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
      const delegations = delegationsSnap.docs.map((d) => ({ id: d.id, ...d.data() } as DelegationRecord));

      if (actor.permanentPosition === PermanentPosition.Guest) {
        denialReason = 'Guest Leaders cannot modify service records.';
        return;
      }

      const hasFullScheduleAuthority =
        canManageMonthlyPlanInScope({
          permanentPosition: actor.permanentPosition,
          uid: actor.uid,
          leaderId: actor.leaderId,
          plan,
          appointments: appointments as never[],
          delegations,
        }) ||
        hasActiveDelegationFor({
          delegations,
          uid: actor.uid,
          leaderId: actor.leaderId,
          authority: 'MANAGE_SERVICE_SCHEDULE',
          scopeType: 'Service',
          scopeId: existingSvc.id,
        });

      const canEditAny = canEditServiceInScope({
        permanentPosition: actor.permanentPosition,
        uid: actor.uid,
        leaderId: actor.leaderId,
        service: existingSvc,
        plan,
        appointments: appointments as never[],
        delegations,
      });

      if (!canEditAny) {
        denialReason = 'You are not authorized to update this service.';
        return;
      }

      const isChangingCoreSchedule =
        (input.title !== undefined && input.title !== existingSvc.title) ||
        (input.category !== undefined && input.category !== existingSvc.category) ||
        (input.weekNumber !== undefined && input.weekNumber !== existingSvc.weekNumber) ||
        (input.date !== undefined && input.date !== existingSvc.date) ||
        (input.startTime !== undefined && input.startTime !== existingSvc.startTime) ||
        (input.endTime !== undefined && input.endTime !== existingSvc.endTime) ||
        (input.venue !== undefined && input.venue !== existingSvc.venue);

      if (isChangingCoreSchedule && !hasFullScheduleAuthority) {
        denialReason =
          'Modifying core service schedule timing or venue requires senior leadership, Monthly Leader, or MANAGE_SERVICE_SCHEDULE delegation.';
        return;
      }

      const nextDate = input.date ?? existingSvc.date;
      const nextStartTime = input.startTime ?? existingSvc.startTime;
      const nextEndTime = input.endTime ?? existingSvc.endTime;

      if (!isTimeRangeOrdered(nextStartTime, nextEndTime)) {
        throw new OnboardingApiError(400, 'VALIDATION_ERROR', 'Service end time must be later than start time.');
      }
      if (plan && !isDateInMonthYear(nextDate, plan.month, plan.year)) {
        throw new OnboardingApiError(
          400,
          'OUT_OF_MONTH_SCOPE',
          `Service date ${nextDate} falls outside the ${plan.month}/${plan.year} monthly cycle.`
        );
      }

      const groupIdsInChurch = new Set(groupsSnap.docs.map((d) => d.id));
      if (input.assignedGroupIds) {
        for (const gid of input.assignedGroupIds) {
          if (!groupIdsInChurch.has(gid)) {
            throw new OnboardingApiError(404, 'GROUP_NOT_FOUND', `Ministry group (${gid}) was not found in this church.`);
          }
        }
      }
      if (input.checklist) {
        for (const item of input.checklist) {
          if (item.assignedGroupId && !groupIdsInChurch.has(item.assignedGroupId)) {
            throw new OnboardingApiError(
              404,
              'GROUP_NOT_FOUND',
              `Checklist group (${item.assignedGroupId}) was not found in this church.`
            );
          }
        }
      }

      const allServices = servicesSnap.docs.map((d) => ({ id: d.id, ...d.data() } as WeeklyService));
      if (
        existingSvc.weeklyLeaderId &&
        (nextDate !== existingSvc.date ||
          nextStartTime !== existingSvc.startTime ||
          nextEndTime !== existingSvc.endTime)
      ) {
        const conflict = findWeeklyServiceLeaderConflict({
          candidateLeaderId: existingSvc.weeklyLeaderId,
          targetService: {
            id: existingSvc.id,
            title: input.title ?? existingSvc.title,
            date: nextDate,
            startTime: nextStartTime,
            endTime: nextEndTime,
          },
          allServices,
          appointments: appointments as never[],
        });
        if (conflict.hasConflict) {
          throw new OnboardingApiError(
            409,
            'SCHEDULE_CONFLICT',
            conflict.reason || 'Conflicting Weekly Service Leader schedule detected.'
          );
        }
      }

      const nowTs = FieldValue.serverTimestamp();
      const patch: Record<string, unknown> = {
        weekNumber: input.weekNumber ?? existingSvc.weekNumber,
        title: input.title ?? existingSvc.title,
        category: input.category ?? existingSvc.category,
        date: nextDate,
        startTime: nextStartTime,
        endTime: nextEndTime,
        venue: input.venue ?? existingSvc.venue,
        assignedGroupIds: input.assignedGroupIds ?? existingSvc.assignedGroupIds,
        description: input.description ?? existingSvc.description,
        checklist: input.checklist ?? existingSvc.checklist,
        status: input.status ?? existingSvc.status,
        updatedAt: nowTs,
        updatedByUid: caller.uid,
      };

      tx.update(svcRef, patch);

      for (const evtDoc of relatedEventsSnap.docs) {
        tx.update(evtDoc.ref, {
          title: patch.title,
          date: patch.date,
          startTime: patch.startTime,
          endTime: patch.endTime,
          venue: patch.venue,
          description: patch.description,
          status: patch.status === 'Completed' ? 'Completed' : 'Scheduled',
          updatedAt: nowTs,
          updatedByUid: caller.uid,
        });
      }

      updatedService = {
        ...existingSvc,
        ...(patch as Partial<WeeklyService>),
        updatedAt: nowIsoFull,
      };

      const auditId = `audit-${crypto.randomUUID().slice(0, 12)}`;
      tx.set(adminDb.doc(`churches/${input.churchId}/auditLogs/${auditId}`), {
        id: auditId,
        churchId: input.churchId,
        action: 'SERVICE_UPDATED',
        actorUid: caller.uid,
        targetCollection: 'services',
        targetRecordId: input.serviceId,
        targetUid: existingSvc.weeklyLeaderUid || '',
        summary: `Updated service "${patch.title}".`.slice(0, 280),
        createdAt: nowTs,
      });
    });
  } catch (err) {
    handleOperationsBackendFailure(err);
  }

  if (denialReason) {
    await writeDenialLogSafely({
      churchId: input.churchId,
      actorUid: caller.uid,
      targetCollection: 'services',
      targetRecordId: input.serviceId,
      summary: `Denied service update on ${input.serviceId}: ${denialReason}`,
    });
    throw new OnboardingApiError(403, 'SERVICE_UPDATE_DENIED', denialReason);
  }

  if (!updatedService) {
    throw new OnboardingApiError(500, 'INTERNAL_ERROR', 'Failed to update service.');
  }

  return updatedService;
}

export async function toggleServiceChecklistItemOnServer(
  caller: VerifiedCaller,
  rawBody: unknown
): Promise<WeeklyService> {
  assertExpectedServerProject();
  if (!caller.emailVerified) {
    throw new OnboardingApiError(403, 'EMAIL_NOT_VERIFIED', 'Verified email is required.');
  }
  const parsed = weeklyServiceChecklistToggleSchema.safeParse(rawBody);
  if (!parsed.success) {
    throw new OnboardingApiError(
      400,
      'VALIDATION_ERROR',
      parsed.error.issues[0]?.message || 'Invalid checklist toggle payload.'
    );
  }

  const input = parsed.data;
  const nowIsoFull = new Date().toISOString();
  let denialReason: string | null = null;
  let updatedService: WeeklyService | null = null;

  try {
    const adminDb = getAdminFirestore();
    await adminDb.runTransaction(async (tx) => {
      const memberRef = adminDb.doc(`churches/${input.churchId}/members/${caller.uid}`);
      const svcRef = adminDb.doc(`churches/${input.churchId}/services/${input.serviceId}`);
      const leadersCol = adminDb.collection(`churches/${input.churchId}/leaders`);
      const groupsCol = adminDb.collection(`churches/${input.churchId}/groups`);
      const apptsCol = adminDb.collection(`churches/${input.churchId}/appointments`);
      const delegationsCol = adminDb.collection(`churches/${input.churchId}/delegations`);

      const [memberSnap, svcSnap, leadersSnap, groupsSnap, apptsSnap, delegationsSnap] =
        await Promise.all([
          tx.get(memberRef),
          tx.get(svcRef),
          tx.get(leadersCol),
          tx.get(groupsCol),
          tx.get(apptsCol),
          tx.get(delegationsCol),
        ]);

      if (!memberSnap.exists || memberSnap.data()?.status !== 'Active') {
        throw new OnboardingApiError(403, 'NOT_CHURCH_MEMBER', 'Active church membership is required.');
      }
      if (!svcSnap.exists) {
        throw new OnboardingApiError(404, 'SERVICE_NOT_FOUND', 'Weekly service record was not found.');
      }

      const rawSvcData = svcSnap.data() || {};
      assertNotStale(rawSvcData, input.expectedUpdatedAt);

      const existingSvc = stripServerDates({ id: svcSnap.id, ...rawSvcData } as WeeklyService);
      const planSnap = existingSvc.monthlyPlanId
        ? await tx.get(adminDb.doc(`churches/${input.churchId}/monthlyPlans/${existingSvc.monthlyPlanId}`))
        : null;
      const plan = planSnap?.exists ? ({ id: planSnap.id, ...planSnap.data() } as MonthlyServicePlan) : undefined;

      const leaders = leadersSnap.docs.map((d) => ({ id: d.id, ...d.data() } as LeaderProfile));
      const actor = buildActorContext(caller, input.churchId, memberSnap.data() || {}, leaders);
      const groups = groupsSnap.docs.map((d) => ({ id: d.id, ...d.data() } as ChurchGroup));
      const appointments = apptsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
      const delegations = delegationsSnap.docs.map((d) => ({ id: d.id, ...d.data() } as DelegationRecord));

      if (actor.permanentPosition === PermanentPosition.Guest) {
        denialReason = 'Guest Leaders cannot modify service checklist items.';
        return;
      }

      const targetItem = (existingSvc.checklist || []).find((c) => c.id === input.itemId);
      if (!targetItem) {
        throw new OnboardingApiError(404, 'CHECKLIST_ITEM_NOT_FOUND', 'Checklist item was not found.');
      }

      const isAssignedGroupLeader =
        Boolean(targetItem.assignedGroupId) &&
        canManageGroupInScope({
          permanentPosition: actor.permanentPosition,
          uid: actor.uid,
          leaderId: actor.leaderId,
          group: groups.find((g) => g.id === targetItem.assignedGroupId),
          delegations,
        });

      const canEditSvc = canEditServiceInScope({
        permanentPosition: actor.permanentPosition,
        uid: actor.uid,
        leaderId: actor.leaderId,
        service: existingSvc,
        plan,
        appointments: appointments as never[],
        delegations,
      });

      if (!canEditSvc && !isAssignedGroupLeader) {
        denialReason = 'You are not authorized to update checklist readiness on this service.';
        return;
      }

      const nextChecklist = existingSvc.checklist.map((item) =>
        item.id === input.itemId ? { ...item, completed: !item.completed } : item
      );
      const nowTs = FieldValue.serverTimestamp();
      tx.update(svcRef, {
        checklist: nextChecklist,
        updatedAt: nowTs,
        updatedByUid: caller.uid,
      });

      updatedService = {
        ...existingSvc,
        checklist: nextChecklist,
        updatedAt: nowIsoFull,
      };

      const auditId = `audit-${crypto.randomUUID().slice(0, 12)}`;
      tx.set(adminDb.doc(`churches/${input.churchId}/auditLogs/${auditId}`), {
        id: auditId,
        churchId: input.churchId,
        action: 'SERVICE_CHECKLIST_UPDATED',
        actorUid: caller.uid,
        targetCollection: 'services',
        targetRecordId: input.serviceId,
        targetUid: '',
        summary: `Toggled checklist item "${targetItem.label}" on "${existingSvc.title}".`.slice(0, 280),
        createdAt: nowTs,
      });
    });
  } catch (err) {
    handleOperationsBackendFailure(err);
  }

  if (denialReason) {
    await writeDenialLogSafely({
      churchId: input.churchId,
      actorUid: caller.uid,
      targetCollection: 'services',
      targetRecordId: input.serviceId,
      summary: `Denied service checklist toggle on ${input.serviceId}: ${denialReason}`,
    });
    throw new OnboardingApiError(403, 'SERVICE_CHECKLIST_DENIED', denialReason);
  }

  if (!updatedService) {
    throw new OnboardingApiError(500, 'INTERNAL_ERROR', 'Failed to toggle checklist item.');
  }

  return updatedService;
}

export async function addServiceChecklistItemOnServer(
  caller: VerifiedCaller,
  rawBody: unknown
): Promise<WeeklyService> {
  assertExpectedServerProject();
  if (!caller.emailVerified) {
    throw new OnboardingApiError(403, 'EMAIL_NOT_VERIFIED', 'Verified email is required.');
  }
  const parsed = weeklyServiceChecklistAddSchema.safeParse(rawBody);
  if (!parsed.success) {
    throw new OnboardingApiError(
      400,
      'VALIDATION_ERROR',
      parsed.error.issues[0]?.message || 'Invalid checklist item payload.'
    );
  }

  const input = parsed.data;
  const nowIsoFull = new Date().toISOString();
  let denialReason: string | null = null;
  let updatedService: WeeklyService | null = null;

  try {
    const adminDb = getAdminFirestore();
    await adminDb.runTransaction(async (tx) => {
      const memberRef = adminDb.doc(`churches/${input.churchId}/members/${caller.uid}`);
      const svcRef = adminDb.doc(`churches/${input.churchId}/services/${input.serviceId}`);
      const leadersCol = adminDb.collection(`churches/${input.churchId}/leaders`);
      const apptsCol = adminDb.collection(`churches/${input.churchId}/appointments`);
      const delegationsCol = adminDb.collection(`churches/${input.churchId}/delegations`);
      const groupRef = input.assignedGroupId
        ? adminDb.doc(`churches/${input.churchId}/groups/${input.assignedGroupId}`)
        : null;

      const [memberSnap, svcSnap, leadersSnap, apptsSnap, delegationsSnap, groupSnap] =
        await Promise.all([
          tx.get(memberRef),
          tx.get(svcRef),
          tx.get(leadersCol),
          tx.get(apptsCol),
          tx.get(delegationsCol),
          groupRef ? tx.get(groupRef) : Promise.resolve(null),
        ]);

      if (!memberSnap.exists || memberSnap.data()?.status !== 'Active') {
        throw new OnboardingApiError(403, 'NOT_CHURCH_MEMBER', 'Active church membership is required.');
      }
      if (!svcSnap.exists) {
        throw new OnboardingApiError(404, 'SERVICE_NOT_FOUND', 'Weekly service record was not found.');
      }

      const rawSvcData = svcSnap.data() || {};
      assertNotStale(rawSvcData, input.expectedUpdatedAt);

      const existingSvc = stripServerDates({ id: svcSnap.id, ...rawSvcData } as WeeklyService);
      const planSnap = existingSvc.monthlyPlanId
        ? await tx.get(adminDb.doc(`churches/${input.churchId}/monthlyPlans/${existingSvc.monthlyPlanId}`))
        : null;
      const plan = planSnap?.exists ? ({ id: planSnap.id, ...planSnap.data() } as MonthlyServicePlan) : undefined;

      const leaders = leadersSnap.docs.map((d) => ({ id: d.id, ...d.data() } as LeaderProfile));
      const actor = buildActorContext(caller, input.churchId, memberSnap.data() || {}, leaders);
      const appointments = apptsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
      const delegations = delegationsSnap.docs.map((d) => ({ id: d.id, ...d.data() } as DelegationRecord));

      if (actor.permanentPosition === PermanentPosition.Guest) {
        denialReason = 'Guest Leaders cannot add service checklist items.';
        return;
      }

      const canEditSvc = canEditServiceInScope({
        permanentPosition: actor.permanentPosition,
        uid: actor.uid,
        leaderId: actor.leaderId,
        service: existingSvc,
        plan,
        appointments: appointments as never[],
        delegations,
      });

      if (!canEditSvc) {
        denialReason = 'Only service leadership or senior pastors may add checklist items.';
        return;
      }

      if (groupRef && (!groupSnap || !groupSnap.exists)) {
        throw new OnboardingApiError(404, 'GROUP_NOT_FOUND', 'Assigned ministry group was not found in this church.');
      }

      const newItem = {
        id: `chk-${crypto.randomUUID().slice(0, 8)}`,
        label: input.label,
        ...(input.assignedGroupId ? { assignedGroupId: input.assignedGroupId } : {}),
        completed: false,
      };
      const nextChecklist = [...(existingSvc.checklist || []), newItem];
      const nowTs = FieldValue.serverTimestamp();

      tx.update(svcRef, {
        checklist: nextChecklist,
        updatedAt: nowTs,
        updatedByUid: caller.uid,
      });

      updatedService = {
        ...existingSvc,
        checklist: nextChecklist,
        updatedAt: nowIsoFull,
      };

      const auditId = `audit-${crypto.randomUUID().slice(0, 12)}`;
      tx.set(adminDb.doc(`churches/${input.churchId}/auditLogs/${auditId}`), {
        id: auditId,
        churchId: input.churchId,
        action: 'SERVICE_CHECKLIST_ITEM_ADDED',
        actorUid: caller.uid,
        targetCollection: 'services',
        targetRecordId: input.serviceId,
        targetUid: '',
        summary: `Added preparation item "${input.label}" to "${existingSvc.title}".`.slice(0, 280),
        createdAt: nowTs,
      });
    });
  } catch (err) {
    handleOperationsBackendFailure(err);
  }

  if (denialReason) {
    await writeDenialLogSafely({
      churchId: input.churchId,
      actorUid: caller.uid,
      targetCollection: 'services',
      targetRecordId: input.serviceId,
      summary: `Denied adding checklist item on ${input.serviceId}: ${denialReason}`,
    });
    throw new OnboardingApiError(403, 'SERVICE_CHECKLIST_DENIED', denialReason);
  }

  if (!updatedService) {
    throw new OnboardingApiError(500, 'INTERNAL_ERROR', 'Failed to add checklist item.');
  }

  return updatedService;
}

// ── Calendar Events & Meetings ──────────────────────────────────────────────

export async function createCalendarEventOnServer(
  caller: VerifiedCaller,
  rawBody: unknown
): Promise<CalendarEvent> {
  assertExpectedServerProject();
  if (!caller.emailVerified) {
    throw new OnboardingApiError(403, 'EMAIL_NOT_VERIFIED', 'Verified email is required.');
  }
  const parsed = calendarEventCreateSchema.safeParse(rawBody);
  if (!parsed.success) {
    throw new OnboardingApiError(
      400,
      'VALIDATION_ERROR',
      parsed.error.issues[0]?.message || 'Invalid calendar event payload.'
    );
  }

  const input = parsed.data;
  const eventId = input.id || `evt-${crypto.randomUUID().slice(0, 10)}`;
  const nowIsoFull = new Date().toISOString();
  let denialReason: string | null = null;
  let createdEvent: CalendarEvent | null = null;

  try {
    const adminDb = getAdminFirestore();
    await adminDb.runTransaction(async (tx) => {
      const memberRef = adminDb.doc(`churches/${input.churchId}/members/${caller.uid}`);
      const evtRef = adminDb.doc(`churches/${input.churchId}/calendarEvents/${eventId}`);
      const leadersCol = adminDb.collection(`churches/${input.churchId}/leaders`);
      const membersCol = adminDb.collection(`churches/${input.churchId}/members`);
      const delegationsCol = adminDb.collection(`churches/${input.churchId}/delegations`);
      const groupRef = input.relatedGroupId
        ? adminDb.doc(`churches/${input.churchId}/groups/${input.relatedGroupId}`)
        : null;
      const serviceRef = input.relatedServiceId
        ? adminDb.doc(`churches/${input.churchId}/services/${input.relatedServiceId}`)
        : null;

      const [memberSnap, existingEvtSnap, leadersSnap, membersSnap, delegationsSnap, groupSnap, serviceSnap] =
        await Promise.all([
          tx.get(memberRef),
          tx.get(evtRef),
          tx.get(leadersCol),
          tx.get(membersCol),
          tx.get(delegationsCol),
          groupRef ? tx.get(groupRef) : Promise.resolve(null),
          serviceRef ? tx.get(serviceRef) : Promise.resolve(null),
        ]);

      if (!memberSnap.exists || memberSnap.data()?.status !== 'Active') {
        throw new OnboardingApiError(403, 'NOT_CHURCH_MEMBER', 'Active church membership is required.');
      }
      if (existingEvtSnap.exists) {
        throw new OnboardingApiError(409, 'CONCURRENT_CONFLICT', 'A calendar event with this ID already exists.');
      }

      const leaders = leadersSnap.docs.map((d) => ({ id: d.id, ...d.data() } as LeaderProfile));
      const actor = buildActorContext(caller, input.churchId, memberSnap.data() || {}, leaders);
      const delegations = delegationsSnap.docs.map((d) => ({ id: d.id, ...d.data() } as DelegationRecord));

      if (actor.permanentPosition === PermanentPosition.Guest) {
        denialReason = 'Guest Leaders cannot create church calendar events.';
        return;
      }

      const canCreate =
        isSeniorLeadership(actor.permanentPosition) ||
        actor.permanentPosition === PermanentPosition.GroupLeader ||
        hasActiveDelegationFor({
          delegations,
          uid: actor.uid,
          leaderId: actor.leaderId,
          authority: 'CREATE_EVENTS',
        });

      if (!canCreate) {
        denialReason = 'Creating calendar events requires ministry leadership or an active CREATE_EVENTS delegation.';
        return;
      }

      if (groupRef && (!groupSnap || !groupSnap.exists)) {
        throw new OnboardingApiError(404, 'GROUP_NOT_FOUND', 'Linked ministry group was not found in this church.');
      }
      if (serviceRef && (!serviceSnap || !serviceSnap.exists)) {
        throw new OnboardingApiError(404, 'SERVICE_NOT_FOUND', 'Linked service was not found in this church.');
      }

      const activeMemberUids = new Set(
        membersSnap.docs.filter((d) => d.data().status === 'Active').map((d) => d.id)
      );

      let organizerUid = caller.uid;
      if (input.organizerId) {
        const orgLeader = leaders.find((l) => l.id === input.organizerId);
        if (!orgLeader) {
          throw new OnboardingApiError(404, 'LEADER_NOT_FOUND', 'Selected event organizer was not found in this church.');
        }
        organizerUid =
          orgLeader.linkedUid && activeMemberUids.has(orgLeader.linkedUid) ? orgLeader.linkedUid : caller.uid;
      }

      const nowTs = FieldValue.serverTimestamp();
      const eventRecord: CalendarEvent = {
        id: eventId,
        churchId: input.churchId,
        title: input.title,
        type: input.type,
        date: input.date,
        startTime: input.startTime,
        endTime: input.endTime,
        venue: input.venue,
        organizerId: input.organizerId || actor.leaderId || '',
        organizerUid,
        ...(input.relatedGroupId ? { relatedGroupId: input.relatedGroupId } : {}),
        ...(input.relatedServiceId ? { relatedServiceId: input.relatedServiceId } : {}),
        description: input.description,
        ...(input.attendeeCount !== undefined ? { attendeeCount: input.attendeeCount } : {}),
        status: input.status,
        createdByUid: caller.uid,
        updatedAt: nowIsoFull,
      };
      createdEvent = eventRecord;

      tx.set(evtRef, {
        ...eventRecord,
        createdAt: nowTs,
        updatedAt: nowTs,
        updatedByUid: caller.uid,
      });

      const afId = `af-${crypto.randomUUID().slice(0, 10)}`;
      tx.set(adminDb.doc(`churches/${input.churchId}/activityFeed/${afId}`), {
        id: afId,
        churchId: input.churchId,
        type: 'schedule',
        title: `Calendar Event Scheduled: ${input.title}`.slice(0, 140),
        detail: `${input.type} · ${input.date} at ${input.startTime}`.slice(0, 400),
        actorName: actor.displayName.slice(0, 120),
        timestamp: 'Just now',
        route: 'calendar',
        createdByUid: caller.uid,
        createdAt: nowTs,
      });

      const nonGuestRecipients = membersSnap.docs
        .filter((d) => d.data().status === 'Active' && d.data().permanentPosition !== PermanentPosition.Guest)
        .map((d) => d.id)
        .filter((uid) => uid !== caller.uid)
        .slice(0, 100);
      for (const recipientUid of nonGuestRecipients) {
        const ntfId = `ntf-${crypto.randomUUID().slice(0, 10)}`;
        tx.set(adminDb.doc(`churches/${input.churchId}/notifications/${ntfId}`), {
          id: ntfId,
          churchId: input.churchId,
          recipientUid,
          category: 'Events',
          title: `New Event: ${input.title}`.slice(0, 140),
          message: `Scheduled for ${input.date} (${input.startTime}–${input.endTime})${input.venue ? ` at ${input.venue}` : ''}.`.slice(0, 500),
          timestamp: 'Just now',
          isRead: false,
          status: 'Unread',
          targetRoute: 'calendar',
          targetRecordId: eventId,
          createdByUid: caller.uid,
          createdAt: nowTs,
          updatedAt: nowTs,
        });
      }

      const auditId = `audit-${crypto.randomUUID().slice(0, 12)}`;
      tx.set(adminDb.doc(`churches/${input.churchId}/auditLogs/${auditId}`), {
        id: auditId,
        churchId: input.churchId,
        action: 'CALENDAR_EVENT_CREATED',
        actorUid: caller.uid,
        targetCollection: 'calendarEvents',
        targetRecordId: eventId,
        targetUid: '',
        summary: `Created calendar event "${input.title}" on ${input.date}.`.slice(0, 280),
        createdAt: nowTs,
      });
    });
  } catch (err) {
    handleOperationsBackendFailure(err);
  }

  if (denialReason) {
    await writeDenialLogSafely({
      churchId: input.churchId,
      actorUid: caller.uid,
      targetCollection: 'calendarEvents',
      targetRecordId: input.churchId,
      summary: `Denied creating calendar event "${input.title}": ${denialReason}`,
    });
    throw new OnboardingApiError(403, 'CALENDAR_EVENT_DENIED', denialReason);
  }

  if (!createdEvent) {
    throw new OnboardingApiError(500, 'INTERNAL_ERROR', 'Failed to create calendar event.');
  }

  return createdEvent;
}

export async function updateCalendarEventOnServer(
  caller: VerifiedCaller,
  rawBody: unknown
): Promise<CalendarEvent> {
  assertExpectedServerProject();
  if (!caller.emailVerified) {
    throw new OnboardingApiError(403, 'EMAIL_NOT_VERIFIED', 'Verified email is required.');
  }
  const parsed = calendarEventUpdateSchema.safeParse(rawBody);
  if (!parsed.success) {
    throw new OnboardingApiError(
      400,
      'VALIDATION_ERROR',
      parsed.error.issues[0]?.message || 'Invalid calendar event update payload.'
    );
  }

  const input = parsed.data;
  const nowIsoFull = new Date().toISOString();
  let denialReason: string | null = null;
  let updatedEvent: CalendarEvent | null = null;

  try {
    const adminDb = getAdminFirestore();
    await adminDb.runTransaction(async (tx) => {
      const memberRef = adminDb.doc(`churches/${input.churchId}/members/${caller.uid}`);
      const evtRef = adminDb.doc(`churches/${input.churchId}/calendarEvents/${input.eventId}`);
      const leadersCol = adminDb.collection(`churches/${input.churchId}/leaders`);
      const membersCol = adminDb.collection(`churches/${input.churchId}/members`);
      const delegationsCol = adminDb.collection(`churches/${input.churchId}/delegations`);
      const groupRef = input.relatedGroupId
        ? adminDb.doc(`churches/${input.churchId}/groups/${input.relatedGroupId}`)
        : null;
      const serviceRef = input.relatedServiceId
        ? adminDb.doc(`churches/${input.churchId}/services/${input.relatedServiceId}`)
        : null;

      const [memberSnap, evtSnap, leadersSnap, membersSnap, delegationsSnap, groupSnap, serviceSnap] =
        await Promise.all([
          tx.get(memberRef),
          tx.get(evtRef),
          tx.get(leadersCol),
          tx.get(membersCol),
          tx.get(delegationsCol),
          groupRef ? tx.get(groupRef) : Promise.resolve(null),
          serviceRef ? tx.get(serviceRef) : Promise.resolve(null),
        ]);

      if (!memberSnap.exists || memberSnap.data()?.status !== 'Active') {
        throw new OnboardingApiError(403, 'NOT_CHURCH_MEMBER', 'Active church membership is required.');
      }
      if (!evtSnap.exists) {
        throw new OnboardingApiError(404, 'EVENT_NOT_FOUND', 'Calendar event was not found.');
      }

      const rawEvtData = evtSnap.data() || {};
      assertNotStale(rawEvtData, input.expectedUpdatedAt);

      const leaders = leadersSnap.docs.map((d) => ({ id: d.id, ...d.data() } as LeaderProfile));
      const actor = buildActorContext(caller, input.churchId, memberSnap.data() || {}, leaders);
      const delegations = delegationsSnap.docs.map((d) => ({ id: d.id, ...d.data() } as DelegationRecord));
      const existingEvent = stripServerDates({ id: evtSnap.id, ...rawEvtData } as CalendarEvent);

      if (
        !canEditCalendarEventInScope({
          permanentPosition: actor.permanentPosition,
          uid: actor.uid,
          leaderId: actor.leaderId,
          event: existingEvent,
          delegations,
        })
      ) {
        denialReason = 'You are not authorized to update this calendar event.';
        return;
      }

      if (
        input.organizerId !== undefined &&
        input.organizerId !== existingEvent.organizerId &&
        !isSeniorLeadership(actor.permanentPosition)
      ) {
        denialReason = 'Only senior leadership can reassign a calendar event organizer.';
        return;
      }

      if (groupRef && (!groupSnap || !groupSnap.exists)) {
        throw new OnboardingApiError(404, 'GROUP_NOT_FOUND', 'Linked ministry group was not found in this church.');
      }
      if (serviceRef && (!serviceSnap || !serviceSnap.exists)) {
        throw new OnboardingApiError(404, 'SERVICE_NOT_FOUND', 'Linked service was not found in this church.');
      }

      const nextStartTime = input.startTime ?? existingEvent.startTime;
      const nextEndTime = input.endTime ?? existingEvent.endTime;
      if (!isTimeRangeOrdered(nextStartTime, nextEndTime)) {
        throw new OnboardingApiError(400, 'VALIDATION_ERROR', 'End time must be later than start time.');
      }

      const activeMemberUids = new Set(
        membersSnap.docs.filter((d) => d.data().status === 'Active').map((d) => d.id)
      );

      let nextOrganizerId = existingEvent.organizerId;
      let nextOrganizerUid = existingEvent.organizerUid || '';
      if (input.organizerId !== undefined) {
        nextOrganizerId = input.organizerId;
        if (!input.organizerId) {
          nextOrganizerUid = '';
        } else {
          const orgLeader = leaders.find((l) => l.id === input.organizerId);
          if (!orgLeader) {
            throw new OnboardingApiError(404, 'LEADER_NOT_FOUND', 'Selected organizer was not found in this church.');
          }
          nextOrganizerUid =
            orgLeader.linkedUid && activeMemberUids.has(orgLeader.linkedUid) ? orgLeader.linkedUid : '';
        }
      }

      const nowTs = FieldValue.serverTimestamp();
      const patch: Record<string, unknown> = {
        title: input.title ?? existingEvent.title,
        type: input.type ?? existingEvent.type,
        date: input.date ?? existingEvent.date,
        startTime: nextStartTime,
        endTime: nextEndTime,
        venue: input.venue ?? existingEvent.venue,
        organizerId: nextOrganizerId,
        organizerUid: nextOrganizerUid,
        ...(input.relatedGroupId !== undefined ? { relatedGroupId: input.relatedGroupId || '' } : {}),
        ...(input.relatedServiceId !== undefined ? { relatedServiceId: input.relatedServiceId || '' } : {}),
        description: input.description ?? existingEvent.description,
        ...(input.attendeeCount !== undefined ? { attendeeCount: input.attendeeCount } : {}),
        status: input.status ?? existingEvent.status,
        updatedAt: nowTs,
        updatedByUid: caller.uid,
      };

      tx.update(evtRef, patch);

      updatedEvent = {
        ...existingEvent,
        ...(patch as Partial<CalendarEvent>),
        updatedAt: nowIsoFull,
      };

      const auditId = `audit-${crypto.randomUUID().slice(0, 12)}`;
      tx.set(adminDb.doc(`churches/${input.churchId}/auditLogs/${auditId}`), {
        id: auditId,
        churchId: input.churchId,
        action: 'CALENDAR_EVENT_UPDATED',
        actorUid: caller.uid,
        targetCollection: 'calendarEvents',
        targetRecordId: input.eventId,
        targetUid: nextOrganizerUid,
        summary: `Updated calendar event "${patch.title}".`.slice(0, 280),
        createdAt: nowTs,
      });
    });
  } catch (err) {
    handleOperationsBackendFailure(err);
  }

  if (denialReason) {
    await writeDenialLogSafely({
      churchId: input.churchId,
      actorUid: caller.uid,
      targetCollection: 'calendarEvents',
      targetRecordId: input.eventId,
      summary: `Denied calendar event update on ${input.eventId}: ${denialReason}`,
    });
    throw new OnboardingApiError(403, 'CALENDAR_EVENT_DENIED', denialReason);
  }

  if (!updatedEvent) {
    throw new OnboardingApiError(500, 'INTERNAL_ERROR', 'Failed to update calendar event.');
  }

  return updatedEvent;
}

export async function createMeetingOnServer(
  caller: VerifiedCaller,
  rawBody: unknown
): Promise<{ meeting: Meeting; calendarEvent: CalendarEvent }> {
  assertExpectedServerProject();
  if (!caller.emailVerified) {
    throw new OnboardingApiError(403, 'EMAIL_NOT_VERIFIED', 'Verified email is required.');
  }
  const parsed = meetingCreateSchema.safeParse(rawBody);
  if (!parsed.success) {
    throw new OnboardingApiError(
      400,
      'VALIDATION_ERROR',
      parsed.error.issues[0]?.message || 'Invalid meeting payload.'
    );
  }

  const input = parsed.data;
  const meetingId = input.id || `mtg-${crypto.randomUUID().slice(0, 10)}`;
  const evtId = `evt-${crypto.randomUUID().slice(0, 10)}`;
  const nowIsoFull = new Date().toISOString();
  let denialReason: string | null = null;
  let createdResult: { meeting: Meeting; calendarEvent: CalendarEvent } | null = null;

  try {
    const adminDb = getAdminFirestore();
    await adminDb.runTransaction(async (tx) => {
      const memberRef = adminDb.doc(`churches/${input.churchId}/members/${caller.uid}`);
      const mtgRef = adminDb.doc(`churches/${input.churchId}/meetings/${meetingId}`);
      const leadersCol = adminDb.collection(`churches/${input.churchId}/leaders`);
      const membersCol = adminDb.collection(`churches/${input.churchId}/members`);
      const delegationsCol = adminDb.collection(`churches/${input.churchId}/delegations`);

      const [memberSnap, existingMtgSnap, leadersSnap, membersSnap, delegationsSnap] = await Promise.all([
        tx.get(memberRef),
        tx.get(mtgRef),
        tx.get(leadersCol),
        tx.get(membersCol),
        tx.get(delegationsCol),
      ]);

      if (!memberSnap.exists || memberSnap.data()?.status !== 'Active') {
        throw new OnboardingApiError(403, 'NOT_CHURCH_MEMBER', 'Active church membership is required.');
      }
      if (existingMtgSnap.exists) {
        throw new OnboardingApiError(409, 'CONCURRENT_CONFLICT', 'A meeting with this ID already exists.');
      }

      const leaders = leadersSnap.docs.map((d) => ({ id: d.id, ...d.data() } as LeaderProfile));
      const actor = buildActorContext(caller, input.churchId, memberSnap.data() || {}, leaders);
      const delegations = delegationsSnap.docs.map((d) => ({ id: d.id, ...d.data() } as DelegationRecord));

      if (actor.permanentPosition === PermanentPosition.Guest) {
        denialReason = 'Guest Leaders cannot schedule church leadership meetings.';
        return;
      }

      const canSchedule =
        isMinistryLeadership(actor.permanentPosition) ||
        hasActiveDelegationFor({
          delegations,
          uid: actor.uid,
          leaderId: actor.leaderId,
          authority: 'SCHEDULE_MEETINGS',
        });

      if (!canSchedule) {
        denialReason = 'Scheduling meetings requires ministry leadership or an active SCHEDULE_MEETINGS delegation.';
        return;
      }

      const leadersById = new Map(leaders.map((l) => [l.id, l]));
      const activeMemberUids = new Set(
        membersSnap.docs.filter((d) => d.data().status === 'Active').map((d) => d.id)
      );

      let organizerUid = caller.uid;
      if (input.organizerId) {
        const orgLeader = leadersById.get(input.organizerId);
        if (!orgLeader) {
          throw new OnboardingApiError(404, 'LEADER_NOT_FOUND', 'Selected meeting organizer was not found in this church.');
        }
        organizerUid =
          orgLeader.linkedUid && activeMemberUids.has(orgLeader.linkedUid) ? orgLeader.linkedUid : caller.uid;
      }

      const participantUids: string[] = [];
      for (const pid of input.participantIds) {
        const participant = leadersById.get(pid);
        if (!participant) {
          throw new OnboardingApiError(404, 'LEADER_NOT_FOUND', `Meeting participant (${pid}) was not found in this church.`);
        }
        if (participant.permanentPosition === PermanentPosition.Guest || participant.isGuest) {
          throw new OnboardingApiError(400, 'GUEST_INELIGIBLE', 'Visiting Guest Leaders cannot be added as internal council meeting participants.');
        }
        if (participant.linkedUid && activeMemberUids.has(participant.linkedUid)) {
          participantUids.push(participant.linkedUid);
        }
      }

      for (const ai of input.actionItems) {
        if (ai.ownerId) {
          const owner = leadersById.get(ai.ownerId);
          if (!owner) {
            throw new OnboardingApiError(404, 'LEADER_NOT_FOUND', `Action item owner (${ai.ownerId}) was not found in this church.`);
          }
        }
      }

      const nowTs = FieldValue.serverTimestamp();
      const createdMeeting: Meeting = {
        id: meetingId,
        churchId: input.churchId,
        title: input.title,
        description: input.description,
        date: input.date,
        startTime: input.startTime,
        endTime: input.endTime,
        venue: input.venue,
        organizerId: input.organizerId || actor.leaderId || '',
        organizerUid,
        participantIds: Array.from(new Set(input.participantIds)),
        agenda: input.agenda,
        minutes: input.minutes,
        actionItems: input.actionItems,
        status: input.status,
        createdByUid: caller.uid,
        updatedAt: nowIsoFull,
      };

      const createdEvt: CalendarEvent = {
        id: evtId,
        churchId: input.churchId,
        title: input.title,
        type: 'Meeting',
        date: input.date,
        startTime: input.startTime,
        endTime: input.endTime,
        venue: input.venue,
        organizerId: createdMeeting.organizerId,
        organizerUid,
        description: input.description,
        attendeeCount: createdMeeting.participantIds.length,
        status: input.status === 'Cancelled' ? 'Cancelled' : input.status === 'Completed' ? 'Completed' : 'Scheduled',
        createdByUid: caller.uid,
        updatedAt: nowIsoFull,
      };

      createdResult = { meeting: createdMeeting, calendarEvent: createdEvt };

      tx.set(mtgRef, {
        ...createdMeeting,
        calendarEventId: evtId,
        createdAt: nowTs,
        updatedAt: nowTs,
        updatedByUid: caller.uid,
      });

      tx.set(adminDb.doc(`churches/${input.churchId}/calendarEvents/${evtId}`), {
        ...createdEvt,
        relatedMeetingId: meetingId,
        createdAt: nowTs,
        updatedAt: nowTs,
        updatedByUid: caller.uid,
      });

      const afId = `af-${crypto.randomUUID().slice(0, 10)}`;
      tx.set(adminDb.doc(`churches/${input.churchId}/activityFeed/${afId}`), {
        id: afId,
        churchId: input.churchId,
        type: 'meeting',
        title: `Meeting Scheduled: ${input.title}`.slice(0, 140),
        detail: `${input.date} · ${input.startTime}${input.venue ? ` at ${input.venue}` : ''}`.slice(0, 400),
        actorName: actor.displayName.slice(0, 120),
        timestamp: 'Just now',
        route: 'meetings',
        createdByUid: caller.uid,
        createdAt: nowTs,
      });

      const recipientPool = Array.from(new Set(participantUids))
        .filter((uid) => uid !== caller.uid)
        .slice(0, 100);
      for (const recipientUid of recipientPool) {
        const ntfId = `ntf-${crypto.randomUUID().slice(0, 10)}`;
        tx.set(adminDb.doc(`churches/${input.churchId}/notifications/${ntfId}`), {
          id: ntfId,
          churchId: input.churchId,
          recipientUid,
          category: 'Events',
          title: `Meeting Invitation: ${input.title}`.slice(0, 140),
          message: `Scheduled for ${input.date} at ${input.startTime}${input.venue ? ` (${input.venue})` : ''}.`.slice(0, 500),
          timestamp: 'Just now',
          isRead: false,
          status: 'Unread',
          targetRoute: 'meetings',
          targetRecordId: meetingId,
          createdByUid: caller.uid,
          createdAt: nowTs,
          updatedAt: nowTs,
        });
      }

      const auditId = `audit-${crypto.randomUUID().slice(0, 12)}`;
      tx.set(adminDb.doc(`churches/${input.churchId}/auditLogs/${auditId}`), {
        id: auditId,
        churchId: input.churchId,
        action: 'MEETING_CREATED',
        actorUid: caller.uid,
        targetCollection: 'meetings',
        targetRecordId: meetingId,
        targetUid: '',
        summary: `Scheduled meeting "${input.title}" on ${input.date}.`.slice(0, 280),
        createdAt: nowTs,
      });
    });
  } catch (err) {
    handleOperationsBackendFailure(err);
  }

  if (denialReason) {
    await writeDenialLogSafely({
      churchId: input.churchId,
      actorUid: caller.uid,
      targetCollection: 'meetings',
      targetRecordId: input.churchId,
      summary: `Denied scheduling meeting "${input.title}": ${denialReason}`,
    });
    throw new OnboardingApiError(403, 'MEETING_CREATE_DENIED', denialReason);
  }

  if (!createdResult) {
    throw new OnboardingApiError(500, 'INTERNAL_ERROR', 'Failed to schedule meeting.');
  }

  return createdResult;
}

export async function updateMeetingOnServer(
  caller: VerifiedCaller,
  rawBody: unknown
): Promise<Meeting> {
  assertExpectedServerProject();
  if (!caller.emailVerified) {
    throw new OnboardingApiError(403, 'EMAIL_NOT_VERIFIED', 'Verified email is required.');
  }
  const parsed = meetingUpdateSchema.safeParse(rawBody);
  if (!parsed.success) {
    throw new OnboardingApiError(
      400,
      'VALIDATION_ERROR',
      parsed.error.issues[0]?.message || 'Invalid meeting update payload.'
    );
  }

  const input = parsed.data;
  const nowIsoFull = new Date().toISOString();
  let denialReason: string | null = null;
  let updatedMeeting: Meeting | null = null;

  try {
    const adminDb = getAdminFirestore();
    await adminDb.runTransaction(async (tx) => {
      const memberRef = adminDb.doc(`churches/${input.churchId}/members/${caller.uid}`);
      const mtgRef = adminDb.doc(`churches/${input.churchId}/meetings/${input.meetingId}`);
      const leadersCol = adminDb.collection(`churches/${input.churchId}/leaders`);
      const delegationsCol = adminDb.collection(`churches/${input.churchId}/delegations`);
      const calEventsCol = adminDb.collection(`churches/${input.churchId}/calendarEvents`);

      const [memberSnap, mtgSnap, leadersSnap, delegationsSnap, linkedCalSnap] = await Promise.all([
        tx.get(memberRef),
        tx.get(mtgRef),
        tx.get(leadersCol),
        tx.get(delegationsCol),
        tx.get(calEventsCol.where('relatedMeetingId', '==', input.meetingId)),
      ]);

      if (!memberSnap.exists || memberSnap.data()?.status !== 'Active') {
        throw new OnboardingApiError(403, 'NOT_CHURCH_MEMBER', 'Active church membership is required.');
      }
      if (!mtgSnap.exists) {
        throw new OnboardingApiError(404, 'MEETING_NOT_FOUND', 'Meeting record was not found.');
      }

      const rawMtgData = mtgSnap.data() || {};
      assertNotStale(rawMtgData, input.expectedUpdatedAt);

      const leaders = leadersSnap.docs.map((d) => ({ id: d.id, ...d.data() } as LeaderProfile));
      const actor = buildActorContext(caller, input.churchId, memberSnap.data() || {}, leaders);
      const delegations = delegationsSnap.docs.map((d) => ({ id: d.id, ...d.data() } as DelegationRecord));
      const existingMeeting = stripServerDates({ id: mtgSnap.id, ...rawMtgData } as Meeting);

      if (
        !canEditMeetingInScope({
          permanentPosition: actor.permanentPosition,
          uid: actor.uid,
          leaderId: actor.leaderId,
          meeting: existingMeeting,
          delegations,
        })
      ) {
        denialReason = 'You are not authorized to update this meeting.';
        return;
      }

      const nextStartTime = input.startTime ?? existingMeeting.startTime;
      const nextEndTime = input.endTime ?? existingMeeting.endTime;
      if (!isTimeRangeOrdered(nextStartTime, nextEndTime)) {
        throw new OnboardingApiError(400, 'VALIDATION_ERROR', 'Meeting end time must be later than start time.');
      }

      const leadersById = new Map(leaders.map((l) => [l.id, l]));
      if (input.organizerId !== undefined) {
        if (input.organizerId !== existingMeeting.organizerId && !isSeniorLeadership(actor.permanentPosition)) {
          denialReason = 'Only senior leadership can reassign the meeting organizer.';
          return;
        }
        if (input.organizerId && !leadersById.has(input.organizerId)) {
          throw new OnboardingApiError(404, 'LEADER_NOT_FOUND', 'Selected organizer was not found in this church.');
        }
      }

      if (input.participantIds) {
        for (const pid of input.participantIds) {
          const p = leadersById.get(pid);
          if (!p) {
            throw new OnboardingApiError(404, 'LEADER_NOT_FOUND', `Meeting participant (${pid}) was not found in this church.`);
          }
          if (p.permanentPosition === PermanentPosition.Guest || p.isGuest) {
            throw new OnboardingApiError(400, 'GUEST_INELIGIBLE', 'Visiting Guest Leaders cannot be added as council meeting participants.');
          }
        }
      }

      if (input.actionItems) {
        for (const ai of input.actionItems) {
          if (ai.ownerId && !leadersById.has(ai.ownerId)) {
            throw new OnboardingApiError(404, 'LEADER_NOT_FOUND', `Action item owner (${ai.ownerId}) was not found in this church.`);
          }
        }
      }

      const nowTs = FieldValue.serverTimestamp();
      const patch: Record<string, unknown> = {
        title: input.title ?? existingMeeting.title,
        description: input.description ?? existingMeeting.description,
        date: input.date ?? existingMeeting.date,
        startTime: nextStartTime,
        endTime: nextEndTime,
        venue: input.venue ?? existingMeeting.venue,
        organizerId: input.organizerId ?? existingMeeting.organizerId,
        participantIds: input.participantIds ? Array.from(new Set(input.participantIds)) : existingMeeting.participantIds,
        agenda: input.agenda ?? existingMeeting.agenda,
        minutes: input.minutes ?? existingMeeting.minutes,
        actionItems: input.actionItems ?? existingMeeting.actionItems,
        status: input.status ?? existingMeeting.status,
        updatedAt: nowTs,
        updatedByUid: caller.uid,
      };

      tx.update(mtgRef, patch);

      for (const calDoc of linkedCalSnap.docs) {
        tx.update(calDoc.ref, {
          title: patch.title,
          date: patch.date,
          startTime: patch.startTime,
          endTime: patch.endTime,
          venue: patch.venue,
          description: patch.description,
          attendeeCount: (patch.participantIds as string[]).length,
          status:
            patch.status === 'Cancelled'
              ? 'Cancelled'
              : patch.status === 'Completed'
                ? 'Completed'
                : 'Scheduled',
          updatedAt: nowTs,
          updatedByUid: caller.uid,
        });
      }

      updatedMeeting = {
        ...existingMeeting,
        ...(patch as Partial<Meeting>),
        updatedAt: nowIsoFull,
      };

      const auditId = `audit-${crypto.randomUUID().slice(0, 12)}`;
      tx.set(adminDb.doc(`churches/${input.churchId}/auditLogs/${auditId}`), {
        id: auditId,
        churchId: input.churchId,
        action: 'MEETING_UPDATED',
        actorUid: caller.uid,
        targetCollection: 'meetings',
        targetRecordId: input.meetingId,
        targetUid: '',
        summary: `Updated meeting "${patch.title}".`.slice(0, 280),
        createdAt: nowTs,
      });
    });
  } catch (err) {
    handleOperationsBackendFailure(err);
  }

  if (denialReason) {
    await writeDenialLogSafely({
      churchId: input.churchId,
      actorUid: caller.uid,
      targetCollection: 'meetings',
      targetRecordId: input.meetingId,
      summary: `Denied meeting update on ${input.meetingId}: ${denialReason}`,
    });
    throw new OnboardingApiError(403, 'MEETING_UPDATE_DENIED', denialReason);
  }

  if (!updatedMeeting) {
    throw new OnboardingApiError(500, 'INTERNAL_ERROR', 'Failed to update meeting.');
  }

  return updatedMeeting;
}

// ── Groups & Group Memberships ──────────────────────────────────────────────

export async function createGroupOnServer(
  caller: VerifiedCaller,
  rawBody: unknown
): Promise<ChurchGroup> {
  assertExpectedServerProject();
  if (!caller.emailVerified) {
    throw new OnboardingApiError(403, 'EMAIL_NOT_VERIFIED', 'Verified email is required.');
  }
  const parsed = groupCreateSchema.safeParse(rawBody);
  if (!parsed.success) {
    throw new OnboardingApiError(
      400,
      'VALIDATION_ERROR',
      parsed.error.issues[0]?.message || 'Invalid group creation payload.'
    );
  }

  const input = parsed.data;
  const groupId = input.id || `grp-${crypto.randomUUID().slice(0, 10)}`;
  const nowIsoFull = new Date().toISOString();
  const todayIso = nowIsoFull.slice(0, 10);
  let denialReason: string | null = null;
  let createdGroup: ChurchGroup | null = null;

  try {
    const adminDb = getAdminFirestore();
    await adminDb.runTransaction(async (tx) => {
      const memberRef = adminDb.doc(`churches/${input.churchId}/members/${caller.uid}`);
      const grpRef = adminDb.doc(`churches/${input.churchId}/groups/${groupId}`);
      const leadersCol = adminDb.collection(`churches/${input.churchId}/leaders`);

      const [memberSnap, existingGrpSnap, leadersSnap] = await Promise.all([
        tx.get(memberRef),
        tx.get(grpRef),
        tx.get(leadersCol),
      ]);

      if (!memberSnap.exists || memberSnap.data()?.status !== 'Active') {
        throw new OnboardingApiError(403, 'NOT_CHURCH_MEMBER', 'Active church membership is required.');
      }
      if (existingGrpSnap.exists) {
        throw new OnboardingApiError(409, 'CONCURRENT_CONFLICT', 'A ministry group with this ID already exists.');
      }

      const leaders = leadersSnap.docs.map((d) => ({ id: d.id, ...d.data() } as LeaderProfile));
      const actor = buildActorContext(caller, input.churchId, memberSnap.data() || {}, leaders);

      if (
        actor.permanentPosition !== PermanentPosition.ChurchOverseer &&
        actor.permanentPosition !== PermanentPosition.AssistantPastor
      ) {
        denialReason = 'Creating ministry groups requires Church Overseer or Assistant Pastor authority.';
        return;
      }

      const leadersById = new Map(leaders.map((l) => [l.id, l]));
      const groupLead = leadersById.get(input.leaderId);
      if (!groupLead) {
        throw new OnboardingApiError(404, 'LEADER_NOT_FOUND', 'Selected group leader was not found in this church.');
      }
      if (groupLead.permanentPosition === PermanentPosition.Guest || groupLead.isGuest) {
        throw new OnboardingApiError(400, 'GUEST_INELIGIBLE', 'Visiting Guest Leaders cannot lead a church ministry group.');
      }

      if (input.assistantLeaderId) {
        const asstLead = leadersById.get(input.assistantLeaderId);
        if (!asstLead) {
          throw new OnboardingApiError(404, 'LEADER_NOT_FOUND', 'Selected assistant group leader was not found in this church.');
        }
        if (asstLead.permanentPosition === PermanentPosition.Guest || asstLead.isGuest) {
          throw new OnboardingApiError(400, 'GUEST_INELIGIBLE', 'Visiting Guest Leaders cannot serve as assistant group leaders.');
        }
      }

      const uniqueMemberIds = Array.from(new Set(input.memberIds));
      for (const mid of uniqueMemberIds) {
        const memberLeader = leadersById.get(mid);
        if (!memberLeader) {
          throw new OnboardingApiError(404, 'LEADER_NOT_FOUND', `Group member (${mid}) was not found in this church.`);
        }
        if (memberLeader.permanentPosition === PermanentPosition.Guest || memberLeader.isGuest) {
          throw new OnboardingApiError(400, 'GUEST_INELIGIBLE', 'Visiting Guest Leaders cannot join permanent ministry group rosters.');
        }
      }

      const nowTs = FieldValue.serverTimestamp();
      const groupRecord: ChurchGroup = {
        id: groupId,
        churchId: input.churchId,
        name: input.name,
        category: input.category,
        description: input.description,
        leaderId: input.leaderId,
        leaderUid: groupLead.linkedUid || '',
        ...(input.assistantLeaderId ? { assistantLeaderId: input.assistantLeaderId } : {}),
        memberIds: uniqueMemberIds,
        meetingSchedule: input.meetingSchedule,
        activities: [],
        status: 'Active',
        createdAt: todayIso,
        createdByUid: caller.uid,
        updatedAt: nowIsoFull,
      };
      createdGroup = groupRecord;

      tx.set(grpRef, {
        ...groupRecord,
        createdAt: nowTs,
        updatedAt: nowTs,
        updatedByUid: caller.uid,
      });

      const rosterSet = new Set<string>([
        input.leaderId,
        ...(input.assistantLeaderId ? [input.assistantLeaderId] : []),
        ...uniqueMemberIds,
      ]);

      for (const lid of rosterSet) {
        const ldr = leadersById.get(lid)!;
        const role =
          lid === input.leaderId
            ? 'Group Leader'
            : lid === input.assistantLeaderId
              ? 'Assistant Leader'
              : 'Member';
        const membershipId = `${groupId}-${lid}`;
        tx.set(adminDb.doc(`churches/${input.churchId}/groups/${groupId}/members/${membershipId}`), {
          id: membershipId,
          churchId: input.churchId,
          groupId,
          leaderId: lid,
          memberUid: ldr.linkedUid || '',
          role,
          status: 'Active',
          joinedAt: todayIso,
          createdAt: nowTs,
          updatedAt: nowTs,
          createdByUid: caller.uid,
        });

        if (!ldr.groupIds.includes(groupId)) {
          tx.update(adminDb.doc(`churches/${input.churchId}/leaders/${lid}`), {
            groupIds: [...ldr.groupIds, groupId],
            updatedAt: nowTs,
            updatedByUid: caller.uid,
          });
        }
      }

      const afId = `af-${crypto.randomUUID().slice(0, 10)}`;
      tx.set(adminDb.doc(`churches/${input.churchId}/activityFeed/${afId}`), {
        id: afId,
        churchId: input.churchId,
        type: 'schedule',
        title: `Ministry Group Created: ${input.name}`.slice(0, 140),
        detail: `${input.category} group established under ${groupLead.fullName}.`.slice(0, 400),
        actorName: actor.displayName.slice(0, 120),
        timestamp: 'Just now',
        route: 'groups',
        createdByUid: caller.uid,
        createdAt: nowTs,
      });

      const auditId = `audit-${crypto.randomUUID().slice(0, 12)}`;
      tx.set(adminDb.doc(`churches/${input.churchId}/auditLogs/${auditId}`), {
        id: auditId,
        churchId: input.churchId,
        action: 'GROUP_CREATED',
        actorUid: caller.uid,
        targetCollection: 'groups',
        targetRecordId: groupId,
        targetUid: groupLead.linkedUid || '',
        summary: `Created ministry group "${input.name}" led by ${groupLead.fullName}.`.slice(0, 280),
        createdAt: nowTs,
      });
    });
  } catch (err) {
    handleOperationsBackendFailure(err);
  }

  if (denialReason) {
    await writeDenialLogSafely({
      churchId: input.churchId,
      actorUid: caller.uid,
      targetCollection: 'groups',
      targetRecordId: input.churchId,
      summary: `Denied creating group "${input.name}": ${denialReason}`,
    });
    throw new OnboardingApiError(403, 'GROUP_CREATE_DENIED', denialReason);
  }

  if (!createdGroup) {
    throw new OnboardingApiError(500, 'INTERNAL_ERROR', 'Failed to create ministry group.');
  }

  return createdGroup;
}

export async function updateGroupOnServer(
  caller: VerifiedCaller,
  rawBody: unknown
): Promise<ChurchGroup> {
  assertExpectedServerProject();
  if (!caller.emailVerified) {
    throw new OnboardingApiError(403, 'EMAIL_NOT_VERIFIED', 'Verified email is required.');
  }
  const parsed = groupUpdateSchema.safeParse(rawBody);
  if (!parsed.success) {
    throw new OnboardingApiError(
      400,
      'VALIDATION_ERROR',
      parsed.error.issues[0]?.message || 'Invalid group update payload.'
    );
  }

  const input = parsed.data;
  const nowIsoFull = new Date().toISOString();
  const todayIso = nowIsoFull.slice(0, 10);
  let denialReason: string | null = null;
  let updatedGroup: ChurchGroup | null = null;

  try {
    const adminDb = getAdminFirestore();
    await adminDb.runTransaction(async (tx) => {
      const memberRef = adminDb.doc(`churches/${input.churchId}/members/${caller.uid}`);
      const grpRef = adminDb.doc(`churches/${input.churchId}/groups/${input.groupId}`);
      const leadersCol = adminDb.collection(`churches/${input.churchId}/leaders`);
      const delegationsCol = adminDb.collection(`churches/${input.churchId}/delegations`);
      const grpMembersCol = adminDb.collection(`churches/${input.churchId}/groups/${input.groupId}/members`);

      const [memberSnap, grpSnap, leadersSnap, delegationsSnap, grpMembersSnap] = await Promise.all([
        tx.get(memberRef),
        tx.get(grpRef),
        tx.get(leadersCol),
        tx.get(delegationsCol),
        tx.get(grpMembersCol),
      ]);

      if (!memberSnap.exists || memberSnap.data()?.status !== 'Active') {
        throw new OnboardingApiError(403, 'NOT_CHURCH_MEMBER', 'Active church membership is required.');
      }
      if (!grpSnap.exists) {
        throw new OnboardingApiError(404, 'GROUP_NOT_FOUND', 'Ministry group was not found.');
      }

      const rawGrpData = grpSnap.data() || {};
      assertNotStale(rawGrpData, input.expectedUpdatedAt);

      const existingGroup = stripServerDates({ id: grpSnap.id, ...rawGrpData } as ChurchGroup);
      const leaders = leadersSnap.docs.map((d) => ({ id: d.id, ...d.data() } as LeaderProfile));
      const actor = buildActorContext(caller, input.churchId, memberSnap.data() || {}, leaders);
      const delegations = delegationsSnap.docs.map((d) => ({ id: d.id, ...d.data() } as DelegationRecord));

      if (
        !canManageGroupInScope({
          permanentPosition: actor.permanentPosition,
          uid: actor.uid,
          leaderId: actor.leaderId,
          group: existingGroup,
          delegations,
        })
      ) {
        denialReason = 'You are not authorized to modify this ministry group.';
        return;
      }

      const isExecutiveAdmin =
        actor.permanentPosition === PermanentPosition.ChurchOverseer ||
        actor.permanentPosition === PermanentPosition.AssistantPastor;

      const isChangingGroupLeadership =
        (input.leaderId !== undefined && input.leaderId !== existingGroup.leaderId) ||
        (input.assistantLeaderId !== undefined &&
          input.assistantLeaderId !== (existingGroup.assistantLeaderId || '')) ||
        (input.status !== undefined && input.status !== existingGroup.status);

      if (isChangingGroupLeadership && !isExecutiveAdmin) {
        denialReason =
          'Only the Church Overseer or Assistant Pastor can change group leaders or archive a group.';
        return;
      }

      const leadersById = new Map(leaders.map((l) => [l.id, l]));
      const nextLeaderId = input.leaderId ?? existingGroup.leaderId;
      const nextAssistantId =
        input.assistantLeaderId !== undefined
          ? input.assistantLeaderId
          : existingGroup.assistantLeaderId || '';
      const nextMemberIds =
        input.memberIds !== undefined ? Array.from(new Set(input.memberIds)) : existingGroup.memberIds;

      const nextLead = leadersById.get(nextLeaderId);
      if (!nextLead) {
        throw new OnboardingApiError(404, 'LEADER_NOT_FOUND', 'Selected group leader was not found in this church.');
      }
      if (nextLead.permanentPosition === PermanentPosition.Guest || nextLead.isGuest) {
        throw new OnboardingApiError(400, 'GUEST_INELIGIBLE', 'Visiting Guest Leaders cannot lead a ministry group.');
      }

      if (nextAssistantId) {
        const asstLead = leadersById.get(nextAssistantId);
        if (!asstLead) {
          throw new OnboardingApiError(404, 'LEADER_NOT_FOUND', 'Selected assistant group leader was not found in this church.');
        }
        if (asstLead.permanentPosition === PermanentPosition.Guest || asstLead.isGuest) {
          throw new OnboardingApiError(400, 'GUEST_INELIGIBLE', 'Visiting Guest Leaders cannot serve as assistant group leaders.');
        }
      }

      for (const mid of nextMemberIds) {
        const mbr = leadersById.get(mid);
        if (!mbr) {
          throw new OnboardingApiError(404, 'LEADER_NOT_FOUND', `Group member (${mid}) was not found in this church.`);
        }
        if (mbr.permanentPosition === PermanentPosition.Guest || mbr.isGuest) {
          throw new OnboardingApiError(400, 'GUEST_INELIGIBLE', 'Visiting Guest Leaders cannot join permanent group rosters.');
        }
      }

      const nowTs = FieldValue.serverTimestamp();
      const patch: Record<string, unknown> = {
        name: input.name ?? existingGroup.name,
        category: input.category ?? existingGroup.category,
        description: input.description ?? existingGroup.description,
        leaderId: nextLeaderId,
        leaderUid: nextLead.linkedUid || '',
        assistantLeaderId: nextAssistantId,
        memberIds: nextMemberIds,
        meetingSchedule: input.meetingSchedule ?? existingGroup.meetingSchedule,
        status: input.status ?? existingGroup.status,
        updatedAt: nowTs,
        updatedByUid: caller.uid,
      };

      tx.update(grpRef, patch);

      // Sync groups/{groupId}/members and leaders.groupIds atomically
      const nextRosterSet = new Set<string>([
        nextLeaderId,
        ...(nextAssistantId ? [nextAssistantId] : []),
        ...nextMemberIds,
      ]);

      const existingMembershipDocs = new Map(
        grpMembersSnap.docs.map((d) => [String(d.data().leaderId || d.id), d])
      );

      for (const lid of nextRosterSet) {
        const ldr = leadersById.get(lid)!;
        const role =
          lid === nextLeaderId
            ? 'Group Leader'
            : lid === nextAssistantId
              ? 'Assistant Leader'
              : 'Member';
        const membershipId = `${input.groupId}-${lid}`;
        const existingDoc = existingMembershipDocs.get(lid);
        if (existingDoc) {
          tx.update(existingDoc.ref, {
            role,
            memberUid: ldr.linkedUid || '',
            status: 'Active',
            updatedAt: nowTs,
          });
        } else {
          tx.set(adminDb.doc(`churches/${input.churchId}/groups/${input.groupId}/members/${membershipId}`), {
            id: membershipId,
            churchId: input.churchId,
            groupId: input.groupId,
            leaderId: lid,
            memberUid: ldr.linkedUid || '',
            role,
            status: 'Active',
            joinedAt: todayIso,
            createdAt: nowTs,
            updatedAt: nowTs,
            createdByUid: caller.uid,
          });
        }

        if (!ldr.groupIds.includes(input.groupId)) {
          tx.update(adminDb.doc(`churches/${input.churchId}/leaders/${lid}`), {
            groupIds: [...ldr.groupIds, input.groupId],
            updatedAt: nowTs,
            updatedByUid: caller.uid,
          });
        }
      }

      for (const [lid, docSnap] of existingMembershipDocs.entries()) {
        if (!nextRosterSet.has(lid)) {
          tx.delete(docSnap.ref);
        }
      }

      for (const ldr of leaders) {
        if (ldr.groupIds.includes(input.groupId) && !nextRosterSet.has(ldr.id)) {
          tx.update(adminDb.doc(`churches/${input.churchId}/leaders/${ldr.id}`), {
            groupIds: ldr.groupIds.filter((id) => id !== input.groupId),
            updatedAt: nowTs,
            updatedByUid: caller.uid,
          });
        }
      }

      updatedGroup = {
        ...existingGroup,
        ...(patch as Partial<ChurchGroup>),
        updatedAt: nowIsoFull,
      };

      const auditId = `audit-${crypto.randomUUID().slice(0, 12)}`;
      tx.set(adminDb.doc(`churches/${input.churchId}/auditLogs/${auditId}`), {
        id: auditId,
        churchId: input.churchId,
        action: 'GROUP_UPDATED',
        actorUid: caller.uid,
        targetCollection: 'groups',
        targetRecordId: input.groupId,
        targetUid: nextLead.linkedUid || '',
        summary: `Updated ministry group "${patch.name}".`.slice(0, 280),
        createdAt: nowTs,
      });
    });
  } catch (err) {
    handleOperationsBackendFailure(err);
  }

  if (denialReason) {
    await writeDenialLogSafely({
      churchId: input.churchId,
      actorUid: caller.uid,
      targetCollection: 'groups',
      targetRecordId: input.groupId,
      summary: `Denied group update on ${input.groupId}: ${denialReason}`,
    });
    throw new OnboardingApiError(403, 'GROUP_UPDATE_DENIED', denialReason);
  }

  if (!updatedGroup) {
    throw new OnboardingApiError(500, 'INTERNAL_ERROR', 'Failed to update ministry group.');
  }

  return updatedGroup;
}

export async function addGroupActivityOnServer(
  caller: VerifiedCaller,
  rawBody: unknown
): Promise<{ group: ChurchGroup; activity: GroupActivity; calendarEvent: CalendarEvent }> {
  assertExpectedServerProject();
  if (!caller.emailVerified) {
    throw new OnboardingApiError(403, 'EMAIL_NOT_VERIFIED', 'Verified email is required.');
  }
  const parsed = groupActivityCreateSchema.safeParse(rawBody);
  if (!parsed.success) {
    throw new OnboardingApiError(
      400,
      'VALIDATION_ERROR',
      parsed.error.issues[0]?.message || 'Invalid group activity payload.'
    );
  }

  const input = parsed.data;
  const activityId = `act-${crypto.randomUUID().slice(0, 10)}`;
  const evtId = `evt-${crypto.randomUUID().slice(0, 10)}`;
  const nowIsoFull = new Date().toISOString();
  let denialReason: string | null = null;
  let result: { group: ChurchGroup; activity: GroupActivity; calendarEvent: CalendarEvent } | null = null;

  try {
    const adminDb = getAdminFirestore();
    await adminDb.runTransaction(async (tx) => {
      const memberRef = adminDb.doc(`churches/${input.churchId}/members/${caller.uid}`);
      const grpRef = adminDb.doc(`churches/${input.churchId}/groups/${input.groupId}`);
      const leadersCol = adminDb.collection(`churches/${input.churchId}/leaders`);
      const delegationsCol = adminDb.collection(`churches/${input.churchId}/delegations`);

      const [memberSnap, grpSnap, leadersSnap, delegationsSnap] = await Promise.all([
        tx.get(memberRef),
        tx.get(grpRef),
        tx.get(leadersCol),
        tx.get(delegationsCol),
      ]);

      if (!memberSnap.exists || memberSnap.data()?.status !== 'Active') {
        throw new OnboardingApiError(403, 'NOT_CHURCH_MEMBER', 'Active church membership is required.');
      }
      if (!grpSnap.exists) {
        throw new OnboardingApiError(404, 'GROUP_NOT_FOUND', 'Ministry group was not found.');
      }

      const rawGrpData = grpSnap.data() || {};
      assertNotStale(rawGrpData, input.expectedUpdatedAt);

      const existingGroup = stripServerDates({ id: grpSnap.id, ...rawGrpData } as ChurchGroup);
      const leaders = leadersSnap.docs.map((d) => ({ id: d.id, ...d.data() } as LeaderProfile));
      const actor = buildActorContext(caller, input.churchId, memberSnap.data() || {}, leaders);
      const delegations = delegationsSnap.docs.map((d) => ({ id: d.id, ...d.data() } as DelegationRecord));

      if (
        !canManageGroupInScope({
          permanentPosition: actor.permanentPosition,
          uid: actor.uid,
          leaderId: actor.leaderId,
          group: existingGroup,
          delegations,
        })
      ) {
        denialReason = 'You are not authorized to schedule activities for this ministry group.';
        return;
      }

      let coordinatorUid = '';
      if (input.coordinatorId) {
        const coordinator = leaders.find((l) => l.id === input.coordinatorId);
        if (!coordinator) {
          throw new OnboardingApiError(404, 'LEADER_NOT_FOUND', 'Selected activity coordinator was not found in this church.');
        }
        if (coordinator.permanentPosition === PermanentPosition.Guest || coordinator.isGuest) {
          throw new OnboardingApiError(400, 'GUEST_INELIGIBLE', 'Visiting Guest Leaders cannot coordinate internal group activities.');
        }
        coordinatorUid = coordinator.linkedUid || '';
      }

      const activity: GroupActivity = {
        id: activityId,
        churchId: input.churchId,
        groupId: input.groupId,
        title: input.title,
        date: input.date,
        time: input.time,
        venue: input.venue,
        coordinatorId: input.coordinatorId || actor.leaderId || existingGroup.leaderId,
        notes: input.notes,
        status: input.status,
      };

      const resolvedEndTime = input.endTime || computeDefaultEndTime(input.time);
      if (!isTimeRangeOrdered(input.time, resolvedEndTime)) {
        throw new OnboardingApiError(400, 'VALIDATION_ERROR', 'Activity end time must be later than start time.');
      }

      const calEvt: CalendarEvent = {
        id: evtId,
        churchId: input.churchId,
        title: input.title,
        type: 'Group Activity',
        date: input.date,
        startTime: input.time,
        endTime: resolvedEndTime,
        venue: input.venue,
        organizerId: activity.coordinatorId,
        organizerUid: coordinatorUid || caller.uid,
        relatedGroupId: input.groupId,
        description: input.notes,
        status: input.status === 'Completed' ? 'Completed' : 'Scheduled',
        createdByUid: caller.uid,
        updatedAt: nowIsoFull,
      };

      const nextActivities = [activity, ...(existingGroup.activities || [])];
      const nowTs = FieldValue.serverTimestamp();
      tx.update(grpRef, {
        activities: nextActivities,
        updatedAt: nowTs,
        updatedByUid: caller.uid,
      });

      tx.set(adminDb.doc(`churches/${input.churchId}/calendarEvents/${evtId}`), {
        ...calEvt,
        createdAt: nowTs,
        updatedAt: nowTs,
        updatedByUid: caller.uid,
      });

      const auditId = `audit-${crypto.randomUUID().slice(0, 12)}`;
      tx.set(adminDb.doc(`churches/${input.churchId}/auditLogs/${auditId}`), {
        id: auditId,
        churchId: input.churchId,
        action: 'GROUP_ACTIVITY_ADDED',
        actorUid: caller.uid,
        targetCollection: 'groups',
        targetRecordId: input.groupId,
        targetUid: coordinatorUid,
        summary: `Scheduled group activity "${input.title}" for "${existingGroup.name}".`.slice(0, 280),
        createdAt: nowTs,
      });

      result = {
        group: {
          ...existingGroup,
          activities: nextActivities,
          updatedAt: nowIsoFull,
        },
        activity,
        calendarEvent: calEvt,
      };
    });
  } catch (err) {
    handleOperationsBackendFailure(err);
  }

  if (denialReason) {
    await writeDenialLogSafely({
      churchId: input.churchId,
      actorUid: caller.uid,
      targetCollection: 'groups',
      targetRecordId: input.groupId,
      summary: `Denied group activity creation on ${input.groupId}: ${denialReason}`,
    });
    throw new OnboardingApiError(403, 'GROUP_ACTIVITY_DENIED', denialReason);
  }

  if (!result) {
    throw new OnboardingApiError(500, 'INTERNAL_ERROR', 'Failed to add group activity.');
  }

  return result;
}

// ── Leaders Directory ───────────────────────────────────────────────────────

export async function createLeaderOnServer(
  caller: VerifiedCaller,
  rawBody: unknown
): Promise<LeaderProfile> {
  assertExpectedServerProject();
  if (!caller.emailVerified) {
    throw new OnboardingApiError(403, 'EMAIL_NOT_VERIFIED', 'Verified email is required.');
  }
  const parsed = leaderCreateSchema.safeParse(rawBody);
  if (!parsed.success) {
    throw new OnboardingApiError(
      400,
      'VALIDATION_ERROR',
      parsed.error.issues[0]?.message || 'Invalid leader creation payload.'
    );
  }

  const input = parsed.data;
  const leaderId = input.id || `ldr-${crypto.randomUUID().slice(0, 10)}`;
  const nowIsoFull = new Date().toISOString();
  const todayIso = nowIsoFull.slice(0, 10);
  let denialReason: string | null = null;
  let createdLeader: LeaderProfile | null = null;

  try {
    const adminDb = getAdminFirestore();
    await adminDb.runTransaction(async (tx) => {
      const memberRef = adminDb.doc(`churches/${input.churchId}/members/${caller.uid}`);
      const ldrRef = adminDb.doc(`churches/${input.churchId}/leaders/${leaderId}`);
      const leadersCol = adminDb.collection(`churches/${input.churchId}/leaders`);
      const membersCol = adminDb.collection(`churches/${input.churchId}/members`);
      const groupsCol = adminDb.collection(`churches/${input.churchId}/groups`);

      const [memberSnap, existingLdrSnap, leadersSnap, membersSnap, groupsSnap] = await Promise.all([
        tx.get(memberRef),
        tx.get(ldrRef),
        tx.get(leadersCol),
        tx.get(membersCol),
        tx.get(groupsCol),
      ]);

      if (!memberSnap.exists || memberSnap.data()?.status !== 'Active') {
        throw new OnboardingApiError(403, 'NOT_CHURCH_MEMBER', 'Active church membership is required.');
      }
      if (existingLdrSnap.exists) {
        throw new OnboardingApiError(409, 'CONCURRENT_CONFLICT', 'A leader profile with this ID already exists.');
      }

      const leaders = leadersSnap.docs.map((d) => ({ id: d.id, ...d.data() } as LeaderProfile));
      const actor = buildActorContext(caller, input.churchId, memberSnap.data() || {}, leaders);

      const isExecutiveAdmin =
        actor.permanentPosition === PermanentPosition.ChurchOverseer ||
        actor.permanentPosition === PermanentPosition.AssistantPastor;

      if (!isExecutiveAdmin) {
        denialReason = 'Adding leaders requires Church Overseer or Assistant Pastor authority.';
        return;
      }

      if (
        actor.permanentPosition !== PermanentPosition.ChurchOverseer &&
        input.permanentPosition === PermanentPosition.ChurchOverseer
      ) {
        denialReason = 'Only the Church Overseer can create a Church Overseer profile.';
        return;
      }

      if (
        actor.permanentPosition !== PermanentPosition.ChurchOverseer &&
        (Boolean(input.customPositionTitle?.trim()) || Boolean(input.reportsToId?.trim()))
      ) {
        denialReason = 'Only the Church Overseer can assign custom position titles or reporting lines.';
        return;
      }

      if (input.reportsToId) {
        const reportingCheck = validateReportingLine({
          targetLeaderId: leaderId,
          candidateReportsToId: input.reportsToId,
          leaders,
        });
        if (!reportingCheck.valid) {
          throw new OnboardingApiError(
            reportingCheck.code === 'SUPERVISOR_NOT_FOUND' ? 404 : 400,
            reportingCheck.code || 'VALIDATION_ERROR',
            reportingCheck.reason || 'Invalid reporting supervisor.'
          );
        }
      }

      const activeMembersByUid = new Map(
        membersSnap.docs.map((d) => [d.id, d.data()])
      );
      if (input.linkedUid) {
        const linkedMember = activeMembersByUid.get(input.linkedUid);
        if (!linkedMember) {
          throw new OnboardingApiError(
            404,
            'MEMBER_NOT_FOUND',
            'Linked user account does not belong to this church workspace.'
          );
        }
      }

      const validGroupIds = new Set(groupsSnap.docs.map((d) => d.id));
      for (const gid of input.groupIds) {
        if (!validGroupIds.has(gid)) {
          throw new OnboardingApiError(404, 'GROUP_NOT_FOUND', `Ministry group (${gid}) was not found in this church.`);
        }
      }

      const isGuest = input.permanentPosition === PermanentPosition.Guest;
      const nowTs = FieldValue.serverTimestamp();

      const record: LeaderProfile = {
        id: leaderId,
        churchId: input.churchId,
        fullName: input.fullName,
        email: input.email,
        phone: input.phone,
        avatarUrl: input.avatarUrl,
        permanentPosition: input.permanentPosition,
        customPositionTitle: input.customPositionTitle,
        reportsToId: input.reportsToId,
        isGuest,
        guestOrganization: input.guestOrganization,
        groupIds: Array.from(new Set(input.groupIds)),
        responsibilities: input.responsibilities,
        bio: input.bio,
        joinedDate: input.joinedDate,
        activeStatus: isGuest ? 'Visiting' : input.activeStatus,
        ...(input.linkedUid ? { linkedUid: input.linkedUid } : {}),
        createdByUid: caller.uid,
        updatedAt: nowIsoFull,
        assignmentHistory: [
          {
            id: `ah-${crypto.randomUUID().slice(0, 8)}`,
            type: isGuest ? ('Guest Leader' as LeaderProfile['assignmentHistory'][number]['type']) : 'Permanent Role',
            title: input.customPositionTitle || input.permanentPosition,
            periodLabel: `${input.joinedDate} – Present`,
            appointedByName: actor.displayName,
            status: 'Active',
            date: todayIso,
          },
        ],
      };
      createdLeader = record;

      tx.set(ldrRef, {
        ...record,
        createdAt: nowTs,
        updatedAt: nowTs,
        updatedByUid: caller.uid,
      });

      const afId = `af-${crypto.randomUUID().slice(0, 10)}`;
      tx.set(adminDb.doc(`churches/${input.churchId}/activityFeed/${afId}`), {
        id: afId,
        churchId: input.churchId,
        type: 'appointment',
        title: `Leader Added: ${input.fullName}`.slice(0, 140),
        detail: `${input.permanentPosition} added to leadership directory.`.slice(0, 400),
        actorName: actor.displayName.slice(0, 120),
        timestamp: 'Just now',
        route: 'leadership',
        createdByUid: caller.uid,
        createdAt: nowTs,
      });

      const auditId = `audit-${crypto.randomUUID().slice(0, 12)}`;
      tx.set(adminDb.doc(`churches/${input.churchId}/auditLogs/${auditId}`), {
        id: auditId,
        churchId: input.churchId,
        action: 'LEADER_ADDED',
        actorUid: caller.uid,
        targetCollection: 'leaders',
        targetRecordId: leaderId,
        targetUid: input.linkedUid || '',
        summary: `Added leader profile "${input.fullName}" (${input.permanentPosition}).`.slice(0, 280),
        createdAt: nowTs,
      });
    });
  } catch (err) {
    handleOperationsBackendFailure(err);
  }

  if (denialReason) {
    await writeDenialLogSafely({
      churchId: input.churchId,
      actorUid: caller.uid,
      targetCollection: 'leaders',
      targetRecordId: input.churchId,
      summary: `Denied adding leader "${input.fullName}": ${denialReason}`,
    });
    throw new OnboardingApiError(403, 'LEADER_CREATE_DENIED', denialReason);
  }

  if (!createdLeader) {
    throw new OnboardingApiError(500, 'INTERNAL_ERROR', 'Failed to create leader profile.');
  }

  return createdLeader;
}

export async function updateLeaderOnServer(
  caller: VerifiedCaller,
  rawBody: unknown
): Promise<LeaderProfile> {
  assertExpectedServerProject();
  if (!caller.emailVerified) {
    throw new OnboardingApiError(403, 'EMAIL_NOT_VERIFIED', 'Verified email is required.');
  }
  const parsed = leaderUpdateSchema.safeParse(rawBody);
  if (!parsed.success) {
    throw new OnboardingApiError(
      400,
      'VALIDATION_ERROR',
      parsed.error.issues[0]?.message || 'Invalid leader update payload.'
    );
  }

  const input = parsed.data;
  const nowIsoFull = new Date().toISOString();
  let denialReason: string | null = null;
  let updatedLeader: LeaderProfile | null = null;

  try {
    const adminDb = getAdminFirestore();
    await adminDb.runTransaction(async (tx) => {
      const memberRef = adminDb.doc(`churches/${input.churchId}/members/${caller.uid}`);
      const ldrRef = adminDb.doc(`churches/${input.churchId}/leaders/${input.leaderId}`);
      const leadersCol = adminDb.collection(`churches/${input.churchId}/leaders`);
      const groupsCol = adminDb.collection(`churches/${input.churchId}/groups`);

      const [memberSnap, ldrSnap, leadersSnap, groupsSnap] = await Promise.all([
        tx.get(memberRef),
        tx.get(ldrRef),
        tx.get(leadersCol),
        tx.get(groupsCol),
      ]);

      if (!memberSnap.exists || memberSnap.data()?.status !== 'Active') {
        throw new OnboardingApiError(403, 'NOT_CHURCH_MEMBER', 'Active church membership is required.');
      }
      if (!ldrSnap.exists) {
        throw new OnboardingApiError(404, 'LEADER_NOT_FOUND', 'Target leader profile was not found.');
      }

      const rawLdrData = ldrSnap.data() || {};
      assertNotStale(rawLdrData, input.expectedUpdatedAt);

      const existingLeader = stripServerDates({ id: ldrSnap.id, ...rawLdrData } as LeaderProfile);
      const leaders = leadersSnap.docs.map((d) => ({ id: d.id, ...d.data() } as LeaderProfile));
      const actor = buildActorContext(caller, input.churchId, memberSnap.data() || {}, leaders);

      const isExecutiveAdmin =
        actor.permanentPosition === PermanentPosition.ChurchOverseer ||
        actor.permanentPosition === PermanentPosition.AssistantPastor;

      if (!isExecutiveAdmin) {
        denialReason = 'Updating leader profiles requires Church Overseer or Assistant Pastor authority.';
        return;
      }

      if (
        actor.permanentPosition !== PermanentPosition.ChurchOverseer &&
        existingLeader.permanentPosition === PermanentPosition.ChurchOverseer
      ) {
        denialReason = 'Only the Church Overseer can update the Church Overseer profile.';
        return;
      }

      const isChangingCustomTitle =
        input.customPositionTitle !== undefined &&
        input.customPositionTitle !== (existingLeader.customPositionTitle || '');
      const isChangingReportsTo =
        input.reportsToId !== undefined &&
        input.reportsToId !== (existingLeader.reportsToId || '');

      if (
        actor.permanentPosition !== PermanentPosition.ChurchOverseer &&
        (isChangingCustomTitle || isChangingReportsTo)
      ) {
        denialReason = 'Only the Church Overseer can assign custom position titles or reporting lines.';
        return;
      }

      if (input.reportsToId !== undefined) {
        const reportingCheck = validateReportingLine({
          targetLeaderId: input.leaderId,
          candidateReportsToId: input.reportsToId,
          leaders,
        });
        if (!reportingCheck.valid) {
          throw new OnboardingApiError(
            reportingCheck.code === 'SUPERVISOR_NOT_FOUND' ? 404 : 400,
            reportingCheck.code || 'VALIDATION_ERROR',
            reportingCheck.reason || 'Invalid reporting supervisor.'
          );
        }
      }

      if (input.groupIds) {
        const validGroupIds = new Set(groupsSnap.docs.map((d) => d.id));
        for (const gid of input.groupIds) {
          if (!validGroupIds.has(gid)) {
            throw new OnboardingApiError(404, 'GROUP_NOT_FOUND', `Ministry group (${gid}) was not found in this church.`);
          }
        }
      }

      const nowTs = FieldValue.serverTimestamp();
      const patch: Record<string, unknown> = {
        fullName: input.fullName ?? existingLeader.fullName,
        email: input.email ?? existingLeader.email,
        phone: input.phone ?? existingLeader.phone,
        avatarUrl: input.avatarUrl ?? existingLeader.avatarUrl,
        customPositionTitle: input.customPositionTitle ?? existingLeader.customPositionTitle ?? '',
        reportsToId: input.reportsToId ?? existingLeader.reportsToId ?? '',
        guestOrganization: input.guestOrganization ?? existingLeader.guestOrganization ?? '',
        groupIds: input.groupIds ? Array.from(new Set(input.groupIds)) : existingLeader.groupIds,
        responsibilities: input.responsibilities ?? existingLeader.responsibilities,
        bio: input.bio ?? existingLeader.bio,
        joinedDate: input.joinedDate ?? existingLeader.joinedDate,
        updatedAt: nowTs,
        updatedByUid: caller.uid,
      };

      tx.update(ldrRef, patch);

      updatedLeader = {
        ...existingLeader,
        ...(patch as Partial<LeaderProfile>),
        updatedAt: nowIsoFull,
      };

      const auditId = `audit-${crypto.randomUUID().slice(0, 12)}`;
      tx.set(adminDb.doc(`churches/${input.churchId}/auditLogs/${auditId}`), {
        id: auditId,
        churchId: input.churchId,
        action: 'LEADER_UPDATED',
        actorUid: caller.uid,
        targetCollection: 'leaders',
        targetRecordId: input.leaderId,
        targetUid: existingLeader.linkedUid || '',
        summary: `Updated leader directory profile "${patch.fullName}".`.slice(0, 280),
        createdAt: nowTs,
      });
    });
  } catch (err) {
    handleOperationsBackendFailure(err);
  }

  if (denialReason) {
    await writeDenialLogSafely({
      churchId: input.churchId,
      actorUid: caller.uid,
      targetCollection: 'leaders',
      targetRecordId: input.leaderId,
      summary: `Denied leader profile update on ${input.leaderId}: ${denialReason}`,
    });
    throw new OnboardingApiError(403, 'LEADER_UPDATE_DENIED', denialReason);
  }

  if (!updatedLeader) {
    throw new OnboardingApiError(500, 'INTERNAL_ERROR', 'Failed to update leader profile.');
  }

  return updatedLeader;
}

// ── Authoritative Operational Reports ───────────────────────────────────────

export async function createOperationalReportOnServer(
  caller: VerifiedCaller,
  rawBody: unknown
): Promise<OperationalReportRecord> {
  assertExpectedServerProject();
  if (!caller.emailVerified) {
    throw new OnboardingApiError(403, 'EMAIL_NOT_VERIFIED', 'Verified email is required.');
  }
  // Ignore any client-supplied summaryMetrics or status; parse only metadata inputs.
  const parsed = operationalReportCreateSchema.safeParse(rawBody);
  if (!parsed.success) {
    throw new OnboardingApiError(
      400,
      'VALIDATION_ERROR',
      parsed.error.issues[0]?.message || 'Invalid operational report payload.'
    );
  }

  const input = parsed.data;
  const reportId = `rpt-${crypto.randomUUID().slice(0, 10)}`;
  const nowIsoFull = new Date().toISOString();
  let denialReason: string | null = null;
  let createdReport: OperationalReportRecord | null = null;

  try {
    const adminDb = getAdminFirestore();
    await adminDb.runTransaction(async (tx) => {
      const memberRef = adminDb.doc(`churches/${input.churchId}/members/${caller.uid}`);
      const delegationsCol = adminDb.collection(`churches/${input.churchId}/delegations`);
      const leadersCol = adminDb.collection(`churches/${input.churchId}/leaders`);
      const groupsCol = adminDb.collection(`churches/${input.churchId}/groups`);
      const servicesCol = adminDb.collection(`churches/${input.churchId}/services`);
      const tasksCol = adminDb.collection(`churches/${input.churchId}/tasks`);
      const eventsCol = adminDb.collection(`churches/${input.churchId}/calendarEvents`);
      const meetingsCol = adminDb.collection(`churches/${input.churchId}/meetings`);

      const [
        memberSnap,
        delegationsSnap,
        leadersSnap,
        groupsSnap,
        servicesSnap,
        tasksSnap,
        eventsSnap,
        meetingsSnap,
      ] = await Promise.all([
        tx.get(memberRef),
        tx.get(delegationsCol),
        tx.get(leadersCol),
        tx.get(groupsCol),
        tx.get(servicesCol),
        tx.get(tasksCol),
        tx.get(eventsCol),
        tx.get(meetingsCol),
      ]);

      if (!memberSnap.exists || memberSnap.data()?.status !== 'Active') {
        throw new OnboardingApiError(403, 'NOT_CHURCH_MEMBER', 'Active church membership is required.');
      }

      const leaders = leadersSnap.docs.map((d) => ({ id: d.id, ...d.data() } as LeaderProfile));
      const actor = buildActorContext(caller, input.churchId, memberSnap.data() || {}, leaders);
      const delegations = delegationsSnap.docs.map((d) => ({ id: d.id, ...d.data() } as DelegationRecord));

      if (actor.permanentPosition === PermanentPosition.Guest) {
        denialReason = 'Guest Leaders cannot generate operational ministry reports.';
        return;
      }

      const canView =
        isSeniorLeadership(actor.permanentPosition) ||
        hasActiveDelegationFor({
          delegations,
          uid: actor.uid,
          leaderId: actor.leaderId,
          authority: 'VIEW_REPORTS',
        });

      if (!canView) {
        denialReason = 'Generating operational reports requires senior leadership or an active VIEW_REPORTS delegation.';
        return;
      }

      const groups = groupsSnap.docs.map((d) => ({ id: d.id, ...d.data() } as ChurchGroup));
      const services = servicesSnap.docs.map((d) => ({ id: d.id, ...d.data() } as WeeklyService));
      const tasks = tasksSnap.docs.map((d) => ({ id: d.id, ...d.data() } as MinistryTask));

      let totalChecklist = 0;
      let doneChecklist = 0;
      let servicesWithWeeklyLead = 0;
      for (const svc of services) {
        if (svc.weeklyLeaderId) servicesWithWeeklyLead += 1;
        const checklist = Array.isArray(svc.checklist) ? svc.checklist : [];
        totalChecklist += checklist.length;
        doneChecklist += checklist.filter((c) => Boolean(c.completed)).length;
      }

      const activeGroups = groups.filter((g) => g.status !== 'Archived').length;
      const completedTasks = tasks.filter((t) => t.status === TaskStatus.Completed).length;
      const overdueTasks = tasks.filter((t) => t.status === TaskStatus.Overdue).length;
      const ackPendingTasks = tasks.filter(
        (t) => t.status === TaskStatus.AcknowledgementPending
      ).length;

      const summaryMetrics = {
        totalLeaders: leaders.length,
        activeGroups,
        totalServices: services.length,
        servicesWithWeeklyLead,
        serviceReadinessPct:
          totalChecklist > 0 ? Math.round((doneChecklist / totalChecklist) * 100) : 0,
        totalTasks: tasks.length,
        completedTasks,
        overdueTasks,
        ackPendingTasks,
        upcomingEvents: eventsSnap.docs.length,
        meetingsCount: meetingsSnap.docs.length,
      };

      const nowTs = FieldValue.serverTimestamp();
      const record: OperationalReportRecord = {
        id: reportId,
        churchId: input.churchId,
        title: input.title,
        periodLabel: input.periodLabel,
        status: 'Generated',
        summaryMetrics,
        createdAt: nowIsoFull,
        updatedAt: nowIsoFull,
        createdByUid: caller.uid,
      };
      createdReport = record;

      tx.set(adminDb.doc(`churches/${input.churchId}/reports/${reportId}`), {
        ...record,
        createdAt: nowTs,
        updatedAt: nowTs,
        updatedByUid: caller.uid,
      });

      const auditId = `audit-${crypto.randomUUID().slice(0, 12)}`;
      tx.set(adminDb.doc(`churches/${input.churchId}/auditLogs/${auditId}`), {
        id: auditId,
        churchId: input.churchId,
        action: 'REPORT_GENERATED',
        actorUid: caller.uid,
        targetCollection: 'reports',
        targetRecordId: reportId,
        targetUid: '',
        summary: `Generated server-verified operational report "${input.title}" (${input.periodLabel}).`.slice(0, 280),
        createdAt: nowTs,
      });
    });
  } catch (err) {
    handleOperationsBackendFailure(err);
  }

  if (denialReason) {
    await writeDenialLogSafely({
      churchId: input.churchId,
      actorUid: caller.uid,
      targetCollection: 'reports',
      targetRecordId: input.churchId,
      summary: `Denied operational report generation: ${denialReason}`,
    });
    throw new OnboardingApiError(403, 'REPORT_GENERATE_DENIED', denialReason);
  }

  if (!createdReport) {
    throw new OnboardingApiError(500, 'INTERNAL_ERROR', 'Failed to generate operational report.');
  }

  return createdReport;
}
