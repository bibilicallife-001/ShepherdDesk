import { deleteDoc, doc, getDoc, setDoc, updateDoc } from 'firebase/firestore';
import { handleFirestoreError, OperationType } from '../../lib/firebase';
import { ChurchGroup, GroupMembershipRecord } from '../../types/domain';
import { AuditContext, IGroupRepository, ListOptions, PagedResult, UnsubscribeFn } from '../interfaces';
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

export const firestoreGroupRepository: IGroupRepository = {
  async listByChurch(churchId: string, options?: ListOptions): Promise<PagedResult<ChurchGroup>> {
    return listPagedSubcollection<ChurchGroup>(churchId, 'groups', 'name', 'asc', options);
  },

  subscribeByChurch(
    churchId: string,
    onData: (items: ChurchGroup[]) => void,
    onError: (error: Error) => void,
    pageSize = DEFAULT_PAGE_SIZE
  ): UnsubscribeFn {
    return subscribeSubcollection<ChurchGroup>(churchId, 'groups', 'name', 'asc', onData, onError, pageSize);
  },

  async upsert(churchId: string, group: ChurchGroup, audit: AuditContext): Promise<ChurchGroup> {
    assertChurchMatch(churchId, group.churchId);
    assertValidRecordId(group.id, 'group.id');
    assertValidRecordId(audit.actorUid, 'audit.actorUid');
    const db = requireFirestore();
    const path = `churches/${churchId}/groups/${group.id}`;

    try {
      const ref = churchDocRef(db, churchId, 'groups', group.id);
      const snap = await getDoc(ref);
      if (snap.exists()) {
        await updateDoc(ref, sanitizeForUpdate(group as unknown as Record<string, unknown>, audit.actorUid));
      } else {
        await setDoc(ref, sanitizeForCreate(group as unknown as Record<string, unknown>, churchId, audit.actorUid));
      }
      return { ...group, churchId };
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
  },

  async syncMembershipRecord(
    churchId: string,
    groupId: string,
    record: GroupMembershipRecord,
    actorUid: string
  ): Promise<void> {
    assertChurchMatch(churchId, record.churchId);
    assertValidRecordId(groupId, 'groupId');
    assertValidRecordId(record.id, 'record.id');
    assertValidRecordId(actorUid, 'actorUid');
    const db = requireFirestore();
    const path = `churches/${churchId}/groups/${groupId}/members/${record.id}`;

    try {
      const ref = doc(db, 'churches', churchId, 'groups', groupId, 'members', record.id);
      const snap = await getDoc(ref);
      if (snap.exists()) {
        await updateDoc(ref, sanitizeForUpdate(record as unknown as Record<string, unknown>, actorUid));
      } else {
        await setDoc(
          ref,
          sanitizeForCreate({ ...record, groupId } as unknown as Record<string, unknown>, churchId, actorUid)
        );
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
  },

  async delete(churchId: string, groupId: string, actorUid: string): Promise<void> {
    assertValidChurchId(churchId);
    assertValidRecordId(groupId, 'groupId');
    assertValidRecordId(actorUid, 'actorUid');
    const db = requireFirestore();
    const path = `churches/${churchId}/groups/${groupId}`;

    try {
      await deleteDoc(churchDocRef(db, churchId, 'groups', groupId));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, path);
    }
  },
};
