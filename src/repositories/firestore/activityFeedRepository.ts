import { serverTimestamp, setDoc } from 'firebase/firestore';
import { handleFirestoreError, OperationType } from '../../lib/firebase';
import { ActivityFeedItem } from '../../types/domain';
import { IActivityFeedRepository, UnsubscribeFn } from '../interfaces';
import {
  assertChurchMatch,
  assertValidRecordId,
  churchDocRef,
  DEFAULT_PAGE_SIZE,
  requireFirestore,
  subscribeSubcollection,
} from './firestoreHelpers';

export const firestoreActivityFeedRepository: IActivityFeedRepository = {
  subscribeByChurch(
    churchId: string,
    onData: (items: ActivityFeedItem[]) => void,
    onError: (error: Error) => void,
    pageSize = DEFAULT_PAGE_SIZE
  ): UnsubscribeFn {
    return subscribeSubcollection<ActivityFeedItem>(
      churchId,
      'activityFeed',
      'createdAt',
      'desc',
      onData,
      onError,
      pageSize
    );
  },

  async append(
    churchId: string,
    item: ActivityFeedItem,
    actorUid: string
  ): Promise<ActivityFeedItem> {
    assertChurchMatch(churchId, item.churchId);
    assertValidRecordId(item.id, 'activityFeed.id');
    assertValidRecordId(actorUid, 'actorUid');
    const db = requireFirestore();
    const path = `churches/${churchId}/activityFeed/${item.id}`;

    try {
      await setDoc(churchDocRef(db, churchId, 'activityFeed', item.id), {
        id: item.id,
        churchId,
        type: item.type,
        title: item.title.slice(0, 140),
        detail: item.detail.slice(0, 400),
        actorName: item.actorName.slice(0, 120),
        timestamp: item.timestamp.slice(0, 40),
        route: item.route,
        createdByUid: actorUid,
        createdAt: serverTimestamp(),
      });
      return { ...item, churchId, createdByUid: actorUid };
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, path);
    }
  },
};
