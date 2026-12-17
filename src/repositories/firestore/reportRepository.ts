import { getDoc, setDoc, updateDoc } from 'firebase/firestore';
import { handleFirestoreError, OperationType } from '../../lib/firebase';
import { OperationalReportRecord } from '../../types/domain';
import {
  IOperationalReportRepository,
  ListOptions,
  PagedResult,
  UnsubscribeFn,
} from '../interfaces';
import {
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
      if (snap.exists()) {
        await updateDoc(ref, sanitizeForUpdate(report as unknown as Record<string, unknown>, actorUid));
      } else {
        await setDoc(ref, sanitizeForCreate(report as unknown as Record<string, unknown>, churchId, actorUid));
      }
      return { ...report, churchId };
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
  },
};
