import crypto from 'crypto';
import { FieldValue } from 'firebase-admin/firestore';
import {
  AppointmentScopeStatus,
  DelegatedAuthority,
  DelegationRecord,
  LeaderProfile,
  LeadershipAppointment,
  MonthlyServicePlan,
  PermanentPosition,
  TemporaryAppointmentType,
  WeeklyService,
} from '../types/domain';
import {
  canAppointGuestLeaderInScope,
  canAppointWeeklyLeaderInScope,
  canAssignPermanentPosition,
  canDelegateAuthority,
  canManageMonthlyPlanInScope,
} from '../utils/permissions';
import {
  appointmentCreateSchema,
  appointmentStatusUpdateSchema,
  delegationCreateSchema,
  delegationRevokeSchema,
  findWeeklyServiceLeaderConflict,
  isDateInMonthYear,
  permanentPositionUpdateSchema,
} from '../utils/validation';
import {
  getAdminFirestore,
  getFirebaseProjectId,
  getFirestoreDatabaseId,
} from './firebaseAdmin';
import { OnboardingApiError, VerifiedCaller } from './onboardingService';

function isAdminIamUnavailable(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error);
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code)
      : '';
  return (
    code === '7' ||
    code === 'permission-denied' ||
    msg.includes('PERMISSION_DENIED') ||
    msg.includes('Could not load the default credentials') ||
    msg.includes('Unable to detect a Project Id')
  );
}

// ── Minimal Firestore v1 REST helpers (caller-token bound) ─────────────────────
type FirestoreValue =
  | { stringValue: string }
  | { integerValue: string }
  | { booleanValue: boolean }
  | { timestampValue: string }
  | { arrayValue: { values: FirestoreValue[] } }
  | { mapValue: { fields: Record<string, FirestoreValue> } }
  | { nullValue: null };

interface RestDocumentSnapshot {
  data: Record<string, unknown>;
  updateTime?: string;
}

export function toFirestoreValue(val: unknown): FirestoreValue {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'string') return { stringValue: val };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') return { integerValue: String(Math.trunc(val)) };
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map((item) => toFirestoreValue(item)) } };
  }
  if (typeof val === 'object') {
    const fields: Record<string, FirestoreValue> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v !== undefined) {
        fields[k] = toFirestoreValue(v);
      }
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function fromFirestoreValue(val: Record<string, unknown> | undefined): unknown {
  if (!val) return undefined;
  if ('stringValue' in val) return val.stringValue;
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('booleanValue' in val) return val.booleanValue;
  if ('timestampValue' in val) return val.timestampValue;
  if ('nullValue' in val) return null;
  if ('arrayValue' in val) {
    const arr = (val.arrayValue as { values?: Array<Record<string, unknown>> })?.values || [];
    return arr.map((v) => fromFirestoreValue(v));
  }
  if ('mapValue' in val) {
    const fields = (val.mapValue as { fields?: Record<string, Record<string, unknown>> })?.fields || {};
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(fields)) {
      out[k] = fromFirestoreValue(v);
    }
    return out;
  }
  return undefined;
}

function fromFirestoreDoc(docJson: { fields?: Record<string, Record<string, unknown>> }): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(docJson.fields || {})) {
    out[k] = fromFirestoreValue(v);
  }
  return out;
}

function firestoreDbRootPath(): string {
  return `projects/${getFirebaseProjectId()}/databases/${getFirestoreDatabaseId()}`;
}

function firestoreDocPath(relativePath: string): string {
  return `${firestoreDbRootPath()}/documents/${relativePath}`;
}

export async function restGetDocumentWithMeta(
  relativePath: string,
  idToken: string
): Promise<RestDocumentSnapshot | null> {
  const url = `https://firestore.googleapis.com/v1/${firestoreDocPath(relativePath)}`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (res.status === 404) return null;
  if (!res.ok) {
    const text = await res.text();
    throw new OnboardingApiError(
      res.status === 403 ? 403 : 502,
      res.status === 403 ? 'PERMISSION_DENIED' : 'FIRESTORE_READ_FAILED',
      res.status === 403
        ? 'Access denied under Firestore Security Rules.'
        : `Firestore read error (${res.status}): ${text.slice(0, 180)}`
    );
  }
  const json = (await res.json()) as {
    fields?: Record<string, Record<string, unknown>>;
    updateTime?: string;
  };
  return {
    data: fromFirestoreDoc(json),
    updateTime: json.updateTime,
  };
}

async function restGetDocument(relativePath: string, idToken: string): Promise<Record<string, unknown> | null> {
  const snap = await restGetDocumentWithMeta(relativePath, idToken);
  return snap ? snap.data : null;
}

export async function restListCollection(
  relativeCollectionPath: string,
  idToken: string
): Promise<Array<Record<string, unknown>>> {
  const docs: Array<Record<string, unknown>> = [];
  let pageToken = '';
  for (let page = 0; page < 10; page += 1) {
    const qs = pageToken
      ? `?pageSize=100&pageToken=${encodeURIComponent(pageToken)}`
      : '?pageSize=100';
    const url = `https://firestore.googleapis.com/v1/${firestoreDocPath(relativeCollectionPath)}${qs}`;
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${idToken}` },
    });
    if (res.status === 404) return [];
    if (!res.ok) {
      const text = await res.text();
      throw new OnboardingApiError(
        res.status === 403 ? 403 : 502,
        res.status === 403 ? 'PERMISSION_DENIED' : 'FIRESTORE_LIST_FAILED',
        res.status === 403
          ? 'Access denied reading church authority records under Firestore Security Rules.'
          : `Firestore list error (${res.status}): ${text.slice(0, 180)}`
      );
    }
    const json = (await res.json()) as {
      documents?: Array<{ fields?: Record<string, Record<string, unknown>> }>;
      nextPageToken?: string;
    };
    for (const doc of json.documents || []) {
      docs.push(fromFirestoreDoc(doc));
    }
    if (!json.nextPageToken) break;
    pageToken = json.nextPageToken;
  }
  return docs;
}

async function restCommitWrites(
  writes: Array<{
    relativePath: string;
    data: Record<string, unknown>;
    timestampFields: string[];
    updateMaskFieldPaths?: string[];
    precondition?: { exists?: boolean; updateTime?: string };
  }>,
  idToken: string
): Promise<void> {
  const url = `https://firestore.googleapis.com/v1/${firestoreDbRootPath()}/documents:commit`;
  const formattedWrites = writes.map((w) => {
    const fields: Record<string, FirestoreValue> = {};
    for (const [k, v] of Object.entries(w.data)) {
      if (v !== undefined) {
        fields[k] = toFirestoreValue(v);
      }
    }
    const currentDocument = w.precondition?.updateTime
      ? { updateTime: w.precondition.updateTime }
      : w.precondition?.exists !== undefined
      ? { exists: w.precondition.exists }
      : undefined;

    return {
      update: {
        name: firestoreDocPath(w.relativePath),
        fields,
      },
      ...(w.updateMaskFieldPaths && w.updateMaskFieldPaths.length > 0
        ? { updateMask: { fieldPaths: w.updateMaskFieldPaths } }
        : {}),
      ...(currentDocument ? { currentDocument } : {}),
      ...(w.timestampFields.length > 0
        ? {
            updateTransforms: w.timestampFields.map((fieldPath) => ({
              fieldPath,
              setToServerValue: 'REQUEST_TIME',
            })),
          }
        : {}),
    };
  });

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ writes: formattedWrites }),
  });

  if (!res.ok) {
    const bodyText = await res.text();
    if (res.status === 409 || bodyText.includes('FAILED_PRECONDITION') || bodyText.includes('ALREADY_EXISTS')) {
      throw new OnboardingApiError(
        409,
        'CONCURRENT_CONFLICT',
        'A concurrent authority update occurred. Please refresh and try again.'
      );
    }
    throw new OnboardingApiError(
      res.status === 403 ? 403 : 502,
      res.status === 403 ? 'PERMISSION_DENIED' : 'FIRESTORE_COMMIT_FAILED',
      res.status === 403
        ? 'You do not have sufficient authority to perform this action under security rules.'
        : `Firestore write error (${res.status}): ${bodyText.slice(0, 200)}`
    );
  }
}

export interface AuthoritativeMemberContext {
  uid: string;
  churchId: string;
  displayName: string;
  permanentPosition: PermanentPosition;
  status: string;
  leaderId?: string;
}

async function recordDeniedAttempt(
  churchId: string,
  actorUid: string,
  targetCollection: string,
  targetRecordId: string,
  summary: string,
  rawToken: string
): Promise<void> {
  const logId = `audit-${crypto.randomUUID().slice(0, 12)}`;
  const payload = {
    id: logId,
    churchId,
    action: 'AUTHORITY_ACTION_DENIED',
    actorUid,
    targetCollection,
    targetRecordId: targetRecordId || churchId,
    targetUid: actorUid,
    summary: summary.slice(0, 280),
  };

  try {
    const adminDb = getAdminFirestore();
    await adminDb.doc(`churches/${churchId}/auditLogs/${logId}`).set({
      ...payload,
      createdAt: FieldValue.serverTimestamp(),
    });
  } catch (err) {
    if (!isAdminIamUnavailable(err)) return;
    try {
      await restCommitWrites(
        [
          {
            relativePath: `churches/${churchId}/auditLogs/${logId}`,
            data: payload,
            timestampFields: ['createdAt'],
            precondition: { exists: false },
          },
        ],
        rawToken
      );
    } catch {
      // ignore secondary audit write failures on denial
    }
  }
}

