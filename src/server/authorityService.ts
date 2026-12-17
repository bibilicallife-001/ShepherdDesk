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
  monthlyPlanDelegationRevokeSchema,
  permanentPositionUpdateSchema,
  serviceAppointmentRevokeSchema,
} from '../utils/validation';
import {
  getAdminFirestore,
  getFirebaseProjectId,
  getFirestoreDatabaseId,
} from './firebaseAdmin';
import {
  assertExpectedServerProject,
  isAdminIamUnavailable,
  OnboardingApiError,
  VerifiedCaller,
} from './onboardingService';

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
  assertExpectedServerProject();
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
  let res: globalThis.Response;
  try {
    res = await fetch(url, {
      headers: { Authorization: `Bearer ${idToken}` },
    });
  } catch {
    throw new OnboardingApiError(
      503,
      'SERVICE_UNAVAILABLE',
      'Temporary connection issue while reading church authority records. Please try again.'
    );
  }
  if (res.status === 404) return null;
  if (res.status === 401) {
    throw new OnboardingApiError(
      401,
      'TOKEN_EXPIRED',
      'Your authentication token expired while verifying authority records. Please sign in again.'
    );
  }
  if (res.status === 429 || res.status >= 500) {
    throw new OnboardingApiError(
      503,
      'SERVICE_UNAVAILABLE',
      'Authority verification service is temporarily unavailable. Please try again shortly.'
    );
  }
  if (!res.ok) {
    if (res.status !== 403) {
      console.error('[authorityService] Firestore REST GET error', { status: res.status });
    }
    throw new OnboardingApiError(
      res.status === 403 ? 403 : 502,
      res.status === 403 ? 'PERMISSION_DENIED' : 'FIRESTORE_READ_FAILED',
      res.status === 403
        ? 'Access denied under workspace security rules.'
        : 'Unable to read authority records due to an upstream database error.'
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

export async function restListCollectionWithMeta(
  relativeCollectionPath: string,
  idToken: string
): Promise<RestDocumentSnapshot[]> {
  const docs: RestDocumentSnapshot[] = [];
  let pageToken = '';
  const maxPages = 20;
  for (let page = 0; page < maxPages; page += 1) {
    const qs = pageToken
      ? `?pageSize=100&pageToken=${encodeURIComponent(pageToken)}`
      : '?pageSize=100';
    const url = `https://firestore.googleapis.com/v1/${firestoreDocPath(relativeCollectionPath)}${qs}`;
    let res: globalThis.Response;
    try {
      res = await fetch(url, {
        headers: { Authorization: `Bearer ${idToken}` },
      });
    } catch {
      throw new OnboardingApiError(
        503,
        'SERVICE_UNAVAILABLE',
        'Temporary connection issue while loading authority records. Please try again.'
      );
    }
    if (res.status === 404) return [];
    if (res.status === 401) {
      throw new OnboardingApiError(
        401,
        'TOKEN_EXPIRED',
        'Your authentication token expired while loading authority records. Please sign in again.'
      );
    }
    if (res.status === 429 || res.status >= 500) {
      throw new OnboardingApiError(
        503,
        'SERVICE_UNAVAILABLE',
        'Authority verification service is temporarily unavailable. Please try again shortly.'
      );
    }
    if (!res.ok) {
      if (res.status !== 403) {
        console.error('[authorityService] Firestore REST LIST error', { status: res.status });
      }
      throw new OnboardingApiError(
        res.status === 403 ? 403 : 502,
        res.status === 403 ? 'PERMISSION_DENIED' : 'FIRESTORE_LIST_FAILED',
        res.status === 403
          ? 'Access denied reading church authority records under workspace security rules.'
          : 'Unable to load church authority records due to an upstream database error.'
      );
    }
    const json = (await res.json()) as {
      documents?: Array<{ fields?: Record<string, Record<string, unknown>>; updateTime?: string }>;
      nextPageToken?: string;
    };
    for (const doc of json.documents || []) {
      docs.push({
        data: fromFirestoreDoc(doc),
        updateTime: doc.updateTime,
      });
    }
    if (!json.nextPageToken) {
      return docs;
    }
    pageToken = json.nextPageToken;
  }

  throw new OnboardingApiError(
    502,
    'FIRESTORE_LIST_TRUNCATED',
    'Authority verification could not load the complete church collection safely.'
  );
}

export async function restListCollection(
  relativeCollectionPath: string,
  idToken: string
): Promise<Array<Record<string, unknown>>> {
  const docs = await restListCollectionWithMeta(relativeCollectionPath, idToken);
  return docs.map((d) => d.data);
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
  // Server-only telemetry/notifications/audit collections are locked to Admin SDK in firestore.rules;
  // caller-token REST fallback skips those secondary entries so primary domain mutations remain rule-compliant.
  const clientAllowedWrites = writes.filter(
    (w) =>
      !w.relativePath.includes('/auditLogs/') &&
      !w.relativePath.includes('/activityFeed/') &&
      !w.relativePath.includes('/notifications/')
  );
  if (clientAllowedWrites.length === 0) return;
  const url = `https://firestore.googleapis.com/v1/${firestoreDbRootPath()}/documents:commit`;
  const formattedWrites = clientAllowedWrites.map((w) => {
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

  let res: globalThis.Response;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ writes: formattedWrites }),
    });
  } catch {
    throw new OnboardingApiError(
      503,
      'SERVICE_UNAVAILABLE',
      'Temporary connection issue while saving authority updates. Please try again.'
    );
  }

  if (res.status === 401) {
    throw new OnboardingApiError(
      401,
      'TOKEN_EXPIRED',
      'Your authentication token expired while saving authority updates. Please sign in again.'
    );
  }

  if (res.status === 429 || res.status >= 500) {
    throw new OnboardingApiError(
      503,
      'SERVICE_UNAVAILABLE',
      'Authority verification service is temporarily unavailable. Please try again shortly.'
    );
  }

  if (!res.ok) {
    const bodyText = await res.text().catch(() => '');
    if (res.status === 409 || bodyText.includes('FAILED_PRECONDITION') || bodyText.includes('ALREADY_EXISTS')) {
      throw new OnboardingApiError(
        409,
        'CONCURRENT_CONFLICT',
        'A concurrent authority update occurred. Please refresh and try again.'
      );
    }
    if (res.status !== 403) {
      console.error('[authorityService] Firestore REST commit error', { status: res.status });
    }
    throw new OnboardingApiError(
      res.status === 403 ? 403 : 502,
      res.status === 403 ? 'PERMISSION_DENIED' : 'FIRESTORE_COMMIT_FAILED',
      res.status === 403
        ? 'You do not have sufficient authority to perform this action under security rules.'
        : 'Unable to save authority updates due to an upstream database error.'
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
  _rawToken: string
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
  } catch {
    // Audit logs are strictly server-Admin-SDK write-only; skip silently if Admin IAM is unavailable.
  }
}

function requireRestUpdateTime(
  updateTime: string | undefined,
  label: string
): { updateTime: string } {
  if (!updateTime) {
    throw new OnboardingApiError(
      409,
      'CONCURRENT_CONFLICT',
      `Missing concurrency token for ${label}. Please refresh and try again.`
    );
  }
  return { updateTime };
}

/**
 * Loads church authority context via caller-token Firestore REST when Admin IAM is unavailable.
 * Note: Firestore REST reads are not snapshot-isolated across multiple collections; write operations
 * use `documents:commit` with `updateTime` preconditions on modified records and fail closed when
 * required context or concurrency tokens are unavailable.
 */
