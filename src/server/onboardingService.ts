import crypto from 'crypto';
import { FieldValue } from 'firebase-admin/firestore';
import type { Request } from 'express';
import {
  ChurchWorkspace,
  JoinRequestRecord,
  JoinRequestStatus,
  PermanentPosition,
  SessionRecoveryDiagnostics,
  ShepherdDeskUserProfile,
  UserChurchMembership,
} from '../types/domain';
import { getCountryByIsoCode, getSuggestedTimezoneForCountry } from '../utils/locations';
import {
  ALLOWED_JOIN_APPROVAL_POSITIONS,
  combineInternationalPhone,
  joinChurchRequestSchema,
  joinRequestDecisionSchema,
  joinRequestsListQuerySchema,
  VALID_ID_REGEX,
} from '../utils/validation';
import { onboardingSubmissionSchema } from '../utils/onboardingValidation';
import {
  getAdminAuth,
  getAdminFirestore,
  getFirebaseProjectId,
  getFirestoreDatabaseId,
} from './firebaseAdmin';

const EXPECTED_PROJECT_ID = 'shepherddesk-ae14a';
const EXPECTED_DATABASE_ID = '(default)';

export interface VerifiedCaller {
  uid: string;
  email: string;
  emailVerified: boolean;
  name: string;
}

export class OnboardingApiError extends Error {
  status: number;
  code: string;
  diagnostics?: SessionRecoveryDiagnostics;

  constructor(
    status: number,
    code: string,
    message: string,
    diagnostics?: SessionRecoveryDiagnostics
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.diagnostics = diagnostics;
  }
}

function buildDiagnostics(
  partial: Omit<SessionRecoveryDiagnostics, 'projectId' | 'databaseId'>,
  includeServerIds = false
): SessionRecoveryDiagnostics {
  if (!includeServerIds) {
    return { ...partial };
  }
  return {
    ...partial,
    projectId: getFirebaseProjectId(),
    databaseId: getFirestoreDatabaseId(),
  };
}

function getErrorCodeAndMessage(error: unknown): { code: string; message: string } {
  const message = error instanceof Error ? error.message : String(error);
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code)
      : '';
  return { code, message };
}

function isTransientDatabaseError(error: unknown): boolean {
  const { code, message } = getErrorCodeAndMessage(error);
  const lower = message.toLowerCase();
  return (
    code === '14' ||
    code === '4' ||
    code === 'unavailable' ||
    code === 'deadline-exceeded' ||
    code === 'aborted' ||
    code === 'resource-exhausted' ||
    lower.includes('unavailable') ||
    lower.includes('deadline_exceeded') ||
    lower.includes('etimedout') ||
    lower.includes('econnreset') ||
    lower.includes('enotfound') ||
    lower.includes('eai_again') ||
    lower.includes('fetch failed')
  );
}

export function assertExpectedServerProject(): void {
  const rawFirebaseConfig = process.env.FIREBASE_CONFIG?.trim();
  if (rawFirebaseConfig && (rawFirebaseConfig.startsWith('{') || !rawFirebaseConfig.endsWith('.json'))) {
    try {
      const parsed = JSON.parse(rawFirebaseConfig) as { projectId?: unknown };
      if (typeof parsed.projectId === 'string' && parsed.projectId.trim() && parsed.projectId.trim() !== EXPECTED_PROJECT_ID) {
        console.error('[Config] FIREBASE_CONFIG projectId mismatch detected on server.');
        throw new OnboardingApiError(
          500,
          'FIREBASE_CONFIG_ERROR',
          'Workspace service configuration is invalid. Contact your system administrator.'
        );
      }
    } catch (err) {
      if (err instanceof OnboardingApiError) throw err;
      console.error('[Config] Malformed FIREBASE_CONFIG JSON detected on server.');
      throw new OnboardingApiError(
        500,
        'FIREBASE_CONFIG_ERROR',
        'Workspace service configuration is invalid. Contact your system administrator.'
      );
    }
  }

  const candidateVars = [
    process.env.FIREBASE_PROJECT_ID?.trim(),
    process.env.GCLOUD_PROJECT?.trim(),
    process.env.GOOGLE_CLOUD_PROJECT?.trim(),
  ].filter((v): v is string => Boolean(v));

  if (process.env.FUNCTION_TARGET && candidateVars.length === 0 && !rawFirebaseConfig) {
    console.error('[Config] Missing server Firebase project configuration in Cloud Functions runtime.');
    throw new OnboardingApiError(
      500,
      'FIREBASE_CONFIG_ERROR',
      'Workspace service configuration is invalid. Contact your system administrator.'
    );
  }

  for (const candidate of candidateVars) {
    if (candidate !== EXPECTED_PROJECT_ID) {
      console.error('[Config] Conflicting server Firebase project variable detected.');
      throw new OnboardingApiError(
        500,
        'FIREBASE_CONFIG_ERROR',
        'Workspace service configuration is invalid. Contact your system administrator.'
      );
    }
  }

  const projectId = getFirebaseProjectId();
  const databaseId = getFirestoreDatabaseId();
  if (projectId !== EXPECTED_PROJECT_ID || databaseId !== EXPECTED_DATABASE_ID) {
    console.error('[Config] Server Firebase project or database mismatch detected.');
    throw new OnboardingApiError(
      500,
      'FIREBASE_CONFIG_ERROR',
      'Workspace service configuration is invalid. Contact your system administrator.'
    );
  }
}