async function loadChurchAuthorityContextViaRest(
  churchId: string,
  actorUid: string,
  rawToken: string
): Promise<{
  member: AuthoritativeMemberContext;
  leaders: LeaderProfile[];
  plans: MonthlyServicePlan[];
  services: WeeklyService[];
  appointments: LeadershipAppointment[];
  delegations: DelegationRecord[];
  groups: Array<{ id: string }>;
}> {
  const mDoc = await restGetDocument(`churches/${churchId}/members/${actorUid}`, rawToken);
  if (!mDoc || mDoc.status !== 'Active') {
    throw new OnboardingApiError(403, 'NOT_CHURCH_MEMBER', 'Active church membership is required.');
  }

  const [leadersRaw, plansRaw, servicesRaw, apptsRaw, delegationsRaw, groupsRaw] = await Promise.all([
    restListCollection(`churches/${churchId}/leaders`, rawToken),
    restListCollection(`churches/${churchId}/monthlyPlans`, rawToken),
    restListCollection(`churches/${churchId}/services`, rawToken),
    restListCollection(`churches/${churchId}/appointments`, rawToken),
    restListCollection(`churches/${churchId}/delegations`, rawToken),
    restListCollection(`churches/${churchId}/groups`, rawToken),
  ]);

  const leaders = leadersRaw as unknown as LeaderProfile[];
  const selfLeader = leaders.find((l) => l.linkedUid === actorUid);

  return {
    member: {
      uid: actorUid,
      churchId,
      displayName: String(mDoc.displayName || 'Church Leader'),
      permanentPosition: mDoc.permanentPosition as PermanentPosition,
      status: String(mDoc.status),
      leaderId: selfLeader?.id,
    },
    leaders,
    plans: plansRaw as unknown as MonthlyServicePlan[],
    services: servicesRaw as unknown as WeeklyService[],
    appointments: apptsRaw as unknown as LeadershipAppointment[],
    delegations: delegationsRaw as unknown as DelegationRecord[],
    groups: groupsRaw.map((g) => ({ id: String(g.id || '') })).filter((g) => Boolean(g.id)),
  };
}

// ── Pure Policy Evaluators (Exported for Deterministic Unit Tests) ──────────

export function evaluatePermanentPositionPolicy(params: {
  actorPosition: PermanentPosition;
  targetLeader: LeaderProfile;
  nextPosition: PermanentPosition;
  nextActiveStatus?: 'Active' | 'On Leave' | 'Visiting';
}): { allowed: boolean; reason?: string } {
  return canAssignPermanentPosition({
    actorPosition: params.actorPosition,
    currentTargetPosition: params.targetLeader.permanentPosition,
    nextPosition: params.nextPosition,
    nextActiveStatus: params.nextActiveStatus,
  });
}

export function evaluateAppointmentPolicy(params: {
  actor: AuthoritativeMemberContext;
  appointmentType: TemporaryAppointmentType;
  targetLeader: LeaderProfile;
  plan?: MonthlyServicePlan;
  service?: WeeklyService;
  allServices: WeeklyService[];
  appointments: LeadershipAppointment[];
  delegations: DelegationRecord[];
  todayIso?: string;
}): { allowed: boolean; code?: string; reason?: string } {
  const {
    actor,
    appointmentType,
    targetLeader,
    plan,
    service,
    allServices,
    appointments,
    delegations,
    todayIso = new Date().toISOString().slice(0, 10),
  } = params;

  if (actor.permanentPosition === PermanentPosition.Guest) {
    return {
      allowed: false,
      code: 'GUEST_FORBIDDEN',
      reason: 'Guest Leaders cannot appoint church or service leaders.',
    };
  }

  if (appointmentType === TemporaryAppointmentType.MonthlyServiceLeader) {
    if (actor.permanentPosition !== PermanentPosition.ChurchOverseer) {
      return {
        allowed: false,
        code: 'OVERSEER_REQUIRED',
        reason: 'Only the Church Overseer can appoint a Monthly Service Leader.',
      };
    }
    if (targetLeader.permanentPosition === PermanentPosition.Guest || targetLeader.isGuest) {
      return {
        allowed: false,
        code: 'GUEST_INELIGIBLE',
        reason: 'Guest Leaders cannot be appointed as Monthly Service Leaders.',
      };
    }
    if (!plan) {
      return {
        allowed: false,
        code: 'SCOPE_MISSING',
        reason: 'Monthly Service Leader appointments require an existing monthly plan in this church.',
      };
    }
    return { allowed: true };
  }

  if (appointmentType === TemporaryAppointmentType.WeeklyServiceLeader) {
    const canWeekly = canAppointWeeklyLeaderInScope({
      permanentPosition: actor.permanentPosition,
      uid: actor.uid,
      leaderId: actor.leaderId,
      plan,
      appointments,
      delegations,
      todayIso,
    });
    if (!canWeekly) {
      return {
        allowed: false,
        code: 'DELEGATION_REQUIRED',
        reason: 'Appointing a Weekly Service Leader requires Church Overseer authority or active monthly delegation.',
      };
    }
    if (targetLeader.permanentPosition === PermanentPosition.Guest || targetLeader.isGuest) {
      return {
        allowed: false,
        code: 'GUEST_INELIGIBLE',
        reason: 'Visiting Guest Leaders cannot hold Weekly Service Leader appointments.',
      };
    }
    if (!service || !plan) {
      return {
        allowed: false,
        code: 'SCOPE_MISSING',
        reason: 'Weekly Service Leader appointments require both a valid monthly plan and weekly service.',
      };
    }
    if (!isDateInMonthYear(service.date, plan.month, plan.year)) {
      return {
        allowed: false,
        code: 'OUT_OF_MONTH_SCOPE',
        reason: `Service date ${service.date} falls outside the assigned ${plan.month}/${plan.year} monthly cycle.`,
      };
    }
    const conflict = findWeeklyServiceLeaderConflict({
      candidateLeaderId: targetLeader.id,
      targetService: service,
      allServices,
      appointments,
    });
    if (conflict.hasConflict) {
      return {
        allowed: false,
        code: 'SCHEDULE_CONFLICT',
        reason: conflict.reason || 'Conflicting Weekly Service Leader schedule detected.',
      };
    }
    return { allowed: true };
  }

  // Guest Leader
  const canGuest = canAppointGuestLeaderInScope({
    permanentPosition: actor.permanentPosition,
    uid: actor.uid,
    leaderId: actor.leaderId,
    plan,
    appointments,
    delegations,
    todayIso,
  });
  if (!canGuest) {
    return {
      allowed: false,
      code: 'GUEST_DELEGATION_REQUIRED',
      reason: 'Guest Leader appointments require Overseer approval or active delegated Guest authority.',
    };
  }
  if (!service) {
    return {
      allowed: false,
      code: 'SERVICE_REQUIRED',
      reason: 'Guest Leaders must be scoped to a specific service.',
    };
  }
  return { allowed: true };
}

export function evaluateDelegationPolicy(params: {
  actor: AuthoritativeMemberContext;
  delegateeLeader: LeaderProfile;
  delegateeMemberStatus?: string;
  authorities: DelegatedAuthority[];
  scopeType: DelegationRecord['scopeType'];
  scopeId?: string;
  expiryDate?: string;
  scopeExistsInChurch?: boolean;
  canSubdelegate: boolean;
  overseerApprovedSubdelegation: boolean;
  delegations: DelegationRecord[];
  todayIso?: string;
}): { allowed: boolean; code?: string; reason?: string } {
  const {
    actor,
    delegateeLeader,
    delegateeMemberStatus,
    authorities,
    scopeType,
    scopeId,
    expiryDate,
    scopeExistsInChurch,
    canSubdelegate,
    overseerApprovedSubdelegation,
    delegations,
    todayIso = new Date().toISOString().slice(0, 10),
  } = params;

  if (delegateeLeader.permanentPosition === PermanentPosition.Guest || delegateeLeader.isGuest) {
    return {
      allowed: false,
      code: 'GUEST_DELEGATION_FORBIDDEN',
      reason: 'Operational church authorities cannot be delegated to a Visiting Guest Leader.',
    };
  }

  if (delegateeMemberStatus && delegateeMemberStatus !== 'Active') {
    return {
      allowed: false,
      code: 'DELEGATEE_INACTIVE',
      reason: 'Authorities can only be delegated to an active church member.',
    };
  }

  if (delegateeLeader.linkedUid && delegateeLeader.linkedUid === actor.uid) {
    return {
      allowed: false,
      code: 'SELF_DELEGATION_FORBIDDEN',
      reason: 'You cannot issue a delegation record to yourself.',
    };
  }

  if (scopeType !== 'Church-wide' && scopeExistsInChurch === false) {
    return {
      allowed: false,
      code: 'SCOPE_NOT_FOUND',
      reason: `Referenced ${scopeType} (${scopeId || 'unknown'}) does not exist in this church workspace.`,
    };
  }

  if (canSubdelegate && actor.permanentPosition !== PermanentPosition.ChurchOverseer && !overseerApprovedSubdelegation) {
    return {
      allowed: false,
      code: 'SUBDELEGATION_FORBIDDEN',
      reason: 'Subdelegation is blocked unless explicitly approved by the Church Overseer.',
    };
  }

  for (const authority of authorities) {
    const check = canDelegateAuthority({
      permanentPosition: actor.permanentPosition,
      uid: actor.uid,
      leaderId: actor.leaderId,
      authority,
      scopeType,
      scopeId,
      requestedSubdelegate: canSubdelegate,
      requestedExpiryDate: expiryDate,
      delegations,
      todayIso,
    });
    if (!check.allowed) {
      return {
        allowed: false,
        code: 'AUTHORITY_EXCEEDS_SCOPE',
        reason: check.reason,
      };
    }
  }

  return { allowed: true };
}

// ── Server Mutation Handlers ────────────────────────────────────────────────

