import crypto from 'crypto';
import { FieldValue } from 'firebase-admin/firestore';
import type { Request } from 'express';
import {
  ChurchWorkspace,
  PermanentPosition,
  ShepherdDeskUserProfile,
  UserChurchMembership,
} from '../types/domain';
import { getCountryByIsoCode, getSuggestedTimezoneForCountry } from '../utils/locations';
import {
  combineInternationalPhone,
  joinChurchRequestSchema,
  onboardingSubmissionSchema,
} from '../utils/validation';
import {
  getAdminAuth,
  getAdminFirestore,
  getFirebaseProjectId,
  getFirestoreDatabaseId,
} from './firebaseAdmin';

export interface VerifiedCaller {
  uid: string;
  email: string;
  emailVerified: boolean;
  name: string;
}

export class OnboardingApiError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export async function authenticateRequest(req: Request): Promise<{
  caller: VerifiedCaller;
  rawToken: string;
}> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    throw new OnboardingApiError(401, 'UNAUTHENTICATED', 'Authentication token is required.');
  }

  const rawToken = authHeader.slice('Bearer '.length).trim();
  if (!rawToken) {
    throw new OnboardingApiError(401, 'UNAUTHENTICATED', 'Authentication token is empty.');
  }

  try {
    const decoded = await getAdminAuth().verifyIdToken(rawToken);
    return {
      caller: {
        uid: decoded.uid,
        email: decoded.email || '',
        emailVerified: Boolean(decoded.email_verified),
        name: typeof decoded.name === 'string' ? decoded.name : '',
      },
      rawToken,
    };
  } catch {
    throw new OnboardingApiError(401, 'INVALID_TOKEN', 'Your session has expired or is invalid. Please sign in again.');
  }
}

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

function makeDeterministicChurchId(uid: string, idempotencyKey: string): string {
  const hash = crypto
    .createHash('sha256')
    .update(`${uid}:${idempotencyKey}`)
    .digest('hex')
    .slice(0, 16);
  return `church-${hash}`;
}

function makeShortName(name: string): string {
  const trimmed = name.trim();
  return trimmed.length <= 24 ? trimmed : trimmed.slice(0, 24).trim();
}

function defaultServiceCategories(): string[] {
  return [
    'Sunday Service',
    'Communion Service',
    'Midweek Service',
    'Prayer Gathering',
    'Special Service',
  ];
}

function defaultGroupCategories(): string[] {
  return [
    'Worship & Music',
    'Technical & Media',
    'Hospitality & Ushering',
    'Pastoral & Care',
    'Generational Ministry',
  ];
}

// ── Firestore v1 REST Helpers (Caller-Token Bound, Rules-Enforced Fallback) ──
type FirestoreValue =
  | { stringValue: string }
  | { integerValue: string }
  | { booleanValue: boolean }
  | { timestampValue: string }
  | { arrayValue: { values: FirestoreValue[] } }
  | { mapValue: { fields: Record<string, FirestoreValue> } }
  | { nullValue: null };

function toFirestoreValue(val: unknown): FirestoreValue {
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
  const projectId = getFirebaseProjectId();
  const dbId = getFirestoreDatabaseId();
  return `projects/${projectId}/databases/${dbId}`;
}

function firestoreDocPath(relativePath: string): string {
  return `${firestoreDbRootPath()}/documents/${relativePath}`;
}

async function restGetDocument(relativePath: string, idToken: string): Promise<Record<string, unknown> | null> {
  const url = `https://firestore.googleapis.com/v1/${firestoreDocPath(relativePath)}`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (res.status === 404) return null;
  if (!res.ok) {
    const text = await res.text();
    throw new OnboardingApiError(
      res.status === 403 ? 403 : 502,
      res.status === 403 ? 'FIRESTORE_RULES_REQUIRED' : 'FIRESTORE_READ_FAILED',
      res.status === 403
        ? 'Firestore Security Rules denied this read. Deploy firestore.rules to shepherddesk-ae14a or grant server IAM access.'
        : `Firestore read error (${res.status}): ${text.slice(0, 200)}`
    );
  }
  const json = (await res.json()) as { fields?: Record<string, Record<string, unknown>> };
  return fromFirestoreDoc(json);
}

