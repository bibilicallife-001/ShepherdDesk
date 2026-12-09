import { getDoc, writeBatch } from 'firebase/firestore';
import { handleFirestoreError, OperationType } from '../../lib/firebase';
import { Announcement } from '../../types/domain';
import { AuditContext, IAnnouncementRepository, ListOptions, PagedResult, UnsubscribeFn } from '../interfaces';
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

export const firestoreAnnouncementRepository: IAnnouncementRepository = {
  async listByChurch(churchId: string, options?: ListOptions): Promise<PagedResult<Announcement>> {
    return listPagedSubcollection<Announcement>(churchId, 'announcements', 'createdAt', 'desc', options);
  },

  subscribeByChurch(
    churchId: string,
    onData: (items: Announcement[]) => void,
    onError: (error: Error) => void,
    pageSize = DEFAULT_PAGE_SIZE
  ): UnsubscribeFn {
    return subscribeSubcollection<Announcement>(
      churchId,
      'announcements',
      'createdAt',
      'desc',
      onData,
      onError,
      pageSize
    );
  },

  async upsert(
    churchId: string,
    announcement: Announcement,
    audit: AuditContext
  ): Promise<Announcement> {
    assertChurchMatch(churchId, announcement.churchId);
    assertValidRecordId(announcement.id, 'announcement.id');
    assertValidRecordId(audit.actorUid, 'audit.actorUid');
    const db = requireFirestore();
    const path = `churches/${churchId}/announcements/${announcement.id}`;

    try {
      const ref = churchDocRef(db, churchId, 'announcements', announcement.id);
      const snap = await getDoc(ref);
      const batch = writeBatch(db);
      if (snap.exists()) {
        batch.update(
          ref,
          sanitizeForUpdate(announcement as unknown as Record<string, unknown>, audit.actorUid)
        );
      } else {
        batch.set(
          ref,
          sanitizeForCreate(announcement as unknown as Record<string, unknown>, churchId, audit.actorUid)
        );
      }
      appendAuditLogToBatch(batch, db, churchId, {
        action: audit.action,
        actorUid: audit.actorUid,
        targetCollection: 'announcements',
        targetRecordId: announcement.id,
        targetUid: audit.targetUid || announcement.authorUid || '',
        summary: audit.summary,
      });
      await batch.commit();
      return { ...announcement, churchId };
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
  },

  async delete(churchId: string, announcementId: string, actorUid: string): Promise<void> {
    assertValidChurchId(churchId);
    assertValidRecordId(announcementId, 'announcementId');
    assertValidRecordId(actorUid, 'actorUid');
    const db = requireFirestore();
    const path = `churches/${churchId}/announcements/${announcementId}`;

    try {
      const batch = writeBatch(db);
      batch.delete(churchDocRef(db, churchId, 'announcements', announcementId));
      appendAuditLogToBatch(batch, db, churchId, {
        action: 'ANNOUNCEMENT_DELETED',
        actorUid,
        targetCollection: 'announcements',
        targetRecordId: announcementId,
        targetUid: '',
        summary: `Deleted announcement ${announcementId}.`,
      });
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, path);
    }
  },
};