export async function updatePermanentPositionOnServer(
  caller: VerifiedCaller,
  rawBody: unknown,
  rawToken: string
): Promise<{ leaderId: string; permanentPosition: PermanentPosition }> {
  if (!caller.emailVerified) {
    throw new OnboardingApiError(403, 'EMAIL_NOT_VERIFIED', 'Verified email is required.');
  }
  const parsed = permanentPositionUpdateSchema.safeParse(rawBody);
  if (!parsed.success) {
    throw new OnboardingApiError(400, 'VALIDATION_ERROR', parsed.error.issues[0]?.message || 'Invalid position payload.');
  }

  const input = parsed.data;
  const auditId = `audit-${crypto.randomUUID().slice(0, 12)}`;
  const nowIso = new Date().toISOString().slice(0, 10);

  try {
    const adminDb = getAdminFirestore();
    const deniedQueue: Array<{ targetName: string; reason: string }> = [];

    await adminDb.runTransaction(async (tx) => {
      const memberRef = adminDb.doc(`churches/${input.churchId}/members/${caller.uid}`);
      const targetLeaderRef = adminDb.doc(`churches/${input.churchId}/leaders/${input.leaderId}`);
      const churchRef = adminDb.doc(`churches/${input.churchId}`);
      const leadersColRef = adminDb.collection(`churches/${input.churchId}/leaders`);

      const [memberSnap, targetLeaderSnap, churchSnap, selfLeadersSnap] = await Promise.all([
        tx.get(memberRef),
        tx.get(targetLeaderRef),
        tx.get(churchRef),
        tx.get(leadersColRef.where('linkedUid', '==', caller.uid).limit(1)),
      ]);

      if (!memberSnap.exists || memberSnap.data()?.status !== 'Active') {
        throw new OnboardingApiError(403, 'NOT_CHURCH_MEMBER', 'Active church membership is required.');
      }
      if (!targetLeaderSnap.exists) {
        throw new OnboardingApiError(404, 'LEADER_NOT_FOUND', 'Target leader record was not found.');
      }

      const actorMember = memberSnap.data() || {};
      const targetLeader = { id: targetLeaderSnap.id, ...targetLeaderSnap.data() } as LeaderProfile;
      const churchData = churchSnap.data() || {};
      const actorPosition = actorMember.permanentPosition as PermanentPosition;

      // Extra Church Overseer protection: never alter primary church overseerUid record role
      if (
        churchData.overseerUid &&
        targetLeader.linkedUid === churchData.overseerUid &&
        input.permanentPosition !== PermanentPosition.ChurchOverseer
      ) {
        deniedQueue.push({
          targetName: targetLeader.fullName,
          reason: 'Primary Church Overseer cannot be demoted through permanent position editing.',
        });
        return;
      }

      const check = evaluatePermanentPositionPolicy({
        actorPosition,
        targetLeader,
        nextPosition: input.permanentPosition,
        nextActiveStatus: input.activeStatus,
      });

      if (!check.allowed) {
        deniedQueue.push({
          targetName: targetLeader.fullName,
          reason: check.reason || 'Unauthorized position change.',
        });
        return;
      }

      const selfLeaderId = selfLeadersSnap.docs[0]?.id;
      const actorDisplayName = String(actorMember.displayName || 'Church Overseer');

      let linkedMemberSnapExists = false;
      let userMembershipSnapExists = false;
      if (targetLeader.linkedUid) {
        const [lmSnap, umSnap] = await Promise.all([
          tx.get(adminDb.doc(`churches/${input.churchId}/members/${targetLeader.linkedUid}`)),
          tx.get(adminDb.doc(`users/${targetLeader.linkedUid}/memberships/${input.churchId}`)),
        ]);
        linkedMemberSnapExists = lmSnap.exists;
        userMembershipSnapExists = umSnap.exists;
      }

      const isGuest = input.permanentPosition === PermanentPosition.Guest;
      const nextActiveStatus = input.activeStatus ?? targetLeader.activeStatus ?? 'Active';
      const newHistory = [
        {
          id: `ah-${crypto.randomUUID().slice(0, 8)}`,
          type: 'Permanent Role' as const,
          title: `Permanent Position: ${input.permanentPosition}`,
          periodLabel: `Effective ${nowIso}`,
          appointedByName: actorDisplayName,
          status: 'Active' as const,
          date: nowIso,
        },
        ...(targetLeader.assignmentHistory || []).slice(0, 24),
      ];

      const nowTs = FieldValue.serverTimestamp();
      tx.update(targetLeaderRef, {
        permanentPosition: input.permanentPosition,
        customPositionTitle: input.customPositionTitle ?? targetLeader.customPositionTitle ?? '',
        reportsToId: input.reportsToId ?? targetLeader.reportsToId ?? '',
        isGuest,
        responsibilities: input.responsibilities ?? targetLeader.responsibilities ?? [],
        activeStatus: nextActiveStatus,
        assignmentHistory: newHistory,
        updatedByUid: caller.uid,
        updatedAt: nowTs,
      });

      if (targetLeader.linkedUid && linkedMemberSnapExists) {
        tx.update(adminDb.doc(`churches/${input.churchId}/members/${targetLeader.linkedUid}`), {
          permanentPosition: input.permanentPosition,
          appointedByUid: caller.uid,
          updatedAt: nowTs,
        });
      }
      if (targetLeader.linkedUid && userMembershipSnapExists) {
        tx.update(adminDb.doc(`users/${targetLeader.linkedUid}/memberships/${input.churchId}`), {
          permanentPosition: input.permanentPosition,
          updatedAt: nowTs,
        });
      }

      tx.set(adminDb.doc(`churches/${input.churchId}/auditLogs/${auditId}`), {
        id: auditId,
        churchId: input.churchId,
        action: 'PERMANENT_POSITION_UPDATED',
        actorUid: caller.uid,
        targetCollection: 'leaders',
        targetRecordId: input.leaderId,
        targetUid: targetLeader.linkedUid || '',
        summary: `Updated permanent position for ${targetLeader.fullName} from ${targetLeader.permanentPosition} to ${input.permanentPosition}${selfLeaderId ? '' : ''}.`,
        createdAt: nowTs,
      });
    });

    if (deniedQueue.length > 0) {
      const denial = deniedQueue[0];
      await recordDeniedAttempt(
        input.churchId,
        caller.uid,
        'leaders',
        input.leaderId,
        `Denied permanent position change to ${input.permanentPosition} for ${denial.targetName}: ${denial.reason}`,
        rawToken
      );
      throw new OnboardingApiError(403, 'POSITION_CHANGE_DENIED', denial.reason);
    }
  } catch (err) {
    if (err instanceof OnboardingApiError) throw err;
    if (!isAdminIamUnavailable(err)) throw err;

    const ctx = await loadChurchAuthorityContextViaRest(input.churchId, caller.uid, rawToken);
    const targetSnap = await restGetDocumentWithMeta(
      `churches/${input.churchId}/leaders/${input.leaderId}`,
      rawToken
    );
    if (!targetSnap) {
      throw new OnboardingApiError(404, 'LEADER_NOT_FOUND', 'Target leader record was not found.');
    }
    const targetLeader = targetSnap.data as unknown as LeaderProfile;

    const check = evaluatePermanentPositionPolicy({
      actorPosition: ctx.member.permanentPosition,
      targetLeader,
      nextPosition: input.permanentPosition,
      nextActiveStatus: input.activeStatus,
    });

    if (!check.allowed) {
      await recordDeniedAttempt(
        input.churchId,
        caller.uid,
        'leaders',
        input.leaderId,
        `Denied permanent position change to ${input.permanentPosition} for ${targetLeader.fullName}: ${check.reason}`,
        rawToken
      );
      throw new OnboardingApiError(403, 'POSITION_CHANGE_DENIED', check.reason || 'Unauthorized position change.');
    }

    const isGuest = input.permanentPosition === PermanentPosition.Guest;
    const newHistory = [
      {
        id: `ah-${crypto.randomUUID().slice(0, 8)}`,
        type: 'Permanent Role' as const,
        title: `Permanent Position: ${input.permanentPosition}`,
        periodLabel: `Effective ${nowIso}`,
        appointedByName: ctx.member.displayName,
        status: 'Active' as const,
        date: nowIso,
      },
      ...(targetLeader.assignmentHistory || []).slice(0, 24),
    ];

    const leaderPatch = {
      permanentPosition: input.permanentPosition,
      customPositionTitle: input.customPositionTitle ?? targetLeader.customPositionTitle ?? '',
      reportsToId: input.reportsToId ?? targetLeader.reportsToId ?? '',
      isGuest,
      responsibilities: input.responsibilities ?? targetLeader.responsibilities ?? [],
      activeStatus: input.activeStatus ?? targetLeader.activeStatus ?? 'Active',
      assignmentHistory: newHistory,
      updatedByUid: caller.uid,
    };

    const writes: Array<{
      relativePath: string;
      data: Record<string, unknown>;
      timestampFields: string[];
      updateMaskFieldPaths?: string[];
      precondition?: { exists?: boolean; updateTime?: string };
    }> = [
      {
        relativePath: `churches/${input.churchId}/leaders/${input.leaderId}`,
        data: {
          ...targetLeader,
          ...leaderPatch,
        },
        timestampFields: ['updatedAt'],
        updateMaskFieldPaths: [
          'permanentPosition',
          'customPositionTitle',
          'reportsToId',
          'isGuest',
          'responsibilities',
          'activeStatus',
          'assignmentHistory',
          'updatedByUid',
          'updatedAt',
        ],
        precondition: targetSnap.updateTime
          ? { updateTime: targetSnap.updateTime }
          : { exists: true },
      },
      {
        relativePath: `churches/${input.churchId}/auditLogs/${auditId}`,
        data: {
          id: auditId,
          churchId: input.churchId,
          action: 'PERMANENT_POSITION_UPDATED',
          actorUid: caller.uid,
          targetCollection: 'leaders',
          targetRecordId: input.leaderId,
          targetUid: targetLeader.linkedUid || '',
          summary: `Updated permanent position for ${targetLeader.fullName} from ${targetLeader.permanentPosition} to ${input.permanentPosition}.`,
        },
        timestampFields: ['createdAt'],
        precondition: { exists: false },
      },
    ];
    if (targetLeader.linkedUid) {
      const [memberDocSnap, userMembershipSnap] = await Promise.all([
        restGetDocumentWithMeta(`churches/${input.churchId}/members/${targetLeader.linkedUid}`, rawToken),
        restGetDocumentWithMeta(`users/${targetLeader.linkedUid}/memberships/${input.churchId}`, rawToken),
      ]);
      if (memberDocSnap) {
        writes.push({
          relativePath: `churches/${input.churchId}/members/${targetLeader.linkedUid}`,
          data: {
            permanentPosition: input.permanentPosition,
            appointedByUid: caller.uid,
          },
          timestampFields: ['updatedAt'],
          updateMaskFieldPaths: ['permanentPosition', 'appointedByUid', 'updatedAt'],
          precondition: memberDocSnap.updateTime
            ? { updateTime: memberDocSnap.updateTime }
            : { exists: true },
        });
      }
      if (userMembershipSnap) {
        writes.push({
          relativePath: `users/${targetLeader.linkedUid}/memberships/${input.churchId}`,
          data: {
            permanentPosition: input.permanentPosition,
          },
          timestampFields: ['updatedAt'],
          updateMaskFieldPaths: ['permanentPosition', 'updatedAt'],
          precondition: userMembershipSnap.updateTime
            ? { updateTime: userMembershipSnap.updateTime }
            : { exists: true },
        });
      }
    }
    await restCommitWrites(writes, rawToken);
  }

  return { leaderId: input.leaderId, permanentPosition: input.permanentPosition };
}

