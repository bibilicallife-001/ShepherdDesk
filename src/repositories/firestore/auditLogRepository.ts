import { AuditLogEntry } from '../../types/domain';
import { IAuditLogRepository, ListOptions, PagedResult, UnsubscribeFn } from '../interfaces';
import {
  DEFAULT_PAGE_SIZE,
  listPagedSubcollection,
  subscribeSubcollection,
} from './firestoreHelpers';

export const firestoreAuditLogRepository: IAuditLogRepository & {
  subscribeByChurch: (
    churchId: string,
    onData: (items: AuditLogEntry[]) => void,
    onError: (error: Error) => void,
    pageSize?: number
  ) => UnsubscribeFn;
} = {
  async listByChurch(churchId: string, options?: ListOptions): Promise<PagedResult<AuditLogEntry>> {
    return listPagedSubcollection<AuditLogEntry>(churchId, 'auditLogs', 'createdAt', 'desc', options);
  },

  subscribeByChurch(
    churchId: string,
    onData: (items: AuditLogEntry[]) => void,
    onError: (error: Error) => void,
    pageSize = DEFAULT_PAGE_SIZE
  ): UnsubscribeFn {
    return subscribeSubcollection<AuditLogEntry>(
      churchId,
      'auditLogs',
      'createdAt',
      'desc',
      onData,
      onError,
      pageSize
    );
  },

  async record(): Promise<AuditLogEntry> {
    throw new Error(
      'Client-side audit log creation is disabled. Audit logs are recorded exclusively by verified backend workflows.'
    );
  },
};
