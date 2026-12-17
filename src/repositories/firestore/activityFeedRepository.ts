import { ActivityFeedItem } from '../../types/domain';
import { IActivityFeedRepository, UnsubscribeFn } from '../interfaces';
import {
  DEFAULT_PAGE_SIZE,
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

  async append(): Promise<ActivityFeedItem> {
    throw new Error(
      'Client-side activity feed creation is disabled. Activity feed entries are generated exclusively by trusted backend workflows.'
    );
  },
};