export async function createTemporaryAppointmentOnServer(
  caller: VerifiedCaller,
  rawBody: unknown,
  rawToken: string
): Promise<LeadershipAppointment> {
  if (!caller.emailVerified) {
    throw new OnboardingApiError(403, 'EMAIL_NOT_VERIFIED', 'Verified email is required.');
  }
  const parsed = appointmentCreateSchema.safeParse(rawBody);
  if (!parsed.success) {
    throw new OnboardingApiError(400, 'VALIDATION_ERROR', parsed.error.issues[0]?.message || 'Invalid appointment data.');
  }

  const input = parsed.data;
  const appointmentId = `appt-${crypto.randomUUID().slice(0, 10)}`;
  const auditId = `audit-${crypto.randomUUID().slice(0, 12)}`;
  const nowIso = new Date().toISOString();
  let createdAppointment: LeadershipAppointment | null = null;

  try {
    const adminDb = getAdminFirestore();
    const deniedQueue: Array<{ code: string; targetName: string; reason: string }> = [];

    await adminDb.runTransaction(async (tx) => {
      const memberRef = adminDb.doc(`churches/${input.churchId}/members/${caller.uid}`);
      const targetLeaderRef = adminDb.doc(`churches/${input.churchId}/leaders/${input.targetLeaderId}`);
      const servicesColRef = adminDb.collection(`churches/${input.churchId}/services`);
      const plansColRef = adminDb.collection(`churches/${input.churchId}/monthlyPlans`);
      const apptsColRef = adminDb.collection(`churches/${input.churchId}/appointments`);
      const delegationsColRef = adminDb.collection(`churches/${input.churchId}/delegations`);
      const selfLeaderQuery = adminDb
        .collection(`churches/${input.churchId}/leaders`)
        .where('linkedUid', '==', caller.uid)
        .limit(1);

      const [
        memberSnap,
        targetLeaderSnap,
        selfLeaderSnap,
        servicesSnap,
        plansSnap,
        apptsSnap,
        delegationsSnap,
      ] = await Promise.all([
        tx.get(memberRef),
        tx.get(targetLeaderRef),
        tx.get(selfLeaderQuery),
        tx.get(servicesColRef),
        tx.get(plansColRef),
        tx.get(apptsColRef),
        tx.get(delegationsColRef),
      ]);

      if (!memberSnap.exists || memberSnap.data()?.status !== 'Active') {
        throw new OnboardingApiError(403, 'NOT_CHURCH_MEMBER', 'Active church membership is required.');
      }
      if (!targetLeaderSnap.exists) {
        throw new OnboardingApiError(404, 'LEADER_NOT_FOUND', 'Target leader was not found.');
      }

      const actorMember = memberSnap.data() || {};
      const actorCtx: AuthoritativeMemberContext = {
        uid: caller.uid,
        churchId: input.churchId,
        displayName: String(actorMember.displayName || 'Church Leader'),
        permanentPosition: actorMember.permanentPosition as PermanentPosition,
        status: String(actorMember.status),
        leaderId: selfLeaderSnap.docs[0]?.id,
      };
      const targetLeader = { id: targetLeaderSnap.id, ...targetLeaderSnap.data() } as LeaderProfile;
      const allServices = servicesSnap.docs.map((d) => ({ id: d.id, ...d.data() } as WeeklyService));
      const allPlans = plansSnap.docs.map((d) => ({ id: d.id, ...d.data() } as MonthlyServicePlan));
      const allAppointments = apptsSnap.docs.map((d) => ({ id: d.id, ...d.data() } as LeadershipAppointment));
      const allDelegations = delegationsSnap.docs.map((d) => ({ id: d.id, ...d.data() } as DelegationRecord));

      const service = input.serviceId ? allServices.find((s) => s.id === input.serviceId) : undefined;
      const plan = input.planId
        ? allPlans.find((p) => p.id === input.planId)
        : service
        ? allPlans.find((p) => p.id === service.monthlyPlanId)
        : undefined;

      const check = evaluateAppointmentPolicy({
        actor: actorCtx,
        appointmentType: input.appointmentType,
        targetLeader,
        plan,
        service,
        allServices,
        appointments: allAppointments,
        delegations: allDelegations,
      });

      if (!check.allowed) {
        deniedQueue.push({
          code: check.code || 'APPOINTMENT_DENIED',
          targetName: targetLeader.fullName,
          reason: check.reason || 'Appointment denied.',
        });
        return;
      }

      const appointment: LeadershipAppointment = {
        id: appointmentId,
        churchId: input.churchId,
        appointmentType: input.appointmentType,
        targetLeaderId: targetLeader.id,
        targetLeaderName: targetLeader.fullName,
        targetUid: targetLeader.linkedUid || '',
        planId: plan?.id || input.planId || '',
        serviceId: service?.id || input.serviceId || '',
        month: input.month || plan?.month,
        year: input.year || plan?.year,
        delegatedWeeklyAuthority:
          input.appointmentType === TemporaryAppointmentType.MonthlyServiceLeader
            ? Boolean(input.delegatedWeeklyAuthority)
            : false,
        allowGuestAppointment:
          input.appointmentType === TemporaryAppointmentType.MonthlyServiceLeader
            ? Boolean(input.allowGuestAppointment)
            : false,
        appointedByUid: caller.uid,
        appointedByName: actorCtx.displayName,
        validFrom: input.validFrom,
        validUntil: input.validUntil || '',
        responsibilities: input.responsibilities || [],
        permissions: input.permissions || [],
        scopeLabel:
          input.scopeLabel ||
          service?.title ||
          (plan ? `${plan.month}/${plan.year} Monthly Plan` : 'Service Assignment'),
        status: 'Active',
        createdAt: nowIso,
        updatedAt: nowIso,
        createdByUid: caller.uid,
      };
      createdAppointment = appointment;

      const nowTs = FieldValue.serverTimestamp();
      tx.set(adminDb.doc(`churches/${input.churchId}/appointments/${appointmentId}`), {
        ...appointment,
        createdAt: nowTs,
        updatedAt: nowTs,
      });

      // Mark replaced appointments and keep plan/service access-control UID fields synchronized
      if (input.appointmentType === TemporaryAppointmentType.MonthlyServiceLeader && plan) {
        for (const existing of allAppointments) {
          if (
            existing.planId === plan.id &&
            existing.appointmentType === TemporaryAppointmentType.MonthlyServiceLeader &&
            existing.status === 'Active'
          ) {
            tx.update(adminDb.doc(`churches/${input.churchId}/appointments/${existing.id}`), {
              status: 'Replaced',
              updatedByUid: caller.uid,
              updatedAt: nowTs,
            });
          }
        }
        tx.update(adminDb.doc(`churches/${input.churchId}/monthlyPlans/${plan.id}`), {
          monthlyLeaderId: targetLeader.id,
          monthlyLeaderUid: targetLeader.linkedUid || '',
          delegatedWeeklyAuthority: appointment.delegatedWeeklyAuthority,
          allowGuestAppointmentByMonthlyLeader: appointment.allowGuestAppointment,
          updatedByUid: caller.uid,
          updatedAt: nowTs,
        });
      } else if (input.appointmentType === TemporaryAppointmentType.WeeklyServiceLeader && service) {
        for (const existing of allAppointments) {
          if (
            existing.serviceId === service.id &&
            existing.appointmentType === TemporaryAppointmentType.WeeklyServiceLeader &&
            existing.status === 'Active'
          ) {
            tx.update(adminDb.doc(`churches/${input.churchId}/appointments/${existing.id}`), {
              status: 'Replaced',
              updatedByUid: caller.uid,
              updatedAt: nowTs,
            });
          }
        }
        tx.update(adminDb.doc(`churches/${input.churchId}/services/${service.id}`), {
          weeklyLeaderId: targetLeader.id,
          weeklyLeaderUid: targetLeader.linkedUid || '',
          appointmentStatus: 'Confirmed',
          status: service.status === 'Draft' ? 'Scheduled' : service.status,
          updatedByUid: caller.uid,
          updatedAt: nowTs,
        });
      } else if (input.appointmentType === TemporaryAppointmentType.GuestLeader && service) {
        const nextGuestIds = Array.from(new Set([...(service.guestLeaderIds || []), targetLeader.id]));
        const nextGuestUids = Array.from(
          new Set([...(service.guestLeaderUids || []), ...(targetLeader.linkedUid ? [targetLeader.linkedUid] : [])])
        );
        tx.update(adminDb.doc(`churches/${input.churchId}/services/${service.id}`), {
          guestLeaderIds: nextGuestIds,
          guestLeaderUids: nextGuestUids,
          updatedByUid: caller.uid,
          updatedAt: nowTs,
        });
      }

      tx.set(adminDb.doc(`churches/${input.churchId}/auditLogs/${auditId}`), {
        id: auditId,
        churchId: input.churchId,
        action: 'APPOINTMENT_CREATED',
        actorUid: caller.uid,
        targetCollection: 'appointments',
        targetRecordId: appointmentId,
        targetUid: targetLeader.linkedUid || '',
        summary: `Appointed ${targetLeader.fullName} as ${input.appointmentType} (${appointment.scopeLabel}).`,
        createdAt: nowTs,
      });
    });

    if (deniedQueue.length > 0) {
      const denial = deniedQueue[0];
      await recordDeniedAttempt(
        input.churchId,
        caller.uid,
        'appointments',
        input.serviceId || input.planId || input.targetLeaderId,
        `Denied ${input.appointmentType} appointment for ${denial.targetName}: ${denial.reason}`,
        rawToken
      );
      throw new OnboardingApiError(403, denial.code, denial.reason);
    }

    if (!createdAppointment) {
      throw new OnboardingApiError(500, 'INTERNAL_ERROR', 'Failed to persist appointment.');
    }
    return createdAppointment;
  } catch (err) {
    if (err instanceof OnboardingApiError) throw err;
    if (!isAdminIamUnavailable(err)) throw err;

    const ctx = await loadChurchAuthorityContextViaRest(input.churchId, caller.uid, rawToken);
    const targetLeader = ctx.leaders.find((l) => l.id === input.targetLeaderId);
    if (!targetLeader) {
      throw new OnboardingApiError(404, 'LEADER_NOT_FOUND', 'Target leader was not found.');
    }

    const service = input.serviceId ? ctx.services.find((s) => s.id === input.serviceId) : undefined;
    const plan = input.planId
      ? ctx.plans.find((p) => p.id === input.planId)
      : service
      ? ctx.plans.find((p) => p.id === service.monthlyPlanId)
      : undefined;

    const check = evaluateAppointmentPolicy({
      actor: ctx.member,
      appointmentType: input.appointmentType,
      targetLeader,
      plan,
      service,
      allServices: ctx.services,
      appointments: ctx.appointments,
      delegations: ctx.delegations,
    });

    if (!check.allowed) {
      await recordDeniedAttempt(
        input.churchId,
        caller.uid,
        'appointments',
        input.serviceId || input.planId || input.targetLeaderId,
        `Denied ${input.appointmentType} appointment for ${targetLeader.fullName}: ${check.reason}`,
        rawToken
      );
      throw new OnboardingApiError(403, check.code || 'APPOINTMENT_DENIED', check.reason || 'Appointment denied.');
    }

    const appointment: LeadershipAppointment = {
      id: appointmentId,
      churchId: input.churchId,
      appointmentType: input.appointmentType,
      targetLeaderId: targetLeader.id,
      targetLeaderName: targetLeader.fullName,
      targetUid: targetLeader.linkedUid || '',
      planId: plan?.id || input.planId || '',
      serviceId: service?.id || input.serviceId || '',
      month: input.month || plan?.month,
      year: input.year || plan?.year,
      delegatedWeeklyAuthority:
        input.appointmentType === TemporaryAppointmentType.MonthlyServiceLeader
          ? Boolean(input.delegatedWeeklyAuthority)
          : false,
      allowGuestAppointment:
        input.appointmentType === TemporaryAppointmentType.MonthlyServiceLeader
          ? Boolean(input.allowGuestAppointment)
          : false,
      appointedByUid: caller.uid,
      appointedByName: ctx.member.displayName,
      validFrom: input.validFrom,
      validUntil: input.validUntil || '',
      responsibilities: input.responsibilities || [],
      permissions: input.permissions || [],
      scopeLabel:
        input.scopeLabel ||
        service?.title ||
        (plan ? `${plan.month}/${plan.year} Monthly Plan` : 'Service Assignment'),
      status: 'Active',
      createdAt: nowIso,
      updatedAt: nowIso,
      createdByUid: caller.uid,
    };

    const restWrites: Array<{
      relativePath: string;
      data: Record<string, unknown>;
      timestampFields: string[];
      updateMaskFieldPaths?: string[];
      precondition?: { exists?: boolean; updateTime?: string };
    }> = [
      {
        relativePath: `churches/${input.churchId}/appointments/${appointmentId}`,
        data: appointment as unknown as Record<string, unknown>,
        timestampFields: ['createdAt', 'updatedAt'],
        precondition: { exists: false },
      },
      {
        relativePath: `churches/${input.churchId}/auditLogs/${auditId}`,
        data: {
          id: auditId,
          churchId: input.churchId,
          action: 'APPOINTMENT_CREATED',
          actorUid: caller.uid,
          targetCollection: 'appointments',
          targetRecordId: appointmentId,
          targetUid: targetLeader.linkedUid || '',
          summary: `Appointed ${targetLeader.fullName} as ${input.appointmentType} (${appointment.scopeLabel}).`,
        },
        timestampFields: ['createdAt'],
        precondition: { exists: false },
      },
    ];

    if (input.appointmentType === TemporaryAppointmentType.MonthlyServiceLeader && plan) {
      for (const existing of ctx.appointments) {
        if (
          existing.planId === plan.id &&
          existing.appointmentType === TemporaryAppointmentType.MonthlyServiceLeader &&
          existing.status === 'Active'
        ) {
          restWrites.push({
            relativePath: `churches/${input.churchId}/appointments/${existing.id}`,
            data: {
              ...existing,
              status: 'Replaced',
              updatedByUid: caller.uid,
            },
            timestampFields: ['updatedAt'],
            updateMaskFieldPaths: ['status', 'updatedByUid', 'updatedAt'],
            precondition: { exists: true },
          });
        }
      }
      const planMeta = await restGetDocumentWithMeta(
        `churches/${input.churchId}/monthlyPlans/${plan.id}`,
        rawToken
      );
      if (planMeta) {
        restWrites.push({
          relativePath: `churches/${input.churchId}/monthlyPlans/${plan.id}`,
          data: {
            ...planMeta.data,
            monthlyLeaderId: targetLeader.id,
            monthlyLeaderUid: targetLeader.linkedUid || '',
            delegatedWeeklyAuthority: appointment.delegatedWeeklyAuthority,
            allowGuestAppointmentByMonthlyLeader: appointment.allowGuestAppointment,
            updatedByUid: caller.uid,
          },
          timestampFields: ['updatedAt'],
          updateMaskFieldPaths: [
            'monthlyLeaderId',
            'monthlyLeaderUid',
            'delegatedWeeklyAuthority',
            'allowGuestAppointmentByMonthlyLeader',
            'updatedByUid',
            'updatedAt',
          ],
          precondition: planMeta.updateTime ? { updateTime: planMeta.updateTime } : { exists: true },
        });
      }
    } else if (input.appointmentType === TemporaryAppointmentType.WeeklyServiceLeader && service) {
      for (const existing of ctx.appointments) {
        if (
          existing.serviceId === service.id &&
          existing.appointmentType === TemporaryAppointmentType.WeeklyServiceLeader &&
          existing.status === 'Active'
        ) {
          restWrites.push({
            relativePath: `churches/${input.churchId}/appointments/${existing.id}`,
            data: {
              ...existing,
              status: 'Replaced',
              updatedByUid: caller.uid,
            },
            timestampFields: ['updatedAt'],
            updateMaskFieldPaths: ['status', 'updatedByUid', 'updatedAt'],
            precondition: { exists: true },
          });
        }
      }
      const svcMeta = await restGetDocumentWithMeta(
        `churches/${input.churchId}/services/${service.id}`,
        rawToken
      );
      if (svcMeta) {
        const currentSvc = svcMeta.data as unknown as WeeklyService;
        restWrites.push({
          relativePath: `churches/${input.churchId}/services/${service.id}`,
          data: {
            ...currentSvc,
            weeklyLeaderId: targetLeader.id,
            weeklyLeaderUid: targetLeader.linkedUid || '',
            appointmentStatus: 'Confirmed',
            status: currentSvc.status === 'Draft' ? 'Scheduled' : currentSvc.status,
            updatedByUid: caller.uid,
          },
          timestampFields: ['updatedAt'],
          updateMaskFieldPaths: [
            'weeklyLeaderId',
            'weeklyLeaderUid',
            'appointmentStatus',
            'status',
            'updatedByUid',
            'updatedAt',
          ],
          precondition: svcMeta.updateTime ? { updateTime: svcMeta.updateTime } : { exists: true },
        });
      }
    } else if (input.appointmentType === TemporaryAppointmentType.GuestLeader && service) {
      const svcMeta = await restGetDocumentWithMeta(
        `churches/${input.churchId}/services/${service.id}`,
        rawToken
      );
      if (svcMeta) {
        const currentSvc = svcMeta.data as unknown as WeeklyService;
        const nextGuestIds = Array.from(new Set([...(currentSvc.guestLeaderIds || []), targetLeader.id]));
        const nextGuestUids = Array.from(
          new Set([
            ...(currentSvc.guestLeaderUids || []),
            ...(targetLeader.linkedUid ? [targetLeader.linkedUid] : []),
          ])
        );
        restWrites.push({
          relativePath: `churches/${input.churchId}/services/${service.id}`,
          data: {
            ...currentSvc,
            guestLeaderIds: nextGuestIds,
            guestLeaderUids: nextGuestUids,
            updatedByUid: caller.uid,
          },
          timestampFields: ['updatedAt'],
          updateMaskFieldPaths: ['guestLeaderIds', 'guestLeaderUids', 'updatedByUid', 'updatedAt'],
          precondition: svcMeta.updateTime ? { updateTime: svcMeta.updateTime } : { exists: true },
        });
      }
    }

    await restCommitWrites(restWrites, rawToken);

    return appointment;
  }
}

