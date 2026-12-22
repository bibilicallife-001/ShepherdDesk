import crypto from 'crypto';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { getAdminFirestore } from './firebaseAdmin';

export interface RateLimitPolicy {
  id: string;
  maxRequests: number;
  windowMs: number;
  message?: string;
  failClosedOnStoreError?: boolean;
}

export class RateLimitStorageUnavailableError extends Error {
  readonly status = 503;
  readonly code = 'RATE_LIMIT_UNAVAILABLE';

  constructor(
    message = 'Rate limiting protection is temporarily unavailable. Please try again shortly.'
  ) {
    super(message);
    this.name = 'RateLimitStorageUnavailableError';
  }
}

export interface RateLimitDecision {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetAtMs: number;
  retryAfterSeconds: number;
}

export interface RateLimitConsumeOptions {
  failClosedOnStoreError?: boolean;
}

export interface RateLimitStore {
  consume(
    bucketKey: string,
    maxRequests: number,
    windowMs: number,
    nowMs: number,
    options?: RateLimitConsumeOptions
  ): Promise<RateLimitDecision>;
  reset(): void;
}

export const RATE_LIMIT_POLICIES: Record<string, RateLimitPolicy> = {
  health: {
    id: 'health',
    maxRequests: 120,
    windowMs: 60_000,
    message: 'Too many health check requests. Please slow down.',
    failClosedOnStoreError: false,
  },
  preAuthRead: {
    id: 'pre-auth-read',
    maxRequests: 240,
    windowMs: 60_000,
    message: 'Too many requests from this network. Please wait a moment and try again.',
    failClosedOnStoreError: false,
  },
  preAuthWrite: {
    id: 'pre-auth-write',
    maxRequests: 120,
    windowMs: 60_000,
    message: 'Too many write attempts from this network. Please wait before retrying.',
    failClosedOnStoreError: false,
  },
  onboardingComplete: {
    id: 'onboarding-complete',
    maxRequests: 5,
    windowMs: 10 * 60_000,
    message: 'Too many workspace setup attempts. Please wait a few minutes before retrying.',
    failClosedOnStoreError: true,
  },
  joinRequest: {
    id: 'membership-join-request',
    maxRequests: 5,
    windowMs: 10 * 60_000,
    message: 'Too many church join requests. Please wait a few minutes before retrying.',
    failClosedOnStoreError: true,
  },
  sessionRead: {
    id: 'onboarding-session',
    maxRequests: 60,
    windowMs: 60_000,
    message: 'Too many session verification checks. Please wait a moment and try again.',
    failClosedOnStoreError: false,
  },
  authorityMutation: {
    id: 'authority-mutation',
    maxRequests: 25,
    windowMs: 60_000,
    message: 'Too many authority governance requests. Please wait a moment before trying again.',
    failClosedOnStoreError: true,
  },
  operationsMutation: {
    id: 'operations-mutation',
    maxRequests: 45,
    windowMs: 60_000,
    message: 'Too many operational requests. Please wait a moment before trying again.',
    failClosedOnStoreError: true,
  },
};

export class InMemoryRateLimitStore implements RateLimitStore {
  private readonly buckets = new Map<string, { count: number; resetAtMs: number }>();

  async consume(
    bucketKey: string,
    maxRequests: number,
    windowMs: number,
    nowMs: number
  ): Promise<RateLimitDecision> {
    if (this.buckets.size > 2500) {
      for (const [k, entry] of this.buckets.entries()) {
        if (entry.resetAtMs <= nowMs) {
          this.buckets.delete(k);
        }
      }
    }

    const existing = this.buckets.get(bucketKey);
    if (!existing || existing.resetAtMs <= nowMs) {
      const resetAtMs = nowMs + windowMs;
      this.buckets.set(bucketKey, { count: 1, resetAtMs });
      return {
        allowed: true,
        limit: maxRequests,
        remaining: Math.max(0, maxRequests - 1),
        resetAtMs,
        retryAfterSeconds: Math.max(1, Math.ceil(windowMs / 1000)),
      };
    }

    if (existing.count >= maxRequests) {
      const retryAfterSeconds = Math.max(1, Math.ceil((existing.resetAtMs - nowMs) / 1000));
      return {
        allowed: false,
        limit: maxRequests,
        remaining: 0,
        resetAtMs: existing.resetAtMs,
        retryAfterSeconds,
      };
    }

    existing.count += 1;
    const retryAfterSeconds = Math.max(1, Math.ceil((existing.resetAtMs - nowMs) / 1000));
    return {
      allowed: true,
      limit: maxRequests,
      remaining: Math.max(0, maxRequests - existing.count),
      resetAtMs: existing.resetAtMs,
      retryAfterSeconds,
    };
  }

