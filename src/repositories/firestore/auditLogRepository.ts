import { serverTimestamp, setDoc } from 'firebase/firestore';
import { handleFirestoreError, OperationType } from '../../lib/firebase';
import { AuditLogEntry } from '../../types/domain';
import { IAuditLogRepository, ListOptions, PagedResult, UnsubscribeFn } from '../interfaces';
import {
  assertChurchMatch,
  assertValidRecordId,
  churchDocRef,
  DEFAULT_PAGE_SIZE,
  listPagedSubcollection,
  requireFirestore,
  subscribeSubcollection,
} from './firestoreHelpers';

export const firestoreAuditLogRepository: IAuditLogRepository & {
  subscribeByChurch: (
    churchId: string,
    onData: (items: AuditLogEntry[]) => void,
    onError: (error: Error) => void,
    pageSize?: number
  ) => UnsubscribeFn;
} = {
  async listByChurch(churchId: string, options?: ListOptions): Promise<PagedResult<AuditLogEntry>> {
    return listPagedSubcollection<AuditLogEntry>(churchId, 'auditLogs', 'createdAt', 'desc', options);
  },

  subscribeByChurch(
    churchId: string,
    onData: (items: AuditLogEntry[]) => void,
    onError: (error: Error) => void,
    pageSize = DEFAULT_PAGE_SIZE
  ): UnsubscribeFn {
    return subscribeSubcollection<AuditLogEntry>(
      churchId,
      'auditLogs',
      'createdAt',
      'desc',
      onData,
      onError,
      pageSize
    );
  },

  async record(churchId: string, entry: AuditLogEntry): Promise<AuditLogEntry> {
    assertChurchMatch(churchId, entry.churchId);
    assertValidRecordId(entry.id, 'auditLog.id');
    assertValidRecordId(entry.actorUid, 'auditLog.actorUid');
    const db = requireFirestore();
    const path = `churches/${churchId}/auditLogs/${entry.id}`;

    try {
      await setDoc(churchDocRef(db, churchId, 'auditLogs', entry.id), {
        id: entry.id,
        churchId,
        action: entry.action.slice(0, 80),
        actorUid: entry.actorUid,
        targetCollection: entry.targetCollection.slice(0, 80),
        targetRecordId: entry.targetRecordId.slice(0, 128),
        targetUid: (entry.targetUid || '').slice(0, 128),
        summary: entry.summary.slice(0, 280),
        createdAt: serverTimestamp(),
      });
      return { ...entry, churchId };
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, path);
    }
  },
};
