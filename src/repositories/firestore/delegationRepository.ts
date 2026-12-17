import { getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { handleFirestoreError, OperationType } from '../../lib/firebase';
import { DelegationRecord } from '../../types/domain';
import {
  AuditContext,
  IDelegationRepository,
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

export const firestoreDelegationRepository: IDelegationRepository = {
  async listByChurch(
    churchId: string,
    options?: ListOptions
  ): Promise<PagedResult<DelegationRecord>> {
    return listPagedSubcollection<DelegationRecord>(
      churchId,
      'delegations',
      'createdAt',
      'desc',
      options
    );
  },

  subscribeByChurch(
    churchId: string,
    onData: (items: DelegationRecord[]) => void,
    onError: (error: Error) => void,
    pageSize = DEFAULT_PAGE_SIZE
  ): UnsubscribeFn {
    return subscribeSubcollection<DelegationRecord>(
      churchId,
      'delegations',
      'createdAt',
      'desc',
      onData,
      onError,
      pageSize
    );
  },

  async upsert(
    churchId: string,
    delegation: DelegationRecord,
    audit: AuditContext
  ): Promise<DelegationRecord> {
    assertChurchMatch(churchId, delegation.churchId);
    assertValidRecordId(delegation.id, 'delegation.id');
    assertValidRecordId(audit.actorUid, 'audit.actorUid');
    const db = requireFirestore();
    const path = `churches/${churchId}/delegations/${delegation.id}`;

    try {
      const ref = churchDocRef(db, churchId, 'delegations', delegation.id);
      const snap = await getDoc(ref);
      if (snap.exists()) {
        await updateDoc(
          ref,
          sanitizeForUpdate(delegation as unknown as Record<string, unknown>, audit.actorUid)
        );
      } else {
        await setDoc(
          ref,
          sanitizeForCreate(delegation as unknown as Record<string, unknown>, churchId, audit.actorUid)
        );
      }
      return { ...delegation, churchId };
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
  },

  async revoke(
    churchId: string,
    delegationId: string,
    actorUid: string,
    reason: string
  ): Promise<void> {
    assertValidChurchId(churchId);
    assertValidRecordId(delegationId, 'delegationId');
    assertValidRecordId(actorUid, 'actorUid');
    const db = requireFirestore();
    const path = `churches/${churchId}/delegations/${delegationId}`;

    try {
      const ref = churchDocRef(db, churchId, 'delegations', delegationId);
      await updateDoc(ref, {
        status: 'Revoked',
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
};
