import express, { Express, NextFunction, Request, Response } from 'express';
import { validateServerFirebaseProjectConfig } from './firebaseAdmin';
import {
  authenticateRequest,
  completeOnboarding,
  fetchSessionSnapshot,
  OnboardingApiError,
  submitJoinChurchRequest,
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

function normalizeOrigin(raw: string | undefined): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

export function resolveAllowedOrigins(): Set<string> {
  const origins = new Set<string>(PRODUCTION_HOSTING_ORIGINS);

  const appUrlOrigin = normalizeOrigin(process.env.APP_URL);
  if (appUrlOrigin) {
    origins.add(appUrlOrigin);
  }

  const extraOrigins = (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((entry) => normalizeOrigin(entry))
    .filter((entry): entry is string => Boolean(entry));
  for (const origin of extraOrigins) {
    origins.add(origin);
  }

  if (process.env.NODE_ENV !== 'production') {
    for (const devOrigin of DEV_LOCAL_ORIGINS) {
      origins.add(devOrigin);
    }
  }

  return origins;
}

function isSameHostOrigin(origin: string, req: Request): boolean {
  const originParsed = normalizeOrigin(origin);
  if (!originParsed) return false;
  try {
    const originHost = new URL(originParsed).host;
    const forwardedHost = req.get('x-forwarded-host')?.split(',')[0]?.trim();
    const requestHost = forwardedHost || req.get('host')?.trim();
    if (!requestHost) return false;
    return originHost === requestHost;
  } catch {
    return false;
  }
}

export function applySecurityHeaders(res: Response): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
}

export function applyApiNoCacheHeaders(res: Response): void {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Vary', 'Origin, Authorization');
}

/**
 * Constructs the standalone Express API application (all `/api/**` routes,
 * security headers, strict CORS allowlist, and error handling) without starting
 * an HTTP listener or mounting Vite middleware. Safe for both Cloud Functions v2
 * and local Node/Vite server integration.
 */
export function createApiApp(): Express {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use((_req, res, next) => {
    applySecurityHeaders(res);
    next();
  });

  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    applyApiNoCacheHeaders(res);

    const requestOrigin = req.headers.origin;
    if (requestOrigin) {
      const allowedOrigins = resolveAllowedOrigins();
      const allowed = allowedOrigins.has(requestOrigin) || isSameHostOrigin(requestOrigin, req);
      if (!allowed) {
        res.status(403).json({
          error: 'Cross-origin request denied.',
          code: 'CORS_FORBIDDEN',
        });
        return;
      }
      res.setHeader('Access-Control-Allow-Origin', requestOrigin);
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      res.setHeader('Access-Control-Max-Age', '600');
    }

    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }

    next();
  });

  app.use('/api', express.json({ limit: '512kb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    const configCheck = validateServerFirebaseProjectConfig();
    if (!configCheck.valid) {
      console.error('[Health] Firebase server configuration check failed:', configCheck.error);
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

  app.get('/api/onboarding/session', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { caller, rawToken } = await authenticateRequest(req);
      const requestedChurchId =
        typeof req.query.churchId === 'string' && req.query.churchId.trim()
          ? req.query.churchId.trim()
          : undefined;
      const snapshot = await fetchSessionSnapshot(caller, rawToken, {
        churchId: requestedChurchId,
      });
      res.json(snapshot);
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/onboarding/complete', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { caller, rawToken } = await authenticateRequest(req);
      const result = await completeOnboarding(caller, req.body, rawToken);
      res.status(result.alreadyExisted ? 200 : 201).json(result);
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/membership/join-request', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { caller, rawToken } = await authenticateRequest(req);
      const result = await submitJoinChurchRequest(caller, req.body, rawToken);
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/authority/positions', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { caller, rawToken } = await authenticateRequest(req);
      const result = await updatePermanentPositionOnServer(caller, req.body, rawToken);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/authority/appointments', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { caller, rawToken } = await authenticateRequest(req);
      const result = await createTemporaryAppointmentOnServer(caller, req.body, rawToken);
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  });

  app.post(
    '/api/authority/appointments/:appointmentId/status',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const { caller, rawToken } = await authenticateRequest(req);
        const appointmentId = Array.isArray(req.params.appointmentId)
          ? req.params.appointmentId[0]
          : req.params.appointmentId;
        const result = await updateAppointmentStatusOnServer(
          caller,
          {
            churchId: String(req.body?.churchId || ''),
            appointmentId,
            status: req.body?.status,
            reason: req.body?.reason,
          },
          rawToken
        );
        res.json(result);
      } catch (err) {
        next(err);
      }
    }
  );

  app.post('/api/authority/delegations', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { caller, rawToken } = await authenticateRequest(req);
      const result = await createDelegationOnServer(caller, req.body, rawToken);
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  });

  app.post(
    '/api/authority/delegations/:delegationId/revoke',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const { caller, rawToken } = await authenticateRequest(req);
        const delegationId = Array.isArray(req.params.delegationId)
          ? req.params.delegationId[0]
          : req.params.delegationId;
        const result = await revokeDelegationOnServer(
          caller,
          {
            churchId: String(req.body?.churchId || ''),
            delegationId,
            reason: req.body?.reason,
          },
          rawToken
        );
        res.json(result);
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/authority/plans/:planId/delegation',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const { caller, rawToken } = await authenticateRequest(req);
        const planId = Array.isArray(req.params.planId) ? req.params.planId[0] : req.params.planId;
        const result = await revokeMonthlyPlanDelegationOnServer(
          caller,
          {
            churchId: String(req.body?.churchId || ''),
            planId,
            revokeWeeklyAuthority: req.body?.revokeWeeklyAuthority,
            revokeGuestAuthority: req.body?.revokeGuestAuthority,
            clearMonthlyLeader: req.body?.clearMonthlyLeader,
            reason: req.body?.reason,
          },
          rawToken
        );
        res.json(result);
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/authority/services/:serviceId/appointments/revoke',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const { caller, rawToken } = await authenticateRequest(req);
        const serviceId = Array.isArray(req.params.serviceId)
          ? req.params.serviceId[0]
          : req.params.serviceId;
        const result = await revokeServiceAppointmentOnServer(
          caller,
          {
            churchId: String(req.body?.churchId || ''),
            serviceId,
            targetType: req.body?.targetType,
            guestLeaderId: req.body?.guestLeaderId,
            reason: req.body?.reason,
          },
          rawToken
        );
        res.json(result);
      } catch (err) {
        next(err);
      }
    }
  );

  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({
      error: 'API endpoint not found.',
      code: 'NOT_FOUND',
    });
  });

  app.use('/api', (err: unknown, req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof OnboardingApiError) {
      console.warn('[API Error]', {
        method: req.method,
        path: req.path,
        status: err.status,
        code: err.code,
        ...(err.diagnostics ? { diagnostics: err.diagnostics } : {}),
      });
      res.status(err.status).json({
        error: err.message,
        code: err.code,
        ...(err.diagnostics ? { diagnostics: err.diagnostics } : {}),
      });
      return;
    }

    if (
      err instanceof SyntaxError &&
      typeof (err as { status?: unknown }).status === 'number' &&
      (err as { status?: number }).status === 400
    ) {
      res.status(400).json({
        error: 'Malformed JSON request body.',
        code: 'VALIDATION_ERROR',
      });
      return;
    }

    const message = err instanceof Error ? err.message : 'Unexpected server error';
    console.error('[API Internal Error]', { method: req.method, path: req.path, message });
    res.status(500).json({
      error: 'An unexpected server error occurred. Please try again.',
      code: 'INTERNAL_ERROR',
    });
  });

  return app;
}
