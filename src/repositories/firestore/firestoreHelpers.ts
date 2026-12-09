import {
  collection,
  CollectionReference,
  DocumentData,
  DocumentReference,
  DocumentSnapshot,
  Firestore,
  limit,
  onSnapshot,
  orderBy,
  query,
  QueryConstraint,
  serverTimestamp,
  startAfter,
  Timestamp,
  WriteBatch,
  doc,
  getDocs,
} from 'firebase/firestore';
import { getFirestoreInstance, handleFirestoreError, OperationType } from '../../lib/firebase';
import { ListOptions, PagedResult, UnsubscribeFn } from '../interfaces';

export const DEFAULT_PAGE_SIZE = 50;
export const MAX_PAGE_SIZE = 100;

const VALID_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;
const VALID_CHURCH_ID_REGEX = /^[a-zA-Z0-9_-]{4,128}$/;

export function assertValidChurchId(churchId: string): void {
  if (!churchId || !VALID_CHURCH_ID_REGEX.test(churchId)) {
    throw new Error(`Invalid tenant workspace identifier: "${churchId}"`);
  }
}

export function assertValidRecordId(recordId: string, label = 'recordId'): void {
  if (!recordId || !VALID_ID_REGEX.test(recordId)) {
    throw new Error(`Invalid ${label}: "${recordId}"`);
  }
}

export function assertChurchMatch(expectedChurchId: string, actualChurchId: unknown): void {
  assertValidChurchId(expectedChurchId);
  if (typeof actualChurchId !== 'string' || actualChurchId !== expectedChurchId) {
    throw new Error(
      `Cross-tenant access blocked: expected churchId "${expectedChurchId}", received "${String(actualChurchId)}".`
    );
  }
}

export function requireFirestore(): Firestore {
  const db = getFirestoreInstance();
  if (!db) {
    throw new Error('Cloud persistence is currently unavailable or offline.');
  }
  return db;
}

export function clampPageSize(pageSize?: number): number {
  if (!pageSize || !Number.isFinite(pageSize) || pageSize <= 0) {
    return DEFAULT_PAGE_SIZE;
  }
  return Math.min(Math.trunc(pageSize), MAX_PAGE_SIZE);
}

export function normalizeTimestampValue(value: unknown): unknown {
  if (value instanceof Timestamp) {
    return value.toDate().toISOString();
  }
  if (
    value &&
    typeof value === 'object' &&
    'toDate' in value &&
    typeof (value as { toDate?: unknown }).toDate === 'function'
  ) {
    try {
      return ((value as { toDate: () => Date }).toDate()).toISOString();
    } catch {
      return String(value);
    }
  }
  if (Array.isArray(value)) {
    return value.map((item) => normalizeTimestampValue(item));
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = normalizeTimestampValue(v);
    }
    return out;
  }
  return value;
}

export function mapSnapshotDoc<T>(snap: DocumentSnapshot<DocumentData>, expectedChurchId?: string): T {
  const raw = snap.data() || {};
  const normalized = normalizeTimestampValue(raw) as Record<string, unknown>;
  if (expectedChurchId) {
    assertChurchMatch(expectedChurchId, normalized.churchId);
  }
  return {
    ...normalized,
    id: typeof normalized.id === 'string' && normalized.id ? normalized.id : snap.id,
  } as T;
}

export function stripUndefinedDeep<T extends Record<string, unknown>>(input: T): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      out[key] = value
        .filter((item) => item !== undefined)
        .map((item) =>
          item && typeof item === 'object' && !Array.isArray(item)
            ? stripUndefinedDeep(item as Record<string, unknown>)
            : item
        );
    } else if (
      value &&
      typeof value === 'object' &&
      Object.getPrototypeOf(value) === Object.prototype
    ) {
      out[key] = stripUndefinedDeep(value as Record<string, unknown>);
    } else {
      out[key] = value;
    }
  }
  return out;
}

