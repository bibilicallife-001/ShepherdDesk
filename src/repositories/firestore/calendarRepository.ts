import { deleteDoc, getDoc, setDoc, updateDoc } from 'firebase/firestore';
import { handleFirestoreError, OperationType } from '../../lib/firebase';
import { CalendarEvent } from '../../types/domain';
import { AuditContext, ICalendarRepository, ListOptions, PagedResult, UnsubscribeFn } from '../interfaces';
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
      if (snap.exists()) {
        await updateDoc(ref, sanitizeForUpdate(event as unknown as Record<string, unknown>, audit.actorUid));
      } else {
        await setDoc(ref, sanitizeForCreate(event as unknown as Record<string, unknown>, churchId, audit.actorUid));
      }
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
      await deleteDoc(churchDocRef(db, churchId, 'calendarEvents', eventId));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, path);
    }
  },
};
