import type { NextFunction, Request, Response } from 'express';
import { redis, type RedisStore } from '../db/redis.js';

export interface RateLimitOptions {
  windowSeconds: number;
  maxRequests: number;
  keyPrefix: string;
  keyGenerator?: (req: Request) => string;
}

interface LocalWindowEntry {
  count: number;
  resetAtMs: number;
}

function defaultClientIp(req: Request): string {
  const forwarded = req.header('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first;
  }
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

/**
 * Rate limiter distribuido sobre Redis (`INCR` + `EXPIRE`) con fallback local en memoria
 * si Redis no responde temporalmente. Protege endpoints críticos (`/orders`, `/redeem`, `/webhooks`).
 */
export function createRateLimitMiddleware(
  options: RateLimitOptions,
  store: RedisStore = redis
) {
  const localFallback = new Map<string, LocalWindowEntry>();

  const incrementLocal = (key: string): { count: number; retryAfterSec: number } => {
    const now = Date.now();
    const existing = localFallback.get(key);
    if (!existing || existing.resetAtMs <= now) {
      localFallback.set(key, {
        count: 1,
        resetAtMs: now + options.windowSeconds * 1000,
      });
      return { count: 1, retryAfterSec: options.windowSeconds };
    }
    existing.count += 1;
    const retryAfterSec = Math.max(1, Math.ceil((existing.resetAtMs - now) / 1000));
    return { count: existing.count, retryAfterSec };
  };

  return async function rateLimitMiddleware(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    const identity = (options.keyGenerator ?? defaultClientIp)(req);
    const windowBucket = Math.floor(Date.now() / 1000 / options.windowSeconds);
    const redisKey = `rl:${options.keyPrefix}:${identity}:${windowBucket}`;

    let count: number;
    let retryAfterSec = options.windowSeconds;

    try {
      if (typeof store.incr === 'function' && typeof store.expire === 'function') {
        count = await store.incr(redisKey);
        if (count === 1) {
          await store.expire(redisKey, options.windowSeconds + 1);
        }
        const elapsed = Math.floor(Date.now() / 1000) % options.windowSeconds;
        retryAfterSec = Math.max(1, options.windowSeconds - elapsed);
      } else {
        const local = incrementLocal(redisKey);
        count = local.count;
        retryAfterSec = local.retryAfterSec;
      }
    } catch {
      const local = incrementLocal(redisKey);
      count = local.count;
      retryAfterSec = local.retryAfterSec;
    }

    const remaining = Math.max(0, options.maxRequests - count);
    res.setHeader('RateLimit-Limit', String(options.maxRequests));
    res.setHeader('RateLimit-Remaining', String(remaining));

    if (count > options.maxRequests) {
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error: 'RATE_LIMIT_EXCEEDED',
        message:
          'Demasiadas solicitudes en un periodo corto. Intenta nuevamente en unos segundos.',
        retryAfterSeconds: retryAfterSec,
      });
      return;
    }

    next();
  };
}
