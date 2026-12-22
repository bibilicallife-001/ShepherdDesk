import { describe, expect, it, vi } from 'vitest';
import {
  fetchAuthorizedSessionState,
  mapOnboardingSessionError,
  reconcileAuthStateUser,
  verifyEmailAndLoadSession,
} from '../AuthContext';
import { PermanentPosition } from '../../types/domain';

function buildSuccessSessionResponse() {
  return new Response(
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
  );
}

describe('Frontend Session Recovery — Error Mapping, Token Refresh & Email Verification', () => {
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
      .mockResolvedValueOnce(buildSuccessSessionResponse());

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

  it('retries exactly once with a forced ID token refresh when 403 EMAIL_NOT_VERIFIED occurs for a verified Firebase user', async () => {
    const getIdToken = vi
      .fn<(forceRefresh?: boolean) => Promise<string>>()
      .mockResolvedValueOnce('stale-unverified-jwt')
      .mockResolvedValueOnce('fresh-verified-jwt');

    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            code: 'EMAIL_NOT_VERIFIED',
            error: 'Email verification is required. Please verify your email address before continuing.',
          }),
          { status: 403, headers: { 'Content-Type': 'application/json' } }
        )
      )
      .mockResolvedValueOnce(buildSuccessSessionResponse());

    const result = await fetchAuthorizedSessionState(
      { emailVerified: true, getIdToken },
      { fetcher }
    );

    expect(getIdToken).toHaveBeenCalledTimes(2);
    expect(getIdToken).toHaveBeenNthCalledWith(1, false);
    expect(getIdToken).toHaveBeenNthCalledWith(2, true);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher.mock.calls[0]?.[1]).toMatchObject({
      headers: { Authorization: 'Bearer stale-unverified-jwt' },
    });
    expect(fetcher.mock.calls[1]?.[1]).toMatchObject({
      headers: { Authorization: 'Bearer fresh-verified-jwt' },
    });
    expect(result.gateStatus).toBe('authenticated');
    expect(result.sessionError).toBeNull();
  });

  it('never enters an infinite retry loop when 403 EMAIL_NOT_VERIFIED or 401 persists after a forced refresh', async () => {
    const getIdToken = vi
      .fn<(forceRefresh?: boolean) => Promise<string>>()
      .mockResolvedValueOnce('token-1')
      .mockResolvedValueOnce('token-2');

    const persistentUnverifiedFetcher = vi.fn<typeof fetch>().mockImplementation(async () =>
      new Response(
        JSON.stringify({
          code: 'EMAIL_NOT_VERIFIED',
          error: 'Email verification is required.',
        }),
        { status: 403, headers: { 'Content-Type': 'application/json' } }
      )
    );

    const res403 = await fetchAuthorizedSessionState(
      { emailVerified: true, getIdToken },
      { fetcher: persistentUnverifiedFetcher }
    );

    expect(getIdToken).toHaveBeenCalledTimes(2);
    expect(persistentUnverifiedFetcher).toHaveBeenCalledTimes(2);
    expect(res403.gateStatus).toBe('email-unverified');

    const getIdToken401 = vi
      .fn<(forceRefresh?: boolean) => Promise<string>>()
      .mockResolvedValueOnce('expired-1')
      .mockResolvedValueOnce('expired-2');

    const persistent401Fetcher = vi.fn<typeof fetch>().mockImplementation(async () =>
      new Response(JSON.stringify({ code: 'TOKEN_EXPIRED', error: 'Token expired.' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      })
    );

    const res401 = await fetchAuthorizedSessionState(
      { emailVerified: true, getIdToken: getIdToken401 },
      { fetcher: persistent401Fetcher }
    );

    expect(getIdToken401).toHaveBeenCalledTimes(2);
    expect(persistent401Fetcher).toHaveBeenCalledTimes(2);
    expect(res401.gateStatus).toBe('unauthenticated');
  });

  it('does not retry with getIdToken(true) for unrelated 403 errors such as MEMBERSHIP_INACTIVE or FIRESTORE_RULES_REQUIRED', async () => {
    for (const code of ['MEMBERSHIP_INACTIVE', 'MEMBERSHIP_UNAVAILABLE', 'TENANT_MISMATCH', 'FIRESTORE_RULES_REQUIRED']) {
      const getIdToken = vi.fn<(forceRefresh?: boolean) => Promise<string>>(async () => 'valid-token');
      const fetcher = vi.fn<typeof fetch>(async () =>
        new Response(
          JSON.stringify({
            code,
            error: code === 'FIRESTORE_RULES_REQUIRED'
              ? 'Access denied while reading users/{uid} under workspace security rules.'
              : `Denied: ${code}`,
          }),
          { status: 403, headers: { 'Content-Type': 'application/json' } }
        )
      );

      const result = await fetchAuthorizedSessionState(
        { emailVerified: true, getIdToken },
        { fetcher }
      );

      expect(getIdToken).toHaveBeenCalledTimes(1);
      expect(getIdToken).toHaveBeenCalledWith(false);
      expect(fetcher).toHaveBeenCalledTimes(1);
      expect(result.gateStatus).toBe('session-recovery');
    }
  });

  it('forces ID-token refresh and explicit recheck in checkEmailVerification flow after reload confirms emailVerified', async () => {
    const initialUser = { uid: 'verify-uid-1', emailVerified: false };
    let currentUser: { uid: string; emailVerified: boolean } = initialUser;

    const reloadUser = vi.fn(async () => {
      currentUser = { uid: 'verify-uid-1', emailVerified: true };
    });
    const onVerifiedUser = vi.fn();
    const loadSession = vi.fn(async () => {});

    const verified = await verifyEmailAndLoadSession(initialUser, {
      reloadUser,
      getCurrentUser: () => currentUser,
      onVerifiedUser,
      loadSession,
    });

    expect(verified).toBe(true);
    expect(reloadUser).toHaveBeenCalledTimes(1);
    expect(onVerifiedUser).toHaveBeenCalledWith(currentUser);
    expect(loadSession).toHaveBeenCalledTimes(1);
    expect(loadSession).toHaveBeenCalledWith(currentUser, {
      forceRefreshToken: true,
      isExplicitRecheck: true,
    });

    // Remains unverified -> returns false and never invokes loadSession
    const stillUnverified = { uid: 'verify-uid-2', emailVerified: false };
    const reloadUnverified = vi.fn(async () => {});
    const onVerifiedNever = vi.fn();
    const loadNever = vi.fn(async () => {});

    const stillFalse = await verifyEmailAndLoadSession(stillUnverified, {
      reloadUser: reloadUnverified,
      getCurrentUser: () => stillUnverified,
      onVerifiedUser: onVerifiedNever,
      loadSession: loadNever,
    });

    expect(stillFalse).toBe(false);
    expect(onVerifiedNever).not.toHaveBeenCalled();
    expect(loadNever).not.toHaveBeenCalled();
  });

  it('detects email verification completed in another tab during onAuthStateChanged without duplicate calls when already verified', async () => {
    // Case A: cached user is unverified -> reload confirms another tab verified it -> force-refresh session
    const staleCachedUser = { uid: 'cross-tab-1', emailVerified: false };
    let currentUser: { uid: string; emailVerified: boolean } = staleCachedUser;

    const reloadUser = vi.fn(async () => {
      currentUser = { uid: 'cross-tab-1', emailVerified: true };
    });
    const loadSession = vi.fn(async () => {});
    const onUserResolved = vi.fn();

    await reconcileAuthStateUser(staleCachedUser, {
      reloadUser,
      getCurrentUser: () => currentUser,
      loadSession,
      onUserResolved,
      isMounted: () => true,
    });

    expect(reloadUser).toHaveBeenCalledTimes(1);
    expect(onUserResolved).toHaveBeenCalledWith(currentUser);
    expect(loadSession).toHaveBeenCalledTimes(1);
    expect(loadSession).toHaveBeenCalledWith(currentUser, {
      forceRefreshToken: true,
      isExplicitRecheck: true,
    });

    // Case B: already-verified user does not trigger redundant reloadUser
    const alreadyVerifiedUser = { uid: 'verified-2', emailVerified: true };
    const reloadVerified = vi.fn(async () => {});
    const loadVerifiedSession = vi.fn(async () => {});

    await reconcileAuthStateUser(alreadyVerifiedUser, {
      reloadUser: reloadVerified,
      getCurrentUser: () => alreadyVerifiedUser,
      loadSession: loadVerifiedSession,
      isMounted: () => true,
    });

    expect(reloadVerified).not.toHaveBeenCalled();
    expect(loadVerifiedSession).toHaveBeenCalledTimes(1);
    expect(loadVerifiedSession).toHaveBeenCalledWith(alreadyVerifiedUser, undefined);

    // Case C: user remains unverified after reload -> routes normally without forced refresh
    const stillUnverifiedUser = { uid: 'unverified-3', emailVerified: false };
    const reloadStillUnverified = vi.fn(async () => {});
    const loadStillUnverified = vi.fn(async () => {});

    await reconcileAuthStateUser(stillUnverifiedUser, {
      reloadUser: reloadStillUnverified,
      getCurrentUser: () => stillUnverifiedUser,
      loadSession: loadStillUnverified,
      isMounted: () => true,
    });

    expect(reloadStillUnverified).toHaveBeenCalledTimes(1);
    expect(loadStillUnverified).toHaveBeenCalledTimes(1);
    expect(loadStillUnverified).toHaveBeenCalledWith(stillUnverifiedUser, undefined);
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

  it('propagates backend SessionRecoveryDiagnostics for Google Sign-In and users/{uid} 403 failures without leaking sensitive IDs', async () => {
    const getIdToken = vi.fn(async () => 'google-valid-token');
    const backendDiag = {
      code: 'FIRESTORE_RULES_REQUIRED',
      httpStatus: 403,
      denialCategory: 'firestore-security-rules',
      authSource: 'caller-rest-fallback',
      adminIamDenied: true,
      firestoreOperation: 'get',
      firestorePathPattern: 'users/{uid}',
      runQueryAttempted: false,
      directMembershipFallbackAttempted: false,
      hasActiveChurchHint: false,
      projectId: 'shepherddesk-ae14a',
      databaseId: '(default)',
    } as const;

    const jsonFetcher = vi.fn(async () =>
      new Response(
        JSON.stringify({
          code: 'FIRESTORE_RULES_REQUIRED',
          error: 'Access denied while reading users/{uid} under workspace security rules.',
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
    expect(jsonResult.sessionError).toBe(
      'Access denied while reading users/{uid} under workspace security rules.'
    );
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
