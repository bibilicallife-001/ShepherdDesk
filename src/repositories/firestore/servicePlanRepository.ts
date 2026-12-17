import { deleteDoc, getDoc, setDoc, updateDoc } from 'firebase/firestore';
import { handleFirestoreError, OperationType } from '../../lib/firebase';
import { MonthlyServicePlan, WeeklyService } from '../../types/domain';
import {
  AuditContext,
  IServicePlanRepository,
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
  sanitizeForUpdate,
  subscribeSubcollection,
} from './firestoreHelpers';

export const firestoreServicePlanRepository: IServicePlanRepository = {
  async listPlansByChurch(
    churchId: string,
    options?: ListOptions
  ): Promise<PagedResult<MonthlyServicePlan>> {
    return listPagedSubcollection<MonthlyServicePlan>(churchId, 'monthlyPlans', 'year', 'desc', options);
  },

  subscribePlansByChurch(
    churchId: string,
    onData: (items: MonthlyServicePlan[]) => void,
    onError: (error: Error) => void,
    pageSize = DEFAULT_PAGE_SIZE
  ): UnsubscribeFn {
    return subscribeSubcollection<MonthlyServicePlan>(
      churchId,
      'monthlyPlans',
      'year',
      'desc',
      onData,
      onError,
      pageSize
    );
  },

  async upsertPlan(
    churchId: string,
    plan: MonthlyServicePlan,
    audit: AuditContext
  ): Promise<MonthlyServicePlan> {
    assertChurchMatch(churchId, plan.churchId);
    assertValidRecordId(plan.id, 'plan.id');
    assertValidRecordId(audit.actorUid, 'audit.actorUid');
    const db = requireFirestore();
    const path = `churches/${churchId}/monthlyPlans/${plan.id}`;

    try {
      const ref = churchDocRef(db, churchId, 'monthlyPlans', plan.id);
      const snap = await getDoc(ref);
      if (snap.exists()) {
        await updateDoc(ref, sanitizeForUpdate(plan as unknown as Record<string, unknown>, audit.actorUid));
      } else {
        await setDoc(ref, sanitizeForCreate(plan as unknown as Record<string, unknown>, churchId, audit.actorUid));
      }
      return { ...plan, churchId };
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
  },

  async listServicesByChurch(
    churchId: string,
    options?: ListOptions
  ): Promise<PagedResult<WeeklyService>> {
    return listPagedSubcollection<WeeklyService>(churchId, 'services', 'date', 'asc', options);
  },

  subscribeServicesByChurch(
    churchId: string,
    onData: (items: WeeklyService[]) => void,
    onError: (error: Error) => void,
    pageSize = DEFAULT_PAGE_SIZE
  ): UnsubscribeFn {
    return subscribeSubcollection<WeeklyService>(
      churchId,
      'services',
      'date',
      'asc',
      onData,
      onError,
      pageSize
    );
  },

  async upsertService(
    churchId: string,
    service: WeeklyService,
    audit: AuditContext
  ): Promise<WeeklyService> {
    assertChurchMatch(churchId, service.churchId);
    assertValidRecordId(service.id, 'service.id');
    assertValidRecordId(audit.actorUid, 'audit.actorUid');
    const db = requireFirestore();
    const path = `churches/${churchId}/services/${service.id}`;

    try {
      const ref = churchDocRef(db, churchId, 'services', service.id);
      const snap = await getDoc(ref);
      if (snap.exists()) {
        await updateDoc(ref, sanitizeForUpdate(service as unknown as Record<string, unknown>, audit.actorUid));
      } else {
        await setDoc(ref, sanitizeForCreate(service as unknown as Record<string, unknown>, churchId, audit.actorUid));
      }
      return { ...service, churchId };
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
  },

  async deleteService(churchId: string, serviceId: string, actorUid: string): Promise<void> {
    assertValidChurchId(churchId);
    assertValidRecordId(serviceId, 'serviceId');
    assertValidRecordId(actorUid, 'actorUid');
    const db = requireFirestore();
    const path = `churches/${churchId}/services/${serviceId}`;

    try {
      await deleteDoc(churchDocRef(db, churchId, 'services', serviceId));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, path);
    }
  },
};