export function sanitizeForCreate(
  record: Record<string, unknown>,
  churchId: string,
  actorUid: string
): Record<string, unknown> {
  const clean = stripUndefinedDeep(record);
  delete clean.createdAt;
  delete clean.updatedAt;
  delete clean.updatedByUid;
  return {
    ...clean,
    churchId,
    createdByUid: actorUid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

export function sanitizeForUpdate(
  updates: Record<string, unknown>,
  actorUid: string
): Record<string, unknown> {
  const clean = stripUndefinedDeep(updates);
  delete clean.id;
  delete clean.churchId;
  delete clean.createdAt;
  delete clean.createdByUid;
  delete clean.updatedAt;
  return {
    ...clean,
    updatedByUid: actorUid,
    updatedAt: serverTimestamp(),
  };
}

export function makeAuditDocRef(db: Firestore, churchId: string): { id: string; ref: DocumentReference<DocumentData> } {
  const id =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? `audit-${crypto.randomUUID().slice(0, 12)}`
      : `audit-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  return {
    id,
    ref: doc(db, 'churches', churchId, 'auditLogs', id),
  };
}

export function appendAuditLogToBatch(
  batch: WriteBatch,
  db: Firestore,
  churchId: string,
  params: {
    action: string;
    actorUid: string;
    targetCollection: string;
    targetRecordId: string;
    targetUid?: string;
    summary: string;
  }
): void {
  assertValidChurchId(churchId);
  const { id, ref } = makeAuditDocRef(db, churchId);
  batch.set(ref, {
    id,
    churchId,
    action: params.action.slice(0, 80),
    actorUid: params.actorUid,
    targetCollection: params.targetCollection.slice(0, 80),
    targetRecordId: params.targetRecordId.slice(0, 128),
    targetUid: (params.targetUid || '').slice(0, 128),
    summary: params.summary.slice(0, 280),
    createdAt: serverTimestamp(),
  });
}

export function churchCollection(
  db: Firestore,
  churchId: string,
  subcollection: string
): CollectionReference<DocumentData> {
  assertValidChurchId(churchId);
  return collection(db, 'churches', churchId, subcollection);
}

export function churchDocRef(
  db: Firestore,
  churchId: string,
  subcollection: string,
  recordId: string
): DocumentReference<DocumentData> {
  assertValidChurchId(churchId);
  assertValidRecordId(recordId);
  return doc(db, 'churches', churchId, subcollection, recordId);
}

export async function listPagedSubcollection<T>(
  churchId: string,
  subcollection: string,
  orderField: string,
  direction: 'asc' | 'desc' = 'desc',
  options?: ListOptions
): Promise<PagedResult<T>> {
  assertValidChurchId(churchId);
  const db = requireFirestore();
  const path = `churches/${churchId}/${subcollection}`;
  const size = clampPageSize(options?.pageSize);

  try {
    const constraints: QueryConstraint[] = [orderBy(orderField, direction), limit(size + 1)];
    if (options?.cursor) {
      constraints.splice(1, 0, startAfter(options.cursor));
    }
    const q = query(churchCollection(db, churchId, subcollection), ...constraints);
    const snap = await getDocs(q);
    const hasMore = snap.docs.length > size;
    const docs = hasMore ? snap.docs.slice(0, size) : snap.docs;
    const items = docs.map((d) => mapSnapshotDoc<T>(d, churchId));
    return {
      items,
      hasMore,
      nextCursor: hasMore ? docs[docs.length - 1] : null,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export function subscribeSubcollection<T>(
  churchId: string,
  subcollection: string,
  orderField: string,
  direction: 'asc' | 'desc',
  onData: (items: T[]) => void,
  onError: (error: Error) => void,
  pageSize = DEFAULT_PAGE_SIZE
): UnsubscribeFn {
  assertValidChurchId(churchId);
  const db = requireFirestore();
  const path = `churches/${churchId}/${subcollection}`;
  const boundedLimit = clampPageSize(pageSize);
  const q = query(
    churchCollection(db, churchId, subcollection),
    orderBy(orderField, direction),
    limit(boundedLimit)
  );

  return onSnapshot(
    q,
    (snap) => {
      try {
        const items = snap.docs.map((d) => mapSnapshotDoc<T>(d, churchId));
        onData(items);
      } catch (err) {
        onError(err instanceof Error ? err : new Error(String(err)));
      }
    },
    (err) => {
      onError(err instanceof Error ? err : new Error(`Failed subscription on ${path}: ${String(err)}`));
    }
  );
}
