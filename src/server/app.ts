import express, { Express, NextFunction, Request, Response } from 'express';
import type { SessionRecoveryDiagnostics } from '../types/domain';
import { validateServerFirebaseProjectConfig } from './firebaseAdmin';
import {
  authenticateRequest,
  completeOnboarding,
  decideJoinRequestOnServer,
  fetchSessionSnapshot,
  listJoinRequestsOnServer,
  OnboardingApiError,
  submitJoinChurchRequest,
  VerifiedCaller,
} from './onboardingService';
import {
  createDelegationOnServer,
  createTemporaryAppointmentOnServer,
  revokeDelegationOnServer,
  revokeMonthlyPlanDelegationOnServer,
  revokeServiceAppointmentOnServer,
  updateAppointmentStatusOnServer,
  updatePermanentPositionOnServer,
} from './authorityService';
import {
  addGroupActivityOnServer,
  addServiceChecklistItemOnServer,
  createAnnouncementOnServer,
  createCalendarEventOnServer,
  createGroupOnServer,
  createLeaderOnServer,
  createMeetingOnServer,
  createOperationalReportOnServer,
  createTaskOnServer,
  createWeeklyServiceOnServer,
  deleteTaskOnServer,
  ensureMonthlyPlanOnServer,
  markNotificationsReadOnServer,
  publishMonthlyPlanOnServer,
  recordDeniedAuditOnServer,
  recordWorkflowEventOnServer,
  toggleAnnouncementPinOnServer,
  toggleServiceChecklistItemOnServer,
  updateCalendarEventOnServer,
  updateGroupOnServer,
  updateLeaderOnServer,
  updateMeetingOnServer,
  updateTaskOnServer,
  updateTaskProgressOnServer,
  updateWeeklyServiceOnServer,
} from './operationsService';
import {
  createPreAuthIpRateLimitMiddleware,
  enforceAuthenticatedRateLimit,
  RATE_LIMIT_POLICIES,
  RateLimitPolicy,
  RateLimitStorageUnavailableError,
} from './rateLimiter';

const PRODUCTION_HOSTING_ORIGINS = [
  'https://shepherddesk-ae14a.web.app',
  'https://shepherddesk-ae14a.firebaseapp.com',
];

const DEV_LOCAL_ORIGINS = [
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
];

function isProductionRuntime(): boolean {
  return (
    process.env.NODE_ENV === 'production' ||
    Boolean(process.env.FUNCTION_TARGET)
  );
}