export async function authenticateRequest(req: Request): Promise<{
  caller: VerifiedCaller;
  rawToken: string;
}> {
  assertExpectedServerProject();

  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    throw new OnboardingApiError(
      401,
      'UNAUTHENTICATED',
      'Authentication is required. Please sign in to continue.',
      buildDiagnostics({
        code: 'UNAUTHENTICATED',
        httpStatus: 401,
        denialCategory: 'auth-token',
        authSource: 'token-verification',
        adminIamDenied: false,
      })
    );
  }

  const rawToken = authHeader.slice('Bearer '.length).trim();
  if (!rawToken || rawToken.length > 8192) {
    throw new OnboardingApiError(
      401,
      'UNAUTHENTICATED',
      'Authentication token is empty or invalid. Please sign in again.',
      buildDiagnostics({
        code: 'UNAUTHENTICATED',
        httpStatus: 401,
        denialCategory: 'auth-token',
        authSource: 'token-verification',
        adminIamDenied: false,
      })
    );
  }

  try {
    const decoded = await getAdminAuth().verifyIdToken(rawToken);
    const uid = typeof decoded?.uid === 'string' ? decoded.uid.trim() : '';
    const sub = typeof decoded?.sub === 'string' ? decoded.sub.trim() : '';
    if (!uid || (sub && sub !== uid)) {
      throw new OnboardingApiError(
        401,
        'INVALID_TOKEN',
        'Your session token is invalid. Please sign in again.',
        buildDiagnostics({
          code: 'INVALID_TOKEN',
          httpStatus: 401,
          denialCategory: 'auth-token',
          authSource: 'token-verification',
          adminIamDenied: false,
        })
      );
    }

    return {
      caller: {
        uid,
        email: typeof decoded.email === 'string' ? decoded.email : '',
        emailVerified: Boolean(decoded.email_verified),
        name: typeof decoded.name === 'string' ? decoded.name : '',
      },
      rawToken,
    };
  } catch (err) {
    if (err instanceof OnboardingApiError) {
      throw err;
    }
    const { code, message } = getErrorCodeAndMessage(err);
    const lower = message.toLowerCase();

    if (code === 'auth/id-token-expired' || lower.includes('expired')) {
      throw new OnboardingApiError(
        401,
        'TOKEN_EXPIRED',
        'Your session token has expired. Retrying or signing in again is required.',
        buildDiagnostics({
          code: 'TOKEN_EXPIRED',
          httpStatus: 401,
          denialCategory: 'auth-token',
          authSource: 'token-verification',
          adminIamDenied: false,
        })
      );
    }

    if (code === 'auth/id-token-revoked' || code === 'auth/user-disabled') {
      throw new OnboardingApiError(
        401,
        'TOKEN_REVOKED',
        'Your authentication session is no longer active. Please sign in again.',
        buildDiagnostics({
          code: 'TOKEN_REVOKED',
          httpStatus: 401,
          denialCategory: 'auth-token',
          authSource: 'token-verification',
          adminIamDenied: false,
        })
      );
    }

    if (
      lower.includes('incorrect "aud"') ||
      lower.includes('incorrect "iss"') ||
      lower.includes('project id') ||
      lower.includes('projectid')
    ) {
      throw new OnboardingApiError(
        500,
        'FIREBASE_CONFIG_ERROR',
        'Authentication project configuration mismatch. Verify ShepherdDesk project settings.',
        buildDiagnostics({
          code: 'FIREBASE_CONFIG_ERROR',
          httpStatus: 500,
          denialCategory: 'config',
          authSource: 'token-verification',
          adminIamDenied: false,
        })
      );
    }

    if (
      code === 'auth/internal-error' ||
      lower.includes('econnreset') ||
      lower.includes('etimedout') ||
      lower.includes('enotfound') ||
      lower.includes('network')
    ) {
      throw new OnboardingApiError(
        503,
        'SERVICE_UNAVAILABLE',
        'Authentication verification service is temporarily unavailable. Please try again shortly.',
        buildDiagnostics({
          code: 'SERVICE_UNAVAILABLE',
          httpStatus: 503,
          denialCategory: 'service-unavailable',
          authSource: 'token-verification',
          adminIamDenied: false,
        })
      );
    }

    throw new OnboardingApiError(
      401,
      'INVALID_TOKEN',
      'Your session is invalid or expired. Please sign in again.',
      buildDiagnostics({
        code: 'INVALID_TOKEN',
        httpStatus: 401,
        denialCategory: 'auth-token',
        authSource: 'token-verification',
        adminIamDenied: false,
      })
    );
  }
}