export async function updateAppointmentStatusOnServer(
  caller: VerifiedCaller,
  rawParams: {
    churchId: string;
    appointmentId: string;
    status: Extract<AppointmentScopeStatus, 'Cancelled' | 'Revoked' | 'Completed'>;
    reason?: string;
  },
  rawToken: string
): Promise<{ appointmentId: string; status: AppointmentScopeStatus }> {
  if (!caller.emailVerified) {
    throw new OnboardingApiError(403, 'EMAIL_NOT_VERIFIED', 'Verified email is required.');
  }
  const parsed = appointmentStatusUpdateSchema.safeParse(rawParams);
  if (!parsed.success) {
    throw new OnboardingApiError(
      400,
      'VALIDATION_ERROR',
      parsed.error.issues[0]?.message || 'Invalid appointment status update payload.'
    );
  }

  const { churchId, appointmentId, status, reason } = parsed.data;
  const todayIso = new Date().toISOString().slice(0, 10);
  const auditId = `audit-${crypto.randomUUID().slice(0, 12)}`;

  const buildPatch = () => ({
    status,
    updatedByUid: caller.uid,
    ...(status === 'Revoked'
      ? {
          delegatedWeeklyAuthority: false,
          allowGuestAppointment: false,
          revokedAt: todayIso,
          revokedByUid: caller.uid,
          revocationReason: reason.slice(0, 280),
        }
      : {}),
    ...(status === 'Cancelled'
      ? {
          delegatedWeeklyAuthority: false,
          allowGuestAppointment: false,
          cancelledAt: todayIso,
          cancelledByUid: caller.uid,
          cancellationReason: reason.slice(0, 280),
        }
      : {}),
  });

  try {
    const adminDb = getAdminFirestore();
    let deniedMessage: string | null = null;

    await adminDb.runTransaction(async (tx) => {
      const memberRef = adminDb.doc(`churches/${churchId}/members/${caller.uid}`);
      const apptRef = adminDb.doc(`churches/${churchId}/appointments/${appointmentId}`);
      const selfLeaderQuery = adminDb
        .collection(`churches/${churchId}/leaders`)
        .where('linkedUid', '==', caller.uid)
        .limit(1);

      const [memberSnap, apptSnap, selfLeaderSnap, plansSnap, apptsSnap, delegationsSnap] =
        await Promise.all([
          tx.get(memberRef),
          tx.get(apptRef),
          tx.get(selfLeaderQuery),
          tx.get(adminDb.collection(`churches/${churchId}/monthlyPlans`)),
          tx.get(adminDb.collection(`churches/${churchId}/appointments`)),
          tx.get(adminDb.collection(`churches/${churchId}/delegations`)),
        ]);

      if (!memberSnap.exists || memberSnap.data()?.status !== 'Active') {
        throw new OnboardingApiError(403, 'NOT_CHURCH_MEMBER', 'Active church membership is required.');
      }
      if (!apptSnap.exists) {
        throw new OnboardingApiError(404, 'APPOINTMENT_NOT_FOUND', 'Appointment record was not found.');
      }

      const existingAppt = { id: apptSnap.id, ...apptSnap.data() } as LeadershipAppointment;
      if (existingAppt.status !== 'Active') {
        throw new OnboardingApiError(
          409,
          'APPOINTMENT_ALREADY_CLOSED',
          `Cannot modify appointment that is already ${existingAppt.status}.`
        );
      }

      const serviceRef = existingAppt.serviceId
        ? adminDb.doc(`churches/${churchId}/services/${existingAppt.serviceId}`)
        : null;
      const serviceSnap = serviceRef ? await tx.get(serviceRef) : null;

      const actorMember = memberSnap.data() || {};
      const actorPosition = actorMember.permanentPosition as PermanentPosition;
      const allPlans = plansSnap.docs.map((d) => ({ id: d.id, ...d.data() } as MonthlyServicePlan));
      const allAppointments = apptsSnap.docs.map((d) => ({ id: d.id, ...d.data() } as LeadershipAppointment));
      const allDelegations = delegationsSnap.docs.map((d) => ({ id: d.id, ...d.data() } as DelegationRecord));
      const plan = existingAppt.planId ? allPlans.find((p) => p.id === existingAppt.planId) : undefined;

      const isOverseer = actorPosition === PermanentPosition.ChurchOverseer;
      const isAuthorizedMonthly =
        (existingAppt.appointmentType === TemporaryAppointmentType.WeeklyServiceLeader &&
          canAppointWeeklyLeaderInScope({
            permanentPosition: actorPosition,
            uid: caller.uid,
            leaderId: selfLeaderSnap.docs[0]?.id,
            plan,
            appointments: allAppointments,
            delegations: allDelegations,
          })) ||
        (existingAppt.appointmentType === TemporaryAppointmentType.GuestLeader &&
          canAppointGuestLeaderInScope({
            permanentPosition: actorPosition,
            uid: caller.uid,
            leaderId: selfLeaderSnap.docs[0]?.id,
            plan,
            appointments: allAppointments,
            delegations: allDelegations,
          }));

      if (!isOverseer && !isAuthorizedMonthly) {
        deniedMessage = `Denied changing appointment ${appointmentId} status to ${status}.`;
        return;
      }

      const nowTs = FieldValue.serverTimestamp();
      const patch = buildPatch();
      tx.update(apptRef, { ...patch, updatedAt: nowTs });

      // Clear linked plan/service assignment & UID access fields immediately on Revoked/Cancelled
      if (status !== 'Completed') {
        if (
          existingAppt.appointmentType === TemporaryAppointmentType.MonthlyServiceLeader &&
          plan &&
          plan.monthlyLeaderId === existingAppt.targetLeaderId
        ) {
          tx.update(adminDb.doc(`churches/${churchId}/monthlyPlans/${plan.id}`), {
            monthlyLeaderId: '',
            monthlyLeaderUid: '',
            delegatedWeeklyAuthority: false,
            allowGuestAppointmentByMonthlyLeader: false,
            updatedByUid: caller.uid,
            updatedAt: nowTs,
          });
        } else if (
          existingAppt.appointmentType === TemporaryAppointmentType.WeeklyServiceLeader &&
          serviceSnap?.exists
        ) {
          const svc = serviceSnap.data() as WeeklyService;
          if (svc.weeklyLeaderId === existingAppt.targetLeaderId) {
            tx.update(serviceRef!, {
              weeklyLeaderId: '',
              weeklyLeaderUid: '',
              appointmentStatus: 'Unassigned',
              updatedByUid: caller.uid,
              updatedAt: nowTs,
            });
          }
        } else if (
          existingAppt.appointmentType === TemporaryAppointmentType.GuestLeader &&
          serviceSnap?.exists
        ) {
          const svc = serviceSnap.data() as WeeklyService;
          tx.update(serviceRef!, {
            guestLeaderIds: (svc.guestLeaderIds || []).filter((id) => id !== existingAppt.targetLeaderId),
            guestLeaderUids: (svc.guestLeaderUids || []).filter((uid) => uid !== existingAppt.targetUid),
            updatedByUid: caller.uid,
            updatedAt: nowTs,
          });
        }
      }

      tx.set(adminDb.doc(`churches/${churchId}/auditLogs/${auditId}`), {
        id: auditId,
        churchId,
        action:
          status === 'Revoked'
            ? 'APPOINTMENT_REVOKED'
            : status === 'Cancelled'
            ? 'APPOINTMENT_CANCELLED'
            : 'APPOINTMENT_COMPLETED',
        actorUid: caller.uid,
        targetCollection: 'appointments',
        targetRecordId: appointmentId,
        targetUid: existingAppt.targetUid || '',
        summary: `Marked ${existingAppt.appointmentType} for ${existingAppt.targetLeaderName} as ${status}${reason ? `: ${reason.slice(0, 140)}` : '.'}`,
        createdAt: nowTs,
      });
    });

    if (deniedMessage) {
      await recordDeniedAttempt(churchId, caller.uid, 'appointments', appointmentId, deniedMessage, rawToken);
      throw new OnboardingApiError(
        403,
        'APPOINTMENT_UPDATE_DENIED',
        'Insufficient authority to update this appointment.'
      );
    }
  } catch (err) {
    if (err instanceof OnboardingApiError) throw err;
    if (!isAdminIamUnavailable(err)) throw err;

    const ctx = await loadChurchAuthorityContextViaRest(churchId, caller.uid, rawToken);
    const apptSnap = await restGetDocumentWithMeta(
      `churches/${churchId}/appointments/${appointmentId}`,
      rawToken
    );
    if (!apptSnap) {
      throw new OnboardingApiError(404, 'APPOINTMENT_NOT_FOUND', 'Appointment record was not found.');
    }
    const existingAppt = apptSnap.data as unknown as LeadershipAppointment;
    if (existingAppt.status !== 'Active') {
      throw new OnboardingApiError(
        409,
        'APPOINTMENT_ALREADY_CLOSED',
        `Cannot modify appointment that is already ${existingAppt.status}.`
      );
    }

    const plan = existingAppt.planId ? ctx.plans.find((p) => p.id === existingAppt.planId) : undefined;
    const isOverseer = ctx.member.permanentPosition === PermanentPosition.ChurchOverseer;
    const isAuthorizedMonthly =
      (existingAppt.appointmentType === TemporaryAppointmentType.WeeklyServiceLeader &&
        canAppointWeeklyLeaderInScope({
          permanentPosition: ctx.member.permanentPosition,
          uid: ctx.member.uid,
          leaderId: ctx.member.leaderId,
          plan,
          appointments: ctx.appointments,
          delegations: ctx.delegations,
        })) ||
      (existingAppt.appointmentType === TemporaryAppointmentType.GuestLeader &&
        canAppointGuestLeaderInScope({
          permanentPosition: ctx.member.permanentPosition,
          uid: ctx.member.uid,
          leaderId: ctx.member.leaderId,
          plan,
          appointments: ctx.appointments,
          delegations: ctx.delegations,
        }));

    if (!isOverseer && !isAuthorizedMonthly) {
      await recordDeniedAttempt(
        churchId,
        caller.uid,
        'appointments',
        appointmentId,
        `Denied changing appointment ${appointmentId} status to ${status}.`,
        rawToken
      );
      throw new OnboardingApiError(403, 'APPOINTMENT_UPDATE_DENIED', 'Insufficient authority to update this appointment.');
    }

    const patch = buildPatch();
    const writes: Array<{
      relativePath: string;
      data: Record<string, unknown>;
      timestampFields: string[];
      updateMaskFieldPaths?: string[];
      precondition?: { exists?: boolean; updateTime?: string };
    }> = [
      {
        relativePath: `churches/${churchId}/appointments/${appointmentId}`,
        data: { ...existingAppt, ...patch },
        timestampFields: ['updatedAt'],
        updateMaskFieldPaths: [...Object.keys(patch), 'updatedAt'],
        precondition: apptSnap.updateTime ? { updateTime: apptSnap.updateTime } : { exists: true },
      },
      {
        relativePath: `churches/${churchId}/auditLogs/${auditId}`,
        data: {
          id: auditId,
          churchId,
          action:
            status === 'Revoked'
              ? 'APPOINTMENT_REVOKED'
              : status === 'Cancelled'
              ? 'APPOINTMENT_CANCELLED'
              : 'APPOINTMENT_COMPLETED',
          actorUid: caller.uid,
          targetCollection: 'appointments',
          targetRecordId: appointmentId,
          targetUid: existingAppt.targetUid || '',
          summary: `Marked ${existingAppt.appointmentType} for ${existingAppt.targetLeaderName} as ${status}${reason ? `: ${reason.slice(0, 140)}` : '.'}`,
        },
        timestampFields: ['createdAt'],
        precondition: { exists: false },
      },
    ];

    if (status !== 'Completed') {
      if (existingAppt.appointmentType === TemporaryAppointmentType.MonthlyServiceLeader && existingAppt.planId) {
        const planSnap = await restGetDocumentWithMeta(
          `churches/${churchId}/monthlyPlans/${existingAppt.planId}`,
          rawToken
        );
        if (planSnap && planSnap.data.monthlyLeaderId === existingAppt.targetLeaderId) {
          writes.push({
            relativePath: `churches/${churchId}/monthlyPlans/${existingAppt.planId}`,
            data: {
              ...planSnap.data,
              monthlyLeaderId: '',
              monthlyLeaderUid: '',
              delegatedWeeklyAuthority: false,
              allowGuestAppointmentByMonthlyLeader: false,
              updatedByUid: caller.uid,
            },
            timestampFields: ['updatedAt'],
            updateMaskFieldPaths: [
              'monthlyLeaderId',
              'monthlyLeaderUid',
              'delegatedWeeklyAuthority',
              'allowGuestAppointmentByMonthlyLeader',
              'updatedByUid',
              'updatedAt',
            ],
            precondition: planSnap.updateTime ? { updateTime: planSnap.updateTime } : { exists: true },
          });
        }
      } else if (existingAppt.serviceId) {
        const svcSnap = await restGetDocumentWithMeta(
          `churches/${churchId}/services/${existingAppt.serviceId}`,
          rawToken
        );
        if (svcSnap) {
          const svc = svcSnap.data as unknown as WeeklyService;
          if (
            existingAppt.appointmentType === TemporaryAppointmentType.WeeklyServiceLeader &&
            svc.weeklyLeaderId === existingAppt.targetLeaderId
          ) {
            writes.push({
              relativePath: `churches/${churchId}/services/${existingAppt.serviceId}`,
              data: {
                ...svc,
                weeklyLeaderId: '',
                weeklyLeaderUid: '',
                appointmentStatus: 'Unassigned',
                updatedByUid: caller.uid,
              },
              timestampFields: ['updatedAt'],
              updateMaskFieldPaths: [
                'weeklyLeaderId',
                'weeklyLeaderUid',
                'appointmentStatus',
                'updatedByUid',
                'updatedAt',
              ],
              precondition: svcSnap.updateTime ? { updateTime: svcSnap.updateTime } : { exists: true },
            });
          } else if (existingAppt.appointmentType === TemporaryAppointmentType.GuestLeader) {
            writes.push({
              relativePath: `churches/${churchId}/services/${existingAppt.serviceId}`,
              data: {
                ...svc,
                guestLeaderIds: (svc.guestLeaderIds || []).filter((id) => id !== existingAppt.targetLeaderId),
                guestLeaderUids: (svc.guestLeaderUids || []).filter((uid) => uid !== existingAppt.targetUid),
                updatedByUid: caller.uid,
              },
              timestampFields: ['updatedAt'],
              updateMaskFieldPaths: ['guestLeaderIds', 'guestLeaderUids', 'updatedByUid', 'updatedAt'],
              precondition: svcSnap.updateTime ? { updateTime: svcSnap.updateTime } : { exists: true },
            });
          }
        }
      }
    }

    await restCommitWrites(writes, rawToken);
  }

  return { appointmentId, status };
}

