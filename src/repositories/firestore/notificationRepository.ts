import { serverTimestamp, setDoc, updateDoc, writeBatch } from 'firebase/firestore';
import { handleFirestoreError, OperationType } from '../../lib/firebase';
import { AppNotification } from '../../types/domain';
import {
  INotificationRepository,
  ListOptions,
  PagedResult,
  UnsubscribeFn,
} from '../interfaces';
import {
  assertChurchMatch,
  assertValidChurchId,
  assertValidRecordId,
  churchDocRef,
  DEFAULT_PAGE_SIZE,
  listPagedSubcollection,
  requireFirestore,
  sanitizeForCreate,
  subscribeSubcollection,
} from './firestoreHelpers';

export const firestoreNotificationRepository: INotificationRepository = {
  async listByChurch(churchId: string, options?: ListOptions): Promise<PagedResult<AppNotification>> {
    return listPagedSubcollection<AppNotification>(churchId, 'notifications', 'createdAt', 'desc', options);
  },

  subscribeByChurch(
    churchId: string,
    onData: (items: AppNotification[]) => void,
    onError: (error: Error) => void,
    pageSize = DEFAULT_PAGE_SIZE
  ): UnsubscribeFn {
    return subscribeSubcollection<AppNotification>(
      churchId,
      'notifications',
      'createdAt',
      'desc',
      onData,
      onError,
      pageSize
    );
  },

  async create(
    churchId: string,
    notification: AppNotification,
    actorUid: string
  ): Promise<AppNotification> {
    assertChurchMatch(churchId, notification.churchId);
    assertValidRecordId(notification.id, 'notification.id');
    assertValidRecordId(actorUid, 'actorUid');
    const db = requireFirestore();
    const path = `churches/${churchId}/notifications/${notification.id}`;

    try {
      const payload = sanitizeForCreate(
        {
          ...notification,
          recipientUid: notification.recipientUid ?? '',
          status: notification.isRead ? 'Read' : 'Unread',
        } as unknown as Record<string, unknown>,
        churchId,
        actorUid
      );
      await setDoc(churchDocRef(db, churchId, 'notifications', notification.id), payload);
      return { ...notification, churchId, createdByUid: actorUid };
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, path);
    }
  },

  async markRead(churchId: string, notificationId: string, actorUid: string): Promise<void> {
    assertValidChurchId(churchId);
    assertValidRecordId(notificationId, 'notificationId');
    assertValidRecordId(actorUid, 'actorUid');
    const db = requireFirestore();
    const path = `churches/${churchId}/notifications/${notificationId}`;

    try {
      await updateDoc(churchDocRef(db, churchId, 'notifications', notificationId), {
        isRead: true,
        status: 'Read',
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  },

  async markAllRead(churchId: string, notificationIds: string[], actorUid: string): Promise<void> {
    assertValidChurchId(churchId);
    assertValidRecordId(actorUid, 'actorUid');
    if (notificationIds.length === 0) return;
    const db = requireFirestore();
    const path = `churches/${churchId}/notifications`;

    try {
      const batch = writeBatch(db);
      for (const id of notificationIds.slice(0, 100)) {
        assertValidRecordId(id, 'notificationId');
        batch.update(churchDocRef(db, churchId, 'notifications', id), {
          isRead: true,
          status: 'Read',
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  },
};
