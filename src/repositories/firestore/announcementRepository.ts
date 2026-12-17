import { deleteDoc, getDoc, setDoc, updateDoc } from 'firebase/firestore';
import { handleFirestoreError, OperationType } from '../../lib/firebase';
import { Announcement } from '../../types/domain';
import { AuditContext, IAnnouncementRepository, ListOptions, PagedResult, UnsubscribeFn } from '../interfaces';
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
      if (snap.exists()) {
        await updateDoc(
          ref,
          sanitizeForUpdate(announcement as unknown as Record<string, unknown>, audit.actorUid)
        );
      } else {
        await setDoc(
          ref,
          sanitizeForCreate(announcement as unknown as Record<string, unknown>, churchId, audit.actorUid)
        );
      }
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
      await deleteDoc(churchDocRef(db, churchId, 'announcements', announcementId));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, path);
    }
  },
};
