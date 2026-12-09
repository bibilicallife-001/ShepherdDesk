import { getDoc, serverTimestamp, writeBatch } from 'firebase/firestore';
import { handleFirestoreError, OperationType } from '../../lib/firebase';
import { LeadershipAppointment } from '../../types/domain';
import {
  AuditContext,
  IAppointmentRepository,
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

export const firestoreAppointmentRepository: IAppointmentRepository = {
  async listByChurch(
    churchId: string,
    options?: ListOptions
  ): Promise<PagedResult<LeadershipAppointment>> {
    return listPagedSubcollection<LeadershipAppointment>(
      churchId,
      'appointments',
      'createdAt',
      'desc',
      options
    );
  },

  subscribeByChurch(
    churchId: string,
    onData: (items: LeadershipAppointment[]) => void,
    onError: (error: Error) => void,
    pageSize = DEFAULT_PAGE_SIZE
  ): UnsubscribeFn {
    return subscribeSubcollection<LeadershipAppointment>(
      churchId,
      'appointments',
      'createdAt',
      'desc',
      onData,
      onError,
      pageSize
    );
  },

  async upsert(
    churchId: string,
    appointment: LeadershipAppointment,
    audit: AuditContext
  ): Promise<LeadershipAppointment> {
    assertChurchMatch(churchId, appointment.churchId);
    assertValidRecordId(appointment.id, 'appointment.id');
    assertValidRecordId(audit.actorUid, 'audit.actorUid');
    const db = requireFirestore();
    const path = `churches/${churchId}/appointments/${appointment.id}`;

    try {
      const ref = churchDocRef(db, churchId, 'appointments', appointment.id);
      const snap = await getDoc(ref);
      const batch = writeBatch(db);
      if (snap.exists()) {
        batch.update(
          ref,
          sanitizeForUpdate(appointment as unknown as Record<string, unknown>, audit.actorUid)
        );
      } else {
        batch.set(
          ref,
          sanitizeForCreate(appointment as unknown as Record<string, unknown>, churchId, audit.actorUid)
        );
      }
      appendAuditLogToBatch(batch, db, churchId, {
        action: audit.action,
        actorUid: audit.actorUid,
        targetCollection: 'appointments',
        targetRecordId: appointment.id,
        targetUid: audit.targetUid || appointment.targetUid || '',
        summary: audit.summary,
      });
      await batch.commit();
      return { ...appointment, churchId };
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
  },

  async revoke(
    churchId: string,
    appointmentId: string,
    actorUid: string,
    reason: string
  ): Promise<void> {
    assertValidChurchId(churchId);
    assertValidRecordId(appointmentId, 'appointmentId');
    assertValidRecordId(actorUid, 'actorUid');
    const db = requireFirestore();
    const path = `churches/${churchId}/appointments/${appointmentId}`;

    try {
      const batch = writeBatch(db);
      const ref = churchDocRef(db, churchId, 'appointments', appointmentId);
      batch.update(ref, {
        status: 'Revoked',
        delegatedWeeklyAuthority: false,
        allowGuestAppointment: false,
        revokedAt: new Date().toISOString().slice(0, 10),
        revokedByUid: actorUid,
        revocationReason: reason.slice(0, 280),
        updatedByUid: actorUid,
        updatedAt: serverTimestamp(),
      });
      appendAuditLogToBatch(batch, db, churchId, {
        action: 'APPOINTMENT_REVOKED',
        actorUid,
        targetCollection: 'appointments',
        targetRecordId: appointmentId,
        targetUid: '',
        summary: `Revoked temporary appointment ${appointmentId}: ${reason.slice(0, 160)}`,
      });
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  },

  async cancel(
    churchId: string,
    appointmentId: string,
    actorUid: string,
    reason: string
  ): Promise<void> {
    assertValidChurchId(churchId);
    assertValidRecordId(appointmentId, 'appointmentId');
    assertValidRecordId(actorUid, 'actorUid');
    const db = requireFirestore();
    const path = `churches/${churchId}/appointments/${appointmentId}`;

    try {
      const batch = writeBatch(db);
      const ref = churchDocRef(db, churchId, 'appointments', appointmentId);
      batch.update(ref, {
        status: 'Cancelled',
        delegatedWeeklyAuthority: false,
        allowGuestAppointment: false,
        cancelledAt: new Date().toISOString().slice(0, 10),
        cancelledByUid: actorUid,
        cancellationReason: reason.slice(0, 280),
        updatedByUid: actorUid,
        updatedAt: serverTimestamp(),
      });
      appendAuditLogToBatch(batch, db, churchId, {
        action: 'APPOINTMENT_CANCELLED',
        actorUid,
        targetCollection: 'appointments',
        targetRecordId: appointmentId,
        targetUid: '',
        summary: `Cancelled temporary appointment ${appointmentId}: ${reason.slice(0, 160)}`,
      });
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  },
};
