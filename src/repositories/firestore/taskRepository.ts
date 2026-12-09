import { getDoc, writeBatch } from 'firebase/firestore';
import { handleFirestoreError, OperationType } from '../../lib/firebase';
import { MinistryTask } from '../../types/domain';
import { AuditContext, ITaskRepository, ListOptions, PagedResult, UnsubscribeFn } from '../interfaces';
import {
  appendAuditLogToBatch,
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
      const batch = writeBatch(db);
      if (snap.exists()) {
        batch.update(ref, sanitizeForUpdate(task as unknown as Record<string, unknown>, audit.actorUid));
      } else {
        batch.set(ref, sanitizeForCreate(task as unknown as Record<string, unknown>, churchId, audit.actorUid));
      }
      appendAuditLogToBatch(batch, db, churchId, {
        action: audit.action,
        actorUid: audit.actorUid,
        targetCollection: 'tasks',
        targetRecordId: task.id,
        targetUid: audit.targetUid || task.assigneeUid || '',
        summary: audit.summary,
      });
      await batch.commit();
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
      const batch = writeBatch(db);
      batch.delete(churchDocRef(db, churchId, 'tasks', taskId));
      appendAuditLogToBatch(batch, db, churchId, {
        action: 'TASK_DELETED',
        actorUid,
        targetCollection: 'tasks',
        targetRecordId: taskId,
        targetUid: '',
        summary: `Deleted task ${taskId}.`,
      });
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, path);
    }
  },
};