async function loadChurchAuthorityContextViaRest(
  churchId: string,
  actorUid: string,
  rawToken: string
): Promise<{
  member: AuthoritativeMemberContext;
  church: Record<string, unknown>;
  leaders: LeaderProfile[];
  plans: MonthlyServicePlan[];
  services: WeeklyService[];
  appointments: LeadershipAppointment[];
  delegations: DelegationRecord[];
  groups: Array<{ id: string }>;
  leaderMetaById: Map<string, string | undefined>;
  planMetaById: Map<string, string | undefined>;
  serviceMetaById: Map<string, string | undefined>;
  appointmentMetaById: Map<string, string | undefined>;
}> {
  const [mSnap, churchSnap] = await Promise.all([
    restGetDocumentWithMeta(`churches/${churchId}/members/${actorUid}`, rawToken),
    restGetDocumentWithMeta(`churches/${churchId}`, rawToken),
  ]);
  const mDoc = mSnap?.data;
  if (!mDoc || mDoc.status !== 'Active') {
    throw new OnboardingApiError(403, 'NOT_CHURCH_MEMBER', 'Active church membership is required.');
  }
  if (!churchSnap) {
    throw new OnboardingApiError(404, 'CHURCH_NOT_FOUND', 'Church workspace record was not found.');
  }

  const [leadersMeta, plansMeta, servicesMeta, apptsMeta, delegationsMeta, groupsMeta] = await Promise.all([
    restListCollectionWithMeta(`churches/${churchId}/leaders`, rawToken),
    restListCollectionWithMeta(`churches/${churchId}/monthlyPlans`, rawToken),
    restListCollectionWithMeta(`churches/${churchId}/services`, rawToken),
    restListCollectionWithMeta(`churches/${churchId}/appointments`, rawToken),
    restListCollectionWithMeta(`churches/${churchId}/delegations`, rawToken),
    restListCollectionWithMeta(`churches/${churchId}/groups`, rawToken),
  ]);

  const leaders = leadersMeta.map((d) => d.data as unknown as LeaderProfile);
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
    church: churchSnap.data,
    leaders,
    plans: plansMeta.map((d) => d.data as unknown as MonthlyServicePlan),
    services: servicesMeta.map((d) => d.data as unknown as WeeklyService),
    appointments: apptsMeta.map((d) => d.data as unknown as LeadershipAppointment),
    delegations: delegationsMeta.map((d) => d.data as unknown as DelegationRecord),
    groups: groupsMeta.map((g) => ({ id: String(g.data.id || '') })).filter((g) => Boolean(g.id)),
    leaderMetaById: new Map(leadersMeta.map((d) => [String(d.data.id || ''), d.updateTime])),
    planMetaById: new Map(plansMeta.map((d) => [String(d.data.id || ''), d.updateTime])),
    serviceMetaById: new Map(servicesMeta.map((d) => [String(d.data.id || ''), d.updateTime])),
    appointmentMetaById: new Map(apptsMeta.map((d) => [String(d.data.id || ''), d.updateTime])),
  };
}

// ── Pure Policy Evaluators (Exported for Deterministic Unit Tests) ──────────

