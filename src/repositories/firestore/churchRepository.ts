import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  where,
  writeBatch,
} from 'firebase/firestore';
import { handleFirestoreError, OperationType } from '../../lib/firebase';
import { ChurchSettings, ChurchWorkspace } from '../../types/domain';
import { IChurchRepository } from '../interfaces';
import {
  appendAuditLogToBatch,
  assertValidChurchId,
  assertValidRecordId,
  normalizeTimestampValue,
  requireFirestore,
  stripUndefinedDeep,
} from './firestoreHelpers';

function defaultServiceCategories(): string[] {
  return [
    'Sunday Service',
    'Communion Service',
    'Midweek Service',
    'Prayer Gathering',
    'Special Service',
  ];
}

function defaultGroupCategories(): string[] {
  return [
    'Worship & Music',
    'Technical & Media',
    'Hospitality & Ushering',
    'Pastoral & Care',
    'Generational Ministry',
  ];
}

function mapWorkspaceFromDocs(
  churchId: string,
  churchDoc: Record<string, unknown>,
  settingsDoc?: Record<string, unknown> | null
): ChurchWorkspace {
  const c = normalizeTimestampValue(churchDoc) as Record<string, unknown>;
  const s = settingsDoc ? (normalizeTimestampValue(settingsDoc) as Record<string, unknown>) : null;
  const timezone = String(s?.timezone || c.timezone || 'UTC');

  return {
    id: churchId,
    name: String(c.name || 'Church Workspace'),
    shortName: String(c.shortName || 'Church'),
    city: String(c.city || ''),
    country: String(c.countryName || c.country || ''),
    countryCode: String(c.countryCode || ''),
    subdivisionLabel: String(c.subdivisionLabel || ''),
    subdivisionCode: String(c.subdivisionCode || ''),
    subdivisionName: String(c.subdivisionName || ''),
    addressLine: String(c.addressLine || ''),
    locationNotes: String(c.locationNotes || ''),
    contactDialCode: String(c.contactDialCode || ''),
    contactPhone: String(c.contactPhone || ''),
    fullContactPhone: String(c.fullContactPhone || ''),
    contactEmail: String(c.contactEmail || ''),
    website: String(c.website || ''),
    logoUrl: String(c.logoUrl || ''),
    denominationOrNetwork: String(c.denominationOrNetwork || ''),
    primaryVenue: String(c.primaryVenue || c.addressLine || ''),
    establishedYear: Number(c.establishedYear || new Date().getFullYear()),
    overseerId: String(c.overseerUid || ''),
    motto: String(c.motto || ''),
    settings: {
      churchId,
      tagline: String(s?.tagline || 'Leadership. Coordination. Ministry.'),
      timezone,
      weekStartsOn: s?.weekStartsOn === 'Monday' ? 'Monday' : 'Sunday',
      defaultServiceDurationMins: Number(s?.defaultServiceDurationMins || 120),
      allowMonthlyLeaderGuestAppointment:
        s?.allowMonthlyLeaderGuestAppointment !== undefined
          ? Boolean(s.allowMonthlyLeaderGuestAppointment)
          : true,
      requireTaskAcknowledgement:
        s?.requireTaskAcknowledgement !== undefined ? Boolean(s.requireTaskAcknowledgement) : true,
      serviceCategories: Array.isArray(s?.serviceCategories)
        ? (s.serviceCategories as string[])
        : defaultServiceCategories(),
      groupCategories: Array.isArray(s?.groupCategories)
        ? (s.groupCategories as string[])
        : defaultGroupCategories(),
      hierarchyTiers: [
        {
          id: `${churchId}-tier-1`,
          title: 'Church Overseer',
          level: 1,
          canLeadMonthlyService: true,
          canLeadWeeklyService: true,
          canDelegateTasks: true,
        },
        {
          id: `${churchId}-tier-2`,
          title: 'Assistant Pastor',
          level: 2,
          canLeadMonthlyService: true,
          canLeadWeeklyService: true,
          canDelegateTasks: true,
        },
        {
          id: `${churchId}-tier-3`,
          title: 'Minister',
          level: 3,
          canLeadMonthlyService: true,
          canLeadWeeklyService: true,
          canDelegateTasks: true,
        },
        {
          id: `${churchId}-tier-4`,
          title: 'Group Leader',
          level: 4,
          canLeadMonthlyService: false,
          canLeadWeeklyService: true,
          canDelegateTasks: true,
        },
        {
          id: `${churchId}-tier-5`,
          title: 'Team Leader',
          level: 5,
          canLeadMonthlyService: false,
          canLeadWeeklyService: false,
          canDelegateTasks: true,
        },
        {
          id: `${churchId}-tier-6`,
          title: 'Team Member',
          level: 6,
          canLeadMonthlyService: false,
          canLeadWeeklyService: false,
          canDelegateTasks: false,
        },
      ],
      notificationPreferences: {
        appointments: true,
        taskAssignments: true,
        taskAcknowledgements: true,
        deadlines: true,
        announcements: true,
        scheduleChanges: true,
      },
    },
  };
}