function normalizeOrigin(raw: string | undefined, requireHttpsInProd = false): string | null {
  const trimmed = raw?.trim();
  if (!trimmed || trimmed === '*' || trimmed.toLowerCase() === 'null') return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    if (requireHttpsInProd && isProductionRuntime() && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

export function resolveAllowedOrigins(): Set<string> {
  const origins = new Set<string>(PRODUCTION_HOSTING_ORIGINS);

  const appUrlOrigin = normalizeOrigin(process.env.APP_URL, true);
  if (appUrlOrigin) {
    origins.add(appUrlOrigin);
  }

  const extraOrigins = (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((entry) => normalizeOrigin(entry, true))
    .filter((entry): entry is string => Boolean(entry));
  for (const origin of extraOrigins) {
    origins.add(origin);
  }

  if (!isProductionRuntime()) {
    for (const devOrigin of DEV_LOCAL_ORIGINS) {
      origins.add(devOrigin);
    }
  }

  return origins;
}

export function applySecurityHeaders(res: Response, req?: Request): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (req && (req.secure || req.get('x-forwarded-proto') === 'https')) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
}

export function applyApiNoCacheHeaders(res: Response): void {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Vary', 'Origin, Authorization');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
}

function sanitizeHttpDiagnostics(diagnostics: SessionRecoveryDiagnostics): SessionRecoveryDiagnostics {
  return {
    code: diagnostics.code,
    httpStatus: diagnostics.httpStatus,
    denialCategory: diagnostics.denialCategory,
    authSource: diagnostics.authSource,
    adminIamDenied: diagnostics.adminIamDenied,
    ...(diagnostics.firestoreOperation ? { firestoreOperation: diagnostics.firestoreOperation } : {}),
    ...(diagnostics.firestorePathPattern
      ? { firestorePathPattern: diagnostics.firestorePathPattern }
      : {}),
    ...(diagnostics.runQueryAttempted !== undefined
      ? { runQueryAttempted: diagnostics.runQueryAttempted }
      : {}),
    ...(diagnostics.runQueryStatus !== undefined
      ? { runQueryStatus: diagnostics.runQueryStatus }
      : {}),
    ...(diagnostics.directMembershipFallbackAttempted !== undefined
      ? { directMembershipFallbackAttempted: diagnostics.directMembershipFallbackAttempted }
      : {}),
    ...(diagnostics.directMembershipFallbackStatus !== undefined
      ? { directMembershipFallbackStatus: diagnostics.directMembershipFallbackStatus }
      : {}),
    ...(diagnostics.hasActiveChurchHint !== undefined
      ? { hasActiveChurchHint: diagnostics.hasActiveChurchHint }
      : {}),
  };
}

async function authenticateAndRateLimit(
  req: Request,
  res: Response,
  policy: RateLimitPolicy
): Promise<{ caller: VerifiedCaller; rawToken: string } | null> {
  const authResult = await authenticateRequest(req);
  res.locals.authenticated = true;
  const allowed = await enforceAuthenticatedRateLimit(req, res, policy, authResult.caller.uid);
  if (!allowed) {
    return null;
  }
  return authResult;
}

function methodNotAllowedHandler(allowedMethods: 'GET, OPTIONS' | 'POST, OPTIONS') {
  return (_req: Request, res: Response) => {
    res.setHeader('Allow', allowedMethods);
    res.status(405).json({
      error: 'HTTP method not allowed for this endpoint.',
      code: 'METHOD_NOT_ALLOWED',
    });
  };
}

/**
 * Constructs the standalone Express API application (all `/api/**` routes,
 * security headers, strict CORS allowlist, rate limiting, and error handling)
 * without starting an HTTP listener or mounting Vite middleware. Safe for both
 * Cloud Functions v2 and local Node/Vite server integration.
 */
export function createApiApp(): Express {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use((req, res, next) => {
    applySecurityHeaders(res, req);
    next();
  });

  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    applyApiNoCacheHeaders(res);

    const requestOrigin = req.headers.origin;
    if (requestOrigin !== undefined) {
      const normalizedOrigin = normalizeOrigin(requestOrigin);
      const allowedOrigins = resolveAllowedOrigins();
      if (!normalizedOrigin || !allowedOrigins.has(normalizedOrigin)) {
        res.status(403).json({
          error: 'Cross-origin request denied.',
          code: 'CORS_FORBIDDEN',
        });
        return;
      }
      res.setHeader('Access-Control-Allow-Origin', normalizedOrigin);
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      res.setHeader('Access-Control-Max-Age', '600');
    }

    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }

    if (req.method !== 'GET' && req.method !== 'POST') {
      res.setHeader('Allow', 'GET, POST, OPTIONS');
      res.status(405).json({
        error: 'HTTP method not allowed.',
        code: 'METHOD_NOT_ALLOWED',
      });
      return;
    }

    if (req.method === 'POST') {
      const hasBody =
        Number(req.headers['content-length'] || 0) > 0 || Boolean(req.headers['transfer-encoding']);
      if (hasBody && !req.is('application/json')) {
        res.status(415).json({
          error: 'Unsupported Content-Type. Expected application/json.',
          code: 'UNSUPPORTED_MEDIA_TYPE',
        });
        return;
      }
    }

    next();
  });

  app.use('/api', createPreAuthIpRateLimitMiddleware());
  app.use('/api', express.json({ limit: '512kb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    const configCheck = validateServerFirebaseProjectConfig();
    if (!configCheck.valid) {
      console.error('[Health] Firebase server configuration check failed.');
      res.status(503).json({
        ok: false,
        status: 'misconfigured',
      });
      return;
    }

    res.json({
      ok: true,
      status: 'healthy',
    });
  });
  app.all('/api/health', methodNotAllowedHandler('GET, OPTIONS'));

  app.get('/api/onboarding/session', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const auth = await authenticateAndRateLimit(req, res, RATE_LIMIT_POLICIES.sessionRead);
      if (!auth) return;
      const requestedChurchId =
        typeof req.query.churchId === 'string' && req.query.churchId.trim()
          ? req.query.churchId.trim()
          : undefined;
      const snapshot = await fetchSessionSnapshot(auth.caller, auth.rawToken, {
        churchId: requestedChurchId,
      });
      res.json(snapshot);
    } catch (err) {
      next(err);
    }
  });
  app.all('/api/onboarding/session', methodNotAllowedHandler('GET, OPTIONS'));

  app.post('/api/onboarding/complete', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const auth = await authenticateAndRateLimit(req, res, RATE_LIMIT_POLICIES.onboardingComplete);
      if (!auth) return;
      const result = await completeOnboarding(auth.caller, req.body, auth.rawToken);
      res.status(result.alreadyExisted ? 200 : 201).json(result);
    } catch (err) {
      next(err);
    }
  });
  app.all('/api/onboarding/complete', methodNotAllowedHandler('POST, OPTIONS'));

  app.post('/api/membership/join-request', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const auth = await authenticateAndRateLimit(req, res, RATE_LIMIT_POLICIES.joinRequest);
      if (!auth) return;
      const result = await submitJoinChurchRequest(auth.caller, req.body, auth.rawToken);
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  });
  app.all('/api/membership/join-request', methodNotAllowedHandler('POST, OPTIONS'));

  app.get('/api/membership/join-requests', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const auth = await authenticateAndRateLimit(req, res, RATE_LIMIT_POLICIES.sessionRead);
      if (!auth) return;
      const result = await listJoinRequestsOnServer(auth.caller, {
        churchId: typeof req.query.churchId === 'string' ? req.query.churchId : '',
        status: typeof req.query.status === 'string' ? req.query.status : 'Pending',
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });
  app.all('/api/membership/join-requests', methodNotAllowedHandler('GET, OPTIONS'));

  app.post(
    '/api/membership/join-requests/:requestUid/decision',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const auth = await authenticateAndRateLimit(req, res, RATE_LIMIT_POLICIES.authorityMutation);
        if (!auth) return;
        const requestUid = Array.isArray(req.params.requestUid)
          ? req.params.requestUid[0]
          : req.params.requestUid;
        const result = await decideJoinRequestOnServer(auth.caller, {
          churchId: String(req.body?.churchId || ''),
          requestUid,
          decision: req.body?.decision,
          permanentPosition: req.body?.permanentPosition,
          reason: req.body?.reason,
        });
        res.json(result);
      } catch (err) {
        next(err);
      }
    }
  );
  app.all(
    '/api/membership/join-requests/:requestUid/decision',
    methodNotAllowedHandler('POST, OPTIONS')
  );

  app.post('/api/authority/positions', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const auth = await authenticateAndRateLimit(req, res, RATE_LIMIT_POLICIES.authorityMutation);
      if (!auth) return;
      const result = await updatePermanentPositionOnServer(auth.caller, req.body, auth.rawToken);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });
  app.all('/api/authority/positions', methodNotAllowedHandler('POST, OPTIONS'));

  app.post('/api/authority/appointments', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const auth = await authenticateAndRateLimit(req, res, RATE_LIMIT_POLICIES.authorityMutation);
      if (!auth) return;
      const result = await createTemporaryAppointmentOnServer(auth.caller, req.body, auth.rawToken);
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  });
  app.all('/api/authority/appointments', methodNotAllowedHandler('POST, OPTIONS'));

  app.post(
    '/api/authority/appointments/:appointmentId/status',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const auth = await authenticateAndRateLimit(req, res, RATE_LIMIT_POLICIES.authorityMutation);
        if (!auth) return;
        const appointmentId = Array.isArray(req.params.appointmentId)
          ? req.params.appointmentId[0]
          : req.params.appointmentId;
        const result = await updateAppointmentStatusOnServer(
          auth.caller,
          {
            churchId: String(req.body?.churchId || ''),
            appointmentId,
            status: req.body?.status,
            reason: req.body?.reason,
          },
          auth.rawToken
        );
        res.json(result);
      } catch (err) {
        next(err);
      }
    }
  );
  app.all('/api/authority/appointments/:appointmentId/status', methodNotAllowedHandler('POST, OPTIONS'));

  app.post('/api/authority/delegations', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const auth = await authenticateAndRateLimit(req, res, RATE_LIMIT_POLICIES.authorityMutation);
      if (!auth) return;
      const result = await createDelegationOnServer(auth.caller, req.body, auth.rawToken);
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  });
  app.all('/api/authority/delegations', methodNotAllowedHandler('POST, OPTIONS'));

  app.post(
    '/api/authority/delegations/:delegationId/revoke',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const auth = await authenticateAndRateLimit(req, res, RATE_LIMIT_POLICIES.authorityMutation);
        if (!auth) return;
        const delegationId = Array.isArray(req.params.delegationId)
          ? req.params.delegationId[0]
          : req.params.delegationId;
        const result = await revokeDelegationOnServer(
          auth.caller,
          {
            churchId: String(req.body?.churchId || ''),
            delegationId,
            reason: req.body?.reason,
          },
          auth.rawToken
        );
        res.json(result);
      } catch (err) {
        next(err);
      }
    }
  );
  app.all('/api/authority/delegations/:delegationId/revoke', methodNotAllowedHandler('POST, OPTIONS'));

  app.post(
    '/api/authority/plans/:planId/delegation',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const auth = await authenticateAndRateLimit(req, res, RATE_LIMIT_POLICIES.authorityMutation);
        if (!auth) return;
        const planId = Array.isArray(req.params.planId) ? req.params.planId[0] : req.params.planId;
        const result = await revokeMonthlyPlanDelegationOnServer(
          auth.caller,
          {
            churchId: String(req.body?.churchId || ''),
            planId,
            revokeWeeklyAuthority: req.body?.revokeWeeklyAuthority,
            revokeGuestAuthority: req.body?.revokeGuestAuthority,
            clearMonthlyLeader: req.body?.clearMonthlyLeader,
            reason: req.body?.reason,
          },
          auth.rawToken
        );
        res.json(result);
      } catch (err) {
        next(err);
      }
    }
  );
  app.all('/api/authority/plans/:planId/delegation', methodNotAllowedHandler('POST, OPTIONS'));

  app.post(
    '/api/authority/services/:serviceId/appointments/revoke',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const auth = await authenticateAndRateLimit(req, res, RATE_LIMIT_POLICIES.authorityMutation);
        if (!auth) return;
        const serviceId = Array.isArray(req.params.serviceId)
          ? req.params.serviceId[0]
          : req.params.serviceId;
        const result = await revokeServiceAppointmentOnServer(
          auth.caller,
          {
            churchId: String(req.body?.churchId || ''),
            serviceId,
            targetType: req.body?.targetType,
            guestLeaderId: req.body?.guestLeaderId,
            reason: req.body?.reason,
          },
          auth.rawToken
        );
        res.json(result);
      } catch (err) {
        next(err);
      }
    }
  );
  app.all(
    '/api/authority/services/:serviceId/appointments/revoke',
    methodNotAllowedHandler('POST, OPTIONS')
  );

  app.post('/api/announcements', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const auth = await authenticateAndRateLimit(req, res, RATE_LIMIT_POLICIES.operationsMutation);
      if (!auth) return;
      const result = await createAnnouncementOnServer(auth.caller, req.body);
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  });
  app.all('/api/announcements', methodNotAllowedHandler('POST, OPTIONS'));

  app.post(
    '/api/announcements/:announcementId/pin',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const auth = await authenticateAndRateLimit(req, res, RATE_LIMIT_POLICIES.operationsMutation);
        if (!auth) return;
        const announcementId = Array.isArray(req.params.announcementId)
          ? req.params.announcementId[0]
          : req.params.announcementId;
        const result = await toggleAnnouncementPinOnServer(auth.caller, {
          churchId: String(req.body?.churchId || ''),
          announcementId,
          isPinned: req.body?.isPinned,
        });
        res.json(result);
      } catch (err) {
        next(err);
      }
    }
  );
  app.all('/api/announcements/:announcementId/pin', methodNotAllowedHandler('POST, OPTIONS'));

  app.post('/api/tasks', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const auth = await authenticateAndRateLimit(req, res, RATE_LIMIT_POLICIES.operationsMutation);
      if (!auth) return;
      const result = await createTaskOnServer(auth.caller, req.body);
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  });
  app.all('/api/tasks', methodNotAllowedHandler('POST, OPTIONS'));

  app.post('/api/tasks/:taskId/progress', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const auth = await authenticateAndRateLimit(req, res, RATE_LIMIT_POLICIES.operationsMutation);
      if (!auth) return;
      const taskId = Array.isArray(req.params.taskId) ? req.params.taskId[0] : req.params.taskId;
      const result = await updateTaskProgressOnServer(auth.caller, {
        churchId: String(req.body?.churchId || ''),
        taskId,
        action: req.body?.action,
        status: req.body?.status,
        notes: req.body?.notes,
        expectedUpdatedAt: req.body?.expectedUpdatedAt,
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });
  app.all('/api/tasks/:taskId/progress', methodNotAllowedHandler('POST, OPTIONS'));

  app.post('/api/tasks/:taskId/update', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const auth = await authenticateAndRateLimit(req, res, RATE_LIMIT_POLICIES.operationsMutation);
      if (!auth) return;
      const taskId = Array.isArray(req.params.taskId) ? req.params.taskId[0] : req.params.taskId;
      const result = await updateTaskOnServer(auth.caller, {
        ...(typeof req.body === 'object' && req.body !== null ? req.body : {}),
        churchId: String(req.body?.churchId || ''),
        taskId,
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });
  app.all('/api/tasks/:taskId/update', methodNotAllowedHandler('POST, OPTIONS'));

  app.post('/api/tasks/:taskId/delete', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const auth = await authenticateAndRateLimit(req, res, RATE_LIMIT_POLICIES.operationsMutation);
      if (!auth) return;
      const taskId = Array.isArray(req.params.taskId) ? req.params.taskId[0] : req.params.taskId;
      const result = await deleteTaskOnServer(auth.caller, {
        churchId: String(req.body?.churchId || ''),
        taskId,
        reason: req.body?.reason,
        expectedUpdatedAt: req.body?.expectedUpdatedAt,
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });
  app.all('/api/tasks/:taskId/delete', methodNotAllowedHandler('POST, OPTIONS'));

  app.post('/api/monthly-plans/ensure', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const auth = await authenticateAndRateLimit(req, res, RATE_LIMIT_POLICIES.operationsMutation);
      if (!auth) return;
      const result = await ensureMonthlyPlanOnServer(auth.caller, req.body);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });
  app.all('/api/monthly-plans/ensure', methodNotAllowedHandler('POST, OPTIONS'));

  app.post('/api/monthly-plans/:planId/publish', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const auth = await authenticateAndRateLimit(req, res, RATE_LIMIT_POLICIES.authorityMutation);
      if (!auth) return;
      const planId = Array.isArray(req.params.planId) ? req.params.planId[0] : req.params.planId;
      const result = await publishMonthlyPlanOnServer(auth.caller, {
        churchId: String(req.body?.churchId || ''),
        planId,
        expectedUpdatedAt: req.body?.expectedUpdatedAt,
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });
  app.all('/api/monthly-plans/:planId/publish', methodNotAllowedHandler('POST, OPTIONS'));

  app.post('/api/services', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const auth = await authenticateAndRateLimit(req, res, RATE_LIMIT_POLICIES.operationsMutation);
      if (!auth) return;
      const result = await createWeeklyServiceOnServer(auth.caller, req.body);
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  });
  app.all('/api/services', methodNotAllowedHandler('POST, OPTIONS'));

  app.post('/api/services/:serviceId/update', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const auth = await authenticateAndRateLimit(req, res, RATE_LIMIT_POLICIES.operationsMutation);
      if (!auth) return;
      const serviceId = Array.isArray(req.params.serviceId) ? req.params.serviceId[0] : req.params.serviceId;
      const result = await updateWeeklyServiceOnServer(auth.caller, {
        ...(typeof req.body === 'object' && req.body !== null ? req.body : {}),
        churchId: String(req.body?.churchId || ''),
        serviceId,
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });
  app.all('/api/services/:serviceId/update', methodNotAllowedHandler('POST, OPTIONS'));

  app.post(
    '/api/services/:serviceId/checklist/toggle',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const auth = await authenticateAndRateLimit(req, res, RATE_LIMIT_POLICIES.operationsMutation);
        if (!auth) return;
        const serviceId = Array.isArray(req.params.serviceId) ? req.params.serviceId[0] : req.params.serviceId;
        const result = await toggleServiceChecklistItemOnServer(auth.caller, {
          churchId: String(req.body?.churchId || ''),
          serviceId,
          itemId: req.body?.itemId,
          expectedUpdatedAt: req.body?.expectedUpdatedAt,
        });
        res.json(result);
      } catch (err) {
        next(err);
      }
    }
  );
  app.all('/api/services/:serviceId/checklist/toggle', methodNotAllowedHandler('POST, OPTIONS'));

  app.post(
    '/api/services/:serviceId/checklist/add',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const auth = await authenticateAndRateLimit(req, res, RATE_LIMIT_POLICIES.operationsMutation);
        if (!auth) return;
        const serviceId = Array.isArray(req.params.serviceId) ? req.params.serviceId[0] : req.params.serviceId;
        const result = await addServiceChecklistItemOnServer(auth.caller, {
          churchId: String(req.body?.churchId || ''),
          serviceId,
          label: req.body?.label,
          assignedGroupId: req.body?.assignedGroupId,
          expectedUpdatedAt: req.body?.expectedUpdatedAt,
        });
        res.json(result);
      } catch (err) {
        next(err);
      }
    }
  );
  app.all('/api/services/:serviceId/checklist/add', methodNotAllowedHandler('POST, OPTIONS'));

  app.post('/api/calendar-events', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const auth = await authenticateAndRateLimit(req, res, RATE_LIMIT_POLICIES.operationsMutation);
      if (!auth) return;
      const result = await createCalendarEventOnServer(auth.caller, req.body);
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  });
  app.all('/api/calendar-events', methodNotAllowedHandler('POST, OPTIONS'));

  app.post('/api/calendar-events/:eventId/update', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const auth = await authenticateAndRateLimit(req, res, RATE_LIMIT_POLICIES.operationsMutation);
      if (!auth) return;
      const eventId = Array.isArray(req.params.eventId) ? req.params.eventId[0] : req.params.eventId;
      const result = await updateCalendarEventOnServer(auth.caller, {
        ...(typeof req.body === 'object' && req.body !== null ? req.body : {}),
        churchId: String(req.body?.churchId || ''),
        eventId,
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });
  app.all('/api/calendar-events/:eventId/update', methodNotAllowedHandler('POST, OPTIONS'));

  app.post('/api/meetings', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const auth = await authenticateAndRateLimit(req, res, RATE_LIMIT_POLICIES.operationsMutation);
      if (!auth) return;
      const result = await createMeetingOnServer(auth.caller, req.body);
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  });
  app.all('/api/meetings', methodNotAllowedHandler('POST, OPTIONS'));

  app.post('/api/meetings/:meetingId/update', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const auth = await authenticateAndRateLimit(req, res, RATE_LIMIT_POLICIES.operationsMutation);
      if (!auth) return;
      const meetingId = Array.isArray(req.params.meetingId) ? req.params.meetingId[0] : req.params.meetingId;
      const result = await updateMeetingOnServer(auth.caller, {
        ...(typeof req.body === 'object' && req.body !== null ? req.body : {}),
        churchId: String(req.body?.churchId || ''),
        meetingId,
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });
  app.all('/api/meetings/:meetingId/update', methodNotAllowedHandler('POST, OPTIONS'));

  app.post('/api/groups', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const auth = await authenticateAndRateLimit(req, res, RATE_LIMIT_POLICIES.operationsMutation);
      if (!auth) return;
      const result = await createGroupOnServer(auth.caller, req.body);
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  });
  app.all('/api/groups', methodNotAllowedHandler('POST, OPTIONS'));

  app.post('/api/groups/:groupId/update', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const auth = await authenticateAndRateLimit(req, res, RATE_LIMIT_POLICIES.operationsMutation);
      if (!auth) return;
      const groupId = Array.isArray(req.params.groupId) ? req.params.groupId[0] : req.params.groupId;
      const result = await updateGroupOnServer(auth.caller, {
        ...(typeof req.body === 'object' && req.body !== null ? req.body : {}),
        churchId: String(req.body?.churchId || ''),
        groupId,
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });
  app.all('/api/groups/:groupId/update', methodNotAllowedHandler('POST, OPTIONS'));

  app.post('/api/groups/:groupId/activities', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const auth = await authenticateAndRateLimit(req, res, RATE_LIMIT_POLICIES.operationsMutation);
      if (!auth) return;
      const groupId = Array.isArray(req.params.groupId) ? req.params.groupId[0] : req.params.groupId;
      const result = await addGroupActivityOnServer(auth.caller, {
        ...(typeof req.body === 'object' && req.body !== null ? req.body : {}),
        churchId: String(req.body?.churchId || ''),
        groupId,
      });
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  });
  app.all('/api/groups/:groupId/activities', methodNotAllowedHandler('POST, OPTIONS'));

  app.post('/api/leaders', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const auth = await authenticateAndRateLimit(req, res, RATE_LIMIT_POLICIES.authorityMutation);
      if (!auth) return;
      const result = await createLeaderOnServer(auth.caller, req.body);
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  });
  app.all('/api/leaders', methodNotAllowedHandler('POST, OPTIONS'));

  app.post('/api/leaders/:leaderId/update', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const auth = await authenticateAndRateLimit(req, res, RATE_LIMIT_POLICIES.authorityMutation);
      if (!auth) return;
      const leaderId = Array.isArray(req.params.leaderId) ? req.params.leaderId[0] : req.params.leaderId;
      const result = await updateLeaderOnServer(auth.caller, {
        ...(typeof req.body === 'object' && req.body !== null ? req.body : {}),
        churchId: String(req.body?.churchId || ''),
        leaderId,
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });
  app.all('/api/leaders/:leaderId/update', methodNotAllowedHandler('POST, OPTIONS'));

  app.post('/api/reports', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const auth = await authenticateAndRateLimit(req, res, RATE_LIMIT_POLICIES.operationsMutation);
      if (!auth) return;
      const result = await createOperationalReportOnServer(auth.caller, req.body);
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  });
  app.all('/api/reports', methodNotAllowedHandler('POST, OPTIONS'));

  app.post('/api/notifications/mark-read', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const auth = await authenticateAndRateLimit(req, res, RATE_LIMIT_POLICIES.operationsMutation);
      if (!auth) return;
      const result = await markNotificationsReadOnServer(auth.caller, req.body);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });
  app.all('/api/notifications/mark-read', methodNotAllowedHandler('POST, OPTIONS'));

  app.post('/api/operations/workflow-event', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const auth = await authenticateAndRateLimit(req, res, RATE_LIMIT_POLICIES.operationsMutation);
      if (!auth) return;
      const result = await recordWorkflowEventOnServer(auth.caller, req.body);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });
  app.all('/api/operations/workflow-event', methodNotAllowedHandler('POST, OPTIONS'));

  app.post('/api/audit/denied', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const auth = await authenticateAndRateLimit(req, res, RATE_LIMIT_POLICIES.operationsMutation);
      if (!auth) return;
      const result = await recordDeniedAuditOnServer(auth.caller, req.body);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });
  app.all('/api/audit/denied', methodNotAllowedHandler('POST, OPTIONS'));

  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({
      error: 'API endpoint not found.',
      code: 'NOT_FOUND',
    });
  });

  app.use('/api', (err: unknown, req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof RateLimitStorageUnavailableError) {
      res.status(503).json({
        error: err.message,
        code: err.code,
      });
      return;
    }

    if (err instanceof OnboardingApiError) {
      const errorLog = {
        method: req.method,
        path: req.path,
        status: err.status,
        code: err.code,
        ...(err.diagnostics
          ? {
              denialCategory: err.diagnostics.denialCategory,
              firestoreOperation: err.diagnostics.firestoreOperation,
              firestorePathPattern: err.diagnostics.firestorePathPattern,
            }
          : {}),
      };
      console.warn(`[API Error] ${JSON.stringify(errorLog)}`);

      const exposeAuthenticatedDiagnostics =
        res.locals.authenticated === true && err.status === 403 && Boolean(err.diagnostics);

      res.status(err.status).json({
        error: err.message,
        code: err.code,
        ...(exposeAuthenticatedDiagnostics && err.diagnostics
          ? { diagnostics: sanitizeHttpDiagnostics(err.diagnostics) }
          : {}),
      });
      return;
    }

    const errStatus =
      typeof err === 'object' && err !== null && 'status' in err
        ? Number((err as { status?: unknown }).status)
        : typeof err === 'object' && err !== null && 'statusCode' in err
        ? Number((err as { statusCode?: unknown }).statusCode)
        : 0;
    const errType =
      typeof err === 'object' && err !== null && 'type' in err
        ? String((err as { type?: unknown }).type)
        : '';

    if (errStatus === 413 || errType === 'entity.too.large') {
      res.status(413).json({
        error: 'Request payload exceeds the maximum allowed size.',
        code: 'PAYLOAD_TOO_LARGE',
      });
      return;
    }

    if (err instanceof SyntaxError && errStatus === 400) {
      res.status(400).json({
        error: 'Malformed JSON request body.',
        code: 'VALIDATION_ERROR',
      });
      return;
    }

    const errorCode =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code)
        : 'UNKNOWN';
    console.error(`[API Internal Error] ${JSON.stringify({ method: req.method, path: req.path, errorCode })}`);
    res.status(500).json({
      error: 'An unexpected server error occurred. Please try again.',
      code: 'INTERNAL_ERROR',
    });
  });

  return app;
}