  reset(): void {
    this.buckets.clear();
  }
}

export class FirestoreRateLimitStore implements RateLimitStore {
  private readonly fallback = new InMemoryRateLimitStore();
  private warnedFallback = false;

  async consume(
    bucketKey: string,
    maxRequests: number,
    windowMs: number,
    nowMs: number,
    options?: RateLimitConsumeOptions
  ): Promise<RateLimitDecision> {
    const docId = crypto.createHash('sha256').update(bucketKey).digest('hex').slice(0, 40);
    try {
      const db = getAdminFirestore();
      const docRef = db.doc(`_rateLimits/${docId}`);
      if (!docRef || typeof db.runTransaction !== 'function') {
        return this.fallback.consume(bucketKey, maxRequests, windowMs, nowMs);
      }

      let decision: RateLimitDecision | undefined;
      await db.runTransaction(async (tx) => {
        if (!tx || typeof tx.get !== 'function' || typeof tx.set !== 'function') {
          return;
        }
        const snap = await tx.get(docRef);
        const data = snap.exists ? (snap.data() as { count?: number; resetAtMs?: number } | undefined) : undefined;
        const currentReset = typeof data?.resetAtMs === 'number' ? data.resetAtMs : 0;
        const currentCount = typeof data?.count === 'number' ? data.count : 0;

        if (!snap.exists || currentReset <= nowMs) {
          const resetAtMs = nowMs + windowMs;
          tx.set(docRef, {
            count: 1,
            resetAtMs,
            expireAt: new Date(resetAtMs + 60_000),
          });
          decision = {
            allowed: true,
            limit: maxRequests,
            remaining: Math.max(0, maxRequests - 1),
            resetAtMs,
            retryAfterSeconds: Math.max(1, Math.ceil(windowMs / 1000)),
          };
          return;
        }

        if (currentCount >= maxRequests) {
          decision = {
            allowed: false,
            limit: maxRequests,
            remaining: 0,
            resetAtMs: currentReset,
            retryAfterSeconds: Math.max(1, Math.ceil((currentReset - nowMs) / 1000)),
          };
          return;
        }

        const nextCount = currentCount + 1;
        tx.set(docRef, {
          count: nextCount,
          resetAtMs: currentReset,
          expireAt: new Date(currentReset + 60_000),
        });
        decision = {
          allowed: true,
          limit: maxRequests,
          remaining: Math.max(0, maxRequests - nextCount),
          resetAtMs: currentReset,
          retryAfterSeconds: Math.max(1, Math.ceil((currentReset - nowMs) / 1000)),
        };
      });

      if (decision) {
        return decision;
      }
      // Safe fallback when a test harness mocks runTransaction as a no-op stub
      return this.fallback.consume(bucketKey, maxRequests, windowMs, nowMs);
    } catch (err) {
      const isProd =
        process.env.NODE_ENV === 'production' || Boolean(process.env.FUNCTION_TARGET);
      const errMsg = err instanceof Error ? err.message : String(err);
      const errCode =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code)
          : '';
      const isAdminCredsUnavailable =
        errCode === '7' ||
        errCode === 'permission-denied' ||
        errMsg.includes('PERMISSION_DENIED') ||
        errMsg.includes('Could not load the default credentials') ||
        errMsg.includes('Unable to detect a Project Id');

      if (options?.failClosedOnStoreError && (isProd || !isAdminCredsUnavailable)) {
        throw new RateLimitStorageUnavailableError();
      }
      if (!this.warnedFallback) {
        this.warnedFallback = true;
        console.warn(
          '[RateLimiter] Distributed Firestore rate-limit store unavailable; using bounded in-memory limiter.'
        );
      }
      return this.fallback.consume(bucketKey, maxRequests, windowMs, nowMs);
    }
  }

  reset(): void {
    this.fallback.reset();
    this.warnedFallback = false;
  }
}

