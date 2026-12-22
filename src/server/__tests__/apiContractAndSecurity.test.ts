import http, { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApiApp } from '../app';

describe('Express API Contract & Security Boundaries', () => {
  let server: Server;
  let baseUrl = '';

  beforeAll(async () => {
    const app = createApiApp();
    server = http.createServer(app);
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address();
    if (!addr || typeof addr === 'string') {
      throw new Error('Failed to bind ephemeral test server');
    }
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it('serves GET /api/health with security and no-cache headers and hides x-powered-by', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    expect(res.status).toBe(200);
    expect(res.headers.get('x-powered-by')).toBeNull();
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('x-frame-options')).toBe('DENY');
    expect(res.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
    expect(res.headers.get('cache-control')).toContain('no-store');
    const body = (await res.json()) as { ok?: boolean };
    expect(body.ok).toBe(true);
  });

  it('rejects disallowed POST method on /api/health with 405 METHOD_NOT_ALLOWED', async () => {
    const res = await fetch(`${baseUrl}/api/health`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    expect(res.status).toBe(405);
    const body = (await res.json()) as { code?: string };
    expect(body.code).toBe('METHOD_NOT_ALLOWED');
  });

  it('rejects untrusted cross-origin requests with 403 CORS_FORBIDDEN', async () => {
    const res = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: 'https://evil.example.com' },
    });
    expect(res.status).toBe(403);
    const body = (await res.json()) as { code?: string };
    expect(body.code).toBe('CORS_FORBIDDEN');
  });

  it('returns 204 preflight for allowed hosting origin', async () => {
    const res = await fetch(`${baseUrl}/api/health`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://shepherddesk-ae14a.web.app' },
    });
    expect(res.status).toBe(204);
    expect(res.headers.get('access-control-allow-origin')).toBe(
      'https://shepherddesk-ae14a.web.app'
    );
  });

  it('rejects unsupported HTTP verbs like PUT and DELETE with 405 METHOD_NOT_ALLOWED', async () => {
    const putRes = await fetch(`${baseUrl}/api/tasks`, { method: 'PUT' });
    expect(putRes.status).toBe(405);
    const putBody = (await putRes.json()) as { code?: string };
    expect(putBody.code).toBe('METHOD_NOT_ALLOWED');

    const delRes = await fetch(`${baseUrl}/api/tasks/task-1`, { method: 'DELETE' });
    expect(delRes.status).toBe(405);
    const delBody = (await delRes.json()) as { code?: string };
    expect(delBody.code).toBe('METHOD_NOT_ALLOWED');
  });

  it('rejects non-JSON POST payloads with 415 UNSUPPORTED_MEDIA_TYPE', async () => {
    const res = await fetch(`${baseUrl}/api/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: 'not-json',
    });
    expect(res.status).toBe(415);
    const body = (await res.json()) as { code?: string };
    expect(body.code).toBe('UNSUPPORTED_MEDIA_TYPE');
  });

  it('rejects malformed JSON bodies with 400 VALIDATION_ERROR', async () => {
    const res = await fetch(`${baseUrl}/api/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"broken":',
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { code?: string };
    expect(body.code).toBe('VALIDATION_ERROR');
  });

  it('rejects oversized JSON bodies (>512kb) with 413 PAYLOAD_TOO_LARGE', async () => {
    const huge = JSON.stringify({ data: 'x'.repeat(550 * 1024) });
    const res = await fetch(`${baseUrl}/api/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: huge,
    });
    expect(res.status).toBe(413);
    const body = (await res.json()) as { code?: string };
    expect(body.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('returns 404 NOT_FOUND for unknown API routes', async () => {
    const res = await fetch(`${baseUrl}/api/nonexistent-phase7e-route`);
    expect(res.status).toBe(404);
    const body = (await res.json()) as { code?: string };
    expect(body.code).toBe('NOT_FOUND');
  });

  it('blocks unauthenticated access to protected session, join-request, and mutation endpoints with 401', async () => {
    const checks: Array<{ path: string; method: 'GET' | 'POST'; body?: string }> = [
      { path: '/api/onboarding/session', method: 'GET' },
      { path: '/api/membership/join-requests?churchId=ch-1', method: 'GET' },
      { path: '/api/membership/join-requests/user-1/decision', method: 'POST', body: '{}' },
      { path: '/api/tasks', method: 'POST', body: '{}' },
      { path: '/api/tasks/task-1/delete', method: 'POST', body: '{"churchId":"ch-1"}' },
      { path: '/api/notifications/mark-read', method: 'POST', body: '{}' },
      { path: '/api/authority/appointments', method: 'POST', body: '{}' },
    ];

    for (const check of checks) {
      const res = await fetch(`${baseUrl}${check.path}`, {
        method: check.method,
        ...(check.method === 'POST'
          ? { headers: { 'Content-Type': 'application/json' }, body: check.body }
          : {}),
      });
      expect(res.status, `${check.method} ${check.path}`).toBe(401);
    }
  });
});