export function isAdminIamUnavailable(error: unknown): boolean {
  const { code, message } = getErrorCodeAndMessage(error);
  return (
    code === '7' ||
    code === 'permission-denied' ||
    message.includes('PERMISSION_DENIED') ||
    message.includes('Could not load the default credentials') ||
    message.includes('Unable to detect a Project Id')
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
  assertExpectedServerProject();
  const projectId = getFirebaseProjectId();
  const dbId = getFirestoreDatabaseId();
  return `projects/${projectId}/databases/${dbId}`;
}

function firestoreDocPath(relativePath: string): string {
  return `${firestoreDbRootPath()}/documents/${relativePath}`;
}

interface RestLookupTrace {
  adminIamDenied: boolean;
  runQueryAttempted: boolean;
  runQueryStatus?: number;
  directMembershipFallbackAttempted: boolean;
  directMembershipFallbackStatus?: number;
  hasActiveChurchHint: boolean;
}

async function restGetDocument(
  relativePath: string,
  idToken: string,
  diagOptions?: {
    pathPattern?: string;
    trace?: RestLookupTrace;
    isDirectMembershipFallback?: boolean;
  }
): Promise<Record<string, unknown> | null> {
  const url = `https://firestore.googleapis.com/v1/${firestoreDocPath(relativePath)}`;
  const pathPattern = diagOptions?.pathPattern || relativePath;
  const trace = diagOptions?.trace;

  let res: globalThis.Response;
  try {
    res = await fetch(url, {
      headers: { Authorization: `Bearer ${idToken}` },
    });
  } catch {
    throw new OnboardingApiError(
      503,
      'SERVICE_UNAVAILABLE',
      'Temporary connection issue while reaching the workspace database. Please try again.',
      buildDiagnostics({
        code: 'SERVICE_UNAVAILABLE',
        httpStatus: 503,
        denialCategory: 'service-unavailable',
        authSource: 'caller-rest-fallback',
        adminIamDenied: Boolean(trace?.adminIamDenied),
        firestoreOperation: 'get',
        firestorePathPattern: pathPattern,
        runQueryAttempted: trace?.runQueryAttempted,
        runQueryStatus: trace?.runQueryStatus,
        directMembershipFallbackAttempted: trace?.directMembershipFallbackAttempted,
        directMembershipFallbackStatus: trace?.directMembershipFallbackStatus,
        hasActiveChurchHint: trace?.hasActiveChurchHint,
      })
    );
  }
  if (diagOptions?.isDirectMembershipFallback && trace) {
    trace.directMembershipFallbackStatus = res.status;
  }
  if (res.status === 404) return null;
  if (res.status === 401) {
    throw new OnboardingApiError(
      401,
      'TOKEN_EXPIRED',
      'Your authentication token expired while loading your session. Please retry or sign in again.',
      buildDiagnostics({
        code: 'TOKEN_EXPIRED',
        httpStatus: 401,
        denialCategory: 'auth-token',
        authSource: 'caller-rest-fallback',
        adminIamDenied: Boolean(trace?.adminIamDenied),
        firestoreOperation: 'get',
        firestorePathPattern: pathPattern,
        runQueryAttempted: trace?.runQueryAttempted,
        runQueryStatus: trace?.runQueryStatus,
        directMembershipFallbackAttempted: trace?.directMembershipFallbackAttempted,
        directMembershipFallbackStatus: trace?.directMembershipFallbackStatus,
        hasActiveChurchHint: trace?.hasActiveChurchHint,
      })
    );
  }
  if (res.status === 429 || res.status >= 500) {
    throw new OnboardingApiError(
      503,
      'SERVICE_UNAVAILABLE',
      'The workspace database is temporarily unavailable. Please try again in a moment.',
      buildDiagnostics({
        code: 'SERVICE_UNAVAILABLE',
        httpStatus: 503,
        denialCategory: 'service-unavailable',
        authSource: 'caller-rest-fallback',
        adminIamDenied: Boolean(trace?.adminIamDenied),
        firestoreOperation: 'get',
        firestorePathPattern: pathPattern,
        runQueryAttempted: trace?.runQueryAttempted,
        runQueryStatus: trace?.runQueryStatus,
        directMembershipFallbackAttempted: trace?.directMembershipFallbackAttempted,
        directMembershipFallbackStatus: trace?.directMembershipFallbackStatus,
        hasActiveChurchHint: trace?.hasActiveChurchHint,
      })
    );
  }
  if (!res.ok) {
    const code = res.status === 403 ? 'FIRESTORE_RULES_REQUIRED' : 'FIRESTORE_READ_FAILED';
    const diagnostics = buildDiagnostics(
      {
        code,
        httpStatus: res.status === 403 ? 403 : 502,
        denialCategory: res.status === 403 ? 'firestore-security-rules' : 'service-unavailable',
        authSource: 'caller-rest-fallback',
        adminIamDenied: Boolean(trace?.adminIamDenied),
        firestoreOperation: 'get',
        firestorePathPattern: pathPattern,
        runQueryAttempted: trace?.runQueryAttempted,
        runQueryStatus: trace?.runQueryStatus,
        directMembershipFallbackAttempted: trace?.directMembershipFallbackAttempted,
        directMembershipFallbackStatus: trace?.directMembershipFallbackStatus,
        hasActiveChurchHint: trace?.hasActiveChurchHint,
      },
      true
    );
    if (res.status === 403) {
      console.warn(
        `[onboardingService] Firestore REST 403 on GET ${JSON.stringify({
          pathPattern,
          runQueryAttempted: diagnostics.runQueryAttempted,
          runQueryStatus: diagnostics.runQueryStatus,
          directMembershipFallbackAttempted: diagnostics.directMembershipFallbackAttempted,
          directMembershipFallbackStatus: diagnostics.directMembershipFallbackStatus,
        })}`
      );
    } else {
      console.error(
        `[onboardingService] Firestore REST GET error ${JSON.stringify({ status: res.status, pathPattern })}`
      );
    }
    throw new OnboardingApiError(
      res.status === 403 ? 403 : 502,
      code,
      res.status === 403
        ? `Access denied while reading ${pathPattern} under workspace security rules.`
        : 'Unable to read workspace data due to an upstream database error.',
      diagnostics
    );
  }
  const json = (await res.json()) as { fields?: Record<string, Record<string, unknown>> };
  return fromFirestoreDoc(json);
}

/**
 * Queries users/{uid}/memberships via Firestore v1 :runQuery with a structured
 * uid == caller.uid filter so rules checking existing().uid == request.auth.uid
 * AND owner-based list rules both authorize the query without HTTP 403.
 */
async function restQueryUserMemberships(
  uid: string,
  idToken: string,
  activeChurchIdHint?: string,
  trace?: RestLookupTrace
): Promise<Array<Record<string, unknown>>> {
  const effectiveTrace: RestLookupTrace = trace ?? {
    adminIamDenied: true,
    runQueryAttempted: false,
    directMembershipFallbackAttempted: false,
    hasActiveChurchHint: false,
  };
  const hasHint = Boolean(activeChurchIdHint && VALID_ID_REGEX.test(activeChurchIdHint));
  effectiveTrace.hasActiveChurchHint = hasHint;
  effectiveTrace.runQueryAttempted = true;

  const url = `https://firestore.googleapis.com/v1/${firestoreDocPath(`users/${uid}`)}:runQuery`;
  let res: globalThis.Response;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: 'memberships' }],
          where: {
            fieldFilter: {
              field: { fieldPath: 'uid' },
              op: 'EQUAL',
              value: { stringValue: uid },
            },
          },
          limit: 25,
        },
      }),
    });
  } catch {
    throw new OnboardingApiError(
      503,
      'SERVICE_UNAVAILABLE',
      'Temporary connection issue while loading your church memberships. Please try again.',
      buildDiagnostics({
        code: 'SERVICE_UNAVAILABLE',
        httpStatus: 503,
        denialCategory: 'service-unavailable',
        authSource: 'caller-rest-fallback',
        adminIamDenied: effectiveTrace.adminIamDenied,
        firestoreOperation: 'runQuery',
        firestorePathPattern: 'users/{uid}/memberships',
        runQueryAttempted: true,
        hasActiveChurchHint: hasHint,
      })
    );
  }

  effectiveTrace.runQueryStatus = res.status;

  if (res.status === 404) return [];
  if (res.status === 401) {
    throw new OnboardingApiError(
      401,
      'TOKEN_EXPIRED',
      'Your authentication token expired while loading church memberships. Please retry or sign in again.',
      buildDiagnostics({
        code: 'TOKEN_EXPIRED',
        httpStatus: 401,
        denialCategory: 'auth-token',
        authSource: 'caller-rest-fallback',
        adminIamDenied: effectiveTrace.adminIamDenied,
        firestoreOperation: 'runQuery',
        firestorePathPattern: 'users/{uid}/memberships',
        runQueryAttempted: true,
        runQueryStatus: res.status,
        hasActiveChurchHint: hasHint,
      })
    );
  }
  if (res.status === 429 || res.status >= 500) {
    throw new OnboardingApiError(
      503,
      'SERVICE_UNAVAILABLE',
      'The workspace database is temporarily unavailable. Please try again in a moment.',
      buildDiagnostics({
        code: 'SERVICE_UNAVAILABLE',
        httpStatus: 503,
        denialCategory: 'service-unavailable',
        authSource: 'caller-rest-fallback',
        adminIamDenied: effectiveTrace.adminIamDenied,
        firestoreOperation: 'runQuery',
        firestorePathPattern: 'users/{uid}/memberships',
        runQueryAttempted: true,
        runQueryStatus: res.status,
        hasActiveChurchHint: hasHint,
      })
    );
  }

  if (res.status === 403) {
    const runQueryDiag = buildDiagnostics(
      {
        code: 'FIRESTORE_RULES_REQUIRED',
        httpStatus: 403,
        denialCategory: 'firestore-security-rules',
        authSource: 'caller-rest-fallback',
        adminIamDenied: effectiveTrace.adminIamDenied,
        firestoreOperation: 'runQuery',
        firestorePathPattern: 'users/{uid}/memberships',
        runQueryAttempted: true,
        runQueryStatus: 403,
        directMembershipFallbackAttempted: hasHint,
        hasActiveChurchHint: hasHint,
      },
      true
    );
    console.warn(
      `[onboardingService] Firestore REST 403 on :runQuery ${JSON.stringify({
        hasActiveChurchHint: hasHint,
        directMembershipFallbackAttempted: hasHint,
      })}`
    );

    // Fallback to direct document GET on activeChurchId when collection query is restricted
    if (hasHint && activeChurchIdHint) {
      effectiveTrace.directMembershipFallbackAttempted = true;
      const directDoc = await restGetDocument(
        `users/${uid}/memberships/${activeChurchIdHint}`,
        idToken,
        {
          pathPattern: 'users/{uid}/memberships/{activeChurchId}',
          trace: effectiveTrace,
          isDirectMembershipFallback: true,
        }
      );
      return directDoc ? [directDoc] : [];
    }
    throw new OnboardingApiError(
      403,
      'FIRESTORE_RULES_REQUIRED',
      'Access denied while listing users/{uid}/memberships under workspace security rules.',
      runQueryDiag
    );
  }

  if (!res.ok) {
    console.error(`[onboardingService] Firestore REST :runQuery error ${JSON.stringify({ status: res.status })}`);
    throw new OnboardingApiError(
      502,
      'FIRESTORE_LIST_FAILED',
      'Unable to load church memberships due to an upstream database error.',
      buildDiagnostics(
        {
          code: 'FIRESTORE_LIST_FAILED',
          httpStatus: 502,
          denialCategory: 'service-unavailable',
          authSource: 'caller-rest-fallback',
          adminIamDenied: effectiveTrace.adminIamDenied,
          firestoreOperation: 'runQuery',
          firestorePathPattern: 'users/{uid}/memberships',
          runQueryAttempted: true,
          runQueryStatus: res.status,
          hasActiveChurchHint: hasHint,
        },
        true
      )
    );
  }

  const rows = (await res.json()) as Array<{
    document?: { fields?: Record<string, Record<string, unknown>> };
  }>;
  const docs = rows
    .filter((row) => Boolean(row.document))
    .map((row) => fromFirestoreDoc(row.document!));

  if (docs.length === 0 && hasHint && activeChurchIdHint) {
    effectiveTrace.directMembershipFallbackAttempted = true;
    const directDoc = await restGetDocument(
      `users/${uid}/memberships/${activeChurchIdHint}`,
      idToken,
      {
        pathPattern: 'users/{uid}/memberships/{activeChurchId}',
        trace: effectiveTrace,
        isDirectMembershipFallback: true,
      }
    );
    if (directDoc) {
      return [directDoc];
    }
  }

  return docs;
}