export async function createDelegationOnServer(
  caller: VerifiedCaller,
  rawBody: unknown,
  rawToken: string
): Promise<DelegationRecord> {
  if (!caller.emailVerified) {
    throw new OnboardingApiError(403, 'EMAIL_NOT_VERIFIED', 'Verified email is required.');
  }
  const parsed = delegationCreateSchema.safeParse(rawBody);
  if (!parsed.success) {
    throw new OnboardingApiError(400, 'VALIDATION_ERROR', parsed.error.issues[0]?.message || 'Invalid delegation details.');
  }

  const input = parsed.data;
  const delegationId = `del-${crypto.randomUUID().slice(0, 10)}`;
  const auditId = `audit-${crypto.randomUUID().slice(0, 12)}`;
  const nowIso = new Date().toISOString();
  let createdDelegation: DelegationRecord | null = null;

  try {
    const adminDb = getAdminFirestore();
    const deniedQueue: Array<{ code: string; targetName: string; reason: string }> = [];

    await adminDb.runTransaction(async (tx) => {
      const memberRef = adminDb.doc(`churches/${input.churchId}/members/${caller.uid}`);
      const delegateeLeaderRef = adminDb.doc(`churches/${input.churchId}/leaders/${input.delegateeLeaderId}`);
      const selfLeaderQuery = adminDb
        .collection(`churches/${input.churchId}/leaders`)
        .where('linkedUid', '==', caller.uid)
        .limit(1);
      const delegationsColRef = adminDb.collection(`churches/${input.churchId}/delegations`);

      const scopeDocRef =
        input.scopeType === 'Monthly Cycle' && input.scopeId
          ? adminDb.doc(`churches/${input.churchId}/monthlyPlans/${input.scopeId}`)
          : input.scopeType === 'Service' && input.scopeId
          ? adminDb.doc(`churches/${input.churchId}/services/${input.scopeId}`)
          : input.scopeType === 'Ministry Group' && input.scopeId
          ? adminDb.doc(`churches/${input.churchId}/groups/${input.scopeId}`)
          : null;

      const [memberSnap, delegateeLeaderSnap, selfLeaderSnap, delegationsSnap, scopeSnap] =
        await Promise.all([
          tx.get(memberRef),
          tx.get(delegateeLeaderRef),
          tx.get(selfLeaderQuery),
          tx.get(delegationsColRef),
          scopeDocRef ? tx.get(scopeDocRef) : Promise.resolve(null),
        ]);

      if (!memberSnap.exists || memberSnap.data()?.status !== 'Active') {
        throw new OnboardingApiError(403, 'NOT_CHURCH_MEMBER', 'Active church membership is required.');
      }
      if (!delegateeLeaderSnap.exists) {
        throw new OnboardingApiError(404, 'LEADER_NOT_FOUND', 'Delegatee leader profile was not found.');
      }

      const delegateeLeader = {
        id: delegateeLeaderSnap.id,
        ...delegateeLeaderSnap.data(),
      } as LeaderProfile;

      let delegateeMemberStatus: string | undefined;
      if (delegateeLeader.linkedUid) {
        const dmSnap = await tx.get(
          adminDb.doc(`churches/${input.churchId}/members/${delegateeLeader.linkedUid}`)
        );
        if (!dmSnap.exists) {
          throw new OnboardingApiError(
            403,
            'DELEGATEE_NOT_MEMBER',
            'Delegatee is not a verified member of this church workspace.'
          );
        }
        delegateeMemberStatus = String(dmSnap.data()?.status || '');
      }

      const actorMember = memberSnap.data() || {};
      const actorCtx: AuthoritativeMemberContext = {
        uid: caller.uid,
        churchId: input.churchId,
        displayName: String(actorMember.displayName || 'Church Leader'),
        permanentPosition: actorMember.permanentPosition as PermanentPosition,
        status: String(actorMember.status),
        leaderId: selfLeaderSnap.docs[0]?.id,
      };
      const allDelegations = delegationsSnap.docs.map(
        (d) => ({ id: d.id, ...d.data() } as DelegationRecord)
      );

      const isOverseer = actorCtx.permanentPosition === PermanentPosition.ChurchOverseer;
      const overseerApprovedSubdelegation = isOverseer && Boolean(input.overseerApprovedSubdelegation);
      const canSubdelegate = overseerApprovedSubdelegation && Boolean(input.canSubdelegate);

      const check = evaluateDelegationPolicy({
        actor: actorCtx,
        delegateeLeader,
        delegateeMemberStatus,
        authorities: input.authorities as DelegatedAuthority[],
        scopeType: input.scopeType,
        scopeId: input.scopeId,
        expiryDate: input.expiryDate,
        scopeExistsInChurch: scopeDocRef ? Boolean(scopeSnap?.exists) : true,
        canSubdelegate,
        overseerApprovedSubdelegation,
        delegations: allDelegations,
      });

      if (!check.allowed) {
        deniedQueue.push({
          code: check.code || 'DELEGATION_DENIED',
          targetName: delegateeLeader.fullName,
          reason: check.reason || 'Delegation denied.',
        });
        return;
      }

      const delegation: DelegationRecord = {
        id: delegationId,
        churchId: input.churchId,
        delegatorLeaderId: actorCtx.leaderId || caller.uid,
        delegatorUid: caller.uid,
        delegatorName: actorCtx.displayName,
        delegateeLeaderId: delegateeLeader.id,
        delegateeUid: delegateeLeader.linkedUid || '',
        delegateeName: delegateeLeader.fullName,
        authority: input.authorities[0],
        authorities: input.authorities as DelegatedAuthority[],
        scopeType: input.scopeType,
        scopeId: input.scopeId || '',
        scopeLabel: input.scopeLabel,
        startDate: input.startDate,
        expiryDate: input.expiryDate,
        status: 'Active',
        canSubdelegate,
        overseerApprovedSubdelegation,
        notes: input.notes || '',
        createdAt: nowIso,
        updatedAt: nowIso,
        createdByUid: caller.uid,
      };
      createdDelegation = delegation;

      const nowTs = FieldValue.serverTimestamp();
      tx.set(adminDb.doc(`churches/${input.churchId}/delegations/${delegationId}`), {
        ...delegation,
        createdAt: nowTs,
        updatedAt: nowTs,
      });
      tx.set(adminDb.doc(`churches/${input.churchId}/auditLogs/${auditId}`), {
        id: auditId,
        churchId: input.churchId,
        action: 'DELEGATION_CREATED',
        actorUid: caller.uid,
        targetCollection: 'delegations',
        targetRecordId: delegationId,
        targetUid: delegateeLeader.linkedUid || '',
        summary: `Delegated ${input.authorities.join(', ')} to ${delegateeLeader.fullName} (${input.scopeLabel}, ${input.startDate} to ${input.expiryDate}).`,
        createdAt: nowTs,
      });
    });

    if (deniedQueue.length > 0) {
      const denial = deniedQueue[0];
      await recordDeniedAttempt(
        input.churchId,
        caller.uid,
        'delegations',
        input.delegateeLeaderId,
        `Denied delegation to ${denial.targetName}: ${denial.reason}`,
        rawToken
      );
      throw new OnboardingApiError(403, denial.code, denial.reason);
    }

    if (!createdDelegation) {
      throw new OnboardingApiError(500, 'INTERNAL_ERROR', 'Failed to create delegation.');
    }
    return createdDelegation;
  } catch (err) {
    if (err instanceof OnboardingApiError) throw err;
    if (!isAdminIamUnavailable(err)) throw err;

    const ctx = await loadChurchAuthorityContextViaRest(input.churchId, caller.uid, rawToken);
    const delegateeLeader = ctx.leaders.find((l) => l.id === input.delegateeLeaderId);
    if (!delegateeLeader) {
      throw new OnboardingApiError(404, 'LEADER_NOT_FOUND', 'Delegatee leader profile was not found.');
    }

    let delegateeMemberStatus: string | undefined;
    if (delegateeLeader.linkedUid) {
      const dmDoc = await restGetDocument(
        `churches/${input.churchId}/members/${delegateeLeader.linkedUid}`,
        rawToken
      );
      if (!dmDoc) {
        throw new OnboardingApiError(
          403,
          'DELEGATEE_NOT_MEMBER',
          'Delegatee is not a verified member of this church workspace.'
        );
      }
      delegateeMemberStatus = String(dmDoc.status || '');
    }

    const scopeExistsInChurch =
      input.scopeType === 'Church-wide'
        ? true
        : input.scopeType === 'Monthly Cycle'
        ? ctx.plans.some((p) => p.id === input.scopeId)
        : input.scopeType === 'Service'
        ? ctx.services.some((s) => s.id === input.scopeId)
        : ctx.groups.some((g) => g.id === input.scopeId);

    const isOverseer = ctx.member.permanentPosition === PermanentPosition.ChurchOverseer;
    const overseerApprovedSubdelegation = isOverseer && Boolean(input.overseerApprovedSubdelegation);
    const canSubdelegate = overseerApprovedSubdelegation && Boolean(input.canSubdelegate);

    const check = evaluateDelegationPolicy({
      actor: ctx.member,
      delegateeLeader,
      delegateeMemberStatus,
      authorities: input.authorities as DelegatedAuthority[],
      scopeType: input.scopeType,
      scopeId: input.scopeId,
      expiryDate: input.expiryDate,
      scopeExistsInChurch,
      canSubdelegate,
      overseerApprovedSubdelegation,
      delegations: ctx.delegations,
    });

    if (!check.allowed) {
      await recordDeniedAttempt(
        input.churchId,
        caller.uid,
        'delegations',
        input.delegateeLeaderId,
        `Denied delegation to ${delegateeLeader.fullName}: ${check.reason}`,
        rawToken
      );
      throw new OnboardingApiError(403, check.code || 'DELEGATION_DENIED', check.reason || 'Delegation denied.');
    }

    const delegation: DelegationRecord = {
      id: delegationId,
      churchId: input.churchId,
      delegatorLeaderId: ctx.member.leaderId || caller.uid,
      delegatorUid: caller.uid,
      delegatorName: ctx.member.displayName,
      delegateeLeaderId: delegateeLeader.id,
      delegateeUid: delegateeLeader.linkedUid || '',
      delegateeName: delegateeLeader.fullName,
      authority: input.authorities[0],
      authorities: input.authorities as DelegatedAuthority[],
      scopeType: input.scopeType,
      scopeId: input.scopeId || '',
      scopeLabel: input.scopeLabel,
      startDate: input.startDate,
      expiryDate: input.expiryDate,
      status: 'Active',
      canSubdelegate,
      overseerApprovedSubdelegation,
      notes: input.notes || '',
      createdAt: nowIso,
      updatedAt: nowIso,
      createdByUid: caller.uid,
    };

    await restCommitWrites(
      [
        {
          relativePath: `churches/${input.churchId}/delegations/${delegationId}`,
          data: delegation as unknown as Record<string, unknown>,
          timestampFields: ['createdAt', 'updatedAt'],
          precondition: { exists: false },
        },
        {
          relativePath: `churches/${input.churchId}/auditLogs/${auditId}`,
          data: {
            id: auditId,
            churchId: input.churchId,
            action: 'DELEGATION_CREATED',
            actorUid: caller.uid,
            targetCollection: 'delegations',
            targetRecordId: delegationId,
            targetUid: delegateeLeader.linkedUid || '',
            summary: `Delegated ${input.authorities.join(', ')} to ${delegateeLeader.fullName} (${input.scopeLabel}, ${input.startDate} to ${input.expiryDate}).`,
          },
          timestampFields: ['createdAt'],
          precondition: { exists: false },
        },
      ],
      rawToken
    );

    return delegation;
  }
}