async function restListCollection(relativeCollectionPath: string, idToken: string): Promise<Array<Record<string, unknown>>> {
  const url = `https://firestore.googleapis.com/v1/${firestoreDocPath(relativeCollectionPath)}?pageSize=25`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (res.status === 404) return [];
  if (!res.ok) {
    const text = await res.text();
    throw new OnboardingApiError(
      res.status === 403 ? 403 : 502,
      res.status === 403 ? 'FIRESTORE_RULES_REQUIRED' : 'FIRESTORE_LIST_FAILED',
      res.status === 403
        ? 'Firestore Security Rules denied listing memberships. Deploy firestore.rules to shepherddesk-ae14a or grant server IAM access.'
        : `Firestore list error (${res.status}): ${text.slice(0, 200)}`
    );
  }
  const json = (await res.json()) as { documents?: Array<{ fields?: Record<string, Record<string, unknown>> }> };
  return (json.documents || []).map((doc) => fromFirestoreDoc(doc));
}

async function restCommitWrites(
  writes: Array<{
    relativePath: string;
    data: Record<string, unknown>;
    timestampFields: string[];
    preconditionExists?: boolean;
  }>,
  idToken: string
): Promise<void> {
  const url = `https://firestore.googleapis.com/v1/${firestoreDbRootPath()}/documents:commit`;
  const formattedWrites = writes.flatMap((w) => {
    const fields: Record<string, FirestoreValue> = {};
    for (const [k, v] of Object.entries(w.data)) {
      if (v !== undefined) {
        fields[k] = toFirestoreValue(v);
      }
    }
    const updateWrite: Record<string, unknown> = {
      update: {
        name: firestoreDocPath(w.relativePath),
        fields,
      },
      ...(w.preconditionExists !== undefined
        ? { currentDocument: { exists: w.preconditionExists } }
        : {}),
      ...(w.timestampFields.length > 0
        ? {
            updateTransforms: w.timestampFields.map((fieldPath) => ({
              fieldPath,
              setToServerValue: 'REQUEST_TIME',
            })),
          }
        : {}),
    };
    return [updateWrite];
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
    if (res.status === 409 || bodyText.includes('ALREADY_EXISTS') || bodyText.includes('FAILED_PRECONDITION')) {
      throw new OnboardingApiError(409, 'ALREADY_EXISTS', 'Workspace or onboarding record already exists.');
    }
    if (res.status === 403 || bodyText.includes('PERMISSION_DENIED')) {
      throw new OnboardingApiError(
        403,
        'FIRESTORE_RULES_REQUIRED',
        'Firestore rejected the write under the currently deployed rules. Please deploy firestore.rules to project shepherddesk-ae14a (or grant Cloud Datastore User IAM to the backend service account) and retry.'
      );
    }
    throw new OnboardingApiError(502, 'FIRESTORE_COMMIT_FAILED', `Firestore commit failed: ${bodyText.slice(0, 240)}`);
  }
}

function buildChurchWorkspaceModel(
  churchDoc: Record<string, unknown>,
  settingsDoc?: Record<string, unknown> | null
): ChurchWorkspace {
  const churchId = String(churchDoc.id || '');
  const timezone = String(settingsDoc?.timezone || churchDoc.timezone || 'UTC');

  return {
    id: churchId,
    name: String(churchDoc.name || 'Church Workspace'),
    shortName: String(churchDoc.shortName || 'Church'),
    city: String(churchDoc.city || ''),
    country: String(churchDoc.countryName || churchDoc.country || ''),
    countryCode: String(churchDoc.countryCode || ''),
    subdivisionLabel: String(churchDoc.subdivisionLabel || ''),
    subdivisionCode: String(churchDoc.subdivisionCode || ''),
    subdivisionName: String(churchDoc.subdivisionName || ''),
    addressLine: String(churchDoc.addressLine || ''),
    locationNotes: String(churchDoc.locationNotes || ''),
    contactDialCode: String(churchDoc.contactDialCode || ''),
    contactPhone: String(churchDoc.contactPhone || ''),
    fullContactPhone: String(churchDoc.fullContactPhone || ''),
    contactEmail: String(churchDoc.contactEmail || ''),
    website: String(churchDoc.website || ''),
    logoUrl: String(churchDoc.logoUrl || ''),
    denominationOrNetwork: String(churchDoc.denominationOrNetwork || ''),
    primaryVenue: String(churchDoc.primaryVenue || churchDoc.addressLine || ''),
    establishedYear: Number(churchDoc.establishedYear || new Date().getFullYear()),
    overseerId: String(churchDoc.overseerUid || ''),
    motto: String(churchDoc.motto || ''),
    settings: {
      churchId,
      tagline: String(settingsDoc?.tagline || 'Leadership. Coordination. Ministry.'),
      timezone,
      weekStartsOn: settingsDoc?.weekStartsOn === 'Monday' ? 'Monday' : 'Sunday',
      defaultServiceDurationMins: Number(settingsDoc?.defaultServiceDurationMins || 120),
      allowMonthlyLeaderGuestAppointment:
        settingsDoc?.allowMonthlyLeaderGuestAppointment !== undefined
          ? Boolean(settingsDoc.allowMonthlyLeaderGuestAppointment)
          : true,
      requireTaskAcknowledgement:
        settingsDoc?.requireTaskAcknowledgement !== undefined
          ? Boolean(settingsDoc.requireTaskAcknowledgement)
          : true,
      serviceCategories: Array.isArray(settingsDoc?.serviceCategories)
        ? (settingsDoc.serviceCategories as string[])
        : defaultServiceCategories(),
      groupCategories: Array.isArray(settingsDoc?.groupCategories)
        ? (settingsDoc.groupCategories as string[])
        : defaultGroupCategories(),
      hierarchyTiers: [
        {
          id: `${churchId}-tier-1`,
          title: 'Church Overseer',
          level: 1,
          canLeadMonthlyService: true,
          canLeadWeeklyService: true,
          canDelegateTasks: true,
        },
        {
          id: `${churchId}-tier-2`,
          title: 'Assistant Pastor',
          level: 2,
          canLeadMonthlyService: true,
          canLeadWeeklyService: true,
          canDelegateTasks: true,
        },
        {
          id: `${churchId}-tier-3`,
          title: 'Minister',
          level: 3,
          canLeadMonthlyService: true,
          canLeadWeeklyService: true,
          canDelegateTasks: true,
        },
        {
          id: `${churchId}-tier-4`,
          title: 'Group Leader',
          level: 4,
          canLeadMonthlyService: false,
          canLeadWeeklyService: true,
          canDelegateTasks: true,
        },
        {
          id: `${churchId}-tier-5`,
          title: 'Team Leader',
          level: 5,
          canLeadMonthlyService: false,
          canLeadWeeklyService: false,
          canDelegateTasks: true,
        },
        {
          id: `${churchId}-tier-6`,
          title: 'Team Member',
          level: 6,
          canLeadMonthlyService: false,
          canLeadWeeklyService: false,
          canDelegateTasks: false,
        },
      ],
      notificationPreferences: {
        appointments: true,
        taskAssignments: true,
        taskAcknowledgements: true,
        deadlines: true,
        announcements: true,
        scheduleChanges: true,
      },
    },
  };
}

export async function completeOnboarding(
  caller: VerifiedCaller,
  rawBody: unknown,
  rawToken: string
): Promise<{
  alreadyExisted: boolean;
  churchId: string;
  profile: ShepherdDeskUserProfile;
  membership: UserChurchMembership;
  workspace: ChurchWorkspace;
}> {
  if (!caller.emailVerified) {
    throw new OnboardingApiError(
      403,
      'EMAIL_NOT_VERIFIED',
      'Please verify your email address before creating your church workspace.'
    );
  }

  const parsed = onboardingSubmissionSchema.safeParse(rawBody);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    throw new OnboardingApiError(
      400,
      'VALIDATION_ERROR',
      firstIssue?.message || 'Submitted registration details are incomplete or invalid.'
    );
  }

  const input = parsed.data;
  const personalCountry = getCountryByIsoCode(input.personal.countryCode);
  const churchCountry = getCountryByIsoCode(input.church.countryCode);
  if (!personalCountry || !churchCountry) {
    throw new OnboardingApiError(400, 'INVALID_COUNTRY', 'Selected country is not supported.');
  }

  const churchId = makeDeterministicChurchId(caller.uid, input.idempotencyKey);
  const idempotencyDocId = `${caller.uid}_${input.idempotencyKey}`;
  const auditLogId = `audit-${crypto.randomUUID().slice(0, 12)}`;
  const nowIso = new Date().toISOString();

  const fullPhone = combineInternationalPhone(input.personal.phoneDialCode, input.personal.phoneNumber);
  const fullChurchPhone = combineInternationalPhone(
    input.church.contactDialCode,
    input.church.contactPhone
  );
  const displayName = `${input.personal.firstName.trim()} ${input.personal.lastName.trim()}`.trim();
  const churchShortName = makeShortName(input.church.churchName);
  const churchTimezone =
    input.personal.timezone.trim() || getSuggestedTimezoneForCountry(churchCountry.isoCode);

  const userAccountData = {
    uid: caller.uid,
    firstName: input.personal.firstName.trim(),
    lastName: input.personal.lastName.trim(),
    displayName,
    avatarUrl: input.personal.avatarUrl?.trim() || '',
    preferredLanguage: input.personal.preferredLanguage?.trim() || 'English',
    timezone: input.personal.timezone.trim(),
    activeChurchId: churchId,
    onboardingStatus: 'completed' as const,
    termsAcceptedAt: nowIso,
  };

  const userPrivateData = {
    uid: caller.uid,
    email: caller.email || input.personal.email.trim(),
    phoneDialCode: input.personal.phoneDialCode.trim(),
    phoneNumber: input.personal.phoneNumber.trim(),
    fullPhone,
    countryCode: personalCountry.isoCode,
    countryName: personalCountry.name,
    subdivisionLabel: personalCountry.subdivisionLabel,
    subdivisionCode: input.personal.subdivisionCode?.trim() || '',
    subdivisionName: input.personal.subdivisionName.trim(),
    city: input.personal.city.trim(),
    addressLine: input.personal.addressLine.trim(),
  };

  // Authoritative server-assigned role: Church Overseer ONLY for initial workspace bootstrap
  const churchWorkspaceData = {
    id: churchId,
    name: input.church.churchName.trim(),
    shortName: churchShortName,
    overseerUid: caller.uid,
    countryCode: churchCountry.isoCode,
    countryName: churchCountry.name,
    subdivisionLabel: churchCountry.subdivisionLabel,
    subdivisionCode: input.church.subdivisionCode?.trim() || '',
    subdivisionName: input.church.subdivisionName.trim(),
    city: input.church.city.trim(),
    addressLine: input.church.addressLine.trim(),
    locationNotes: input.church.locationNotes?.trim() || '',
    contactDialCode: input.church.contactDialCode.trim(),
    contactPhone: input.church.contactPhone.trim(),
    fullContactPhone: fullChurchPhone,
    contactEmail: input.church.contactEmail?.trim() || '',
    website: input.church.website?.trim() || '',
    logoUrl: input.church.logoUrl?.trim() || '',
    denominationOrNetwork: input.church.denominationOrNetwork?.trim() || '',
    primaryVenue: input.church.addressLine.trim(),
    motto: '',
    establishedYear: new Date().getFullYear(),
    timezone: churchTimezone,
  };

  const churchMembershipData = {
    uid: caller.uid,
    churchId,
    firstName: userAccountData.firstName,
    lastName: userAccountData.lastName,
    displayName,
    permanentPosition: PermanentPosition.ChurchOverseer,
    status: 'Active' as const,
    appointedByUid: caller.uid,
  };

  const userMembershipIndexData = {
    uid: caller.uid,
    churchId,
    churchName: churchWorkspaceData.name,
    churchShortName: churchWorkspaceData.shortName,
    churchCity: churchWorkspaceData.city,
    churchCountry: churchWorkspaceData.countryName,
    permanentPosition: PermanentPosition.ChurchOverseer,
    status: 'Active' as const,
  };

  const churchSettingsData = {
    churchId,
    tagline: 'Leadership. Coordination. Ministry.',
    timezone: churchTimezone,
    weekStartsOn: 'Sunday' as const,
    defaultServiceDurationMins: 120,
    allowMonthlyLeaderGuestAppointment: true,
    requireTaskAcknowledgement: true,
    serviceCategories: defaultServiceCategories(),
    groupCategories: defaultGroupCategories(),
  };

  const auditLogData = {
    id: auditLogId,
    churchId,
    action: 'WORKSPACE_INITIALIZED',
    actorUid: caller.uid,
    targetCollection: 'churches',
    targetRecordId: churchId,
    targetUid: caller.uid,
    summary: `Initial workspace "${churchWorkspaceData.name}" created with initial Church Overseer.`,
  };

  const idempotencyData = {
    uid: caller.uid,
    submissionKey: input.idempotencyKey,
    churchId,
  };

  let alreadyExisted = false;

  try {
    const adminDb = getAdminFirestore();
    await adminDb.runTransaction(async (tx) => {
      const idempRef = adminDb.doc(`onboardingIdempotency/${idempotencyDocId}`);
      const idempSnap = await tx.get(idempRef);
      if (idempSnap.exists) {
        alreadyExisted = true;
        return;
      }

      const churchRef = adminDb.doc(`churches/${churchId}`);
      const churchSnap = await tx.get(churchRef);
      if (churchSnap.exists) {
        alreadyExisted = true;
        return;
      }

      const nowTs = FieldValue.serverTimestamp();
      tx.set(adminDb.doc(`users/${caller.uid}`), {
        ...userAccountData,
        createdAt: nowTs,
        updatedAt: nowTs,
      });
      tx.set(adminDb.doc(`users/${caller.uid}/private/profile`), {
        ...userPrivateData,
        updatedAt: nowTs,
      });
      tx.set(churchRef, {
        ...churchWorkspaceData,
        createdAt: nowTs,
        updatedAt: nowTs,
      });
      tx.set(adminDb.doc(`churches/${churchId}/members/${caller.uid}`), {
        ...churchMembershipData,
        joinedAt: nowTs,
        updatedAt: nowTs,
      });
      tx.set(adminDb.doc(`users/${caller.uid}/memberships/${churchId}`), {
        ...userMembershipIndexData,
        joinedAt: nowTs,
        updatedAt: nowTs,
      });
      tx.set(adminDb.doc(`churches/${churchId}/settings/default`), {
        ...churchSettingsData,
        updatedAt: nowTs,
      });
      tx.set(adminDb.doc(`churches/${churchId}/auditLogs/${auditLogId}`), {
        ...auditLogData,
        createdAt: nowTs,
      });
      tx.set(idempRef, {
        ...idempotencyData,
        createdAt: nowTs,
      });
    });
  } catch (err) {
    if (!isAdminIamUnavailable(err)) {
      throw err;
    }

    // Preview fallback when AI Studio preview SA lacks project IAM:
    // Use caller's verified Firebase ID token via atomic Firestore REST :commit,
    // strictly enforced by Google Cloud Firestore Security Rules & preconditions.
    const existingIdemp = await restGetDocument(`onboardingIdempotency/${idempotencyDocId}`, rawToken);
    if (existingIdemp && existingIdemp.churchId) {
      alreadyExisted = true;
    } else {
      const existingUser = await restGetDocument(`users/${caller.uid}`, rawToken);
      try {
        await restCommitWrites(
          [
            {
              relativePath: `users/${caller.uid}`,
              data: {
                ...userAccountData,
                ...(existingUser?.createdAt ? { createdAt: existingUser.createdAt } : {}),
              },
              timestampFields: existingUser?.createdAt ? ['updatedAt'] : ['createdAt', 'updatedAt'],
            },
            {
              relativePath: `users/${caller.uid}/private/profile`,
              data: userPrivateData,
              timestampFields: ['updatedAt'],
            },
            {
              relativePath: `churches/${churchId}`,
              data: churchWorkspaceData,
              timestampFields: ['createdAt', 'updatedAt'],
              preconditionExists: false,
            },
            {
              relativePath: `churches/${churchId}/members/${caller.uid}`,
              data: churchMembershipData,
              timestampFields: ['joinedAt', 'updatedAt'],
              preconditionExists: false,
            },
            {
              relativePath: `users/${caller.uid}/memberships/${churchId}`,
              data: userMembershipIndexData,
              timestampFields: ['joinedAt', 'updatedAt'],
              preconditionExists: false,
            },
            {
              relativePath: `churches/${churchId}/settings/default`,
              data: churchSettingsData,
              timestampFields: ['updatedAt'],
              preconditionExists: false,
            },
            {
              relativePath: `churches/${churchId}/auditLogs/${auditLogId}`,
              data: auditLogData,
              timestampFields: ['createdAt'],
              preconditionExists: false,
            },
            {
              relativePath: `onboardingIdempotency/${idempotencyDocId}`,
              data: idempotencyData,
              timestampFields: ['createdAt'],
              preconditionExists: false,
            },
          ],
          rawToken
        );
      } catch (commitErr) {
        if (commitErr instanceof OnboardingApiError && commitErr.code === 'ALREADY_EXISTS') {
          alreadyExisted = true;
        } else {
          throw commitErr;
        }
      }
    }
  }

  return {
    alreadyExisted,
    churchId,
    profile: {
      ...userAccountData,
      ...userPrivateData,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    membership: {
      ...userMembershipIndexData,
      joinedAt: nowIso,
      updatedAt: nowIso,
    },
    workspace: buildChurchWorkspaceModel(churchWorkspaceData, churchSettingsData),
  };
}

export async function fetchSessionSnapshot(
  caller: VerifiedCaller,
  rawToken: string
): Promise<{
  profile: ShepherdDeskUserProfile | null;
  memberships: UserChurchMembership[];
  workspaces: ChurchWorkspace[];
}> {
  const uid = caller.uid;

  try {
    const adminDb = getAdminFirestore();
    const [userSnap, privateSnap, membershipsSnap] = await Promise.all([
      adminDb.doc(`users/${uid}`).get(),
      adminDb.doc(`users/${uid}/private/profile`).get(),
      adminDb.collection(`users/${uid}/memberships`).limit(25).get(),
    ]);

    if (!userSnap.exists) {
      return { profile: null, memberships: [], workspaces: [] };
    }

    const userDoc = userSnap.data() || {};
    const privateDoc = privateSnap.exists ? privateSnap.data() || {} : {};
    const memberships = membershipsSnap.docs
      .map((d) => d.data() as UserChurchMembership)
      .filter((m) => m.status === 'Active');

    const workspaces: ChurchWorkspace[] = [];
    for (const m of memberships) {
      const [cSnap, sSnap] = await Promise.all([
        adminDb.doc(`churches/${m.churchId}`).get(),
        adminDb.doc(`churches/${m.churchId}/settings/default`).get(),
      ]);
      if (cSnap.exists) {
        workspaces.push(buildChurchWorkspaceModel(cSnap.data() || {}, sSnap.exists ? sSnap.data() : null));
      }
    }

    return {
      profile: {
        uid,
        firstName: String(userDoc.firstName || ''),
        lastName: String(userDoc.lastName || ''),
        displayName: String(userDoc.displayName || ''),
        email: String(privateDoc.email || caller.email || ''),
        phoneDialCode: String(privateDoc.phoneDialCode || ''),
        phoneNumber: String(privateDoc.phoneNumber || ''),
        fullPhone: String(privateDoc.fullPhone || ''),
        countryCode: String(privateDoc.countryCode || ''),
        countryName: String(privateDoc.countryName || ''),
        subdivisionLabel: String(privateDoc.subdivisionLabel || ''),
        subdivisionCode: String(privateDoc.subdivisionCode || ''),
        subdivisionName: String(privateDoc.subdivisionName || ''),
        city: String(privateDoc.city || ''),
        addressLine: String(privateDoc.addressLine || ''),
        avatarUrl: String(userDoc.avatarUrl || ''),
        preferredLanguage: String(userDoc.preferredLanguage || 'English'),
        timezone: String(userDoc.timezone || 'UTC'),
        onboardingStatus: userDoc.onboardingStatus === 'completed' ? 'completed' : 'incomplete',
        activeChurchId: String(userDoc.activeChurchId || ''),
        termsAcceptedAt: String(userDoc.termsAcceptedAt || ''),
        createdAt: String(userDoc.createdAt || ''),
        updatedAt: String(userDoc.updatedAt || ''),
      },
      memberships,
      workspaces,
    };
  } catch (err) {
    if (!isAdminIamUnavailable(err)) {
      throw err;
    }

    const userDoc = await restGetDocument(`users/${uid}`, rawToken);
    if (!userDoc) {
      return { profile: null, memberships: [], workspaces: [] };
    }

    const [privateDoc, membershipDocs] = await Promise.all([
      restGetDocument(`users/${uid}/private/profile`, rawToken),
      restListCollection(`users/${uid}/memberships`, rawToken),
    ]);

    const memberships: UserChurchMembership[] = membershipDocs
      .map((m) => ({
        uid: String(m.uid || uid),
        churchId: String(m.churchId || ''),
        churchName: String(m.churchName || ''),
        churchShortName: String(m.churchShortName || ''),
        churchCity: String(m.churchCity || ''),
        churchCountry: String(m.churchCountry || ''),
        permanentPosition: m.permanentPosition as PermanentPosition,
        status: (m.status as UserChurchMembership['status']) || 'Active',
        joinedAt: String(m.joinedAt || ''),
        updatedAt: String(m.updatedAt || ''),
      }))
      .filter((m) => m.status === 'Active' && m.churchId);

    const workspaces: ChurchWorkspace[] = [];
    for (const m of memberships) {
      const [cDoc, sDoc] = await Promise.all([
        restGetDocument(`churches/${m.churchId}`, rawToken),
        restGetDocument(`churches/${m.churchId}/settings/default`, rawToken),
      ]);
      if (cDoc) {
        workspaces.push(buildChurchWorkspaceModel(cDoc, sDoc));
      }
    }

    return {
      profile: {
        uid,
        firstName: String(userDoc.firstName || ''),
        lastName: String(userDoc.lastName || ''),
        displayName: String(userDoc.displayName || ''),
        email: String(privateDoc?.email || caller.email || ''),
        phoneDialCode: String(privateDoc?.phoneDialCode || ''),
        phoneNumber: String(privateDoc?.phoneNumber || ''),
        fullPhone: String(privateDoc?.fullPhone || ''),
        countryCode: String(privateDoc?.countryCode || ''),
        countryName: String(privateDoc?.countryName || ''),
        subdivisionLabel: String(privateDoc?.subdivisionLabel || ''),
        subdivisionCode: String(privateDoc?.subdivisionCode || ''),
        subdivisionName: String(privateDoc?.subdivisionName || ''),
        city: String(privateDoc?.city || ''),
        addressLine: String(privateDoc?.addressLine || ''),
        avatarUrl: String(userDoc.avatarUrl || ''),
        preferredLanguage: String(userDoc.preferredLanguage || 'English'),
        timezone: String(userDoc.timezone || 'UTC'),
        onboardingStatus: userDoc.onboardingStatus === 'completed' ? 'completed' : 'incomplete',
        activeChurchId: String(userDoc.activeChurchId || ''),
        termsAcceptedAt: String(userDoc.termsAcceptedAt || ''),
        createdAt: String(userDoc.createdAt || ''),
        updatedAt: String(userDoc.updatedAt || ''),
      },
      memberships,
      workspaces,
    };
  }
}

export async function submitJoinChurchRequest(
  caller: VerifiedCaller,
  rawBody: unknown,
  rawToken: string
): Promise<{ status: 'Pending'; churchId: string }> {
  if (!caller.emailVerified) {
    throw new OnboardingApiError(
      403,
      'EMAIL_NOT_VERIFIED',
      'Verify your email address before requesting access to an existing church.'
    );
  }

  const parsed = joinChurchRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    throw new OnboardingApiError(400, 'VALIDATION_ERROR', parsed.error.issues[0]?.message || 'Invalid join request.');
  }

  const { churchId, fullName, note } = parsed.data;
  // Strictly hardcode lowest-privilege pending request — never Overseer, never auto-approved
  const joinPayload = {
    uid: caller.uid,
    churchId,
    fullName: fullName.trim(),
    requestedPosition: PermanentPosition.TeamMember,
    note: note.trim(),
    status: 'Pending',
  };

  try {
    const adminDb = getAdminFirestore();
    const churchSnap = await adminDb.doc(`churches/${churchId}`).get();
    if (!churchSnap.exists) {
      throw new OnboardingApiError(404, 'CHURCH_NOT_FOUND', 'No church workspace matched that Church ID.');
    }
    const memberSnap = await adminDb.doc(`churches/${churchId}/members/${caller.uid}`).get();
    if (memberSnap.exists) {
      throw new OnboardingApiError(409, 'ALREADY_MEMBER', 'You already have a membership record for this church.');
    }

    const nowTs = FieldValue.serverTimestamp();
    await adminDb.doc(`churches/${churchId}/joinRequests/${caller.uid}`).set({
      ...joinPayload,
      createdAt: nowTs,
      updatedAt: nowTs,
    });
  } catch (err) {
    if (err instanceof OnboardingApiError) throw err;
    if (!isAdminIamUnavailable(err)) throw err;

    await restCommitWrites(
      [
        {
          relativePath: `churches/${churchId}/joinRequests/${caller.uid}`,
          data: joinPayload,
          timestampFields: ['createdAt', 'updatedAt'],
          preconditionExists: false,
        },
      ],
      rawToken
    );
  }

  return { status: 'Pending', churchId };
}