function sanitizeFirestoreErrorMessage(raw: string): {
  sanitizedMessage: string;
  collectionPattern?: string;
} {
  let collectionPattern: string | undefined;
  const maskedPaths = raw.replace(
    /projects\/[^/\s,;]+\/databases\/[^/\s,;]+\/documents\/([^\s,;'"\])]+)/g,
    (_full, docPath: string) => {
      const segments = docPath.split('/').filter(Boolean);
      const pattern = segments
        .map((seg, idx) => (idx % 2 === 1 ? '{id}' : seg))
        .join('/');
      if (!collectionPattern && pattern) {
        collectionPattern = pattern;
      }
      return `documents/${pattern}`;
    }
  );
  const redacted = maskedPaths
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[redacted-email]')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [redacted-token]')
    .replace(/[A-Za-z0-9_-]{20,}/g, '[redacted-id]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 240);
  return {
    sanitizedMessage: redacted,
    ...(collectionPattern ? { collectionPattern } : {}),
  };
}

function parseFirestoreRestError(bodyText: string): {
  grpcStatus: string;
  lowerMessage: string;
  sanitizedMessage: string;
  collectionPattern?: string;
} {
  let grpcStatus = '';
  let rawMessage = '';
  try {
    const parsed = JSON.parse(bodyText) as {
      error?: { status?: unknown; message?: unknown };
    };
    if (typeof parsed?.error?.status === 'string') {
      grpcStatus = parsed.error.status;
    }
    if (typeof parsed?.error?.message === 'string') {
      rawMessage = parsed.error.message;
    }
  } catch {
    rawMessage = bodyText;
  }

  const { sanitizedMessage, collectionPattern } = sanitizeFirestoreErrorMessage(rawMessage);
  return {
    grpcStatus,
    lowerMessage: rawMessage.toLowerCase(),
    sanitizedMessage,
    ...(collectionPattern ? { collectionPattern } : {}),
  };
}

async function restCommitWrites(
  writes: Array<{
    relativePath: string;
    data: Record<string, unknown>;
    timestampFields: string[];
    rawTimestampFields?: Record<string, string>;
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
    if (w.rawTimestampFields) {
      for (const [k, isoTs] of Object.entries(w.rawTimestampFields)) {
        if (isoTs) {
          fields[k] = { timestampValue: isoTs };
        }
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
      'Temporary connection issue while saving workspace records. Please try again.'
    );
  }

  if (res.status === 401) {
    throw new OnboardingApiError(
      401,
      'TOKEN_EXPIRED',
      'Your authentication token expired while saving workspace records. Please sign in again.'
    );
  }

  if (res.status === 429 || res.status >= 500) {
    throw new OnboardingApiError(
      503,
      'SERVICE_UNAVAILABLE',
      'The workspace database is temporarily unavailable. Please try again in a moment.'
    );
  }

  if (!res.ok) {
    const bodyText = await res.text().catch(() => '');
    const { grpcStatus, lowerMessage, sanitizedMessage, collectionPattern } =
      parseFirestoreRestError(bodyText);
    const logContext = {
      httpStatus: res.status,
      ...(grpcStatus ? { grpcStatus } : {}),
      ...(collectionPattern ? { collectionPattern } : {}),
      ...(sanitizedMessage ? { message: sanitizedMessage } : {}),
    };
    const isAlreadyExists =
      res.status === 409 ||
      grpcStatus === 'ALREADY_EXISTS' ||
      lowerMessage.includes('already exists');
    if (isAlreadyExists) {
      console.warn('[onboardingService] Firestore REST commit ALREADY_EXISTS', logContext);
      throw new OnboardingApiError(409, 'ALREADY_EXISTS', 'Workspace or onboarding record already exists.');
    }
    if (grpcStatus === 'FAILED_PRECONDITION') {
      console.warn('[onboardingService] Firestore REST commit FAILED_PRECONDITION', logContext);
      throw new OnboardingApiError(
        400,
        'FAILED_PRECONDITION',
        'Unable to save workspace records because a database precondition failed. Please try again.'
      );
    }
    if (res.status === 403 || grpcStatus === 'PERMISSION_DENIED') {
      console.warn('[onboardingService] Firestore REST commit 403 PERMISSION_DENIED', {
        httpStatus: res.status,
        ...(grpcStatus ? { grpcStatus } : {}),
        ...(collectionPattern ? { collectionPattern } : {}),
      });
      throw new OnboardingApiError(
        403,
        'FIRESTORE_RULES_REQUIRED',
        'Access denied while saving workspace records under security rules.'
      );
    }
    console.error('[onboardingService] Firestore REST commit failed', logContext);
    throw new OnboardingApiError(
      502,
      'FIRESTORE_COMMIT_FAILED',
      'Unable to save workspace records due to an upstream database error.'
    );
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
  assertExpectedServerProject();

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
    // Skip pre-commit GET on onboardingIdempotency/{id}: rules checking
    // existing().uid on a non-existent doc return 403 instead of 404.
    const existingUser = await restGetDocument(`users/${caller.uid}`, rawToken, {
      pathPattern: 'users/{uid}',
    });
    try {
      await restCommitWrites(
        [
          {
            relativePath: `users/${caller.uid}`,
            data: userAccountData,
            ...(typeof existingUser?.createdAt === 'string' && existingUser.createdAt
              ? { rawTimestampFields: { createdAt: existingUser.createdAt } }
              : {}),
            timestampFields:
              typeof existingUser?.createdAt === 'string' && existingUser.createdAt
                ? ['updatedAt']
                : ['createdAt', 'updatedAt'],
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
        let existingIdemp: Record<string, unknown> | null = null;
        try {
          existingIdemp = await restGetDocument(
            `onboardingIdempotency/${idempotencyDocId}`,
            rawToken,
            { pathPattern: 'onboardingIdempotency/{idempotencyDocId}' }
          );
        } catch {
          existingIdemp = null;
        }
        if (existingIdemp && existingIdemp.uid === caller.uid && existingIdemp.churchId === churchId) {
          alreadyExisted = true;
        } else {
          // Fallback: confirm ownership directly on the deterministic church workspace,
          // which succeeds for active members under both old and new security rules.
          let existingChurch: Record<string, unknown> | null = null;
          try {
            existingChurch = await restGetDocument(
              `churches/${churchId}`,
              rawToken,
              { pathPattern: 'churches/{churchId}' }
            );
          } catch {
            existingChurch = null;
          }
          if (
            existingChurch &&
            existingChurch.overseerUid === caller.uid &&
            existingChurch.id === churchId
          ) {
            alreadyExisted = true;
          } else {
            throw commitErr;
          }
        }
      } else {
        throw commitErr;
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

function buildUserProfileModel(
  uid: string,
  callerEmail: string,
  userDoc: Record<string, unknown>,
  privateDoc?: Record<string, unknown> | null
): ShepherdDeskUserProfile {
  return {
    uid,
    firstName: String(userDoc.firstName || ''),
    lastName: String(userDoc.lastName || ''),
    displayName: String(userDoc.displayName || ''),
    email: String(privateDoc?.email || callerEmail || ''),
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
  };
}

function normalizeMembershipRecord(
  uid: string,
  raw: Record<string, unknown>
): UserChurchMembership {
  return {
    uid: String(raw.uid || uid),
    churchId: String(raw.churchId || ''),
    churchName: String(raw.churchName || ''),
    churchShortName: String(raw.churchShortName || ''),
    churchCity: String(raw.churchCity || ''),
    churchCountry: String(raw.churchCountry || ''),
    permanentPosition: raw.permanentPosition as PermanentPosition,
    status: (raw.status as UserChurchMembership['status']) || 'Active',
    joinedAt: String(raw.joinedAt || ''),
    updatedAt: String(raw.updatedAt || ''),
  };
}

function resolveFinalSessionPayload(params: {
  profile: ShepherdDeskUserProfile;
  activeMemberships: UserChurchMembership[];
  inactiveMemberships: Array<{ churchId: string; status: string }>;
  workspaces: ChurchWorkspace[];
  requestedChurchId?: string;
}): {
  sessionState: 'authenticated' | 'onboarding-required' | 'onboarding-incomplete';
  profile: ShepherdDeskUserProfile;
  memberships: UserChurchMembership[];
  workspaces: ChurchWorkspace[];
} {
  const { profile, activeMemberships, inactiveMemberships, workspaces, requestedChurchId } = params;

  if (requestedChurchId) {
    const matchedActive = activeMemberships.filter((m) => m.churchId === requestedChurchId);
    if (matchedActive.length === 0) {
      const matchedInactive = inactiveMemberships.find((m) => m.churchId === requestedChurchId);
      if (matchedInactive && (matchedInactive.status === 'Suspended' || matchedInactive.status === 'Revoked')) {
        throw new OnboardingApiError(
          403,
          'MEMBERSHIP_INACTIVE',
          'Your membership for this church workspace is currently suspended or revoked.'
        );
      }
      throw new OnboardingApiError(
        403,
        'TENANT_MISMATCH',
        'Access denied: you do not hold an active membership in the requested church workspace.'
      );
    }

    return {
      sessionState: profile.onboardingStatus === 'completed' ? 'authenticated' : 'onboarding-incomplete',
      profile,
      memberships: matchedActive,
      workspaces: workspaces.filter((w) => w.id === requestedChurchId),
    };
  }

  if (activeMemberships.length === 0) {
    const hasExplicitInactive = inactiveMemberships.some(
      (m) => m.status === 'Suspended' || m.status === 'Revoked'
    );
    if (hasExplicitInactive) {
      throw new OnboardingApiError(
        403,
        'MEMBERSHIP_INACTIVE',
        'Your church membership is currently suspended or revoked. Contact your Church Overseer to restore access.'
      );
    }

    if (profile.onboardingStatus !== 'completed') {
      return {
        sessionState: 'onboarding-incomplete',
        profile,
        memberships: [],
        workspaces: [],
      };
    }

    throw new OnboardingApiError(
      403,
      'MEMBERSHIP_UNAVAILABLE',
      'Church membership is unavailable for your account. Contact your Church Overseer for workspace access.'
    );
  }

  return {
    sessionState: profile.onboardingStatus === 'completed' ? 'authenticated' : 'onboarding-incomplete',
    profile,
    memberships: activeMemberships,
    workspaces,
  };
}

export async function fetchSessionSnapshot(
  caller: VerifiedCaller,
  rawToken: string,
  options?: { churchId?: string }
): Promise<{
  sessionState: 'authenticated' | 'onboarding-required' | 'onboarding-incomplete';
  profile: ShepherdDeskUserProfile | null;
  memberships: UserChurchMembership[];
  workspaces: ChurchWorkspace[];
}> {
  assertExpectedServerProject();

  if (!caller.emailVerified) {
    throw new OnboardingApiError(
      403,
      'EMAIL_NOT_VERIFIED',
      'Email verification is required. Please verify your email address before continuing.',
      buildDiagnostics({
        code: 'EMAIL_NOT_VERIFIED',
        httpStatus: 403,
        denialCategory: 'auth-token',
        authSource: 'token-verification',
        adminIamDenied: false,
      })
    );
  }

  const requestedChurchId = options?.churchId?.trim() || undefined;
  if (requestedChurchId && !VALID_ID_REGEX.test(requestedChurchId)) {
    throw new OnboardingApiError(400, 'VALIDATION_ERROR', 'Invalid church workspace identifier.');
  }

  const uid = caller.uid;

  try {
    const adminDb = getAdminFirestore();
    const [userSnap, privateSnap, membershipsSnap] = await Promise.all([
      adminDb.doc(`users/${uid}`).get(),
      adminDb.doc(`users/${uid}/private/profile`).get(),
      adminDb.collection(`users/${uid}/memberships`).limit(25).get(),
    ]);

    if (!userSnap.exists) {
      if (requestedChurchId) {
        throw new OnboardingApiError(
          403,
          'TENANT_MISMATCH',
          'Access denied: you do not hold a membership for the requested church workspace.',
          buildDiagnostics({
            code: 'TENANT_MISMATCH',
            httpStatus: 403,
            denialCategory: 'tenant',
            authSource: 'admin-sdk',
            adminIamDenied: false,
            firestoreOperation: 'get',
            firestorePathPattern: 'users/{uid}',
          })
        );
      }
      return {
        sessionState: 'onboarding-required',
        profile: null,
        memberships: [],
        workspaces: [],
      };
    }

    const userDoc = userSnap.data() || {};
    const privateDoc = privateSnap.exists ? privateSnap.data() || {} : {};
    const profile = buildUserProfileModel(uid, caller.email, userDoc, privateDoc);

    const rawMemberships = membershipsSnap.docs
      .map((d) => normalizeMembershipRecord(uid, d.data() as Record<string, unknown>))
      .filter((m) => Boolean(m.churchId) && VALID_ID_REGEX.test(m.churchId));

    const activeMemberships: UserChurchMembership[] = [];
    const inactiveMemberships: Array<{ churchId: string; status: string }> = [];
    const workspaces: ChurchWorkspace[] = [];

    for (const m of rawMemberships) {
      const [memberSnap, cSnap, sSnap] = await Promise.all([
        adminDb.doc(`churches/${m.churchId}/members/${uid}`).get(),
        adminDb.doc(`churches/${m.churchId}`).get(),
        adminDb.doc(`churches/${m.churchId}/settings/default`).get(),
      ]);

      const memberDoc = memberSnap.exists ? memberSnap.data() || {} : null;
      const memberStatus = memberDoc ? String(memberDoc.status || 'Active') : 'Missing';

      if (m.status !== 'Active') {
        inactiveMemberships.push({ churchId: m.churchId, status: m.status });
        continue;
      }

      if (!memberDoc || memberStatus !== 'Active') {
        inactiveMemberships.push({
          churchId: m.churchId,
          status: memberStatus === 'Missing' ? 'Missing' : memberStatus,
        });
        continue;
      }

      if (!cSnap.exists) {
        inactiveMemberships.push({ churchId: m.churchId, status: 'Missing' });
        continue;
      }

      activeMemberships.push({
        ...m,
        permanentPosition: (memberDoc.permanentPosition as PermanentPosition) || m.permanentPosition,
        status: 'Active',
      });
      workspaces.push(buildChurchWorkspaceModel(cSnap.data() || {}, sSnap.exists ? sSnap.data() : null));
    }

    try {
      return resolveFinalSessionPayload({
        profile,
        activeMemberships,
        inactiveMemberships,
        workspaces,
        requestedChurchId,
      });
    } catch (adminResolveErr) {
      if (adminResolveErr instanceof OnboardingApiError) {
        adminResolveErr.diagnostics = buildDiagnostics({
          code: adminResolveErr.code,
          httpStatus: adminResolveErr.status,
          denialCategory: adminResolveErr.code === 'TENANT_MISMATCH' ? 'tenant' : 'membership',
          authSource: 'admin-sdk',
          adminIamDenied: false,
        });
      }
      throw adminResolveErr;
    }
  } catch (err) {
    if (err instanceof OnboardingApiError) {
      throw err;
    }

    if (!isAdminIamUnavailable(err)) {
      if (isTransientDatabaseError(err)) {
        throw new OnboardingApiError(
          503,
          'SERVICE_UNAVAILABLE',
          'Temporary connection issue while verifying your workspace session. Please try again.'
        );
      }
      throw err;
    }

    const trace: RestLookupTrace = {
      adminIamDenied: true,
      runQueryAttempted: false,
      directMembershipFallbackAttempted: false,
      hasActiveChurchHint: false,
    };

    const userDoc = await restGetDocument(`users/${uid}`, rawToken, {
      pathPattern: 'users/{uid}',
      trace,
    });
    if (!userDoc) {
      if (requestedChurchId) {
        throw new OnboardingApiError(
          403,
          'TENANT_MISMATCH',
          'Access denied: you do not hold a membership for the requested church workspace.',
          buildDiagnostics({
            code: 'TENANT_MISMATCH',
            httpStatus: 403,
            denialCategory: 'tenant',
            authSource: 'caller-rest-fallback',
            adminIamDenied: true,
            firestoreOperation: 'get',
            firestorePathPattern: 'users/{uid}',
          })
        );
      }
      return {
        sessionState: 'onboarding-required',
        profile: null,
        memberships: [],
        workspaces: [],
      };
    }

    const activeChurchHint = String(userDoc.activeChurchId || '');
    const membershipDocs = await restQueryUserMemberships(uid, rawToken, activeChurchHint, trace);
    const privateDoc = await restGetDocument(`users/${uid}/private/profile`, rawToken, {
      pathPattern: 'users/{uid}/private/profile',
      trace,
    });

    const profile = buildUserProfileModel(uid, caller.email, userDoc, privateDoc);
    const rawMemberships = membershipDocs
      .map((m) => normalizeMembershipRecord(uid, m))
      .filter((m) => Boolean(m.churchId) && VALID_ID_REGEX.test(m.churchId));

    const activeMemberships: UserChurchMembership[] = [];
    const inactiveMemberships: Array<{ churchId: string; status: string }> = [];
    const workspaces: ChurchWorkspace[] = [];

    for (const m of rawMemberships) {
      // Read authoritative member record first (isOwner(memberUid) permits owner read even if suspended/revoked)
      const memberDoc = await restGetDocument(`churches/${m.churchId}/members/${uid}`, rawToken, {
        pathPattern: 'churches/{churchId}/members/{uid}',
        trace,
      });
      const memberStatus = memberDoc ? String(memberDoc.status || 'Active') : 'Missing';

      if (m.status !== 'Active') {
        inactiveMemberships.push({ churchId: m.churchId, status: m.status });
        continue;
      }

      if (!memberDoc || memberStatus !== 'Active') {
        inactiveMemberships.push({
          churchId: m.churchId,
          status: memberStatus === 'Missing' ? 'Missing' : memberStatus,
        });
        continue;
      }

      const [cDoc, sDoc] = await Promise.all([
        restGetDocument(`churches/${m.churchId}`, rawToken, {
          pathPattern: 'churches/{churchId}',
          trace,
        }),
        restGetDocument(`churches/${m.churchId}/settings/default`, rawToken, {
          pathPattern: 'churches/{churchId}/settings/default',
          trace,
        }),
      ]);

      if (!cDoc) {
        inactiveMemberships.push({ churchId: m.churchId, status: 'Missing' });
        continue;
      }

      activeMemberships.push({
        ...m,
        permanentPosition: (memberDoc.permanentPosition as PermanentPosition) || m.permanentPosition,
        status: 'Active',
      });
      workspaces.push(buildChurchWorkspaceModel(cDoc, sDoc));
    }

    try {
      return resolveFinalSessionPayload({
        profile,
        activeMemberships,
        inactiveMemberships,
        workspaces,
        requestedChurchId,
      });
    } catch (err) {
      if (err instanceof OnboardingApiError) {
        err.diagnostics = buildDiagnostics(
          {
            code: err.code,
            httpStatus: err.status,
            denialCategory: err.code === 'TENANT_MISMATCH' ? 'tenant' : 'membership',
            authSource: 'caller-rest-fallback',
            adminIamDenied: true,
            runQueryAttempted: trace.runQueryAttempted,
            runQueryStatus: trace.runQueryStatus,
            directMembershipFallbackAttempted: trace.directMembershipFallbackAttempted,
            directMembershipFallbackStatus: trace.directMembershipFallbackStatus,
            hasActiveChurchHint: trace.hasActiveChurchHint,
          },
          true
        );
      }
      throw err;
    }
  }
}

export async function submitJoinChurchRequest(
  caller: VerifiedCaller,
  rawBody: unknown,
  rawToken: string
): Promise<{ status: 'Pending'; churchId: string }> {
  assertExpectedServerProject();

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

function serializeTimestampToIso(value: unknown): string {
  if (!value) return '';
  if (typeof value === 'string') return value;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'object' && value !== null && 'toDate' in value) {
    const toDateFn = (value as { toDate?: unknown }).toDate;
    if (typeof toDateFn === 'function') {
      const dt = toDateFn.call(value);
      if (dt instanceof Date) return dt.toISOString();
    }
  }
  return '';
}

function clampString(raw: unknown, minLen: number, maxLen: number, fallback: string): string {
  const cleaned = typeof raw === 'string' ? raw.trim() : '';
  if (cleaned.length >= minLen) {
    return cleaned.slice(0, maxLen);
  }
  return fallback.slice(0, maxLen);
}

function deriveMemberNames(
  userData: Record<string, unknown> | undefined,
  requestFullName: string
): { firstName: string; lastName: string; displayName: string } {
  const rawDisplay = clampString(userData?.displayName || requestFullName, 1, 120, 'Member');
  const rawFirst = typeof userData?.firstName === 'string' ? userData.firstName.trim() : '';
  const rawLast = typeof userData?.lastName === 'string' ? userData.lastName.trim() : '';
  if (rawFirst && rawLast) {
    return {
      firstName: rawFirst.slice(0, 60),
      lastName: rawLast.slice(0, 60),
      displayName: rawDisplay,
    };
  }
  const parts = rawDisplay.split(/\s+/).filter(Boolean);
  const firstName = (rawFirst || parts[0] || 'Member').slice(0, 60);
  const lastName = (rawLast || parts.slice(1).join(' ') || 'Member').slice(0, 60);
  return { firstName, lastName, displayName: rawDisplay };
}

function handleJoinGovernanceFailure(err: unknown): never {
  if (err instanceof OnboardingApiError) throw err;
  if (isAdminIamUnavailable(err) || isTransientDatabaseError(err)) {
    console.warn('[onboardingService] Join-request governance backend unavailable');
    throw new OnboardingApiError(
      503,
      'SERVICE_UNAVAILABLE',
      'Join-request governance service is temporarily unavailable. Please try again shortly.'
    );
  }
  throw err;
}

function assertActiveChurchOverseer(
  callerUid: string,
  churchId: string,
  memberData: Record<string, unknown> | undefined
): void {
  if (
    !memberData ||
    memberData.churchId !== churchId ||
    memberData.uid !== callerUid ||
    memberData.status !== 'Active' ||
    memberData.permanentPosition !== PermanentPosition.ChurchOverseer
  ) {
    throw new OnboardingApiError(
      403,
      'OVERSEER_ONLY',
      'Only the active Church Overseer of this workspace may review join requests.'
    );
  }
}

export async function listJoinRequestsOnServer(
  caller: VerifiedCaller,
  rawQuery: unknown
): Promise<{ requests: JoinRequestRecord[] }> {
  assertExpectedServerProject();

  if (!caller.emailVerified) {
    throw new OnboardingApiError(
      403,
      'EMAIL_NOT_VERIFIED',
      'Verify your email address before reviewing church join requests.'
    );
  }

  const parsed = joinRequestsListQuerySchema.safeParse(rawQuery);
  if (!parsed.success) {
    throw new OnboardingApiError(
      400,
      'VALIDATION_ERROR',
      parsed.error.issues[0]?.message || 'Invalid join-request query.'
    );
  }

  const { churchId, status } = parsed.data;

  try {
    const adminDb = getAdminFirestore();
    const callerMemberSnap = await adminDb.doc(`churches/${churchId}/members/${caller.uid}`).get();
    assertActiveChurchOverseer(
      caller.uid,
      churchId,
      callerMemberSnap.exists ? (callerMemberSnap.data() as Record<string, unknown>) : undefined
    );

    const collectionRef = adminDb.collection(`churches/${churchId}/joinRequests`);
    const snap =
      status === 'All'
        ? await collectionRef.limit(100).get()
        : await collectionRef.where('status', '==', status).limit(100).get();

    const requests: JoinRequestRecord[] = snap.docs
      .map((docSnap) => {
        const d = docSnap.data() as Record<string, unknown>;
        if (d.churchId !== churchId) return null;
        const rawStatus = d.status;
        if (rawStatus !== 'Pending' && rawStatus !== 'Approved' && rawStatus !== 'Declined') {
          return null;
        }
        const normalizedStatus: JoinRequestStatus = rawStatus;
        return {
          uid: String(d.uid || docSnap.id),
          churchId,
          fullName: String(d.fullName || 'Applicant'),
          requestedPosition: PermanentPosition.TeamMember,
          note: typeof d.note === 'string' ? d.note : '',
          status: normalizedStatus,
          createdAt: serializeTimestampToIso(d.createdAt),
          updatedAt: serializeTimestampToIso(d.updatedAt),
        };
      })
      .filter((item): item is JoinRequestRecord => item !== null)
      .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));

    return { requests };
  } catch (err) {
    handleJoinGovernanceFailure(err);
  }
}

export interface DecideJoinRequestResult {
  status: 'Approved' | 'Declined';
  churchId: string;
  requestUid: string;
  permanentPosition?: PermanentPosition;
  leaderId?: string;
  auditLogId: string;
}

export async function decideJoinRequestOnServer(
  caller: VerifiedCaller,
  rawBody: unknown
): Promise<DecideJoinRequestResult> {
  assertExpectedServerProject();

  if (!caller.emailVerified) {
    throw new OnboardingApiError(
      403,
      'EMAIL_NOT_VERIFIED',
      'Verify your email address before deciding church join requests.'
    );
  }

  const parsed = joinRequestDecisionSchema.safeParse(rawBody);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0]?.message || 'Invalid join-request decision.';
    const isOverseerAttempt = firstIssue.toLowerCase().includes('church overseer');
    throw new OnboardingApiError(
      400,
      isOverseerAttempt ? 'OVERSEER_ASSIGNMENT_FORBIDDEN' : 'VALIDATION_ERROR',
      firstIssue
    );
  }

  const { churchId, requestUid, decision, reason } = parsed.data;
  const assignedPosition: PermanentPosition | undefined =
    decision === 'Approved'
      ? parsed.data.permanentPosition ?? PermanentPosition.TeamMember
      : undefined;

  // Defense-in-depth: never allow a join request to create, replace, or assign a Church Overseer.
  if (
    decision === 'Approved' &&
    (!assignedPosition ||
      assignedPosition === PermanentPosition.ChurchOverseer ||
      !(ALLOWED_JOIN_APPROVAL_POSITIONS as readonly PermanentPosition[]).includes(assignedPosition))
  ) {
    throw new OnboardingApiError(
      400,
      'OVERSEER_ASSIGNMENT_FORBIDDEN',
      'A join request can never create, replace, or assign a Church Overseer.'
    );
  }

  const auditLogId = `aud-join-${crypto
    .createHash('sha256')
    .update(`${churchId}:${requestUid}:${decision}`)
    .digest('hex')
    .slice(0, 20)}`;
  const leaderId = `ldr-join-${crypto
    .createHash('sha256')
    .update(`${churchId}:${requestUid}`)
    .digest('hex')
    .slice(0, 20)}`;
  const todayIso = new Date().toISOString().slice(0, 10);

  try {
    const adminDb = getAdminFirestore();

    await adminDb.runTransaction(async (tx) => {
      const callerMemberRef = adminDb.doc(`churches/${churchId}/members/${caller.uid}`);
      const churchRef = adminDb.doc(`churches/${churchId}`);
      const requestRef = adminDb.doc(`churches/${churchId}/joinRequests/${requestUid}`);
      const applicantMemberRef = adminDb.doc(`churches/${churchId}/members/${requestUid}`);
      const applicantUserRef = adminDb.doc(`users/${requestUid}`);
      const applicantMembershipIndexRef = adminDb.doc(
        `users/${requestUid}/memberships/${churchId}`
      );
      const leaderRef = adminDb.doc(`churches/${churchId}/leaders/${leaderId}`);
      const auditRef = adminDb.doc(`churches/${churchId}/auditLogs/${auditLogId}`);

      // Execute all reads strictly before any writes inside the transaction.
      const [
        callerMemberSnap,
        churchSnap,
        requestSnap,
        applicantMemberSnap,
        applicantUserSnap,
        leaderSnap,
      ] = await Promise.all([
        tx.get(callerMemberRef),
        tx.get(churchRef),
        tx.get(requestRef),
        tx.get(applicantMemberRef),
        tx.get(applicantUserRef),
        tx.get(leaderRef),
      ]);

      assertActiveChurchOverseer(
        caller.uid,
        churchId,
        callerMemberSnap.exists ? (callerMemberSnap.data() as Record<string, unknown>) : undefined
      );

      if (!churchSnap.exists) {
        throw new OnboardingApiError(404, 'CHURCH_NOT_FOUND', 'Church workspace was not found.');
      }

      if (!requestSnap.exists) {
        throw new OnboardingApiError(404, 'JOIN_REQUEST_NOT_FOUND', 'Join request was not found.');
      }

      const requestData = requestSnap.data() as Record<string, unknown>;
      if (requestData.churchId !== churchId || requestData.uid !== requestUid) {
        throw new OnboardingApiError(
          403,
          'TENANT_MISMATCH',
          'Join request does not belong to this church workspace.'
        );
      }

      if (requestData.status !== 'Pending') {
        throw new OnboardingApiError(
          409,
          'REQUEST_ALREADY_DECIDED',
          `This join request has already been ${String(requestData.status).toLowerCase()}.`
        );
      }

      const nowTs = FieldValue.serverTimestamp();
      const requestFullName = clampString(requestData.fullName, 2, 120, 'Applicant');

      if (decision === 'Declined') {
        tx.update(requestRef, {
          status: 'Declined',
          updatedAt: nowTs,
        });

        const summaryBase = reason
          ? `Declined join request for "${requestFullName}". Reason: ${reason}`
          : `Declined join request for "${requestFullName}".`;
        tx.set(auditRef, {
          id: auditLogId,
          churchId,
          action: 'JOIN_REQUEST_DECLINED',
          actorUid: caller.uid,
          targetCollection: 'joinRequests',
          targetRecordId: requestUid,
          targetUid: requestUid,
          summary: summaryBase.slice(0, 280),
          createdAt: nowTs,
        });
        return;
      }

      if (applicantMemberSnap.exists) {
        throw new OnboardingApiError(
          409,
          'ALREADY_MEMBER',
          'This user already has a membership record in this church workspace.'
        );
      }

      const churchData = (churchSnap.data() || {}) as Record<string, unknown>;
      const userData = applicantUserSnap.exists
        ? (applicantUserSnap.data() as Record<string, unknown>)
        : undefined;
      const { firstName, lastName, displayName } = deriveMemberNames(userData, requestFullName);
      const email =
        typeof userData?.email === 'string' ? userData.email.trim().slice(0, 254) : '';
      const phone =
        typeof userData?.fullPhone === 'string'
          ? userData.fullPhone.trim().slice(0, 40)
          : typeof userData?.phoneNumber === 'string'
          ? userData.phoneNumber.trim().slice(0, 40)
          : '';
      const finalPosition = assignedPosition as PermanentPosition;
      const isGuest = finalPosition === PermanentPosition.Guest;

      tx.update(requestRef, {
        status: 'Approved',
        updatedAt: nowTs,
      });

      tx.set(applicantMemberRef, {
        uid: requestUid,
        churchId,
        firstName,
        lastName,
        displayName,
        permanentPosition: finalPosition,
        status: 'Active',
        appointedByUid: caller.uid,
        joinedAt: nowTs,
        updatedAt: nowTs,
      });

      tx.set(applicantMembershipIndexRef, {
        uid: requestUid,
        churchId,
        churchName: clampString(churchData.name, 2, 120, 'Church Workspace'),
        churchShortName: clampString(churchData.shortName, 1, 40, 'CW'),
        churchCity: clampString(churchData.city, 1, 100, 'Unknown'),
        churchCountry: clampString(churchData.countryName, 2, 100, 'Unknown'),
        permanentPosition: finalPosition,
        status: 'Active',
        joinedAt: nowTs,
        updatedAt: nowTs,
      });

      if (!leaderSnap.exists) {
        tx.set(leaderRef, {
          id: leaderId,
          churchId,
          linkedUid: requestUid,
          fullName: displayName.length >= 2 ? displayName : requestFullName,
          email,
          phone,
          permanentPosition: finalPosition,
          isGuest,
          groupIds: [],
          responsibilities: [],
          bio: '',
          joinedDate: todayIso,
          activeStatus: isGuest ? 'Visiting' : 'Active',
          assignmentHistory: [],
          createdAt: nowTs,
          updatedAt: nowTs,
          createdByUid: caller.uid,
        });
      }

      const summaryBase = `Approved join request for "${displayName}" as ${finalPosition}.`;
      tx.set(auditRef, {
        id: auditLogId,
        churchId,
        action: 'JOIN_REQUEST_APPROVED',
        actorUid: caller.uid,
        targetCollection: 'joinRequests',
        targetRecordId: requestUid,
        targetUid: requestUid,
        summary: summaryBase.slice(0, 280),
        createdAt: nowTs,
      });
    });

    return {
      status: decision,
      churchId,
      requestUid,
      ...(decision === 'Approved' ? { permanentPosition: assignedPosition, leaderId } : {}),
      auditLogId,
    };
  } catch (err) {
    handleJoinGovernanceFailure(err);
  }
}