export async function revokeDelegationOnServer(
  caller: VerifiedCaller,
  rawParams: { churchId: string; delegationId: string; reason?: string },
  rawToken: string
): Promise<{ delegationId: string; status: 'Revoked' }> {
  if (!caller.emailVerified) {
    throw new OnboardingApiError(403, 'EMAIL_NOT_VERIFIED', 'Verified email is required.');
  }
  const parsed = delegationRevokeSchema.safeParse(rawParams);
  if (!parsed.success) {
    throw new OnboardingApiError(
      400,
      'VALIDATION_ERROR',
      parsed.error.issues[0]?.message || 'Invalid delegation revocation payload.'
    );
  }

  const { churchId, delegationId, reason } = parsed.data;
  const todayIso = new Date().toISOString().slice(0, 10);
  const auditId = `audit-${crypto.randomUUID().slice(0, 12)}`;

  try {
    const adminDb = getAdminFirestore();
    let deniedMessage: string | null = null;

    await adminDb.runTransaction(async (tx) => {
      const memberRef = adminDb.doc(`churches/${churchId}/members/${caller.uid}`);
      const delegationRef = adminDb.doc(`churches/${churchId}/delegations/${delegationId}`);

      const [memberSnap, delegationSnap] = await Promise.all([tx.get(memberRef), tx.get(delegationRef)]);
      if (!memberSnap.exists || memberSnap.data()?.status !== 'Active') {
        throw new OnboardingApiError(403, 'NOT_CHURCH_MEMBER', 'Active church membership is required.');
      }
      if (!delegationSnap.exists) {
        throw new OnboardingApiError(404, 'DELEGATION_NOT_FOUND', 'Delegation record was not found.');
      }

      const existingDelegation = { id: delegationSnap.id, ...delegationSnap.data() } as DelegationRecord;
      if (existingDelegation.status !== 'Active') {
        throw new OnboardingApiError(
          409,
          'DELEGATION_ALREADY_CLOSED',
          `Delegation is already ${existingDelegation.status.toLowerCase()}.`
        );
      }

      const actorPosition = memberSnap.data()?.permanentPosition as PermanentPosition;
      const isOverseer = actorPosition === PermanentPosition.ChurchOverseer;
      const isDelegator = existingDelegation.delegatorUid === caller.uid;

      if (!isOverseer && !isDelegator) {
        deniedMessage = `Denied unauthorized revocation of delegation ${delegationId}.`;
        return;
      }

      const nowTs = FieldValue.serverTimestamp();
      tx.update(delegationRef, {
        status: 'Revoked',
        revokedAt: todayIso,
        revokedByUid: caller.uid,
        revocationReason: reason.slice(0, 280),
        updatedByUid: caller.uid,
        updatedAt: nowTs,
      });

      tx.set(adminDb.doc(`churches/${churchId}/auditLogs/${auditId}`), {
        id: auditId,
        churchId,
        action: 'DELEGATION_REVOKED',
        actorUid: caller.uid,
        targetCollection: 'delegations',
        targetRecordId: delegationId,
        targetUid: existingDelegation.delegateeUid || '',
        summary: `Revoked delegation for ${existingDelegation.delegateeName}: ${reason.slice(0, 150)}`,
        createdAt: nowTs,
      });
    });

    if (deniedMessage) {
      await recordDeniedAttempt(churchId, caller.uid, 'delegations', delegationId, deniedMessage, rawToken);
      throw new OnboardingApiError(
        403,
        'REVOCATION_DENIED',
        'Only the Church Overseer or the issuing delegator can revoke this delegation.'
      );
    }
  } catch (err) {
    if (err instanceof OnboardingApiError) throw err;
    if (!isAdminIamUnavailable(err)) throw err;

    const ctx = await loadChurchAuthorityContextViaRest(churchId, caller.uid, rawToken);
    const delSnap = await restGetDocumentWithMeta(
      `churches/${churchId}/delegations/${delegationId}`,
      rawToken
    );
    if (!delSnap) {
      throw new OnboardingApiError(404, 'DELEGATION_NOT_FOUND', 'Delegation record was not found.');
    }
    const existingDelegation = delSnap.data as unknown as DelegationRecord;
    if (existingDelegation.status !== 'Active') {
      throw new OnboardingApiError(
        409,
        'DELEGATION_ALREADY_CLOSED',
        `Delegation is already ${existingDelegation.status.toLowerCase()}.`
      );
    }

    const isOverseer = ctx.member.permanentPosition === PermanentPosition.ChurchOverseer;
    const isDelegator = existingDelegation.delegatorUid === caller.uid;
    if (!isOverseer && !isDelegator) {
      await recordDeniedAttempt(
        churchId,
        caller.uid,
        'delegations',
        delegationId,
        `Denied unauthorized revocation of delegation ${delegationId}.`,
        rawToken
      );
      throw new OnboardingApiError(
        403,
        'REVOCATION_DENIED',
        'Only the Church Overseer or the issuing delegator can revoke this delegation.'
      );
    }

    await restCommitWrites(
      [
        {
          relativePath: `churches/${churchId}/delegations/${delegationId}`,
          data: {
            ...existingDelegation,
            status: 'Revoked',
            revokedAt: todayIso,
            revokedByUid: caller.uid,
            revocationReason: reason.slice(0, 280),
            updatedByUid: caller.uid,
          },
          timestampFields: ['updatedAt'],
          updateMaskFieldPaths: [
            'status',
            'revokedAt',
            'revokedByUid',
            'revocationReason',
            'updatedByUid',
            'updatedAt',
          ],
          precondition: delSnap.updateTime ? { updateTime: delSnap.updateTime } : { exists: true },
        },
        {
          relativePath: `churches/${churchId}/auditLogs/${auditId}`,
          data: {
            id: auditId,
            churchId,
            action: 'DELEGATION_REVOKED',
            actorUid: caller.uid,
            targetCollection: 'delegations',
            targetRecordId: delegationId,
            targetUid: existingDelegation.delegateeUid || '',
            summary: `Revoked delegation for ${existingDelegation.delegateeName}: ${reason.slice(0, 150)}`,
          },
          timestampFields: ['createdAt'],
          precondition: { exists: false },
        },
      ],
      rawToken
    );
  }

  return { delegationId, status: 'Revoked' };
}
