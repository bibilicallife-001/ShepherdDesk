import { getDoc, setDoc, updateDoc } from 'firebase/firestore';
import { handleFirestoreError, OperationType } from '../../lib/firebase';
import { Meeting } from '../../types/domain';
import { AuditContext, IMeetingRepository, ListOptions, PagedResult, UnsubscribeFn } from '../interfaces';
import {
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
      if (snap.exists()) {
        await updateDoc(ref, sanitizeForUpdate(meeting as unknown as Record<string, unknown>, audit.actorUid));
      } else {
        await setDoc(ref, sanitizeForCreate(meeting as unknown as Record<string, unknown>, churchId, audit.actorUid));
      }
      return { ...meeting, churchId };
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
  },
};
