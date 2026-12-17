import { getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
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
      if (snap.exists()) {
        await updateDoc(
          ref,
          sanitizeForUpdate(appointment as unknown as Record<string, unknown>, audit.actorUid)
        );
      } else {
        await setDoc(
          ref,
          sanitizeForCreate(appointment as unknown as Record<string, unknown>, churchId, audit.actorUid)
        );
      }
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
      const ref = churchDocRef(db, churchId, 'appointments', appointmentId);
      await updateDoc(ref, {
        status: 'Revoked',
        delegatedWeeklyAuthority: false,
        allowGuestAppointment: false,
        revokedAt: new Date().toISOString().slice(0, 10),
        revokedByUid: actorUid,
        revocationReason: reason.slice(0, 280),
        updatedByUid: actorUid,
        updatedAt: serverTimestamp(),
      });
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
      const ref = churchDocRef(db, churchId, 'appointments', appointmentId);
      await updateDoc(ref, {
        status: 'Cancelled',
        delegatedWeeklyAuthority: false,
        allowGuestAppointment: false,
        cancelledAt: new Date().toISOString().slice(0, 10),
        cancelledByUid: actorUid,
        cancellationReason: reason.slice(0, 280),
        updatedByUid: actorUid,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  },
};