export function validateReportingLine(params: {
  targetLeaderId: string;
  candidateReportsToId?: string;
  leaders: LeaderProfile[];
}): { valid: boolean; code?: string; reason?: string } {
  const { targetLeaderId, candidateReportsToId, leaders } = params;
  const trimmed = candidateReportsToId?.trim() || '';
  if (!trimmed) {
    return { valid: true };
  }
  if (trimmed === targetLeaderId) {
    return {
      valid: false,
      code: 'SELF_REPORTING_FORBIDDEN',
      reason: 'A leader profile cannot report to itself.',
    };
  }
  const byId = new Map(leaders.map((l) => [l.id, l]));
  if (!byId.has(trimmed)) {
    return {
      valid: false,
      code: 'SUPERVISOR_NOT_FOUND',
      reason: 'Selected reporting supervisor was not found in this church workspace.',
    };
  }
  const visited = new Set<string>([targetLeaderId]);
  let cursor: string | undefined = trimmed;
  while (cursor) {
    if (visited.has(cursor)) {
      return {
        valid: false,
        code: 'REPORTING_CYCLE_FORBIDDEN',
        reason: 'This reporting assignment creates a circular reporting chain.',
      };
    }
    visited.add(cursor);
    const parent = byId.get(cursor);
    cursor = parent?.reportsToId?.trim() || undefined;
  }
  return { valid: true };
}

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
  targetMemberStatus?: string;
  plan?: MonthlyServicePlan;
  service?: WeeklyService;
  requestedPlanId?: string;
  requestedMonth?: number;
  requestedYear?: number;
  requestedValidFrom?: string;
  requestedValidUntil?: string;
  allServices: WeeklyService[];
  appointments: LeadershipAppointment[];
  delegations: DelegationRecord[];
  todayIso?: string;
}): { allowed: boolean; code?: string; reason?: string } {
  const {
    actor,
    appointmentType,
    targetLeader,
    targetMemberStatus,
    plan,
    service,
    requestedPlanId,
    requestedMonth,
    requestedYear,
    requestedValidFrom,
    requestedValidUntil,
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
    if (targetLeader.activeStatus !== 'Active' || (targetMemberStatus !== undefined && targetMemberStatus !== 'Active')) {
      return {
        allowed: false,
        code: 'APPOINTEE_INACTIVE',
        reason: 'Monthly Service Leaders must be active church leaders.',
      };
    }
    if (!plan) {
      return {
        allowed: false,
        code: 'SCOPE_MISSING',
        reason: 'Monthly Service Leader appointments require an existing monthly plan in this church.',
      };
    }
    if (
      (requestedMonth !== undefined && requestedMonth !== plan.month) ||
      (requestedYear !== undefined && requestedYear !== plan.year)
    ) {
      return {
        allowed: false,
        code: 'OUT_OF_MONTH_SCOPE',
        reason: `Appointment month/year does not match the ${plan.month}/${plan.year} monthly plan.`,
      };
    }
    if (
      (requestedValidFrom && !isDateInMonthYear(requestedValidFrom, plan.month, plan.year)) ||
      (requestedValidUntil && !isDateInMonthYear(requestedValidUntil, plan.month, plan.year))
    ) {
      return {
        allowed: false,
        code: 'OUT_OF_MONTH_SCOPE',
        reason: `Monthly Service Leader dates must fall inside the ${plan.month}/${plan.year} cycle.`,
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
    if (targetLeader.activeStatus !== 'Active' || (targetMemberStatus !== undefined && targetMemberStatus !== 'Active')) {
      return {
        allowed: false,
        code: 'APPOINTEE_INACTIVE',
        reason: 'Weekly Service Leaders must be active church leaders.',
      };
    }
    if (!service || !plan) {
      return {
        allowed: false,
        code: 'SCOPE_MISSING',
        reason: 'Weekly Service Leader appointments require both a valid monthly plan and weekly service.',
      };
    }
    if (requestedPlanId && requestedPlanId !== service.monthlyPlanId) {
      return {
        allowed: false,
        code: 'SCOPE_MISMATCH',
        reason: 'Provided monthly plan does not match the target service.',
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
  if (requestedPlanId && requestedPlanId !== service.monthlyPlanId) {
    return {
      allowed: false,
      code: 'SCOPE_MISMATCH',
      reason: 'Provided monthly plan does not match the target service.',
    };
  }
  if (targetMemberStatus !== undefined && targetMemberStatus !== 'Active') {
    return {
      allowed: false,
      code: 'APPOINTEE_INACTIVE',
      reason: 'Selected guest leader account membership is not active.',
    };
  }
  const alreadyAssignedOnService =
    (service.guestLeaderIds || []).includes(targetLeader.id) ||
    appointments.some(
      (a) =>
        a.serviceId === service.id &&
        a.appointmentType === TemporaryAppointmentType.GuestLeader &&
        a.targetLeaderId === targetLeader.id &&
        a.status === 'Active'
    );
  if (alreadyAssignedOnService) {
    return {
      allowed: false,
      code: 'DUPLICATE_APPOINTMENT',
      reason: 'Guest leader is already assigned to this service.',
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
  assertExpectedServerProject();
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

      const [memberSnap, targetLeaderSnap, churchSnap, leadersSnap] = await Promise.all([
        tx.get(memberRef),
        tx.get(targetLeaderRef),
        tx.get(churchRef),
        tx.get(leadersColRef),
      ]);

      if (!memberSnap.exists || memberSnap.data()?.status !== 'Active') {
        throw new OnboardingApiError(403, 'NOT_CHURCH_MEMBER', 'Active church membership is required.');
      }
      if (!targetLeaderSnap.exists) {
        throw new OnboardingApiError(404, 'LEADER_NOT_FOUND', 'Target leader record was not found.');
      }

      const actorMember = memberSnap.data() || {};
      const allLeaders = leadersSnap.docs.map((d) => ({ id: d.id, ...d.data() } as LeaderProfile));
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

      const isChangingCustomTitle =
        input.customPositionTitle !== undefined &&
        input.customPositionTitle !== (targetLeader.customPositionTitle || '');
      const isChangingReportsTo =
        input.reportsToId !== undefined &&
        input.reportsToId !== (targetLeader.reportsToId || '');

      if ((isChangingCustomTitle || isChangingReportsTo) && actorPosition !== PermanentPosition.ChurchOverseer) {
        deniedQueue.push({
          targetName: targetLeader.fullName,
          reason: 'Only the Church Overseer can update custom position titles or reporting lines.',
        });
        return;
      }

      if (input.reportsToId !== undefined) {
        const reportingCheck = validateReportingLine({
          targetLeaderId: input.leaderId,
          candidateReportsToId: input.reportsToId,
          leaders: allLeaders,
        });
        if (!reportingCheck.valid) {
          throw new OnboardingApiError(
            reportingCheck.code === 'SUPERVISOR_NOT_FOUND' ? 404 : 400,
            reportingCheck.code || 'VALIDATION_ERROR',
            reportingCheck.reason || 'Invalid reporting supervisor.'
          );
        }
      }

      const selfLeaderId = allLeaders.find((l) => l.linkedUid === caller.uid)?.id;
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

      let linkedMemberActive = false;
      if (targetLeader.linkedUid && linkedMemberSnapExists) {
        const lmCheckSnap = await tx.get(
          adminDb.doc(`churches/${input.churchId}/members/${targetLeader.linkedUid}`)
        );
        linkedMemberActive = lmCheckSnap.exists && lmCheckSnap.data()?.status === 'Active';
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

      const afId = `af-${crypto.randomUUID().slice(0, 10)}`;
      tx.set(adminDb.doc(`churches/${input.churchId}/activityFeed/${afId}`), {
        id: afId,
        churchId: input.churchId,
        type: 'appointment',
        title: `Permanent Hierarchy Updated: ${targetLeader.fullName}`.slice(0, 140),
        detail: `Assigned to Tier ${input.permanentPosition} by ${actorDisplayName}.`.slice(0, 400),
        actorName: actorDisplayName.slice(0, 120),
        timestamp: 'Just now',
        route: 'leadership',
        createdByUid: caller.uid,
        createdAt: nowTs,
      });

      if (targetLeader.linkedUid && linkedMemberActive) {
        const ntfId = `ntf-${crypto.randomUUID().slice(0, 10)}`;
        tx.set(adminDb.doc(`churches/${input.churchId}/notifications/${ntfId}`), {
          id: ntfId,
          churchId: input.churchId,
          recipientUid: targetLeader.linkedUid,
          category: 'Appointments',
          title: 'Leadership Position Updated',
          message: `Your permanent position is now ${input.permanentPosition}.`.slice(0, 500),
          timestamp: 'Just now',
          isRead: false,
          status: 'Unread',
          targetRoute: 'leadership',
          targetRecordId: input.leaderId,
          createdByUid: caller.uid,
          createdAt: nowTs,
          updatedAt: nowTs,
        });
      }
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

    if (
      ctx.church.overseerUid &&
      targetLeader.linkedUid === ctx.church.overseerUid &&
      input.permanentPosition !== PermanentPosition.ChurchOverseer
    ) {
      const denialReason = 'Primary Church Overseer cannot be demoted through permanent position editing.';
      await recordDeniedAttempt(
        input.churchId,
        caller.uid,
        'leaders',
        input.leaderId,
        `Denied permanent position change to ${input.permanentPosition} for ${targetLeader.fullName}: ${denialReason}`,
        rawToken
      );
      throw new OnboardingApiError(403, 'POSITION_CHANGE_DENIED', denialReason);
    }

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

    const isChangingCustomTitle =
      input.customPositionTitle !== undefined &&
      input.customPositionTitle !== (targetLeader.customPositionTitle || '');
    const isChangingReportsTo =
      input.reportsToId !== undefined &&
      input.reportsToId !== (targetLeader.reportsToId || '');

    if (
      (isChangingCustomTitle || isChangingReportsTo) &&
      ctx.member.permanentPosition !== PermanentPosition.ChurchOverseer
    ) {
      const denialReason = 'Only the Church Overseer can update custom position titles or reporting lines.';
      await recordDeniedAttempt(
        input.churchId,
        caller.uid,
        'leaders',
        input.leaderId,
        `Denied structural edit for ${targetLeader.fullName}: ${denialReason}`,
        rawToken
      );
      throw new OnboardingApiError(403, 'OVERSEER_REQUIRED', denialReason);
    }

    if (input.reportsToId !== undefined) {
      const reportingCheck = validateReportingLine({
        targetLeaderId: input.leaderId,
        candidateReportsToId: input.reportsToId,
        leaders: ctx.leaders,
      });
      if (!reportingCheck.valid) {
        throw new OnboardingApiError(
          reportingCheck.code === 'SUPERVISOR_NOT_FOUND' ? 404 : 400,
          reportingCheck.code || 'VALIDATION_ERROR',
          reportingCheck.reason || 'Invalid reporting supervisor.'
        );
      }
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
  assertExpectedServerProject();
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
      let targetMemberStatus: string | undefined;
      if (targetLeader.linkedUid) {
        const targetMemberSnap = await tx.get(
          adminDb.doc(`churches/${input.churchId}/members/${targetLeader.linkedUid}`)
        );
        if (!targetMemberSnap.exists) {
          throw new OnboardingApiError(
            403,
            'APPOINTEE_NOT_MEMBER',
            'Selected leader is not a verified member of this church workspace.'
          );
        }
        targetMemberStatus = String(targetMemberSnap.data()?.status || '');
      }

      const allServices = servicesSnap.docs.map((d) => ({ id: d.id, ...d.data() } as WeeklyService));
      const allPlans = plansSnap.docs.map((d) => ({ id: d.id, ...d.data() } as MonthlyServicePlan));
      const allAppointments = apptsSnap.docs.map((d) => ({ id: d.id, ...d.data() } as LeadershipAppointment));
      const allDelegations = delegationsSnap.docs.map((d) => ({ id: d.id, ...d.data() } as DelegationRecord));

      const service = input.serviceId ? allServices.find((s) => s.id === input.serviceId) : undefined;
      let plan = input.planId
        ? allPlans.find((p) => p.id === input.planId)
        : service
        ? allPlans.find((p) => p.id === service.monthlyPlanId)
        : undefined;

      let creatingMissingPlan = false;
      const expectedCanonicalPlanId =
        input.month && input.year
          ? `plan-${input.churchId}-${input.year}-${String(input.month).padStart(2, '0')}`
          : '';
      if (
        !plan &&
        input.appointmentType === TemporaryAppointmentType.MonthlyServiceLeader &&
        actorCtx.permanentPosition === PermanentPosition.ChurchOverseer &&
        input.month &&
        input.year &&
        input.planId === expectedCanonicalPlanId
      ) {
        creatingMissingPlan = true;
        plan = {
          id: expectedCanonicalPlanId,
          churchId: input.churchId,
          month: input.month,
          year: input.year,
          theme: input.theme?.trim() || 'Monthly Service Plan',
          appointedById: actorCtx.leaderId || caller.uid,
          delegatedWeeklyAuthority: Boolean(input.delegatedWeeklyAuthority),
          allowGuestAppointmentByMonthlyLeader: Boolean(input.allowGuestAppointment),
          publicationStatus: 'Draft',
          notes: 'Draft monthly plan ready for leadership appointments and service scheduling.',
          history: [],
          createdByUid: caller.uid,
        };
      }

      const check = evaluateAppointmentPolicy({
        actor: actorCtx,
        appointmentType: input.appointmentType,
        targetLeader,
        targetMemberStatus,
        plan,
        service,
        requestedPlanId: input.planId || undefined,
        requestedMonth: input.month,
        requestedYear: input.year,
        requestedValidFrom: input.validFrom,
        requestedValidUntil: input.validUntil || undefined,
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
      const todayIso = nowIso.slice(0, 10);
      const nowStamp = nowIso.slice(0, 16).replace('T', ' ');
      tx.set(adminDb.doc(`churches/${input.churchId}/appointments/${appointmentId}`), {
        ...appointment,
        createdAt: nowTs,
        updatedAt: nowTs,
      });

      // Mark replaced appointments and keep plan/service/history access-control fields synchronized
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
        const planHistoryEntry = {
          id: `mph-${crypto.randomUUID().slice(0, 8)}`,
          action: plan.monthlyLeaderId
            ? 'Updated Monthly Service Leader'
            : 'Appointed Monthly Service Leader',
          actorName: actorCtx.displayName,
          targetName: targetLeader.fullName,
          timestamp: nowStamp,
          note: appointment.delegatedWeeklyAuthority
            ? 'Weekly appointment authority delegated.'
            : 'Weekly appointments retained by Overseer.',
        };
        const nextPlanHistory = [planHistoryEntry, ...(plan.history || [])].slice(0, 100);
        const planRef = adminDb.doc(`churches/${input.churchId}/monthlyPlans/${plan.id}`);
        if (creatingMissingPlan) {
          tx.set(planRef, {
            ...plan,
            monthlyLeaderId: targetLeader.id,
            monthlyLeaderUid: targetLeader.linkedUid || '',
            delegatedWeeklyAuthority: appointment.delegatedWeeklyAuthority,
            allowGuestAppointmentByMonthlyLeader: appointment.allowGuestAppointment,
            history: nextPlanHistory,
            createdByUid: caller.uid,
            updatedByUid: caller.uid,
            createdAt: nowTs,
            updatedAt: nowTs,
          });
        } else {
          tx.update(planRef, {
            monthlyLeaderId: targetLeader.id,
            monthlyLeaderUid: targetLeader.linkedUid || '',
            delegatedWeeklyAuthority: appointment.delegatedWeeklyAuthority,
            allowGuestAppointmentByMonthlyLeader: appointment.allowGuestAppointment,
            history: nextPlanHistory,
            updatedByUid: caller.uid,
            updatedAt: nowTs,
          });
        }
        for (const svc of allServices) {
          if (svc.monthlyPlanId === plan.id) {
            tx.update(adminDb.doc(`churches/${input.churchId}/services/${svc.id}`), {
              monthlyLeaderId: targetLeader.id,
              monthlyLeaderUid: targetLeader.linkedUid || '',
              updatedByUid: caller.uid,
              updatedAt: nowTs,
            });
          }
        }
        tx.update(targetLeaderRef, {
          assignmentHistory: [
            {
              id: `ah-${crypto.randomUUID().slice(0, 8)}`,
              type: TemporaryAppointmentType.MonthlyServiceLeader,
              title: 'Monthly Service Leader Appointment',
              periodLabel: `${plan.month}/${plan.year}`,
              appointedByName: actorCtx.displayName,
              status: 'Active' as const,
              date: todayIso,
            },
            ...(targetLeader.assignmentHistory || []).slice(0, 99),
          ],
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
        tx.update(targetLeaderRef, {
          assignmentHistory: [
            {
              id: `ah-${crypto.randomUUID().slice(0, 8)}`,
              type: TemporaryAppointmentType.WeeklyServiceLeader,
              title: service.title || 'Weekly Service',
              periodLabel: service.date || todayIso,
              appointedByName: actorCtx.displayName,
              status: 'Active' as const,
              date: todayIso,
            },
            ...(targetLeader.assignmentHistory || []).slice(0, 99),
          ],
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

      const afId = `af-${crypto.randomUUID().slice(0, 10)}`;
      tx.set(adminDb.doc(`churches/${input.churchId}/activityFeed/${afId}`), {
        id: afId,
        churchId: input.churchId,
        type: 'appointment',
        title: `${input.appointmentType}: ${targetLeader.fullName}`.slice(0, 140),
        detail: `${appointment.scopeLabel} · Valid ${appointment.validFrom}${appointment.validUntil ? ` to ${appointment.validUntil}` : ''}.`.slice(0, 400),
        actorName: actorCtx.displayName.slice(0, 120),
        timestamp: 'Just now',
        route: 'appointments',
        createdByUid: caller.uid,
        createdAt: nowTs,
      });

      if (targetLeader.linkedUid && targetMemberStatus === 'Active') {
        const ntfId = `ntf-${crypto.randomUUID().slice(0, 10)}`;
        tx.set(adminDb.doc(`churches/${input.churchId}/notifications/${ntfId}`), {
          id: ntfId,
          churchId: input.churchId,
          recipientUid: targetLeader.linkedUid,
          category: 'Appointments',
          title: `New Appointment: ${input.appointmentType}`.slice(0, 140),
          message: `You have been appointed for ${appointment.scopeLabel}.`.slice(0, 500),
          timestamp: 'Just now',
          isRead: false,
          status: 'Unread',
          targetRoute: input.appointmentType === TemporaryAppointmentType.MonthlyServiceLeader ? 'monthly-workspace' : 'services',
          targetRecordId: appointmentId,
          createdByUid: caller.uid,
          createdAt: nowTs,
          updatedAt: nowTs,
        });
      }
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

    let targetMemberStatus: string | undefined;
    if (targetLeader.linkedUid) {
      const dmDoc = await restGetDocument(
        `churches/${input.churchId}/members/${targetLeader.linkedUid}`,
        rawToken
      );
      if (!dmDoc) {
        throw new OnboardingApiError(
          403,
          'APPOINTEE_NOT_MEMBER',
          'Selected leader is not a verified member of this church workspace.'
        );
      }
      targetMemberStatus = String(dmDoc.status || '');
    }

    const service = input.serviceId ? ctx.services.find((s) => s.id === input.serviceId) : undefined;
    let plan = input.planId
      ? ctx.plans.find((p) => p.id === input.planId)
      : service
      ? ctx.plans.find((p) => p.id === service.monthlyPlanId)
      : undefined;

    let creatingMissingPlan = false;
    const expectedCanonicalPlanId =
      input.month && input.year
        ? `plan-${input.churchId}-${input.year}-${String(input.month).padStart(2, '0')}`
        : '';
    if (
      !plan &&
      input.appointmentType === TemporaryAppointmentType.MonthlyServiceLeader &&
      ctx.member.permanentPosition === PermanentPosition.ChurchOverseer &&
      input.month &&
      input.year &&
      input.planId === expectedCanonicalPlanId
    ) {
      creatingMissingPlan = true;
      plan = {
        id: expectedCanonicalPlanId,
        churchId: input.churchId,
        month: input.month,
        year: input.year,
        theme: input.theme?.trim() || 'Monthly Service Plan',
        appointedById: ctx.member.leaderId || caller.uid,
        delegatedWeeklyAuthority: Boolean(input.delegatedWeeklyAuthority),
        allowGuestAppointmentByMonthlyLeader: Boolean(input.allowGuestAppointment),
        publicationStatus: 'Draft',
        notes: 'Draft monthly plan ready for leadership appointments and service scheduling.',
        history: [],
        createdByUid: caller.uid,
      };
    }

    const check = evaluateAppointmentPolicy({
      actor: ctx.member,
      appointmentType: input.appointmentType,
      targetLeader,
      targetMemberStatus,
      plan,
      service,
      requestedPlanId: input.planId || undefined,
      requestedMonth: input.month,
      requestedYear: input.year,
      requestedValidFrom: input.validFrom,
      requestedValidUntil: input.validUntil || undefined,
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

    const todayIso = nowIso.slice(0, 10);
    const nowStamp = nowIso.slice(0, 16).replace('T', ' ');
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
            precondition: requireRestUpdateTime(
              ctx.appointmentMetaById.get(existing.id),
              `appointment ${existing.id}`
            ),
          });
        }
      }
      const planHistoryEntry = {
        id: `mph-${crypto.randomUUID().slice(0, 8)}`,
        action: plan.monthlyLeaderId
          ? 'Updated Monthly Service Leader'
          : 'Appointed Monthly Service Leader',
        actorName: ctx.member.displayName,
        targetName: targetLeader.fullName,
        timestamp: nowStamp,
        note: appointment.delegatedWeeklyAuthority
          ? 'Weekly appointment authority delegated.'
          : 'Weekly appointments retained by Overseer.',
      };
      if (creatingMissingPlan) {
        restWrites.push({
          relativePath: `churches/${input.churchId}/monthlyPlans/${plan.id}`,
          data: {
            ...plan,
            monthlyLeaderId: targetLeader.id,
            monthlyLeaderUid: targetLeader.linkedUid || '',
            delegatedWeeklyAuthority: appointment.delegatedWeeklyAuthority,
            allowGuestAppointmentByMonthlyLeader: appointment.allowGuestAppointment,
            history: [planHistoryEntry],
            createdByUid: caller.uid,
            updatedByUid: caller.uid,
          },
          timestampFields: ['createdAt', 'updatedAt'],
          precondition: { exists: false },
        });
      } else {
        const planMeta = await restGetDocumentWithMeta(
          `churches/${input.churchId}/monthlyPlans/${plan.id}`,
          rawToken
        );
        if (planMeta) {
          const existingPlan = planMeta.data as unknown as MonthlyServicePlan;
          restWrites.push({
            relativePath: `churches/${input.churchId}/monthlyPlans/${plan.id}`,
            data: {
              ...existingPlan,
              monthlyLeaderId: targetLeader.id,
              monthlyLeaderUid: targetLeader.linkedUid || '',
              delegatedWeeklyAuthority: appointment.delegatedWeeklyAuthority,
              allowGuestAppointmentByMonthlyLeader: appointment.allowGuestAppointment,
              history: [planHistoryEntry, ...(existingPlan.history || [])].slice(0, 100),
              updatedByUid: caller.uid,
            },
            timestampFields: ['updatedAt'],
            updateMaskFieldPaths: [
              'monthlyLeaderId',
              'monthlyLeaderUid',
              'delegatedWeeklyAuthority',
              'allowGuestAppointmentByMonthlyLeader',
              'history',
              'updatedByUid',
              'updatedAt',
            ],
            precondition: requireRestUpdateTime(planMeta.updateTime, `monthly plan ${plan.id}`),
          });
        }
      }
      for (const svc of ctx.services) {
        if (svc.monthlyPlanId === plan.id) {
          restWrites.push({
            relativePath: `churches/${input.churchId}/services/${svc.id}`,
            data: {
              ...svc,
              monthlyLeaderId: targetLeader.id,
              monthlyLeaderUid: targetLeader.linkedUid || '',
              updatedByUid: caller.uid,
            },
            timestampFields: ['updatedAt'],
            updateMaskFieldPaths: ['monthlyLeaderId', 'monthlyLeaderUid', 'updatedByUid', 'updatedAt'],
            precondition: requireRestUpdateTime(ctx.serviceMetaById.get(svc.id), `service ${svc.id}`),
          });
        }
      }
      restWrites.push({
        relativePath: `churches/${input.churchId}/leaders/${targetLeader.id}`,
        data: {
          ...targetLeader,
          assignmentHistory: [
            {
              id: `ah-${crypto.randomUUID().slice(0, 8)}`,
              type: TemporaryAppointmentType.MonthlyServiceLeader,
              title: 'Monthly Service Leader Appointment',
              periodLabel: `${plan.month}/${plan.year}`,
              appointedByName: ctx.member.displayName,
              status: 'Active' as const,
              date: todayIso,
            },
            ...(targetLeader.assignmentHistory || []).slice(0, 99),
          ],
          updatedByUid: caller.uid,
        },
        timestampFields: ['updatedAt'],
        updateMaskFieldPaths: ['assignmentHistory', 'updatedByUid', 'updatedAt'],
        precondition: requireRestUpdateTime(
          ctx.leaderMetaById.get(targetLeader.id),
          `leader ${targetLeader.id}`
        ),
      });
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
            precondition: requireRestUpdateTime(
              ctx.appointmentMetaById.get(existing.id),
              `appointment ${existing.id}`
            ),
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
          precondition: requireRestUpdateTime(svcMeta.updateTime, `service ${service.id}`),
        });
      }
      restWrites.push({
        relativePath: `churches/${input.churchId}/leaders/${targetLeader.id}`,
        data: {
          ...targetLeader,
          assignmentHistory: [
            {
              id: `ah-${crypto.randomUUID().slice(0, 8)}`,
              type: TemporaryAppointmentType.WeeklyServiceLeader,
              title: service.title || 'Weekly Service',
              periodLabel: service.date || todayIso,
              appointedByName: ctx.member.displayName,
              status: 'Active' as const,
              date: todayIso,
            },
            ...(targetLeader.assignmentHistory || []).slice(0, 99),
          ],
          updatedByUid: caller.uid,
        },
        timestampFields: ['updatedAt'],
        updateMaskFieldPaths: ['assignmentHistory', 'updatedByUid', 'updatedAt'],
        precondition: requireRestUpdateTime(
          ctx.leaderMetaById.get(targetLeader.id),
          `leader ${targetLeader.id}`
        ),
      });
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
          precondition: requireRestUpdateTime(svcMeta.updateTime, `service ${service.id}`),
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
  assertExpectedServerProject();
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

      const actorDisplayName = String(actorMember.displayName || actorMember.firstName || 'Ministry Leader');
      const afId = `af-${crypto.randomUUID().slice(0, 10)}`;
      tx.set(adminDb.doc(`churches/${churchId}/activityFeed/${afId}`), {
        id: afId,
        churchId,
        type: 'appointment',
        title: `${existingAppt.appointmentType} ${status}: ${existingAppt.targetLeaderName}`.slice(0, 140),
        detail: `${existingAppt.scopeLabel || 'Appointment'} marked ${status} by ${actorDisplayName}.`.slice(0, 400),
        actorName: actorDisplayName.slice(0, 120),
        timestamp: 'Just now',
        route: 'appointments',
        createdByUid: caller.uid,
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
  assertExpectedServerProject();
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

      const afId = `af-${crypto.randomUUID().slice(0, 10)}`;
      tx.set(adminDb.doc(`churches/${input.churchId}/activityFeed/${afId}`), {
        id: afId,
        churchId: input.churchId,
        type: 'appointment',
        title: `Authority Delegated: ${delegateeLeader.fullName}`.slice(0, 140),
        detail: `${input.authorities.join(', ')} (${input.scopeLabel}) valid until ${input.expiryDate}.`.slice(0, 400),
        actorName: actorCtx.displayName.slice(0, 120),
        timestamp: 'Just now',
        route: 'appointments',
        createdByUid: caller.uid,
        createdAt: nowTs,
      });

      if (delegateeLeader.linkedUid && delegateeMemberStatus === 'Active') {
        const ntfId = `ntf-${crypto.randomUUID().slice(0, 10)}`;
        tx.set(adminDb.doc(`churches/${input.churchId}/notifications/${ntfId}`), {
          id: ntfId,
          churchId: input.churchId,
          recipientUid: delegateeLeader.linkedUid,
          category: 'Appointments',
          title: `Authority Delegated: ${input.scopeLabel}`.slice(0, 140),
          message: `${actorCtx.displayName} delegated ${input.authorities.join(', ')} through ${input.expiryDate}.`.slice(0, 500),
          timestamp: 'Just now',
          isRead: false,
          status: 'Unread',
          targetRoute: 'appointments',
          targetRecordId: delegationId,
          createdByUid: caller.uid,
          createdAt: nowTs,
          updatedAt: nowTs,
        });
      }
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
  assertExpectedServerProject();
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

      const actorDisplayName = String(
        memberSnap.data()?.displayName || memberSnap.data()?.firstName || 'Ministry Leader'
      );
      const afId = `af-${crypto.randomUUID().slice(0, 10)}`;
      tx.set(adminDb.doc(`churches/${churchId}/activityFeed/${afId}`), {
        id: afId,
        churchId,
        type: 'appointment',
        title: `Delegation Revoked: ${existingDelegation.delegateeName}`.slice(0, 140),
        detail: `${existingDelegation.scopeLabel} revoked by ${actorDisplayName}.`.slice(0, 400),
        actorName: actorDisplayName.slice(0, 120),
        timestamp: 'Just now',
        route: 'delegations',
        createdByUid: caller.uid,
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

export async function revokeMonthlyPlanDelegationOnServer(
  caller: VerifiedCaller,
  rawParams: {
    churchId: string;
    planId: string;
    revokeWeeklyAuthority?: boolean;
    revokeGuestAuthority?: boolean;
    clearMonthlyLeader?: boolean;
    reason?: string;
  },
  rawToken: string
): Promise<{
  planId: string;
  monthlyLeaderId: string;
  monthlyLeaderUid: string;
  delegatedWeeklyAuthority: boolean;
  allowGuestAppointmentByMonthlyLeader: boolean;
  revokedAppointmentIds: string[];
}> {
  assertExpectedServerProject();
  if (!caller.emailVerified) {
    throw new OnboardingApiError(403, 'EMAIL_NOT_VERIFIED', 'Verified email is required.');
  }
  const parsed = monthlyPlanDelegationRevokeSchema.safeParse(rawParams);
  if (!parsed.success) {
    throw new OnboardingApiError(
      400,
      'VALIDATION_ERROR',
      parsed.error.issues[0]?.message || 'Invalid monthly delegation revocation payload.'
    );
  }

  const input = parsed.data;
  const todayIso = new Date().toISOString().slice(0, 10);
  const nowStamp = new Date().toISOString().slice(0, 16).replace('T', ' ');
  const auditId = `audit-${crypto.randomUUID().slice(0, 12)}`;

  let result: {
    planId: string;
    monthlyLeaderId: string;
    monthlyLeaderUid: string;
    delegatedWeeklyAuthority: boolean;
    allowGuestAppointmentByMonthlyLeader: boolean;
    revokedAppointmentIds: string[];
  } | null = null;

  try {
    const adminDb = getAdminFirestore();
    let deniedMessage: string | null = null;

    await adminDb.runTransaction(async (tx) => {
      const memberRef = adminDb.doc(`churches/${input.churchId}/members/${caller.uid}`);
      const planRef = adminDb.doc(`churches/${input.churchId}/monthlyPlans/${input.planId}`);
      const apptsColRef = adminDb.collection(`churches/${input.churchId}/appointments`);
      const servicesColRef = adminDb.collection(`churches/${input.churchId}/services`);
      const leadersColRef = adminDb.collection(`churches/${input.churchId}/leaders`);

      const [memberSnap, planSnap, apptsSnap, servicesSnap, leadersSnap] = await Promise.all([
        tx.get(memberRef),
        tx.get(planRef),
        tx.get(apptsColRef),
        tx.get(servicesColRef),
        tx.get(leadersColRef),
      ]);

      if (!memberSnap.exists || memberSnap.data()?.status !== 'Active') {
        throw new OnboardingApiError(403, 'NOT_CHURCH_MEMBER', 'Active church membership is required.');
      }
      if (!planSnap.exists) {
        throw new OnboardingApiError(404, 'PLAN_NOT_FOUND', 'Monthly service plan was not found.');
      }

      const actorMember = memberSnap.data() || {};
      const actorPosition = actorMember.permanentPosition as PermanentPosition;
      if (actorPosition !== PermanentPosition.ChurchOverseer) {
        deniedMessage = `Denied revoking monthly plan delegation on ${input.planId} by non-Overseer ${actorPosition}.`;
        return;
      }

      const existingPlan = { id: planSnap.id, ...planSnap.data() } as MonthlyServicePlan;
      const allAppointments = apptsSnap.docs.map(
        (d) => ({ id: d.id, ...d.data() } as LeadershipAppointment)
      );
      const allServices = servicesSnap.docs.map((d) => ({ id: d.id, ...d.data() } as WeeklyService));
      const allLeaders = leadersSnap.docs.map((d) => ({ id: d.id, ...d.data() } as LeaderProfile));

      const prevLead =
        allLeaders.find((l) => l.id === existingPlan.monthlyLeaderId)?.fullName || 'Monthly Leader';
      const actorDisplayName = String(actorMember.displayName || 'Church Overseer');

      const nextMonthlyLeaderId = input.clearMonthlyLeader ? '' : existingPlan.monthlyLeaderId || '';
      const nextMonthlyLeaderUid = input.clearMonthlyLeader ? '' : existingPlan.monthlyLeaderUid || '';
      const nextDelegatedWeekly = input.clearMonthlyLeader
        ? false
        : input.revokeWeeklyAuthority
        ? false
        : Boolean(existingPlan.delegatedWeeklyAuthority);
      const nextAllowGuest = input.clearMonthlyLeader
        ? false
        : input.revokeGuestAuthority
        ? false
        : Boolean(existingPlan.allowGuestAppointmentByMonthlyLeader);

      const nextHistory = [
        {
          id: `mph-${crypto.randomUUID().slice(0, 8)}`,
          action: input.clearMonthlyLeader
            ? 'Revoked Monthly Leader Appointment'
            : 'Revoked Delegated Authority',
          actorName: actorDisplayName,
          targetName: prevLead,
          timestamp: nowStamp,
          note: input.reason || 'Authority revoked by Church Overseer.',
        },
        ...(existingPlan.history || []),
      ].slice(0, 100);

      const nowTs = FieldValue.serverTimestamp();
      tx.update(planRef, {
        monthlyLeaderId: nextMonthlyLeaderId,
        monthlyLeaderUid: nextMonthlyLeaderUid,
        delegatedWeeklyAuthority: nextDelegatedWeekly,
        allowGuestAppointmentByMonthlyLeader: nextAllowGuest,
        history: nextHistory,
        updatedByUid: caller.uid,
        updatedAt: nowTs,
      });

      const revokedIds: string[] = [];
      if (input.clearMonthlyLeader) {
        for (const appt of allAppointments) {
          if (
            appt.planId === input.planId &&
            appt.appointmentType === TemporaryAppointmentType.MonthlyServiceLeader &&
            appt.status === 'Active'
          ) {
            revokedIds.push(appt.id);
            tx.update(adminDb.doc(`churches/${input.churchId}/appointments/${appt.id}`), {
              status: 'Revoked',
              delegatedWeeklyAuthority: false,
              allowGuestAppointment: false,
              revokedAt: todayIso,
              revokedByUid: caller.uid,
              revocationReason: input.reason.slice(0, 280),
              updatedByUid: caller.uid,
              updatedAt: nowTs,
            });
          }
        }
        for (const svc of allServices) {
          if (svc.monthlyPlanId === input.planId && (svc.monthlyLeaderId || svc.monthlyLeaderUid)) {
            tx.update(adminDb.doc(`churches/${input.churchId}/services/${svc.id}`), {
              monthlyLeaderId: '',
              monthlyLeaderUid: '',
              updatedByUid: caller.uid,
              updatedAt: nowTs,
            });
          }
        }
      }

      tx.set(adminDb.doc(`churches/${input.churchId}/auditLogs/${auditId}`), {
        id: auditId,
        churchId: input.churchId,
        action: input.clearMonthlyLeader ? 'MONTHLY_LEADER_REVOKED' : 'DELEGATION_REVOKED',
        actorUid: caller.uid,
        targetCollection: 'monthlyPlans',
        targetRecordId: input.planId,
        targetUid: existingPlan.monthlyLeaderUid || '',
        summary: `Revoked monthly delegation on plan ${existingPlan.month}/${existingPlan.year}: ${input.reason.slice(0, 150)}`,
        createdAt: nowTs,
      });

      const afId = `af-${crypto.randomUUID().slice(0, 10)}`;
      tx.set(adminDb.doc(`churches/${input.churchId}/activityFeed/${afId}`), {
        id: afId,
        churchId: input.churchId,
        type: 'appointment',
        title: input.clearMonthlyLeader
          ? `Monthly Service Leader Removed (${existingPlan.month}/${existingPlan.year})`
          : `Monthly Delegation Revoked (${existingPlan.month}/${existingPlan.year})`,
        detail: `Updated by ${actorDisplayName}: ${input.reason}`.slice(0, 400),
        actorName: actorDisplayName.slice(0, 120),
        timestamp: 'Just now',
        route: 'services',
        createdByUid: caller.uid,
        createdAt: nowTs,
      });

      result = {
        planId: input.planId,
        monthlyLeaderId: nextMonthlyLeaderId,
        monthlyLeaderUid: nextMonthlyLeaderUid,
        delegatedWeeklyAuthority: nextDelegatedWeekly,
        allowGuestAppointmentByMonthlyLeader: nextAllowGuest,
        revokedAppointmentIds: revokedIds,
      };
    });

    if (deniedMessage) {
      await recordDeniedAttempt(
        input.churchId,
        caller.uid,
        'monthlyPlans',
        input.planId,
        deniedMessage,
        rawToken
      );
      throw new OnboardingApiError(
        403,
        'OVERSEER_REQUIRED',
        'Only the Church Overseer can revoke delegated monthly authority.'
      );
    }

    if (!result) {
      throw new OnboardingApiError(500, 'INTERNAL_ERROR', 'Failed to revoke monthly delegation.');
    }
    return result;
  } catch (err) {
    if (err instanceof OnboardingApiError) throw err;
    if (!isAdminIamUnavailable(err)) throw err;

    const ctx = await loadChurchAuthorityContextViaRest(input.churchId, caller.uid, rawToken);
    if (ctx.member.permanentPosition !== PermanentPosition.ChurchOverseer) {
      await recordDeniedAttempt(
        input.churchId,
        caller.uid,
        'monthlyPlans',
        input.planId,
        `Denied revoking monthly plan delegation on ${input.planId} by non-Overseer ${ctx.member.permanentPosition}.`,
        rawToken
      );
      throw new OnboardingApiError(
        403,
        'OVERSEER_REQUIRED',
        'Only the Church Overseer can revoke delegated monthly authority.'
      );
    }

    const planSnap = await restGetDocumentWithMeta(
      `churches/${input.churchId}/monthlyPlans/${input.planId}`,
      rawToken
    );
    if (!planSnap) {
      throw new OnboardingApiError(404, 'PLAN_NOT_FOUND', 'Monthly service plan was not found.');
    }

    const existingPlan = planSnap.data as unknown as MonthlyServicePlan;
    const prevLead =
      ctx.leaders.find((l) => l.id === existingPlan.monthlyLeaderId)?.fullName || 'Monthly Leader';
    const nextMonthlyLeaderId = input.clearMonthlyLeader ? '' : existingPlan.monthlyLeaderId || '';
    const nextMonthlyLeaderUid = input.clearMonthlyLeader ? '' : existingPlan.monthlyLeaderUid || '';
    const nextDelegatedWeekly = input.clearMonthlyLeader
      ? false
      : input.revokeWeeklyAuthority
      ? false
      : Boolean(existingPlan.delegatedWeeklyAuthority);
    const nextAllowGuest = input.clearMonthlyLeader
      ? false
      : input.revokeGuestAuthority
      ? false
      : Boolean(existingPlan.allowGuestAppointmentByMonthlyLeader);

    const nextHistory = [
      {
        id: `mph-${crypto.randomUUID().slice(0, 8)}`,
        action: input.clearMonthlyLeader
          ? 'Revoked Monthly Leader Appointment'
          : 'Revoked Delegated Authority',
        actorName: ctx.member.displayName,
        targetName: prevLead,
        timestamp: nowStamp,
        note: input.reason || 'Authority revoked by Church Overseer.',
      },
      ...(existingPlan.history || []),
    ].slice(0, 100);

    const writes: Array<{
      relativePath: string;
      data: Record<string, unknown>;
      timestampFields: string[];
      updateMaskFieldPaths?: string[];
      precondition?: { exists?: boolean; updateTime?: string };
    }> = [
      {
        relativePath: `churches/${input.churchId}/monthlyPlans/${input.planId}`,
        data: {
          ...existingPlan,
          monthlyLeaderId: nextMonthlyLeaderId,
          monthlyLeaderUid: nextMonthlyLeaderUid,
          delegatedWeeklyAuthority: nextDelegatedWeekly,
          allowGuestAppointmentByMonthlyLeader: nextAllowGuest,
          history: nextHistory,
          updatedByUid: caller.uid,
        },
        timestampFields: ['updatedAt'],
        updateMaskFieldPaths: [
          'monthlyLeaderId',
          'monthlyLeaderUid',
          'delegatedWeeklyAuthority',
          'allowGuestAppointmentByMonthlyLeader',
          'history',
          'updatedByUid',
          'updatedAt',
        ],
        precondition: requireRestUpdateTime(planSnap.updateTime, `monthly plan ${input.planId}`),
      },
      {
        relativePath: `churches/${input.churchId}/auditLogs/${auditId}`,
        data: {
          id: auditId,
          churchId: input.churchId,
          action: input.clearMonthlyLeader ? 'MONTHLY_LEADER_REVOKED' : 'DELEGATION_REVOKED',
          actorUid: caller.uid,
          targetCollection: 'monthlyPlans',
          targetRecordId: input.planId,
          targetUid: existingPlan.monthlyLeaderUid || '',
          summary: `Revoked monthly delegation on plan ${existingPlan.month}/${existingPlan.year}: ${input.reason.slice(0, 150)}`,
        },
        timestampFields: ['createdAt'],
        precondition: { exists: false },
      },
    ];

    const revokedIds: string[] = [];
    if (input.clearMonthlyLeader) {
      for (const appt of ctx.appointments) {
        if (
          appt.planId === input.planId &&
          appt.appointmentType === TemporaryAppointmentType.MonthlyServiceLeader &&
          appt.status === 'Active'
        ) {
          revokedIds.push(appt.id);
          writes.push({
            relativePath: `churches/${input.churchId}/appointments/${appt.id}`,
            data: {
              ...appt,
              status: 'Revoked',
              delegatedWeeklyAuthority: false,
              allowGuestAppointment: false,
              revokedAt: todayIso,
              revokedByUid: caller.uid,
              revocationReason: input.reason.slice(0, 280),
              updatedByUid: caller.uid,
            },
            timestampFields: ['updatedAt'],
            updateMaskFieldPaths: [
              'status',
              'delegatedWeeklyAuthority',
              'allowGuestAppointment',
              'revokedAt',
              'revokedByUid',
              'revocationReason',
              'updatedByUid',
              'updatedAt',
            ],
            precondition: requireRestUpdateTime(
              ctx.appointmentMetaById.get(appt.id),
              `appointment ${appt.id}`
            ),
          });
        }
      }
      for (const svc of ctx.services) {
        if (svc.monthlyPlanId === input.planId && (svc.monthlyLeaderId || svc.monthlyLeaderUid)) {
          writes.push({
            relativePath: `churches/${input.churchId}/services/${svc.id}`,
            data: {
              ...svc,
              monthlyLeaderId: '',
              monthlyLeaderUid: '',
              updatedByUid: caller.uid,
            },
            timestampFields: ['updatedAt'],
            updateMaskFieldPaths: ['monthlyLeaderId', 'monthlyLeaderUid', 'updatedByUid', 'updatedAt'],
            precondition: requireRestUpdateTime(ctx.serviceMetaById.get(svc.id), `service ${svc.id}`),
          });
        }
      }
    }

    await restCommitWrites(writes, rawToken);
    return {
      planId: input.planId,
      monthlyLeaderId: nextMonthlyLeaderId,
      monthlyLeaderUid: nextMonthlyLeaderUid,
      delegatedWeeklyAuthority: nextDelegatedWeekly,
      allowGuestAppointmentByMonthlyLeader: nextAllowGuest,
      revokedAppointmentIds: revokedIds,
    };
  }
}

export async function revokeServiceAppointmentOnServer(
  caller: VerifiedCaller,
  rawParams: {
    churchId: string;
    serviceId: string;
    targetType: 'weekly' | 'guest';
    guestLeaderId?: string;
    reason?: string;
  },
  rawToken: string
): Promise<{
  serviceId: string;
  targetType: 'weekly' | 'guest';
  revokedAppointmentIds: string[];
}> {
  assertExpectedServerProject();
  if (!caller.emailVerified) {
    throw new OnboardingApiError(403, 'EMAIL_NOT_VERIFIED', 'Verified email is required.');
  }
  const parsed = serviceAppointmentRevokeSchema.safeParse(rawParams);
  if (!parsed.success) {
    throw new OnboardingApiError(
      400,
      'VALIDATION_ERROR',
      parsed.error.issues[0]?.message || 'Invalid service appointment revocation payload.'
    );
  }

  const input = parsed.data;
  const todayIso = new Date().toISOString().slice(0, 10);
  const auditId = `audit-${crypto.randomUUID().slice(0, 12)}`;
  let result: {
    serviceId: string;
    targetType: 'weekly' | 'guest';
    revokedAppointmentIds: string[];
  } | null = null;

  try {
    const adminDb = getAdminFirestore();
    let deniedMessage: string | null = null;

    await adminDb.runTransaction(async (tx) => {
      const memberRef = adminDb.doc(`churches/${input.churchId}/members/${caller.uid}`);
      const svcRef = adminDb.doc(`churches/${input.churchId}/services/${input.serviceId}`);
      const selfLeaderQuery = adminDb
        .collection(`churches/${input.churchId}/leaders`)
        .where('linkedUid', '==', caller.uid)
        .limit(1);
      const guestLeaderRef =
        input.targetType === 'guest' && input.guestLeaderId
          ? adminDb.doc(`churches/${input.churchId}/leaders/${input.guestLeaderId}`)
          : null;

      const [memberSnap, svcSnap, selfLeaderSnap, plansSnap, apptsSnap, delegationsSnap, guestLeaderSnap] =
        await Promise.all([
          tx.get(memberRef),
          tx.get(svcRef),
          tx.get(selfLeaderQuery),
          tx.get(adminDb.collection(`churches/${input.churchId}/monthlyPlans`)),
          tx.get(adminDb.collection(`churches/${input.churchId}/appointments`)),
          tx.get(adminDb.collection(`churches/${input.churchId}/delegations`)),
          guestLeaderRef ? tx.get(guestLeaderRef) : Promise.resolve(null),
        ]);

      if (!memberSnap.exists || memberSnap.data()?.status !== 'Active') {
        throw new OnboardingApiError(403, 'NOT_CHURCH_MEMBER', 'Active church membership is required.');
      }
      if (!svcSnap.exists) {
        throw new OnboardingApiError(404, 'SERVICE_NOT_FOUND', 'Target service record was not found.');
      }

      const actorPosition = memberSnap.data()?.permanentPosition as PermanentPosition;
      const targetSvc = { id: svcSnap.id, ...svcSnap.data() } as WeeklyService;
      const allPlans = plansSnap.docs.map((d) => ({ id: d.id, ...d.data() } as MonthlyServicePlan));
      const allAppointments = apptsSnap.docs.map(
        (d) => ({ id: d.id, ...d.data() } as LeadershipAppointment)
      );
      const allDelegations = delegationsSnap.docs.map((d) => ({ id: d.id, ...d.data() } as DelegationRecord));
      const plan = allPlans.find((p) => p.id === targetSvc.monthlyPlanId);

      const isOverseer = actorPosition === PermanentPosition.ChurchOverseer;
      const canScope =
        input.targetType === 'weekly'
          ? canAppointWeeklyLeaderInScope({
              permanentPosition: actorPosition,
              uid: caller.uid,
              leaderId: selfLeaderSnap.docs[0]?.id,
              plan,
              appointments: allAppointments,
              delegations: allDelegations,
            })
          : canAppointGuestLeaderInScope({
              permanentPosition: actorPosition,
              uid: caller.uid,
              leaderId: selfLeaderSnap.docs[0]?.id,
              plan,
              appointments: allAppointments,
              delegations: allDelegations,
            });

      if (!isOverseer && !canScope) {
        deniedMessage = `Denied revoking ${input.targetType} appointment on service ${input.serviceId}.`;
        return;
      }

      const nowTs = FieldValue.serverTimestamp();
      const revokedIds: string[] = [];

      if (input.targetType === 'weekly') {
        tx.update(svcRef, {
          weeklyLeaderId: '',
          weeklyLeaderUid: '',
          appointmentStatus: 'Unassigned',
          updatedByUid: caller.uid,
          updatedAt: nowTs,
        });
        for (const appt of allAppointments) {
          if (
            appt.serviceId === input.serviceId &&
            appt.appointmentType === TemporaryAppointmentType.WeeklyServiceLeader &&
            appt.status === 'Active'
          ) {
            revokedIds.push(appt.id);
            tx.update(adminDb.doc(`churches/${input.churchId}/appointments/${appt.id}`), {
              status: 'Revoked',
              revokedAt: todayIso,
              revokedByUid: caller.uid,
              revocationReason: input.reason.slice(0, 280),
              updatedByUid: caller.uid,
              updatedAt: nowTs,
            });
          }
        }
      } else {
        const uidsToRemove = new Set<string>();
        const guestLinkedUid = guestLeaderSnap?.exists
          ? String((guestLeaderSnap.data() as LeaderProfile).linkedUid || '')
          : '';
        if (guestLinkedUid) uidsToRemove.add(guestLinkedUid);

        for (const appt of allAppointments) {
          if (
            appt.serviceId === input.serviceId &&
            appt.appointmentType === TemporaryAppointmentType.GuestLeader &&
            appt.targetLeaderId === input.guestLeaderId
          ) {
            if (appt.targetUid) uidsToRemove.add(appt.targetUid);
            if (appt.status === 'Active') {
              revokedIds.push(appt.id);
              tx.update(adminDb.doc(`churches/${input.churchId}/appointments/${appt.id}`), {
                status: 'Revoked',
                revokedAt: todayIso,
                revokedByUid: caller.uid,
                revocationReason: input.reason.slice(0, 280),
                updatedByUid: caller.uid,
                updatedAt: nowTs,
              });
            }
          }
        }
        tx.update(svcRef, {
          guestLeaderIds: (targetSvc.guestLeaderIds || []).filter((id) => id !== input.guestLeaderId),
          guestLeaderUids: (targetSvc.guestLeaderUids || []).filter((uid) => !uidsToRemove.has(uid)),
          updatedByUid: caller.uid,
          updatedAt: nowTs,
        });
      }

      tx.set(adminDb.doc(`churches/${input.churchId}/auditLogs/${auditId}`), {
        id: auditId,
        churchId: input.churchId,
        action: input.targetType === 'weekly' ? 'WEEKLY_LEADER_REVOKED' : 'GUEST_LEADER_REMOVED',
        actorUid: caller.uid,
        targetCollection: 'services',
        targetRecordId: input.serviceId,
        targetUid: input.targetType === 'weekly' ? targetSvc.weeklyLeaderUid || '' : input.guestLeaderId || '',
        summary: `${input.targetType === 'weekly' ? 'Revoked weekly leader' : 'Removed guest leader'} on "${targetSvc.title}": ${input.reason.slice(0, 140)}`,
        createdAt: nowTs,
      });

      const actorDisplayName = String(
        memberSnap.data()?.displayName || memberSnap.data()?.firstName || 'Ministry Leader'
      );
      const afId = `af-${crypto.randomUUID().slice(0, 10)}`;
      tx.set(adminDb.doc(`churches/${input.churchId}/activityFeed/${afId}`), {
        id: afId,
        churchId: input.churchId,
        type: 'appointment',
        title: `${input.targetType === 'weekly' ? 'Weekly Leader Revoked' : 'Guest Leader Removed'}: ${targetSvc.title}`.slice(0, 140),
        detail: `Updated by ${actorDisplayName}: ${input.reason}`.slice(0, 400),
        actorName: actorDisplayName.slice(0, 120),
        timestamp: 'Just now',
        route: 'services',
        createdByUid: caller.uid,
        createdAt: nowTs,
      });

      result = {
        serviceId: input.serviceId,
        targetType: input.targetType,
        revokedAppointmentIds: revokedIds,
      };
    });

    if (deniedMessage) {
      await recordDeniedAttempt(
        input.churchId,
        caller.uid,
        'appointments',
        input.serviceId,
        deniedMessage,
        rawToken
      );
      throw new OnboardingApiError(
        403,
        'APPOINTMENT_UPDATE_DENIED',
        'You are not authorized to revoke this service appointment.'
      );
    }

    if (!result) {
      throw new OnboardingApiError(500, 'INTERNAL_ERROR', 'Failed to revoke service appointment.');
    }
    return result;
  } catch (err) {
    if (err instanceof OnboardingApiError) throw err;
    if (!isAdminIamUnavailable(err)) throw err;

    const ctx = await loadChurchAuthorityContextViaRest(input.churchId, caller.uid, rawToken);
    const svcSnap = await restGetDocumentWithMeta(
      `churches/${input.churchId}/services/${input.serviceId}`,
      rawToken
    );
    if (!svcSnap) {
      throw new OnboardingApiError(404, 'SERVICE_NOT_FOUND', 'Target service record was not found.');
    }
    const targetSvc = svcSnap.data as unknown as WeeklyService;
    const plan = ctx.plans.find((p) => p.id === targetSvc.monthlyPlanId);
    const isOverseer = ctx.member.permanentPosition === PermanentPosition.ChurchOverseer;
    const canScope =
      input.targetType === 'weekly'
        ? canAppointWeeklyLeaderInScope({
            permanentPosition: ctx.member.permanentPosition,
            uid: ctx.member.uid,
            leaderId: ctx.member.leaderId,
            plan,
            appointments: ctx.appointments,
            delegations: ctx.delegations,
          })
        : canAppointGuestLeaderInScope({
            permanentPosition: ctx.member.permanentPosition,
            uid: ctx.member.uid,
            leaderId: ctx.member.leaderId,
            plan,
            appointments: ctx.appointments,
            delegations: ctx.delegations,
          });

    if (!isOverseer && !canScope) {
      await recordDeniedAttempt(
        input.churchId,
        caller.uid,
        'appointments',
        input.serviceId,
        `Denied revoking ${input.targetType} appointment on service ${input.serviceId}.`,
        rawToken
      );
      throw new OnboardingApiError(
        403,
        'APPOINTMENT_UPDATE_DENIED',
        'You are not authorized to revoke this service appointment.'
      );
    }

    const writes: Array<{
      relativePath: string;
      data: Record<string, unknown>;
      timestampFields: string[];
      updateMaskFieldPaths?: string[];
      precondition?: { exists?: boolean; updateTime?: string };
    }> = [];
    const revokedIds: string[] = [];

    if (input.targetType === 'weekly') {
      writes.push({
        relativePath: `churches/${input.churchId}/services/${input.serviceId}`,
        data: {
          ...targetSvc,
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
        precondition: requireRestUpdateTime(svcSnap.updateTime, `service ${input.serviceId}`),
      });
      for (const appt of ctx.appointments) {
        if (
          appt.serviceId === input.serviceId &&
          appt.appointmentType === TemporaryAppointmentType.WeeklyServiceLeader &&
          appt.status === 'Active'
        ) {
          revokedIds.push(appt.id);
          writes.push({
            relativePath: `churches/${input.churchId}/appointments/${appt.id}`,
            data: {
              ...appt,
              status: 'Revoked',
              revokedAt: todayIso,
              revokedByUid: caller.uid,
              revocationReason: input.reason.slice(0, 280),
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
            precondition: requireRestUpdateTime(
              ctx.appointmentMetaById.get(appt.id),
              `appointment ${appt.id}`
            ),
          });
        }
      }
    } else {
      const uidsToRemove = new Set<string>();
      const guestLeader = ctx.leaders.find((l) => l.id === input.guestLeaderId);
      if (guestLeader?.linkedUid) uidsToRemove.add(guestLeader.linkedUid);

      for (const appt of ctx.appointments) {
        if (
          appt.serviceId === input.serviceId &&
          appt.appointmentType === TemporaryAppointmentType.GuestLeader &&
          appt.targetLeaderId === input.guestLeaderId
        ) {
          if (appt.targetUid) uidsToRemove.add(appt.targetUid);
          if (appt.status === 'Active') {
            revokedIds.push(appt.id);
            writes.push({
              relativePath: `churches/${input.churchId}/appointments/${appt.id}`,
              data: {
                ...appt,
                status: 'Revoked',
                revokedAt: todayIso,
                revokedByUid: caller.uid,
                revocationReason: input.reason.slice(0, 280),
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
              precondition: requireRestUpdateTime(
                ctx.appointmentMetaById.get(appt.id),
                `appointment ${appt.id}`
              ),
            });
          }
        }
      }
      writes.push({
        relativePath: `churches/${input.churchId}/services/${input.serviceId}`,
        data: {
          ...targetSvc,
          guestLeaderIds: (targetSvc.guestLeaderIds || []).filter((id) => id !== input.guestLeaderId),
          guestLeaderUids: (targetSvc.guestLeaderUids || []).filter((uid) => !uidsToRemove.has(uid)),
          updatedByUid: caller.uid,
        },
        timestampFields: ['updatedAt'],
        updateMaskFieldPaths: ['guestLeaderIds', 'guestLeaderUids', 'updatedByUid', 'updatedAt'],
        precondition: requireRestUpdateTime(svcSnap.updateTime, `service ${input.serviceId}`),
      });
    }

    writes.push({
      relativePath: `churches/${input.churchId}/auditLogs/${auditId}`,
      data: {
        id: auditId,
        churchId: input.churchId,
        action: input.targetType === 'weekly' ? 'WEEKLY_LEADER_REVOKED' : 'GUEST_LEADER_REMOVED',
        actorUid: caller.uid,
        targetCollection: 'services',
        targetRecordId: input.serviceId,
        targetUid: input.targetType === 'weekly' ? targetSvc.weeklyLeaderUid || '' : input.guestLeaderId || '',
        summary: `${input.targetType === 'weekly' ? 'Revoked weekly leader' : 'Removed guest leader'} on "${targetSvc.title}": ${input.reason.slice(0, 140)}`,
      },
      timestampFields: ['createdAt'],
      precondition: { exists: false },
    });

    await restCommitWrites(writes, rawToken);
    return {
      serviceId: input.serviceId,
      targetType: input.targetType,
      revokedAppointmentIds: revokedIds,
    };
  }
}
