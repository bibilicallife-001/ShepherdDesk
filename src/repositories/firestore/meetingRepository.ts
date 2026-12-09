import { getDoc, writeBatch } from 'firebase/firestore';
import { handleFirestoreError, OperationType } from '../../lib/firebase';
import { Meeting } from '../../types/domain';
import { AuditContext, IMeetingRepository, ListOptions, PagedResult, UnsubscribeFn } from '../interfaces';
import {
  appendAuditLogToBatch,
  assertChurchMatch,
  assertValidRecordId,
  churchDocRef,
  DEFAULT_PAGE_SIZE,
  listPagedSubcollection,
  requireFirestore,
  sanitizeForCreate,
  sanitizeForUpdate,
  subscribeSubcollection,
} from './firestoreHelpers';

export const firestoreMeetingRepository: IMeetingRepository = {
  async listByChurch(churchId: string, options?: ListOptions): Promise<PagedResult<Meeting>> {
    return listPagedSubcollection<Meeting>(churchId, 'meetings', 'date', 'asc', options);
  },

  subscribeByChurch(
    churchId: string,
    onData: (items: Meeting[]) => void,
    onError: (error: Error) => void,
    pageSize = DEFAULT_PAGE_SIZE
  ): UnsubscribeFn {
    return subscribeSubcollection<Meeting>(churchId, 'meetings', 'date', 'asc', onData, onError, pageSize);
  },

  async upsert(churchId: string, meeting: Meeting, audit: AuditContext): Promise<Meeting> {
    assertChurchMatch(churchId, meeting.churchId);
    assertValidRecordId(meeting.id, 'meeting.id');
    assertValidRecordId(audit.actorUid, 'audit.actorUid');
    const db = requireFirestore();
    const path = `churches/${churchId}/meetings/${meeting.id}`;

    try {
      const ref = churchDocRef(db, churchId, 'meetings', meeting.id);
      const snap = await getDoc(ref);
      const batch = writeBatch(db);
      if (snap.exists()) {
        batch.update(ref, sanitizeForUpdate(meeting as unknown as Record<string, unknown>, audit.actorUid));
      } else {
        batch.set(ref, sanitizeForCreate(meeting as unknown as Record<string, unknown>, churchId, audit.actorUid));
      }
      appendAuditLogToBatch(batch, db, churchId, {
        action: audit.action,
        actorUid: audit.actorUid,
        targetCollection: 'meetings',
        targetRecordId: meeting.id,
        targetUid: audit.targetUid || meeting.organizerUid || '',
        summary: audit.summary,
      });
      await batch.commit();
      return { ...meeting, churchId };
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
  },
};
