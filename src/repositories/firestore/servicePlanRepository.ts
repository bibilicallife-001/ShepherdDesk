import { getDoc, writeBatch } from 'firebase/firestore';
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
      const batch = writeBatch(db);
      if (snap.exists()) {
        batch.update(ref, sanitizeForUpdate(plan as unknown as Record<string, unknown>, audit.actorUid));
      } else {
        batch.set(ref, sanitizeForCreate(plan as unknown as Record<string, unknown>, churchId, audit.actorUid));
      }
      appendAuditLogToBatch(batch, db, churchId, {
        action: audit.action,
        actorUid: audit.actorUid,
        targetCollection: 'monthlyPlans',
        targetRecordId: plan.id,
        targetUid: audit.targetUid || plan.monthlyLeaderUid || '',
        summary: audit.summary,
      });
      await batch.commit();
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
      const batch = writeBatch(db);
      if (snap.exists()) {
        batch.update(ref, sanitizeForUpdate(service as unknown as Record<string, unknown>, audit.actorUid));
      } else {
        batch.set(ref, sanitizeForCreate(service as unknown as Record<string, unknown>, churchId, audit.actorUid));
      }
      appendAuditLogToBatch(batch, db, churchId, {
        action: audit.action,
        actorUid: audit.actorUid,
        targetCollection: 'services',
        targetRecordId: service.id,
        targetUid: audit.targetUid || service.weeklyLeaderUid || '',
        summary: audit.summary,
      });
      await batch.commit();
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
      const batch = writeBatch(db);
      batch.delete(churchDocRef(db, churchId, 'services', serviceId));
      appendAuditLogToBatch(batch, db, churchId, {
        action: 'SERVICE_DELETED',
        actorUid,
        targetCollection: 'services',
        targetRecordId: serviceId,
        targetUid: '',
        summary: `Deleted service ${serviceId}.`,
      });
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, path);
    }
  },
};
