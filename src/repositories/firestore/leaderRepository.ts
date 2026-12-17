import { setDoc, updateDoc } from 'firebase/firestore';
import { handleFirestoreError, OperationType } from '../../lib/firebase';
import { LeaderProfile } from '../../types/domain';
import { ILeaderRepository, ListOptions, PagedResult, UnsubscribeFn } from '../interfaces';
import {
  assertChurchMatch,
  assertValidChurchId,
  assertValidRecordId,
  churchDocRef,
  DEFAULT_PAGE_SIZE,
  listPagedSubcollection,
  requireFirestore,
  sanitizeForCreate,
  sanitizeForUpdate,
  subscribeSubcollection,
} from './firestoreHelpers';

export const firestoreLeaderRepository: ILeaderRepository = {
  async listByChurch(churchId: string, options?: ListOptions): Promise<PagedResult<LeaderProfile>> {
    return listPagedSubcollection<LeaderProfile>(churchId, 'leaders', 'fullName', 'asc', options);
  },

  subscribeByChurch(
    churchId: string,
    onData: (items: LeaderProfile[]) => void,
    onError: (error: Error) => void,
    pageSize = DEFAULT_PAGE_SIZE
  ): UnsubscribeFn {
    return subscribeSubcollection<LeaderProfile>(
      churchId,
      'leaders',
      'fullName',
      'asc',
      onData,
      onError,
      pageSize
    );
  },

  async create(churchId: string, leader: LeaderProfile, actorUid: string): Promise<LeaderProfile> {
    assertChurchMatch(churchId, leader.churchId);
    assertValidRecordId(leader.id, 'leader.id');
    assertValidRecordId(actorUid, 'actorUid');
    const db = requireFirestore();
    const path = `churches/${churchId}/leaders/${leader.id}`;

    try {
      const ref = churchDocRef(db, churchId, 'leaders', leader.id);
      await setDoc(ref, sanitizeForCreate(leader as unknown as Record<string, unknown>, churchId, actorUid));
      return {
        ...leader,
        churchId,
        createdByUid: actorUid,
      };
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, path);
    }
  },

  async update(
    churchId: string,
    leaderId: string,
    updates: Partial<LeaderProfile>,
    actorUid: string
  ): Promise<void> {
    assertValidChurchId(churchId);
    assertValidRecordId(leaderId, 'leaderId');
    assertValidRecordId(actorUid, 'actorUid');
    if (updates.churchId) {
      assertChurchMatch(churchId, updates.churchId);
    }
    const db = requireFirestore();
    const path = `churches/${churchId}/leaders/${leaderId}`;

    try {
      const ref = churchDocRef(db, churchId, 'leaders', leaderId);
      await updateDoc(ref, sanitizeForUpdate(updates as unknown as Record<string, unknown>, actorUid));
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  },
};
