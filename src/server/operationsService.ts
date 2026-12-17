import crypto from 'crypto';
import { FieldValue } from 'firebase-admin/firestore';
import {
  Announcement,
  AnnouncementAudience,
  ChurchGroup,
  DelegationRecord,
  LeaderProfile,
  MinistryTask,
  PermanentPosition,
  TaskPriority,
  TaskStatus,
} from '../types/domain';
import {
  canEditAnnouncementInScope,
  canManageGroupInScope,
  canPublishAnnouncementAudience,
  canUpdateTaskInScope,
  hasActiveDelegationFor,
} from '../utils/permissions';
import {
  announcementCreateSchema,
  announcementPinSchema,
  deniedAuditSchema,
  notificationMarkReadSchema,
  taskCreateSchema,
  taskProgressSchema,
  workflowEventSchema,
} from '../utils/validation';
import { AuthoritativeMemberContext } from './authorityService';
import { getAdminFirestore } from './firebaseAdmin';
import {
  assertExpectedServerProject,
  isAdminIamUnavailable,
  OnboardingApiError,
  VerifiedCaller,
} from './onboardingService';
import { assertNotStale, normalizeTimestampToIso } from './workspaceOperationsService';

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
    console.warn('[operationsService] Admin Firestore unavailable or transient failure');
    throw new OnboardingApiError(
      503,
      'SERVICE_UNAVAILABLE',
      'Workspace operations service is temporarily unavailable. Please try again shortly.'
    );
  }
  throw err;
}

// ── Pure Policy Evaluators (Exported for Deterministic Unit Tests) ──────────

export function evaluateAnnouncementPolicy(params: {
  actor: AuthoritativeMemberContext;
  audience: AnnouncementAudience;
  targetGroupIds: string[];
  targetLeaderIds: string[];
  groups: ChurchGroup[];
  leaders: LeaderProfile[];
  delegations: DelegationRecord[];
  activeMemberUids: Set<string>;
  todayIso?: string;
}): {
  allowed: boolean;
  code?: string;
  reason?: string;
  resolvedTargetLeaderUids: string[];
} {
  const {
    actor,
    audience,
    targetGroupIds,
    targetLeaderIds,
    groups,
    leaders,
    delegations,
    activeMemberUids,
    todayIso = new Date().toISOString().slice(0, 10),
  } = params;

  const audienceCheck = canPublishAnnouncementAudience({
    permanentPosition: actor.permanentPosition,
    uid: actor.uid,
    leaderId: actor.leaderId,
    audience,
    targetGroupIds,
    groups,
    delegations,
    todayIso,
  });

  if (!audienceCheck.allowed) {
    return {
      allowed: false,
      code:
        actor.permanentPosition === PermanentPosition.Guest
          ? 'GUEST_FORBIDDEN'
          : 'ANNOUNCEMENT_AUDIENCE_DENIED',
      reason: audienceCheck.reason || 'You are not authorized to publish to this audience.',
      resolvedTargetLeaderUids: [],
    };
  }

  for (const gid of targetGroupIds) {
    if (!groups.some((g) => g.id === gid)) {
      return {
        allowed: false,
        code: 'GROUP_NOT_FOUND',
        reason: `Target ministry group (${gid}) does not exist in this church workspace.`,
        resolvedTargetLeaderUids: [],
      };
    }
  }

  const resolvedUids = new Set<string>();
  for (const lid of targetLeaderIds) {
    const leader = leaders.find((l) => l.id === lid);
    if (!leader) {
      return {
        allowed: false,
        code: 'LEADER_NOT_FOUND',
        reason: `Target leader (${lid}) does not exist in this church workspace.`,
        resolvedTargetLeaderUids: [],
      };
    }
    if (leader.linkedUid && activeMemberUids.has(leader.linkedUid)) {
      resolvedUids.add(leader.linkedUid);
    }
  }

  return {
    allowed: true,
    resolvedTargetLeaderUids: Array.from(resolvedUids),
  };
}

export function evaluateTaskProgressPolicy(params: {
  actor: AuthoritativeMemberContext;
  task: MinistryTask;
  action: 'acknowledge' | 'status' | 'note';
  nextStatus?: TaskStatus;
}): { allowed: boolean; code?: string; reason?: string } {
  const { actor, task, action, nextStatus } = params;

  const isGuest = actor.permanentPosition === PermanentPosition.Guest;
  const isAssignee =
    Boolean(task.assigneeUid && task.assigneeUid === actor.uid) ||
    Boolean(actor.leaderId && task.assigneeId === actor.leaderId);

  if (isGuest) {
    if (!task.assigneeUid || task.assigneeUid !== actor.uid) {
      return {
        allowed: false,
        code: 'GUEST_TASK_FORBIDDEN',
        reason: 'Guest Leaders may only update tasks directly assigned to their verified account.',
      };
    }
    if (
      action === 'status' &&
      nextStatus &&
      !['Acknowledgement Pending', 'In Progress', 'Completed'].includes(nextStatus)
    ) {
      return {
        allowed: false,
        code: 'GUEST_STATUS_FORBIDDEN',
        reason: 'Guest Leaders may only update assigned task progress between Acknowledgement Pending, In Progress, and Completed.',
      };
    }
    return { allowed: true };
  }

  const inScope = canUpdateTaskInScope({
    permanentPosition: actor.permanentPosition,
    uid: actor.uid,
    leaderId: actor.leaderId,
    task,
  });

  if (!inScope) {
    return {
      allowed: false,
      code: 'TASK_UPDATE_DENIED',
      reason: 'You are not authorized to update this task.',
    };
  }

  const isTaskOwnerOrSenior =
    actor.permanentPosition === PermanentPosition.ChurchOverseer ||
    actor.permanentPosition === PermanentPosition.AssistantPastor ||
    actor.permanentPosition === PermanentPosition.Minister ||
    task.createdByUid === actor.uid ||
    task.assigningLeaderUid === actor.uid ||
    Boolean(actor.leaderId && task.assigningLeaderId === actor.leaderId);

  if (!isTaskOwnerOrSenior && !isAssignee) {
    return {
      allowed: false,
      code: 'TASK_UPDATE_DENIED',
      reason: 'Only task leadership or the assigned member may update this task.',
    };
  }

  return { allowed: true };
}

// ── Recipient Resolution Helpers (Validated Against Active Church Members) ──

interface ActiveMemberRecord {
  uid: string;
  permanentPosition: PermanentPosition;
  displayName: string;
  status: string;
}

