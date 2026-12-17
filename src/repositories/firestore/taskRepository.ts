import { deleteDoc, getDoc, setDoc, updateDoc } from 'firebase/firestore';
import { handleFirestoreError, OperationType } from '../../lib/firebase';
import { MinistryTask } from '../../types/domain';
import { AuditContext, ITaskRepository, ListOptions, PagedResult, UnsubscribeFn } from '../interfaces';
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

export const firestoreTaskRepository: ITaskRepository = {
  async listByChurch(churchId: string, options?: ListOptions): Promise<PagedResult<MinistryTask>> {
    return listPagedSubcollection<MinistryTask>(churchId, 'tasks', 'createdAt', 'desc', options);
  },

  subscribeByChurch(
    churchId: string,
    onData: (items: MinistryTask[]) => void,
    onError: (error: Error) => void,
    pageSize = DEFAULT_PAGE_SIZE
  ): UnsubscribeFn {
    return subscribeSubcollection<MinistryTask>(
      churchId,
      'tasks',
      'createdAt',
      'desc',
      onData,
      onError,
      pageSize
    );
  },

  async upsert(churchId: string, task: MinistryTask, audit: AuditContext): Promise<MinistryTask> {
    assertChurchMatch(churchId, task.churchId);
    assertValidRecordId(task.id, 'task.id');
    assertValidRecordId(audit.actorUid, 'audit.actorUid');
    const db = requireFirestore();
    const path = `churches/${churchId}/tasks/${task.id}`;

    try {
      const ref = churchDocRef(db, churchId, 'tasks', task.id);
      const snap = await getDoc(ref);
      if (snap.exists()) {
        await updateDoc(ref, sanitizeForUpdate(task as unknown as Record<string, unknown>, audit.actorUid));
      } else {
        await setDoc(ref, sanitizeForCreate(task as unknown as Record<string, unknown>, churchId, audit.actorUid));
      }
      return { ...task, churchId };
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
  },

  async delete(churchId: string, taskId: string, actorUid: string): Promise<void> {
    assertValidChurchId(churchId);
    assertValidRecordId(taskId, 'taskId');
    assertValidRecordId(actorUid, 'actorUid');
    const db = requireFirestore();
    const path = `churches/${churchId}/tasks/${taskId}`;

    try {
      await deleteDoc(churchDocRef(db, churchId, 'tasks', taskId));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, path);
    }
  },
};