export const firestoreChurchRepository: IChurchRepository = {
  async listWorkspaces(uid: string): Promise<ChurchWorkspace[]> {
    assertValidRecordId(uid, 'uid');
    const db = requireFirestore();
    const path = `users/${uid}/memberships`;
    try {
      const memSnap = await getDocs(
        query(collection(db, 'users', uid, 'memberships'), where('status', '==', 'Active'), limit(25))
      );
      const workspaces: ChurchWorkspace[] = [];
      for (const memDoc of memSnap.docs) {
        const churchId = String(memDoc.data().churchId || memDoc.id);
        if (!churchId) continue;
        const ws = await this.getWorkspace(churchId);
        if (ws) workspaces.push(ws);
      }
      return workspaces;
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, path);
    }
  },

  async getWorkspace(churchId: string): Promise<ChurchWorkspace | undefined> {
    assertValidChurchId(churchId);
    const db = requireFirestore();
    const path = `churches/${churchId}`;
    try {
      const [churchSnap, settingsSnap] = await Promise.all([
        getDoc(doc(db, 'churches', churchId)),
        getDoc(doc(db, 'churches', churchId, 'settings', 'default')),
      ]);
      if (!churchSnap.exists()) return undefined;
      return mapWorkspaceFromDocs(
        churchId,
        churchSnap.data(),
        settingsSnap.exists() ? settingsSnap.data() : null
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, path);
    }
  },

  async updateWorkspace(churchId: string, updates: Partial<ChurchWorkspace>, actorUid: string): Promise<void> {
    assertValidChurchId(churchId);
    assertValidRecordId(actorUid, 'actorUid');
    const db = requireFirestore();
    const path = `churches/${churchId}`;

    try {
      const allowed: Record<string, unknown> = stripUndefinedDeep({
        name: updates.name,
        shortName: updates.shortName,
        countryCode: updates.countryCode,
        countryName: updates.country,
        subdivisionLabel: updates.subdivisionLabel,
        subdivisionCode: updates.subdivisionCode,
        subdivisionName: updates.subdivisionName,
        city: updates.city,
        addressLine: updates.addressLine,
        locationNotes: updates.locationNotes,
        contactDialCode: updates.contactDialCode,
        contactPhone: updates.contactPhone,
        fullContactPhone: updates.fullContactPhone,
        contactEmail: updates.contactEmail,
        website: updates.website,
        logoUrl: updates.logoUrl,
        denominationOrNetwork: updates.denominationOrNetwork,
        primaryVenue: updates.primaryVenue,
        motto: updates.motto,
        establishedYear: updates.establishedYear,
        timezone: updates.settings?.timezone,
        updatedAt: serverTimestamp(),
      });

      const batch = writeBatch(db);
      batch.update(doc(db, 'churches', churchId), allowed);
      appendAuditLogToBatch(batch, db, churchId, {
        action: 'CHURCH_PROFILE_UPDATED',
        actorUid,
        targetCollection: 'churches',
        targetRecordId: churchId,
        targetUid: actorUid,
        summary: 'Church workspace profile details updated.',
      });
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  },

  async updateSettings(churchId: string, updates: Partial<ChurchSettings>, actorUid: string): Promise<void> {
    assertValidChurchId(churchId);
    assertValidRecordId(actorUid, 'actorUid');
    const db = requireFirestore();
    const path = `churches/${churchId}/settings/default`;

    try {
      const allowed: Record<string, unknown> = stripUndefinedDeep({
        tagline: updates.tagline,
        timezone: updates.timezone,
        weekStartsOn: updates.weekStartsOn,
        defaultServiceDurationMins: updates.defaultServiceDurationMins,
        allowMonthlyLeaderGuestAppointment: updates.allowMonthlyLeaderGuestAppointment,
        requireTaskAcknowledgement: updates.requireTaskAcknowledgement,
        serviceCategories: updates.serviceCategories,
        groupCategories: updates.groupCategories,
        updatedAt: serverTimestamp(),
      });

      const batch = writeBatch(db);
      batch.update(doc(db, 'churches', churchId, 'settings', 'default'), allowed);
      appendAuditLogToBatch(batch, db, churchId, {
        action: 'CHURCH_SETTINGS_UPDATED',
        actorUid,
        targetCollection: 'settings',
        targetRecordId: 'default',
        targetUid: actorUid,
        summary: 'Church workspace operational settings updated.',
      });
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  },
};