function resolveAnnouncementRecipientUids(params: {
  audience: AnnouncementAudience;
  actorUid: string;
  targetGroupIds: string[];
  targetLeaderUids: string[];
  groups: ChurchGroup[];
  leaders: LeaderProfile[];
  activeMembers: ActiveMemberRecord[];
}): string[] {
  const {
    audience,
    actorUid,
    targetGroupIds,
    targetLeaderUids,
    groups,
    leaders,
    activeMembers,
  } = params;

  const activeUidSet = new Set(activeMembers.map((m) => m.uid));
  const nonGuestMembers = activeMembers.filter(
    (m) => m.permanentPosition !== PermanentPosition.Guest
  );

  let candidates: string[] = [];
  if (audience === 'Selected Leaders') {
    candidates = targetLeaderUids.filter((uid) => activeUidSet.has(uid));
  } else if (audience === 'Assistant Pastors') {
    candidates = nonGuestMembers
      .filter(
        (m) =>
          m.permanentPosition === PermanentPosition.AssistantPastor ||
          m.permanentPosition === PermanentPosition.ChurchOverseer
      )
      .map((m) => m.uid);
  } else if (audience === 'Ministers') {
    candidates = nonGuestMembers
      .filter(
        (m) =>
          m.permanentPosition === PermanentPosition.Minister ||
          m.permanentPosition === PermanentPosition.AssistantPastor ||
          m.permanentPosition === PermanentPosition.ChurchOverseer
      )
      .map((m) => m.uid);
  } else if (audience === 'Selected Groups' && targetGroupIds.length > 0) {
    const groupMemberLeaderIds = new Set<string>();
    const groupLeaderUids = new Set<string>();
    for (const grp of groups) {
      if (!targetGroupIds.includes(grp.id)) continue;
      if (grp.leaderId) groupMemberLeaderIds.add(grp.leaderId);
      if (grp.assistantLeaderId) groupMemberLeaderIds.add(grp.assistantLeaderId);
      if (grp.leaderUid) groupLeaderUids.add(grp.leaderUid);
      for (const mid of grp.memberIds || []) {
        groupMemberLeaderIds.add(mid);
      }
    }
    const leaderUidsFromGroups = leaders
      .filter((l) => groupMemberLeaderIds.has(l.id) && l.linkedUid)
      .map((l) => l.linkedUid as string);
    candidates = Array.from(new Set([...groupLeaderUids, ...leaderUidsFromGroups])).filter((uid) =>
      activeUidSet.has(uid)
    );
  } else {
    candidates = nonGuestMembers.map((m) => m.uid);
  }

  const unique = Array.from(new Set(candidates)).filter((uid) => activeUidSet.has(uid));
  const withoutSelf = unique.filter((uid) => uid !== actorUid);
  if (withoutSelf.length > 0) {
    return withoutSelf.slice(0, 100);
  }
  return unique.includes(actorUid) ? [actorUid] : [];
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
    // Do not mask primary authorization response if secondary denial logging cannot run
  }
}

// ── Server Mutation Handlers ────────────────────────────────────────────────

export async function createAnnouncementOnServer(
  caller: VerifiedCaller,
  rawBody: unknown
): Promise<Announcement> {
  assertExpectedServerProject();
  if (!caller.emailVerified) {
    throw new OnboardingApiError(403, 'EMAIL_NOT_VERIFIED', 'Verified email is required.');
  }
  const parsed = announcementCreateSchema.safeParse(rawBody);
  if (!parsed.success) {
    throw new OnboardingApiError(
      400,
      'VALIDATION_ERROR',
      parsed.error.issues[0]?.message || 'Invalid announcement payload.'
    );
  }

  const input = parsed.data;
  const announcementId = `ann-${crypto.randomUUID().slice(0, 10)}`;
  const todayIso = new Date().toISOString().slice(0, 10);

  let denialQueue: { code: string; reason: string } | null = null;
  let createdAnnouncement: Announcement | null = null;

  try {
    const adminDb = getAdminFirestore();
    await adminDb.runTransaction(async (tx) => {
    const memberRef = adminDb.doc(`churches/${input.churchId}/members/${caller.uid}`);
    const membersCol = adminDb.collection(`churches/${input.churchId}/members`);
    const groupsCol = adminDb.collection(`churches/${input.churchId}/groups`);
    const leadersCol = adminDb.collection(`churches/${input.churchId}/leaders`);
    const delegationsCol = adminDb.collection(`churches/${input.churchId}/delegations`);

    const [memberSnap, membersSnap, groupsSnap, leadersSnap, delegationsSnap] = await Promise.all([
      tx.get(memberRef),
      tx.get(membersCol),
      tx.get(groupsCol),
      tx.get(leadersCol),
      tx.get(delegationsCol),
    ]);

    if (!memberSnap.exists || memberSnap.data()?.status !== 'Active') {
      throw new OnboardingApiError(403, 'NOT_CHURCH_MEMBER', 'Active church membership is required.');
    }

    const memberData = memberSnap.data() || {};
    const leaders = leadersSnap.docs.map((d) => ({ id: d.id, ...d.data() } as LeaderProfile));
    const selfLeader = leaders.find((l) => l.linkedUid === caller.uid);
    const actorCtx: AuthoritativeMemberContext = {
      uid: caller.uid,
      churchId: input.churchId,
      displayName: String(memberData.displayName || caller.name || 'Church Leader'),
      permanentPosition: memberData.permanentPosition as PermanentPosition,
      status: String(memberData.status),
      leaderId: selfLeader?.id,
    };

    const activeMembers: ActiveMemberRecord[] = membersSnap.docs
      .map((d) => ({
        uid: d.id,
        permanentPosition: d.data().permanentPosition as PermanentPosition,
        displayName: String(d.data().displayName || ''),
        status: String(d.data().status || ''),
      }))
      .filter((m) => m.status === 'Active');

    const activeMemberUids = new Set(activeMembers.map((m) => m.uid));
    const groups = groupsSnap.docs.map((d) => ({ id: d.id, ...d.data() } as ChurchGroup));
    const delegations = delegationsSnap.docs.map((d) => ({ id: d.id, ...d.data() } as DelegationRecord));

    const check = evaluateAnnouncementPolicy({
      actor: actorCtx,
      audience: input.audience,
      targetGroupIds: input.targetGroupIds,
      targetLeaderIds: input.targetLeaderIds,
      groups,
      leaders,
      delegations,
      activeMemberUids,
      todayIso,
    });

    if (!check.allowed) {
      denialQueue = {
        code: check.code || 'ANNOUNCEMENT_AUDIENCE_DENIED',
        reason: check.reason || 'Not authorized to publish announcement.',
      };
      return;
    }

    const nowTs = FieldValue.serverTimestamp();
    const authorId = actorCtx.leaderId || caller.uid;

    const announcementRecord: Announcement = {
      id: announcementId,
      churchId: input.churchId,
      title: input.title,
      body: input.body,
      authorId,
      authorUid: caller.uid,
      audience: input.audience,
      ...(input.targetGroupIds.length > 0 ? { targetGroupIds: input.targetGroupIds } : {}),
      ...(input.targetLeaderIds.length > 0 ? { targetLeaderIds: input.targetLeaderIds } : {}),
      ...(check.resolvedTargetLeaderUids.length > 0
        ? { targetLeaderUids: check.resolvedTargetLeaderUids }
        : {}),
      status: input.status,
      publishDate: input.publishDate,
      ...(input.expirationDate ? { expirationDate: input.expirationDate } : {}),
      isPinned: input.isPinned,
      createdAt: todayIso,
      createdByUid: caller.uid,
    };

    createdAnnouncement = announcementRecord;

    tx.set(adminDb.doc(`churches/${input.churchId}/announcements/${announcementId}`), {
      ...announcementRecord,
      createdAt: nowTs,
      updatedAt: nowTs,
      updatedByUid: caller.uid,
    });

    const afId = `af-${crypto.randomUUID().slice(0, 10)}`;
    tx.set(adminDb.doc(`churches/${input.churchId}/activityFeed/${afId}`), {
      id: afId,
      churchId: input.churchId,
      type: 'announcement',
      title: `${input.status === 'Published' ? 'Announcement Published' : 'Announcement Scheduled'}: ${input.title}`.slice(
        0,
        140
      ),
      detail: `Audience: ${input.audience}`.slice(0, 400),
      actorName: actorCtx.displayName.slice(0, 120),
      timestamp: 'Just now',
      route: 'announcements',
      createdByUid: caller.uid,
      createdAt: nowTs,
    });

    if (input.status === 'Published') {
      const recipientUids = resolveAnnouncementRecipientUids({
        audience: input.audience,
        actorUid: caller.uid,
        targetGroupIds: input.targetGroupIds,
        targetLeaderUids: check.resolvedTargetLeaderUids,
        groups,
        leaders,
        activeMembers,
      });

      for (const recipientUid of recipientUids) {
        const ntfId = `ntf-${crypto.randomUUID().slice(0, 10)}`;
        tx.set(adminDb.doc(`churches/${input.churchId}/notifications/${ntfId}`), {
          id: ntfId,
          churchId: input.churchId,
          recipientUid,
          category: 'Announcements',
          title: input.title.slice(0, 140),
          message: `Published to ${input.audience}.`.slice(0, 500),
          timestamp: 'Just now',
          isRead: false,
          status: 'Unread',
          targetRoute: 'announcements',
          targetRecordId: announcementId,
          createdByUid: caller.uid,
          createdAt: nowTs,
          updatedAt: nowTs,
        });
      }
    }

    const auditId = `audit-${crypto.randomUUID().slice(0, 12)}`;
    tx.set(adminDb.doc(`churches/${input.churchId}/auditLogs/${auditId}`), {
      id: auditId,
      churchId: input.churchId,
      action: 'ANNOUNCEMENT_CREATED',
      actorUid: caller.uid,
      targetCollection: 'announcements',
      targetRecordId: announcementId,
      targetUid: '',
      summary: `Created announcement "${input.title}" for ${input.audience} (${input.status}).`.slice(0, 280),
      createdAt: nowTs,
    });
    });
  } catch (err) {
    handleOperationsBackendFailure(err);
  }

  if (denialQueue) {
    await writeDenialLogSafely({
      churchId: input.churchId,
      actorUid: caller.uid,
      targetCollection: 'announcements',
      targetRecordId: input.churchId,
      summary: `Denied publishing "${input.title}" to ${input.audience}: ${(denialQueue as { reason: string }).reason}`,
    });
    throw new OnboardingApiError(
      403,
      (denialQueue as { code: string }).code,
      (denialQueue as { reason: string }).reason
    );
  }

  if (!createdAnnouncement) {
    throw new OnboardingApiError(500, 'INTERNAL_ERROR', 'Failed to publish announcement.');
  }

  return createdAnnouncement;
}

