import { getDoc, writeBatch } from 'firebase/firestore';
import { handleFirestoreError, OperationType } from '../../lib/firebase';
import { CalendarEvent } from '../../types/domain';
import { AuditContext, ICalendarRepository, ListOptions, PagedResult, UnsubscribeFn } from '../interfaces';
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

export const firestoreCalendarRepository: ICalendarRepository = {
  async listByChurch(churchId: string, options?: ListOptions): Promise<PagedResult<CalendarEvent>> {
    return listPagedSubcollection<CalendarEvent>(churchId, 'calendarEvents', 'date', 'asc', options);
  },

  subscribeByChurch(
    churchId: string,
    onData: (items: CalendarEvent[]) => void,
    onError: (error: Error) => void,
    pageSize = DEFAULT_PAGE_SIZE
  ): UnsubscribeFn {
    return subscribeSubcollection<CalendarEvent>(
      churchId,
      'calendarEvents',
      'date',
      'asc',
      onData,
      onError,
      pageSize
    );
  },

  async upsert(
    churchId: string,
    event: CalendarEvent,
    audit: AuditContext
  ): Promise<CalendarEvent> {
    assertChurchMatch(churchId, event.churchId);
    assertValidRecordId(event.id, 'event.id');
    assertValidRecordId(audit.actorUid, 'audit.actorUid');
    const db = requireFirestore();
    const path = `churches/${churchId}/calendarEvents/${event.id}`;

    try {
      const ref = churchDocRef(db, churchId, 'calendarEvents', event.id);
      const snap = await getDoc(ref);
      const batch = writeBatch(db);
      if (snap.exists()) {
        batch.update(ref, sanitizeForUpdate(event as unknown as Record<string, unknown>, audit.actorUid));
      } else {
        batch.set(ref, sanitizeForCreate(event as unknown as Record<string, unknown>, churchId, audit.actorUid));
      }
      appendAuditLogToBatch(batch, db, churchId, {
        action: audit.action,
        actorUid: audit.actorUid,
        targetCollection: 'calendarEvents',
        targetRecordId: event.id,
        targetUid: audit.targetUid || event.organizerUid || '',
        summary: audit.summary,
      });
      await batch.commit();
      return { ...event, churchId };
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
  },

  async delete(churchId: string, eventId: string, actorUid: string): Promise<void> {
    assertValidChurchId(churchId);
    assertValidRecordId(eventId, 'eventId');
    assertValidRecordId(actorUid, 'actorUid');
    const db = requireFirestore();
    const path = `churches/${churchId}/calendarEvents/${eventId}`;

    try {
      const batch = writeBatch(db);
      batch.delete(churchDocRef(db, churchId, 'calendarEvents', eventId));
      appendAuditLogToBatch(batch, db, churchId, {
        action: 'CALENDAR_EVENT_DELETED',
        actorUid,
        targetCollection: 'calendarEvents',
        targetRecordId: eventId,
        targetUid: '',
        summary: `Deleted calendar event ${eventId}.`,
      });
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, path);
    }
  },
};