let activeRateLimitStore: RateLimitStore = new FirestoreRateLimitStore();

export function setRateLimitStoreForTests(store?: RateLimitStore): void {
  activeRateLimitStore = store ?? new FirestoreRateLimitStore();
}

export function resetRateLimiterForTests(): void {
  activeRateLimitStore.reset();
}

export function extractClientIp(req: Request): string {
  const ip = typeof req.ip === 'string' && req.ip.trim() ? req.ip.trim() : req.socket?.remoteAddress;
  return (ip || 'unknown-ip').slice(0, 128);
}

export function applyRateLimitHeaders(res: Response, decision: RateLimitDecision): void {
  res.setHeader('X-RateLimit-Limit', String(decision.limit));
  res.setHeader('X-RateLimit-Remaining', String(decision.remaining));
  res.setHeader('X-RateLimit-Reset', String(Math.ceil(decision.resetAtMs / 1000)));
  if (!decision.allowed) {
    res.setHeader('Retry-After', String(decision.retryAfterSeconds));
  }
}

export async function consumeRateLimit(
  policy: RateLimitPolicy,
  subjectKey: string,
  nowMs: number = Date.now()
): Promise<RateLimitDecision> {
  const bucketKey = `${policy.id}:${subjectKey}`;
  return activeRateLimitStore.consume(bucketKey, policy.maxRequests, policy.windowMs, nowMs, {
    failClosedOnStoreError: Boolean(policy.failClosedOnStoreError),
  });
}

export function sendRateLimitedResponse(
  res: Response,
  policy: RateLimitPolicy,
  decision: RateLimitDecision
): void {
  applyRateLimitHeaders(res, decision);
  res.status(429).json({
    error: policy.message || 'Too many requests. Please wait before trying again.',
    code: 'RATE_LIMITED',
    retryAfterSeconds: decision.retryAfterSeconds,
  });
}

export async function enforceAuthenticatedRateLimit(
  req: Request,
  res: Response,
  policy: RateLimitPolicy,
  uid: string
): Promise<boolean> {
  const decision = await consumeRateLimit(policy, `uid:${uid}`);
  applyRateLimitHeaders(res, decision);
  if (!decision.allowed) {
    console.warn('[RateLimiter] Authenticated rate limit exceeded', {
      policy: policy.id,
      method: req.method,
      path: req.path,
      retryAfterSeconds: decision.retryAfterSeconds,
    });
    sendRateLimitedResponse(res, policy, decision);
    return false;
  }
  return true;
}

export function createPreAuthIpRateLimitMiddleware(): RequestHandler {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (req.method === 'OPTIONS') {
        next();
        return;
      }

      const policy =
        req.path === '/health'
          ? RATE_LIMIT_POLICIES.health
          : req.method === 'GET'
          ? RATE_LIMIT_POLICIES.preAuthRead
          : RATE_LIMIT_POLICIES.preAuthWrite;

      const decision = await consumeRateLimit(policy, `ip:${extractClientIp(req)}`);
      applyRateLimitHeaders(res, decision);
      if (!decision.allowed) {
        console.warn('[RateLimiter] Network rate limit exceeded', {
          policy: policy.id,
          method: req.method,
          path: req.path,
          retryAfterSeconds: decision.retryAfterSeconds,
        });
        sendRateLimitedResponse(res, policy, decision);
        return;
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}