export async function toggleAnnouncementPinOnServer(
  caller: VerifiedCaller,
  rawBody: unknown
): Promise<{ announcementId: string; isPinned: boolean }> {
  assertExpectedServerProject();
  if (!caller.emailVerified) {
    throw new OnboardingApiError(403, 'EMAIL_NOT_VERIFIED', 'Verified email is required.');
  }
  const parsed = announcementPinSchema.safeParse(rawBody);
  if (!parsed.success) {
    throw new OnboardingApiError(
      400,
      'VALIDATION_ERROR',
      parsed.error.issues[0]?.message || 'Invalid announcement pin payload.'
    );
  }

  const input = parsed.data;
  let deniedReason: string | null = null;

  try {
    const adminDb = getAdminFirestore();
    await adminDb.runTransaction(async (tx) => {
    const memberRef = adminDb.doc(`churches/${input.churchId}/members/${caller.uid}`);
    const annRef = adminDb.doc(`churches/${input.churchId}/announcements/${input.announcementId}`);
    const leadersCol = adminDb.collection(`churches/${input.churchId}/leaders`);
    const delegationsCol = adminDb.collection(`churches/${input.churchId}/delegations`);

    const [memberSnap, annSnap, leadersSnap, delegationsSnap] = await Promise.all([
      tx.get(memberRef),
      tx.get(annRef),
      tx.get(leadersCol),
      tx.get(delegationsCol),
    ]);

    if (!memberSnap.exists || memberSnap.data()?.status !== 'Active') {
      throw new OnboardingApiError(403, 'NOT_CHURCH_MEMBER', 'Active church membership is required.');
    }
    if (!annSnap.exists) {
      throw new OnboardingApiError(404, 'ANNOUNCEMENT_NOT_FOUND', 'Announcement was not found.');
    }

    const actorPosition = memberSnap.data()?.permanentPosition as PermanentPosition;
    const ann = { id: annSnap.id, ...annSnap.data() } as Announcement;
    const leaders = leadersSnap.docs.map((d) => ({ id: d.id, ...d.data() } as LeaderProfile));
    const selfLeader = leaders.find((l) => l.linkedUid === caller.uid);
    const delegations = delegationsSnap.docs.map((d) => ({ id: d.id, ...d.data() } as DelegationRecord));

    const permitted = canEditAnnouncementInScope({
      permanentPosition: actorPosition,
      uid: caller.uid,
      leaderId: selfLeader?.id,
      announcement: ann,
      delegations,
    });

    if (!permitted) {
      deniedReason = 'You are not authorized to pin or modify this announcement.';
      return;
    }

    const nowTs = FieldValue.serverTimestamp();
    tx.update(annRef, {
      isPinned: input.isPinned,
      updatedByUid: caller.uid,
      updatedAt: nowTs,
    });

    const auditId = `audit-${crypto.randomUUID().slice(0, 12)}`;
    tx.set(adminDb.doc(`churches/${input.churchId}/auditLogs/${auditId}`), {
      id: auditId,
      churchId: input.churchId,
      action: input.isPinned ? 'ANNOUNCEMENT_PINNED' : 'ANNOUNCEMENT_UNPINNED',
      actorUid: caller.uid,
      targetCollection: 'announcements',
      targetRecordId: input.announcementId,
      targetUid: '',
      summary: `${input.isPinned ? 'Pinned' : 'Unpinned'} announcement "${ann.title}".`.slice(0, 280),
      createdAt: nowTs,
    });
    });
  } catch (err) {
    handleOperationsBackendFailure(err);
  }

  if (deniedReason) {
    await writeDenialLogSafely({
      churchId: input.churchId,
      actorUid: caller.uid,
      targetCollection: 'announcements',
      targetRecordId: input.announcementId,
      summary: `Denied pinning announcement ${input.announcementId}: ${deniedReason}`,
    });
    throw new OnboardingApiError(403, 'ANNOUNCEMENT_UPDATE_DENIED', deniedReason);
  }

  return { announcementId: input.announcementId, isPinned: input.isPinned };
}

