import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PermanentPosition } from '../../types/domain';

const mockDocGet = vi.fn();
const mockCollectionLimitGet = vi.fn();

vi.mock('../../server/firebaseAdmin', () => ({
  getAdminAuth: () => ({
    verifyIdToken: vi.fn(),
  }),
  getAdminFirestore: () => ({
    doc: (path: string) => ({
      path,
      get: () => mockDocGet(path),
    }),
    collection: (path: string) => ({
      path,
      limit: () => ({
        get: () => mockCollectionLimitGet(path),
      }),
    }),
    runTransaction: vi.fn(),
  }),
  getFirebaseProjectId: () => 'shepherddesk-ae14a',
  getFirestoreDatabaseId: () => '(default)',
}));

import { createConfiguredGoogleProvider, mapFirebaseAuthError } from '../AuthContext';
import { fetchSessionSnapshot, VerifiedCaller } from '../../server/onboardingService';

describe('Google Sign-In Provider Configuration & Auth Routing', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('configures GoogleAuthProvider with email/profile scopes and select_account prompt', () => {
    const provider = createConfiguredGoogleProvider();
    expect(provider.providerId).toBe('google.com');
    expect(provider.getScopes()).toContain('email');
    expect(provider.getScopes()).toContain('profile');
    expect(provider.getCustomParameters()).toEqual({ prompt: 'select_account' });
  });

  it('maps unauthorized-domain, web-storage, and OAuth client verification errors clearly', () => {
    expect(mapFirebaseAuthError({ code: 'auth/unauthorized-domain' })).toContain(
      'not authorized for Google Sign-In'
    );
    expect(mapFirebaseAuthError({ code: 'auth/operation-not-allowed' })).toContain(
      'not currently enabled'
    );
    expect(mapFirebaseAuthError({ code: 'auth/invalid-oauth-client-id' })).toContain(
      'OAuth client ID is invalid'
    );
    expect(mapFirebaseAuthError({ code: 'auth/web-storage-unsupported' })).toContain(
      'storage is restricted'
    );
    expect(
      mapFirebaseAuthError(new Error('{"error":"invalid_request","error_description":"Unable to verify client."}'))
    ).toContain('Google OAuth could not verify the client configuration');
  });

  it('routes first-time Google user (no profile doc) to mandatory onboarding', async () => {
    mockDocGet.mockResolvedValue({ exists: false });
    mockCollectionLimitGet.mockResolvedValue({ docs: [] });

    const newGoogleUser: VerifiedCaller = {
      uid: 'google-new-user-01',
      email: 'newleader@example.org',
      emailVerified: true,
      name: 'Grace Wanjiku',
    };

    const snapshot = await fetchSessionSnapshot(newGoogleUser, 'token');
    expect(snapshot.profile).toBeNull();
    expect(snapshot.memberships).toEqual([]);
    expect(snapshot.workspaces).toEqual([]);
  });

  it('routes returning Google user with completed profile directly to authorized workspace', async () => {
    mockDocGet.mockImplementation(async (path: string) => {
      if (path === 'users/google-returning-01') {
        return {
          exists: true,
          data: () => ({
            uid: 'google-returning-01',
            firstName: 'Grace',
            lastName: 'Wanjiku',
            displayName: 'Grace Wanjiku',
            onboardingStatus: 'completed',
            activeChurchId: 'church-abc123',
            preferredLanguage: 'English',
            timezone: 'Africa/Nairobi',
          }),
        };
      }
      if (path === 'users/google-returning-01/private/profile') {
        return {
          exists: true,
          data: () => ({
            email: 'grace@example.org',
            phoneDialCode: '+254',
            phoneNumber: '712345678',
            fullPhone: '+254712345678',
            countryCode: 'KE',
            countryName: 'Kenya',
            subdivisionLabel: 'County',
            subdivisionName: 'Nairobi City',
            city: 'Nairobi',
            addressLine: 'Kilimani',
          }),
        };
      }
      if (path === 'churches/church-abc123/members/google-returning-01') {
        return {
          exists: true,
          data: () => ({
            uid: 'google-returning-01',
            churchId: 'church-abc123',
            status: 'Active',
            permanentPosition: PermanentPosition.ChurchOverseer,
          }),
        };
      }
      if (path === 'churches/church-abc123') {
        return {
          exists: true,
          data: () => ({
            id: 'church-abc123',
            name: 'Grace Assembly',
            shortName: 'Grace',
            overseerUid: 'google-returning-01',
            countryCode: 'KE',
            countryName: 'Kenya',
            city: 'Nairobi',
            timezone: 'Africa/Nairobi',
          }),
        };
      }
      if (path === 'churches/church-abc123/settings/default') {
        return {
          exists: true,
          data: () => ({
            churchId: 'church-abc123',
            timezone: 'Africa/Nairobi',
          }),
        };
      }
      return { exists: false };
    });

    mockCollectionLimitGet.mockResolvedValue({
      docs: [
        {
          data: () => ({
            uid: 'google-returning-01',
            churchId: 'church-abc123',
            churchName: 'Grace Assembly',
            churchShortName: 'Grace',
            churchCity: 'Nairobi',
            churchCountry: 'Kenya',
            permanentPosition: PermanentPosition.ChurchOverseer,
            status: 'Active',
          }),
        },
      ],
    });

    const returningGoogleUser: VerifiedCaller = {
      uid: 'google-returning-01',
      email: 'grace@example.org',
      emailVerified: true,
      name: 'Grace Wanjiku',
    };

    const snapshot = await fetchSessionSnapshot(returningGoogleUser, 'token');
    expect(snapshot.profile?.onboardingStatus).toBe('completed');
    expect(snapshot.memberships).toHaveLength(1);
    expect(snapshot.workspaces).toHaveLength(1);
    expect(snapshot.workspaces[0]?.id).toBe('church-abc123');
  });
});
