import { getDoc, writeBatch } from 'firebase/firestore';
import { handleFirestoreError, OperationType } from '../../lib/firebase';
import { OperationalReportRecord } from '../../types/domain';
import {
  IOperationalReportRepository,
  ListOptions,
  PagedResult,
  UnsubscribeFn,
} from '../interfaces';
import {
  appendAuditLogToBatch,
  assertChurchMatch,
  assertValidRecordId,
  churchDocRef,
  DEFAULT_PAGE_SIZE,
  listPagedSubcollection,
  requireFirestore,
  sanitizeForCreate,
  sanitizeForUpdate,
  subscribeSubcollection,
} from './firestoreHelpers';

export const firestoreReportRepository: IOperationalReportRepository = {
  async listByChurch(
    churchId: string,
    options?: ListOptions
  ): Promise<PagedResult<OperationalReportRecord>> {
    return listPagedSubcollection<OperationalReportRecord>(
      churchId,
      'reports',
      'createdAt',
      'desc',
      options
    );
  },

  subscribeByChurch(
    churchId: string,
    onData: (items: OperationalReportRecord[]) => void,
    onError: (error: Error) => void,
    pageSize = DEFAULT_PAGE_SIZE
  ): UnsubscribeFn {
    return subscribeSubcollection<OperationalReportRecord>(
      churchId,
      'reports',
      'createdAt',
      'desc',
      onData,
      onError,
      pageSize
    );
  },

  async saveReport(
    churchId: string,
    report: OperationalReportRecord,
    actorUid: string
  ): Promise<OperationalReportRecord> {
    assertChurchMatch(churchId, report.churchId);
    assertValidRecordId(report.id, 'report.id');
    assertValidRecordId(actorUid, 'actorUid');
    const db = requireFirestore();
    const path = `churches/${churchId}/reports/${report.id}`;

    try {
      const ref = churchDocRef(db, churchId, 'reports', report.id);
      const snap = await getDoc(ref);
      const batch = writeBatch(db);
      if (snap.exists()) {
        batch.update(ref, sanitizeForUpdate(report as unknown as Record<string, unknown>, actorUid));
      } else {
        batch.set(ref, sanitizeForCreate(report as unknown as Record<string, unknown>, churchId, actorUid));
      }
      appendAuditLogToBatch(batch, db, churchId, {
        action: 'OPERATIONAL_REPORT_SAVED',
        actorUid,
        targetCollection: 'reports',
        targetRecordId: report.id,
        targetUid: '',
        summary: `Saved operational report "${report.title}" (${report.periodLabel}).`,
      });
      await batch.commit();
      return { ...report, churchId };
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
  },
};