export async function createTaskOnServer(
  caller: VerifiedCaller,
  rawBody: unknown
): Promise<MinistryTask> {
  assertExpectedServerProject();
  if (!caller.emailVerified) {
    throw new OnboardingApiError(403, 'EMAIL_NOT_VERIFIED', 'Verified email is required.');
  }
  const parsed = taskCreateSchema.safeParse(rawBody);
  if (!parsed.success) {
    throw new OnboardingApiError(
      400,
      'VALIDATION_ERROR',
      parsed.error.issues[0]?.message || 'Invalid task assignment payload.'
    );
  }

  const input = parsed.data;
  const taskId = input.id || `tsk-${crypto.randomUUID().slice(0, 10)}`;
  const nowIsoFull = new Date().toISOString();
  const todayIso = nowIsoFull.slice(0, 10);
  const nowStamp = nowIsoFull.slice(0, 16).replace('T', ' ');

  let denialReason: string | null = null;
  let createdTask: MinistryTask | null = null;

  try {
    const adminDb = getAdminFirestore();
    await adminDb.runTransaction(async (tx) => {
    const memberRef = adminDb.doc(`churches/${input.churchId}/members/${caller.uid}`);
    const taskRef = adminDb.doc(`churches/${input.churchId}/tasks/${taskId}`);
    const membersCol = adminDb.collection(`churches/${input.churchId}/members`);
    const leadersCol = adminDb.collection(`churches/${input.churchId}/leaders`);
    const delegationsCol = adminDb.collection(`churches/${input.churchId}/delegations`);
    const groupRef = input.groupId ? adminDb.doc(`churches/${input.churchId}/groups/${input.groupId}`) : null;
    const serviceRef = input.serviceId ? adminDb.doc(`churches/${input.churchId}/services/${input.serviceId}`) : null;
    const eventRef = input.eventId ? adminDb.doc(`churches/${input.churchId}/calendarEvents/${input.eventId}`) : null;

    const [
      memberSnap,
      existingTaskSnap,
      membersSnap,
      leadersSnap,
      delegationsSnap,
      groupSnap,
      serviceSnap,
      eventSnap,
    ] = await Promise.all([
      tx.get(memberRef),
      tx.get(taskRef),
      tx.get(membersCol),
      tx.get(leadersCol),
      tx.get(delegationsCol),
      groupRef ? tx.get(groupRef) : Promise.resolve(null),
      serviceRef ? tx.get(serviceRef) : Promise.resolve(null),
      eventRef ? tx.get(eventRef) : Promise.resolve(null),
    ]);

    if (!memberSnap.exists || memberSnap.data()?.status !== 'Active') {
      throw new OnboardingApiError(403, 'NOT_CHURCH_MEMBER', 'Active church membership is required.');
    }
    if (existingTaskSnap.exists) {
      throw new OnboardingApiError(409, 'CONCURRENT_CONFLICT', 'A task with this ID already exists.');
    }

    const memberData = memberSnap.data() || {};
    const actorPosition = memberData.permanentPosition as PermanentPosition;
    const actorName = String(memberData.displayName || caller.name || 'Church Leader');
    const leaders = leadersSnap.docs.map((d) => ({ id: d.id, ...d.data() } as LeaderProfile));
    const selfLeader = leaders.find((l) => l.linkedUid === caller.uid);
    const delegations = delegationsSnap.docs.map((d) => ({ id: d.id, ...d.data() } as DelegationRecord));

    if (actorPosition === PermanentPosition.Guest) {
      denialReason = 'Guest Leaders cannot assign church ministry tasks.';
      return;
    }

    const isLeadershipAssigner = [
      PermanentPosition.ChurchOverseer,
      PermanentPosition.AssistantPastor,
      PermanentPosition.Minister,
      PermanentPosition.GroupLeader,
      PermanentPosition.TeamLeader,
    ].includes(actorPosition);

    const hasDelegatedAssign = hasActiveDelegationFor({
      delegations,
      uid: caller.uid,
      leaderId: selfLeader?.id,
      authority: 'ASSIGN_TASKS',
      todayIso,
    });

    if (!isLeadershipAssigner && !hasDelegatedAssign) {
      denialReason = 'Assigning tasks requires leadership authority or an active ASSIGN_TASKS delegation.';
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

    const assignee = input.assigneeId ? leaders.find((l) => l.id === input.assigneeId) : undefined;
    if (input.assigneeId && !assignee) {
      throw new OnboardingApiError(404, 'ASSIGNEE_NOT_FOUND', 'Selected task assignee was not found.');
    }

    const activeUidSet = new Set(
      membersSnap.docs
        .filter((d) => d.data().status === 'Active')
        .map((d) => d.id)
    );
    const assigneeUid =
      assignee?.linkedUid && activeUidSet.has(assignee.linkedUid) ? assignee.linkedUid : '';
    const assigneeName = assignee?.fullName || 'Assignee';

    const taskRecord: MinistryTask = {
      id: taskId,
      churchId: input.churchId,
      title: input.title,
      description: input.description,
      assigneeId: input.assigneeId,
      assigneeUid,
      assigningLeaderId: selfLeader?.id || caller.uid,
      assigningLeaderUid: caller.uid,
      ...(input.groupId ? { groupId: input.groupId } : {}),
      ...(input.serviceId ? { serviceId: input.serviceId } : {}),
      ...(input.eventId ? { eventId: input.eventId } : {}),
      createdAt: todayIso,
      updatedAt: nowIsoFull,
      deadline: input.deadline,
      priority: input.priority as TaskPriority,
      status: input.status,
      notes: input.notes,
      history: [
        {
          id: `th-${crypto.randomUUID().slice(0, 8)}`,
          timestamp: nowStamp,
          actorName,
          action: `Assigned task to ${assigneeName}`,
        },
      ],
      createdByUid: caller.uid,
    };
    createdTask = taskRecord;

    const nowTs = FieldValue.serverTimestamp();
    tx.set(taskRef, {
      ...taskRecord,
      createdAt: nowTs,
      updatedAt: nowTs,
      updatedByUid: caller.uid,
    });

    const afId = `af-${crypto.randomUUID().slice(0, 10)}`;
    tx.set(adminDb.doc(`churches/${input.churchId}/activityFeed/${afId}`), {
      id: afId,
      churchId: input.churchId,
      type: 'task',
      title: `Duty Assigned: ${input.title}`.slice(0, 140),
      detail: `Assigned to ${assigneeName} · Due ${input.deadline}`.slice(0, 400),
      actorName: actorName.slice(0, 120),
      timestamp: 'Just now',
      route: 'tasks',
      createdByUid: caller.uid,
      createdAt: nowTs,
    });

    if (assigneeUid && activeUidSet.has(assigneeUid)) {
      const ntfId = `ntf-${crypto.randomUUID().slice(0, 10)}`;
      tx.set(adminDb.doc(`churches/${input.churchId}/notifications/${ntfId}`), {
        id: ntfId,
        churchId: input.churchId,
        recipientUid: assigneeUid,
        category: 'Task Assignments',
        title: `New Task Assigned: ${input.title}`.slice(0, 140),
        message: `Assigned to ${assigneeName} with deadline ${input.deadline}.`.slice(0, 500),
        timestamp: 'Just now',
        isRead: false,
        status: 'Unread',
        targetRoute: 'tasks',
        targetRecordId: taskId,
        createdByUid: caller.uid,
        createdAt: nowTs,
        updatedAt: nowTs,
      });
    }

    const auditId = `audit-${crypto.randomUUID().slice(0, 12)}`;
    tx.set(adminDb.doc(`churches/${input.churchId}/auditLogs/${auditId}`), {
      id: auditId,
      churchId: input.churchId,
      action: 'TASK_ASSIGNED',
      actorUid: caller.uid,
      targetCollection: 'tasks',
      targetRecordId: taskId,
      targetUid: assigneeUid,
      summary: `Assigned duty "${input.title}" to ${assigneeName}.`.slice(0, 280),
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
      targetRecordId: input.churchId,
      summary: `Denied task creation "${input.title}": ${denialReason}`,
    });
    throw new OnboardingApiError(403, 'TASK_ASSIGN_DENIED', denialReason);
  }

  if (!createdTask) {
    throw new OnboardingApiError(500, 'INTERNAL_ERROR', 'Failed to create task.');
  }

  return createdTask;
}

export async function updateTaskProgressOnServer(
  caller: VerifiedCaller,
  rawBody: unknown
): Promise<MinistryTask> {
  assertExpectedServerProject();
  if (!caller.emailVerified) {
    throw new OnboardingApiError(403, 'EMAIL_NOT_VERIFIED', 'Verified email is required.');
  }
  const parsed = taskProgressSchema.safeParse(rawBody);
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

  let denialQueue: { code: string; reason: string } | null = null;
  let updatedTask: MinistryTask | null = null;

  try {
    const adminDb = getAdminFirestore();
    await adminDb.runTransaction(async (tx) => {
    const memberRef = adminDb.doc(`churches/${input.churchId}/members/${caller.uid}`);
    const taskRef = adminDb.doc(`churches/${input.churchId}/tasks/${input.taskId}`);
    const leadersCol = adminDb.collection(`churches/${input.churchId}/leaders`);
    const membersCol = adminDb.collection(`churches/${input.churchId}/members`);

    const [memberSnap, taskSnap, leadersSnap, membersSnap] = await Promise.all([
      tx.get(memberRef),
      tx.get(taskRef),
      tx.get(leadersCol),
      tx.get(membersCol),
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
    const actorName = String(memberData.displayName || caller.name || 'Church Leader');
    const leaders = leadersSnap.docs.map((d) => ({ id: d.id, ...d.data() } as LeaderProfile));
    const selfLeader = leaders.find((l) => l.linkedUid === caller.uid);
    const actorCtx: AuthoritativeMemberContext = {
      uid: caller.uid,
      churchId: input.churchId,
      displayName: actorName,
      permanentPosition: memberData.permanentPosition as PermanentPosition,
      status: String(memberData.status),
      leaderId: selfLeader?.id,
    };

    const existingTask = {
      id: taskSnap.id,
      ...rawTaskData,
      ...(normalizeTimestampToIso(rawTaskData.createdAt)
        ? { createdAt: normalizeTimestampToIso(rawTaskData.createdAt)! }
        : {}),
      ...(normalizeTimestampToIso(rawTaskData.updatedAt)
        ? { updatedAt: normalizeTimestampToIso(rawTaskData.updatedAt) }
        : {}),
    } as MinistryTask;

    const isSenior =
      actorCtx.permanentPosition === PermanentPosition.ChurchOverseer ||
      actorCtx.permanentPosition === PermanentPosition.AssistantPastor ||
      actorCtx.permanentPosition === PermanentPosition.Minister;

    if (
      existingTask.status === TaskStatus.Cancelled &&
      input.action === 'status' &&
      input.status &&
      input.status !== TaskStatus.Cancelled &&
      !isSenior
    ) {
      denialQueue = {
        code: 'TASK_TRANSITION_DENIED',
        reason: 'Cancelled tasks can only be reopened by senior church leadership.',
      };
      return;
    }

    const check = evaluateTaskProgressPolicy({
      actor: actorCtx,
      task: existingTask,
      action: input.action,
      nextStatus: input.status,
    });

    if (!check.allowed) {
      denialQueue = {
        code: check.code || 'TASK_UPDATE_DENIED',
        reason: check.reason || 'You are not authorized to update this task.',
      };
      return;
    }

    let nextStatus = existingTask.status;
    let nextAcknowledgedAt = existingTask.acknowledgedAt;
    let nextNotes = existingTask.notes || '';
    let historyAction = 'Updated progress notes';
    let auditAction = 'TASK_UPDATED';

    if (input.action === 'acknowledge') {
      nextStatus =
        existingTask.status === TaskStatus.AcknowledgementPending
          ? TaskStatus.InProgress
          : existingTask.status;
      nextAcknowledgedAt = nowStamp;
      historyAction = 'Acknowledged assignment receipt';
      auditAction = 'TASK_ACKNOWLEDGED';
    } else if (input.action === 'status' && input.status) {
      nextStatus = input.status;
      if (input.notes !== undefined) nextNotes = input.notes;
      historyAction = `Updated status to ${input.status}`;
      auditAction = 'TASK_STATUS_UPDATED';
    } else if (input.action === 'note' && input.notes !== undefined) {
      nextNotes = input.notes;
    }

    const nextHistory = [
      {
        id: `th-${crypto.randomUUID().slice(0, 8)}`,
        timestamp: nowStamp,
        actorName,
        action: historyAction,
      },
      ...(existingTask.history || []).slice(0, 99),
    ];

    const nowTs = FieldValue.serverTimestamp();
    const updatePatch: Record<string, unknown> = {
      status: nextStatus,
      notes: nextNotes,
      history: nextHistory,
      updatedAt: nowTs,
      updatedByUid: caller.uid,
    };
    if (nextAcknowledgedAt !== undefined) {
      updatePatch.acknowledgedAt = nextAcknowledgedAt;
    }

    tx.update(taskRef, updatePatch);

    updatedTask = {
      ...existingTask,
      status: nextStatus,
      notes: nextNotes,
      history: nextHistory,
      updatedAt: nowIsoFull,
      ...(nextAcknowledgedAt !== undefined ? { acknowledgedAt: nextAcknowledgedAt } : {}),
    };

    const activeNonGuestMembers = membersSnap.docs
      .filter((d) => d.data().status === 'Active' && d.data().permanentPosition !== PermanentPosition.Guest)
      .map((d) => d.id);
    const activeUidSet = new Set(activeNonGuestMembers);

    if (input.action === 'acknowledge' || (input.action === 'status' && nextStatus === TaskStatus.Completed)) {
      const afId = `af-${crypto.randomUUID().slice(0, 10)}`;
      const isCompletion = input.action === 'status' && nextStatus === TaskStatus.Completed;
      tx.set(adminDb.doc(`churches/${input.churchId}/activityFeed/${afId}`), {
        id: afId,
        churchId: input.churchId,
        type: isCompletion ? 'completion' : 'task',
        title: `${isCompletion ? 'Task Completed' : 'Task Acknowledged'}: ${existingTask.title}`.slice(0, 140),
        detail: isCompletion
          ? `Marked complete by ${actorName}.`.slice(0, 400)
          : `${actorName} acknowledged receipt and moved duty to In Progress.`.slice(0, 400),
        actorName: actorName.slice(0, 120),
        timestamp: 'Just now',
        route: 'tasks',
        createdByUid: caller.uid,
        createdAt: nowTs,
      });

      const targetNotifyUid =
        existingTask.assigningLeaderUid && activeUidSet.has(existingTask.assigningLeaderUid)
          ? existingTask.assigningLeaderUid
          : '';
      if (targetNotifyUid) {
        const ntfId = `ntf-${crypto.randomUUID().slice(0, 10)}`;
        tx.set(adminDb.doc(`churches/${input.churchId}/notifications/${ntfId}`), {
          id: ntfId,
          churchId: input.churchId,
          recipientUid: targetNotifyUid,
          category: isCompletion ? 'Completed Duties' : 'Acknowledgements',
          title: isCompletion ? `Task Completed: ${existingTask.title}`.slice(0, 140) : 'Assignment Acknowledged',
          message: isCompletion
            ? `${actorName} marked this duty as completed.`.slice(0, 500)
            : `${actorName} acknowledged "${existingTask.title}".`.slice(0, 500),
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
    }

    const auditId = `audit-${crypto.randomUUID().slice(0, 12)}`;
    tx.set(adminDb.doc(`churches/${input.churchId}/auditLogs/${auditId}`), {
      id: auditId,
      churchId: input.churchId,
      action: auditAction,
      actorUid: caller.uid,
      targetCollection: 'tasks',
      targetRecordId: input.taskId,
      targetUid: existingTask.assigneeUid || '',
      summary: `${actorName}: ${historyAction} on "${existingTask.title}".`.slice(0, 280),
      createdAt: nowTs,
    });
    });
  } catch (err) {
    handleOperationsBackendFailure(err);
  }

  if (denialQueue) {
    await writeDenialLogSafely({
      churchId: input.churchId,
      actorUid: caller.uid,
      targetCollection: 'tasks',
      targetRecordId: input.taskId,
      summary: `Denied task update on ${input.taskId}: ${(denialQueue as { reason: string }).reason}`,
    });
    throw new OnboardingApiError(
      403,
      (denialQueue as { code: string }).code,
      (denialQueue as { reason: string }).reason
    );
  }

  if (!updatedTask) {
    throw new OnboardingApiError(500, 'INTERNAL_ERROR', 'Failed to update task progress.');
  }

  return updatedTask;
}

export async function markNotificationsReadOnServer(
  caller: VerifiedCaller,
  rawBody: unknown
): Promise<{ updatedIds: string[] }> {
  assertExpectedServerProject();
  if (!caller.emailVerified) {
    throw new OnboardingApiError(403, 'EMAIL_NOT_VERIFIED', 'Verified email is required.');
  }
  const parsed = notificationMarkReadSchema.safeParse(rawBody);
  if (!parsed.success) {
    throw new OnboardingApiError(
      400,
      'VALIDATION_ERROR',
      parsed.error.issues[0]?.message || 'Invalid notification mark-read request.'
    );
  }

  const input = parsed.data;
  const updatedIds: string[] = [];

  try {
    const adminDb = getAdminFirestore();
    await adminDb.runTransaction(async (tx) => {
      const memberSnap = await tx.get(adminDb.doc(`churches/${input.churchId}/members/${caller.uid}`));
      if (!memberSnap.exists || memberSnap.data()?.status !== 'Active') {
        throw new OnboardingApiError(403, 'NOT_CHURCH_MEMBER', 'Active church membership is required.');
      }

      const isGuest = memberSnap.data()?.permanentPosition === PermanentPosition.Guest;
      const refs = input.notificationIds.map((id) =>
        adminDb.doc(`churches/${input.churchId}/notifications/${id}`)
      );
      const snaps = await Promise.all(refs.map((ref) => tx.get(ref)));
      const nowTs = FieldValue.serverTimestamp();

      for (let i = 0; i < snaps.length; i += 1) {
        const snap = snaps[i];
        if (!snap.exists) continue;
        const data = snap.data() || {};
        const recipientUid = typeof data.recipientUid === 'string' ? data.recipientUid : '';
        const isRecipient = recipientUid === caller.uid;
        const isLegacyBroadcastForNonGuest = !isGuest && recipientUid === '';
        if (!isRecipient && !isLegacyBroadcastForNonGuest) {
          continue;
        }
        tx.update(refs[i], {
          isRead: true,
          status: 'Read',
          updatedAt: nowTs,
        });
        updatedIds.push(snap.id);
      }
    });
  } catch (err) {
    handleOperationsBackendFailure(err);
  }

  return { updatedIds };
}

export async function recordWorkflowEventOnServer(
  caller: VerifiedCaller,
  rawBody: unknown
): Promise<{ recorded: boolean }> {
  assertExpectedServerProject();
  if (!caller.emailVerified) {
    throw new OnboardingApiError(403, 'EMAIL_NOT_VERIFIED', 'Verified email is required.');
  }
  const parsed = workflowEventSchema.safeParse(rawBody);
  if (!parsed.success) {
    throw new OnboardingApiError(
      400,
      'VALIDATION_ERROR',
      parsed.error.issues[0]?.message || 'Invalid workflow event payload.'
    );
  }

  const input = parsed.data;
  const collectionMap: Record<typeof input.workflowType, string> = {
    LEADER_ADDED: 'leaders',
    GROUP_CREATED: 'groups',
    MONTHLY_PLAN_PUBLISHED: 'monthlyPlans',
    SERVICE_CREATED: 'services',
    EVENT_CREATED: 'calendarEvents',
    MEETING_CREATED: 'meetings',
  };

  try {
    const adminDb = getAdminFirestore();
    let deniedReason: string | null = null;

    await adminDb.runTransaction(async (tx) => {
      const targetCol = collectionMap[input.workflowType];
      const memberRef = adminDb.doc(`churches/${input.churchId}/members/${caller.uid}`);
      const targetRef = adminDb.doc(`churches/${input.churchId}/${targetCol}/${input.recordId}`);
      const membersCol = adminDb.collection(`churches/${input.churchId}/members`);
      const delegationsCol = adminDb.collection(`churches/${input.churchId}/delegations`);

      const [memberSnap, targetSnap, membersSnap, delegationsSnap] = await Promise.all([
        tx.get(memberRef),
        tx.get(targetRef),
        tx.get(membersCol),
        tx.get(delegationsCol),
      ]);

      if (!memberSnap.exists || memberSnap.data()?.status !== 'Active') {
        throw new OnboardingApiError(403, 'NOT_CHURCH_MEMBER', 'Active church membership is required.');
      }

      const actorPosition = memberSnap.data()?.permanentPosition as PermanentPosition;
      const actorName = String(memberSnap.data()?.displayName || caller.name || 'Church Leader');
      const delegations = delegationsSnap.docs.map((d) => ({ id: d.id, ...d.data() } as DelegationRecord));

      if (actorPosition === PermanentPosition.Guest) {
        deniedReason = 'Guest Leaders cannot trigger church workflow events.';
        return;
      }

      const checkRole = (): boolean => {
        if (actorPosition === PermanentPosition.ChurchOverseer) return true;
        if (input.workflowType === 'MONTHLY_PLAN_PUBLISHED') return false;
        if (input.workflowType === 'LEADER_ADDED') {
          return actorPosition === PermanentPosition.AssistantPastor;
        }
        if (input.workflowType === 'SERVICE_CREATED') {
          const svcPlanId = String(targetSnap.data()?.monthlyPlanId || '');
          const monthlyUid = String(targetSnap.data()?.monthlyLeaderUid || '');
          return (
            monthlyUid === caller.uid ||
            hasActiveDelegationFor({
              delegations,
              uid: caller.uid,
              authority: 'MANAGE_SERVICE_SCHEDULE',
              scopeType: 'Monthly Cycle',
              scopeId: svcPlanId,
            })
          );
        }
        if (input.workflowType === 'GROUP_CREATED') {
          return (
            actorPosition === PermanentPosition.AssistantPastor ||
            actorPosition === PermanentPosition.Minister ||
            actorPosition === PermanentPosition.GroupLeader ||
            hasActiveDelegationFor({ delegations, uid: caller.uid, authority: 'MANAGE_GROUP_ACTIVITIES' })
          );
        }
        if (input.workflowType === 'EVENT_CREATED') {
          return (
            actorPosition === PermanentPosition.AssistantPastor ||
            actorPosition === PermanentPosition.Minister ||
            actorPosition === PermanentPosition.GroupLeader ||
            hasActiveDelegationFor({ delegations, uid: caller.uid, authority: 'CREATE_EVENTS' })
          );
        }
        if (input.workflowType === 'MEETING_CREATED') {
          return (
            actorPosition === PermanentPosition.AssistantPastor ||
            actorPosition === PermanentPosition.Minister ||
            actorPosition === PermanentPosition.GroupLeader ||
            hasActiveDelegationFor({ delegations, uid: caller.uid, authority: 'SCHEDULE_MEETINGS' })
          );
        }
        return false;
      };

      if (!checkRole()) {
        deniedReason = `Position ${actorPosition} is not authorized to record ${input.workflowType}.`;
        return;
      }

      if (!targetSnap.exists) {
        throw new OnboardingApiError(404, 'RECORD_NOT_FOUND', 'Referenced church record was not found.');
      }

      const targetData = targetSnap.data() || {};
      const nowTs = FieldValue.serverTimestamp();
      const activeNonGuestUids = membersSnap.docs
        .filter(
          (d) =>
            d.data().status === 'Active' &&
            d.data().permanentPosition !== PermanentPosition.Guest
        )
        .map((d) => d.id);

      let afType: 'appointment' | 'schedule' | 'meeting' = 'schedule';
      let afTitle = '';
      let afDetail = '';
      let route = 'dashboard';
      let notifyCategory: 'Appointments' | 'Schedule Changes' | 'Events' | null = null;
      let notifyTitle = '';
      let notifyMessage = '';

      switch (input.workflowType) {
        case 'LEADER_ADDED': {
          const fullName = String(targetData.fullName || 'Leader');
          const pos = String(targetData.permanentPosition || 'Team Member');
          afType = 'appointment';
          afTitle = `Leader Added: ${fullName}`;
          afDetail = `${pos} added to leadership directory.`;
          route = 'leadership';
          notifyCategory = 'Appointments';
          notifyTitle = `New Leader Profile: ${fullName}`;
          notifyMessage = `Added as ${pos}.`;
          break;
        }
        case 'GROUP_CREATED': {
          const name = String(targetData.name || 'Ministry Group');
          const category = String(targetData.category || 'Ministry');
          afType = 'schedule';
          afTitle = `Ministry Group Created: ${name}`;
          afDetail = `${category} group established in workspace.`;
          route = 'groups';
          break;
        }
        case 'MONTHLY_PLAN_PUBLISHED': {
          afType = 'schedule';
          afTitle = 'Monthly Service Plan Published';
          afDetail = 'Monthly plan has been published to all church leaders and ministry teams.';
          route = 'monthly-planning';
          notifyCategory = 'Schedule Changes';
          notifyTitle = 'Monthly Service Plan Published';
          notifyMessage = 'The monthly service schedule is now live across leadership workspaces.';
          break;
        }
        case 'SERVICE_CREATED': {
          const title = String(targetData.title || 'Service');
          const date = String(targetData.date || '');
          const startTime = String(targetData.startTime || '');
          const endTime = String(targetData.endTime || '');
          afType = 'schedule';
          afTitle = `Service Scheduled: ${title}`;
          afDetail = `${date} · ${startTime}–${endTime}`;
          route = 'services';
          break;
        }
        case 'EVENT_CREATED': {
          const title = String(targetData.title || 'Event');
          const type = String(targetData.type || 'Event');
          const date = String(targetData.date || '');
          const startTime = String(targetData.startTime || '');
          const endTime = String(targetData.endTime || '');
          const venue = String(targetData.venue || '');
          afType = 'schedule';
          afTitle = `Calendar Event Scheduled: ${title}`;
          afDetail = `${type} · ${date} at ${startTime}`;
          route = 'calendar';
          notifyCategory = 'Events';
          notifyTitle = `New Event: ${title}`;
          notifyMessage = `Scheduled for ${date} (${startTime}–${endTime})${venue ? ` at ${venue}` : ''}.`;
          break;
        }
        case 'MEETING_CREATED': {
          const title = String(targetData.title || 'Meeting');
          const date = String(targetData.date || '');
          const startTime = String(targetData.startTime || '');
          const venue = String(targetData.venue || '');
          afType = 'meeting';
          afTitle = `Meeting Scheduled: ${title}`;
          afDetail = `${date} · ${startTime}${venue ? ` at ${venue}` : ''}`;
          route = 'meetings';
          notifyCategory = 'Events';
          notifyTitle = `Meeting Invitation: ${title}`;
          notifyMessage = `Scheduled for ${date} at ${startTime}.`;
          break;
        }
      }

      const afId = `af-${crypto.randomUUID().slice(0, 10)}`;
      tx.set(adminDb.doc(`churches/${input.churchId}/activityFeed/${afId}`), {
        id: afId,
        churchId: input.churchId,
        type: afType,
        title: afTitle.slice(0, 140),
        detail: afDetail.slice(0, 400),
        actorName: actorName.slice(0, 120),
        timestamp: 'Just now',
        route,
        createdByUid: caller.uid,
        createdAt: nowTs,
      });

      if (notifyCategory) {
        const recipients = activeNonGuestUids.filter((uid) => uid !== caller.uid);
        const finalRecipients = recipients.length > 0 ? recipients.slice(0, 100) : [caller.uid];
        for (const recipientUid of finalRecipients) {
          const ntfId = `ntf-${crypto.randomUUID().slice(0, 10)}`;
          tx.set(adminDb.doc(`churches/${input.churchId}/notifications/${ntfId}`), {
            id: ntfId,
            churchId: input.churchId,
            recipientUid,
            category: notifyCategory,
            title: notifyTitle.slice(0, 140),
            message: notifyMessage.slice(0, 500),
            timestamp: 'Just now',
            isRead: false,
            status: 'Unread',
            targetRoute: route,
            targetRecordId: input.recordId,
            createdByUid: caller.uid,
            createdAt: nowTs,
            updatedAt: nowTs,
          });
        }
      }

      const auditId = `audit-${crypto.randomUUID().slice(0, 12)}`;
      tx.set(adminDb.doc(`churches/${input.churchId}/auditLogs/${auditId}`), {
        id: auditId,
        churchId: input.churchId,
        action: input.workflowType,
        actorUid: caller.uid,
        targetCollection: targetCol,
        targetRecordId: input.recordId,
        targetUid: '',
        summary: afTitle.slice(0, 280),
        createdAt: nowTs,
      });
    });

    if (deniedReason) {
      await writeDenialLogSafely({
        churchId: input.churchId,
        actorUid: caller.uid,
        targetCollection: collectionMap[input.workflowType],
        targetRecordId: input.recordId,
        summary: `Denied workflow event ${input.workflowType}: ${deniedReason}`,
      });
      throw new OnboardingApiError(403, 'WORKFLOW_EVENT_DENIED', deniedReason);
    }

    return { recorded: true };
  } catch (err) {
    if (err instanceof OnboardingApiError) throw err;
    if (isAdminIamUnavailable(err)) {
      return { recorded: false };
    }
    throw err;
  }
}

export async function recordDeniedAuditOnServer(
  caller: VerifiedCaller,
  rawBody: unknown
): Promise<{ recorded: boolean }> {
  assertExpectedServerProject();
  if (!caller.emailVerified) {
    throw new OnboardingApiError(403, 'EMAIL_NOT_VERIFIED', 'Verified email is required.');
  }
  const parsed = deniedAuditSchema.safeParse(rawBody);
  if (!parsed.success) {
    throw new OnboardingApiError(
      400,
      'VALIDATION_ERROR',
      parsed.error.issues[0]?.message || 'Invalid audit denial payload.'
    );
  }

  const input = parsed.data;
  try {
    const adminDb = getAdminFirestore();
    const memberSnap = await adminDb.doc(`churches/${input.churchId}/members/${caller.uid}`).get();
    if (!memberSnap.exists || memberSnap.data()?.status !== 'Active') {
      throw new OnboardingApiError(403, 'NOT_CHURCH_MEMBER', 'Active church membership is required.');
    }

    const auditId = `audit-${crypto.randomUUID().slice(0, 12)}`;
    await adminDb.doc(`churches/${input.churchId}/auditLogs/${auditId}`).set({
      id: auditId,
      churchId: input.churchId,
      action: 'AUTHORITY_ACTION_DENIED',
      actorUid: caller.uid,
      targetCollection: input.targetCollection,
      targetRecordId: input.targetRecordId,
      targetUid: caller.uid,
      summary: input.summary,
      createdAt: FieldValue.serverTimestamp(),
    });
    return { recorded: true };
  } catch (err) {
    if (err instanceof OnboardingApiError) throw err;
    if (isAdminIamUnavailable(err)) {
      return { recorded: false };
    }
    throw err;
  }
}

export {
  addGroupActivityOnServer,
  addServiceChecklistItemOnServer,
  createCalendarEventOnServer,
  createGroupOnServer,
  createLeaderOnServer,
  createMeetingOnServer,
  createOperationalReportOnServer,
  createWeeklyServiceOnServer,
  deleteTaskOnServer,
  ensureMonthlyPlanOnServer,
  publishMonthlyPlanOnServer,
  toggleServiceChecklistItemOnServer,
  updateCalendarEventOnServer,
  updateGroupOnServer,
  updateLeaderOnServer,
  updateMeetingOnServer,
  updateTaskOnServer,
  updateWeeklyServiceOnServer,
} from './workspaceOperationsService';

