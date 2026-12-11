import { describe, expect, it, vi } from 'vitest';
import {
  fetchAuthorizedSessionState,
  mapOnboardingSessionError,
} from '../AuthContext';
import { PermanentPosition } from '../../types/domain';

describe('Frontend Session Recovery — Error Mapping, 401 Token Refresh & Re-check Account', () => {
  it('maps HTTP statuses cleanly without exposing vendor jargon or forcing errors into onboarding', () => {
    const expired = mapOnboardingSessionError(401, 'TOKEN_EXPIRED');
    expect(expired.gateStatus).toBe('unauthenticated');
    expect(expired.message).not.toMatch(/Firebase|Firestore|IAM|\batomic\b/i);

    const unverified = mapOnboardingSessionError(403, 'EMAIL_NOT_VERIFIED');
    expect(unverified.gateStatus).toBe('email-unverified');

    const inactive = mapOnboardingSessionError(403, 'MEMBERSHIP_INACTIVE');
    expect(inactive.gateStatus).toBe('session-recovery');
    expect(inactive.message).toContain('suspended or revoked');

    const missingMembership = mapOnboardingSessionError(403, 'MEMBERSHIP_UNAVAILABLE');
    expect(missingMembership.gateStatus).toBe('session-recovery');
    expect(missingMembership.message).toContain('Church membership is unavailable');

    const tenantMismatch = mapOnboardingSessionError(403, 'TENANT_MISMATCH');
    expect(tenantMismatch.gateStatus).toBe('session-recovery');
    expect(tenantMismatch.message).toContain('not authorized');

    const rulesLeak = mapOnboardingSessionError(
      403,
      'FIRESTORE_RULES_REQUIRED',
      'Firestore Security Rules rejected access.'
    );
    expect(rulesLeak.gateStatus).toBe('session-recovery');
    expect(rulesLeak.message).not.toMatch(/Firebase|Firestore|IAM|\batomic\b/i);

    const temporaryOutage = mapOnboardingSessionError(503, 'SERVICE_UNAVAILABLE');
    expect(temporaryOutage.gateStatus).toBe('session-recovery');
    expect(temporaryOutage.message).toContain('Re-check Account');
  });

  it('refreshes expired ID token once on HTTP 401 and succeeds when fresh token is accepted', async () => {
    const getIdToken = vi
      .fn<(forceRefresh?: boolean) => Promise<string>>()
      .mockResolvedValueOnce('stale-token')
      .mockResolvedValueOnce('fresh-token');

    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ code: 'TOKEN_EXPIRED', error: 'Token expired.' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        })
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            sessionState: 'authenticated',
            profile: {
              uid: 'u1',
              firstName: 'Grace',
              lastName: 'Wanjiku',
              displayName: 'Grace Wanjiku',
              email: 'grace@church.org',
              onboardingStatus: 'completed',
              activeChurchId: 'c1',
            },
            memberships: [
              {
                uid: 'u1',
                churchId: 'c1',
                churchName: 'Grace Chapel',
                permanentPosition: PermanentPosition.ChurchOverseer,
                status: 'Active',
              },
            ],
            workspaces: [{ id: 'c1', name: 'Grace Chapel', shortName: 'Grace' }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      );

    const result = await fetchAuthorizedSessionState(
      { emailVerified: true, getIdToken },
      { fetcher }
    );

    expect(getIdToken).toHaveBeenNthCalledWith(1, false);
    expect(getIdToken).toHaveBeenNthCalledWith(2, true);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(result.gateStatus).toBe('authenticated');
    expect(result.sessionError).toBeNull();
    expect(result.workspaces).toHaveLength(1);
  });

  it('routes blocked 403 membership responses into session-recovery rather than OnboardingWizard', async () => {
    const getIdToken = vi.fn(async () => 'valid-token');
    const fetcher = vi.fn(async () =>
      new Response(
        JSON.stringify({
          code: 'MEMBERSHIP_INACTIVE',
          error: 'Your church membership is currently suspended or revoked.',
        }),
        { status: 403, headers: { 'Content-Type': 'application/json' } }
      )
    );

    const result = await fetchAuthorizedSessionState(
      { emailVerified: true, getIdToken },
      { fetcher, forceRefreshToken: true, isExplicitRecheck: true }
    );

    expect(getIdToken).toHaveBeenCalledWith(true);
    expect(result.gateStatus).toBe('session-recovery');
    expect(result.sessionError).toContain('suspended or revoked');
  });

  it('propagates backend SessionRecoveryDiagnostics and synthesizes upstream proxy-or-non-json diagnostics on non-JSON 403', async () => {
    const getIdToken = vi.fn(async () => 'valid-token');
    const backendDiag = {
      code: 'FIRESTORE_RULES_REQUIRED',
      httpStatus: 403,
      denialCategory: 'firestore-security-rules',
      authSource: 'caller-rest-fallback',
      adminIamDenied: true,
      firestoreOperation: 'get',
      firestorePathPattern: 'users/{uid}/memberships/{activeChurchId}',
      runQueryAttempted: true,
      runQueryStatus: 403,
      directMembershipFallbackAttempted: true,
      directMembershipFallbackStatus: 403,
      hasActiveChurchHint: true,
      projectId: 'shepherddesk-ae14a',
      databaseId: '(default)',
    } as const;

    const jsonFetcher = vi.fn(async () =>
      new Response(
        JSON.stringify({
          code: 'FIRESTORE_RULES_REQUIRED',
          error: 'Access denied while reading users/{uid}/memberships/{activeChurchId} under workspace security rules.',
          diagnostics: backendDiag,
        }),
        { status: 403, headers: { 'Content-Type': 'application/json' } }
      )
    );

    const jsonResult = await fetchAuthorizedSessionState(
      { emailVerified: true, getIdToken },
      { fetcher: jsonFetcher, forceRefreshToken: true, isExplicitRecheck: true }
    );
    expect(jsonResult.gateStatus).toBe('session-recovery');
    expect(jsonResult.sessionDiagnostics).toEqual(backendDiag);

    const htmlProxyFetcher = vi.fn(async () =>
      new Response('<html><body>403 Forbidden</body></html>', {
        status: 403,
        headers: { 'Content-Type': 'text/html' },
      })
    );
    const proxyResult = await fetchAuthorizedSessionState(
      { emailVerified: true, getIdToken },
      { fetcher: htmlProxyFetcher }
    );
    expect(proxyResult.gateStatus).toBe('session-recovery');
    expect(proxyResult.sessionError).toContain('Access denied while verifying your account session');
    expect(proxyResult.sessionDiagnostics).toMatchObject({
      code: 'HTTP_403',
      httpStatus: 403,
      denialCategory: 'proxy-or-non-json',
      authSource: 'upstream',
      adminIamDenied: false,
    });
  });

  it('provides explicit recheck feedback when Re-check Account finds onboarding still incomplete', async () => {
    const getIdToken = vi.fn(async () => 'valid-token');
    const fetcher = vi.fn(async () =>
      new Response(
        JSON.stringify({
          sessionState: 'onboarding-incomplete',
          profile: {
            uid: 'u2',
            firstName: 'Mark',
            lastName: 'Bett',
            onboardingStatus: 'incomplete',
          },
          memberships: [],
          workspaces: [],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    const result = await fetchAuthorizedSessionState(
      { emailVerified: true, getIdToken },
      { fetcher, forceRefreshToken: true, isExplicitRecheck: true }
    );

    expect(result.gateStatus).toBe('onboarding-required');
    expect(result.sessionError).toContain('Onboarding is incomplete');
    expect(result.sessionDiagnostics).toBeNull();
  });
});
