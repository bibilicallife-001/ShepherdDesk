import {
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { getFirebaseAuthInstance, handleFirestoreError, OperationType } from '../../lib/firebase';
import { AppNotification } from '../../types/domain';
import {
  INotificationRepository,
  ListOptions,
  PagedResult,
  UnsubscribeFn,
} from '../interfaces';
import {
  assertValidChurchId,
  assertValidRecordId,
  churchCollection,
  churchDocRef,
  clampPageSize,
  DEFAULT_PAGE_SIZE,
  mapSnapshotDoc,
  requireFirestore,
} from './firestoreHelpers';

function sortNotificationsByCreatedAtDesc(items: AppNotification[]): AppNotification[] {
  return [...items].sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
}

function getAuthenticatedUid(): string {
  return getFirebaseAuthInstance()?.currentUser?.uid || '';
}

export const firestoreNotificationRepository: INotificationRepository = {
  async listByChurch(churchId: string, options?: ListOptions): Promise<PagedResult<AppNotification>> {
    assertValidChurchId(churchId);
    const db = requireFirestore();
    const uid = getAuthenticatedUid();
    if (!uid) {
      throw new Error('Authenticated user session is required to list notifications.');
    }

    const path = `churches/${churchId}/notifications`;
    const size = clampPageSize(options?.pageSize);

    try {
      const q = query(
        churchCollection(db, churchId, 'notifications'),
        where('recipientUid', 'in', [uid, '']),
        limit(size + 1)
      );
      const snap = await getDocs(q);
      const hasMore = snap.docs.length > size;
      const docs = hasMore ? snap.docs.slice(0, size) : snap.docs;
      const items = sortNotificationsByCreatedAtDesc(
        docs.map((d) => mapSnapshotDoc<AppNotification>(d, churchId))
      );
      return {
        items,
        hasMore,
        nextCursor: hasMore ? docs[docs.length - 1] : null,
      };
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, path);
    }
  },

  subscribeByChurch(
    churchId: string,
    onData: (items: AppNotification[]) => void,
    onError: (error: Error) => void,
    pageSize = DEFAULT_PAGE_SIZE
  ): UnsubscribeFn {
    assertValidChurchId(churchId);
    const db = requireFirestore();
    const uid = getAuthenticatedUid();
    if (!uid) {
      onError(new Error('Authenticated user session is required to subscribe to notifications.'));
      return () => undefined;
    }

    const path = `churches/${churchId}/notifications`;
    const boundedLimit = clampPageSize(pageSize);
    const q = query(
      churchCollection(db, churchId, 'notifications'),
      where('recipientUid', 'in', [uid, '']),
      limit(boundedLimit)
    );

    return onSnapshot(
      q,
      (snap) => {
        try {
          const items = sortNotificationsByCreatedAtDesc(
            snap.docs.map((d) => mapSnapshotDoc<AppNotification>(d, churchId))
          );
          onData(items);
        } catch (err) {
          onError(err instanceof Error ? err : new Error(String(err)));
        }
      },
      (err) => {
        onError(err instanceof Error ? err : new Error(`Failed subscription on ${path}: ${String(err)}`));
      }
    );
  },

  async create(): Promise<AppNotification> {
    throw new Error(
      'Client-side notification creation is disabled. Notifications are generated exclusively by trusted backend workflows.'
    );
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
