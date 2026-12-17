import type { Express, Request, Response } from 'express';
import { onRequest } from 'firebase-functions/v2/https';
import { createApiApp } from './app';
import { validateServerFirebaseProjectConfig } from './firebaseAdmin';

export const CLOUD_FUNCTION_REGION = 'europe-west2';

let cachedExpressApp: Express | null = null;

/**
 * Lazily initializes and memoizes a single Express API app instance for Cloud Functions
 * warm reuse, preventing duplicate route registration or HTTP server socket binding.
 */
export function getCloudFunctionApp(): Express {
  if (!cachedExpressApp) {
    cachedExpressApp = createApiApp();
  }
  return cachedExpressApp;
}

export function resetCloudFunctionAppForTests(): void {
  cachedExpressApp = null;
}

/**
 * Shared HTTP request dispatcher invoked by the Cloud Functions v2 `api` handler
 * (and directly testable without deploying).
 */
export function handleCloudFunctionRequest(req: Request, res: Response): void {
  const configCheck = validateServerFirebaseProjectConfig();
  if (!configCheck.valid) {
    console.error('[CloudFunction] Invalid server Firebase configuration.');
    res.statusCode = 503;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.end(
      JSON.stringify({
        error: 'Workspace backend service is misconfigured.',
        code: 'FIREBASE_CONFIG_ERROR',
      })
    );
    return;
  }

  const app = getCloudFunctionApp();
  app(req, res);
}

/**
 * Firebase Cloud Functions v2 HTTP entrypoint serving `/api/**` via Firebase Hosting rewrites.
 * CORS is explicitly set to `false` so `src/server/app.ts` enforces the strict origin allowlist.
 */
export const api = onRequest(
  {
    region: CLOUD_FUNCTION_REGION,
    cors: false,
    memory: '512MiB',
    timeoutSeconds: 60,
    maxInstances: 20,
    invoker: 'public',
  },
  (req, res) => {
    handleCloudFunctionRequest(req as unknown as Request, res as unknown as Response);
  }
);
