import dotenv from 'dotenv';
import express, { NextFunction, Request, Response } from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import {
  getFirebaseProjectId,
  getFirestoreDatabaseId,
} from './src/server/firebaseAdmin';
import {
  authenticateRequest,
  completeOnboarding,
  fetchSessionSnapshot,
  OnboardingApiError,
  submitJoinChurchRequest,
} from './src/server/onboardingService';
import {
  createDelegationOnServer,
  createTemporaryAppointmentOnServer,
  revokeDelegationOnServer,
  updateAppointmentStatusOnServer,
  updatePermanentPositionOnServer,
} from './src/server/authorityService';

dotenv.config();

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

async function createApp() {
  const app = express();
  const httpServer = http.createServer(app);
  app.set('trust proxy', 1);

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.use(express.json({ limit: '512kb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      projectId: getFirebaseProjectId(),
      databaseId: getFirestoreDatabaseId(),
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
    const message = err instanceof Error ? err.message : 'Unexpected server error';
    console.error('API Error:', message);
    res.status(500).json({
      error: 'An unexpected server error occurred. Please try again.',
      code: 'INTERNAL_ERROR',
    });
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: !hmrDisabled,
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`ShepherdDesk server listening on http://0.0.0.0:${PORT}`);
  });
}

void createApp();
