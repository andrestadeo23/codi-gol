import type { NextFunction, Request, Response } from 'express';
import { env } from '../config/env.js';
import { redis, type RedisStore } from '../db/redis.js';

export const IDEMPOTENCY_PROCESSING_VALUE = 'PROCESSING';

const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;

interface CachedIdempotentResponse {
  state: 'COMPLETED';
  statusCode: number;
  body: unknown;
  cachedAt: string;
}

export interface IdempotencyMiddlewareOptions {
  ttlSeconds?: number;
  keyPrefix?: string;
}

declare global {
  namespace Express {
    interface Request {
      idempotencyKey?: string;
    }
  }
}

/**
 * Middleware de Idempotencia con Redis (Capa 2 de 4):
 *
 * 1. Valida el header obligatorio `Idempotency-Key` (UUID v4 recomendado).
 * 2. Ejecuta `SET idemp:{key} PROCESSING NX EX 300` de forma atómica.
 * 3. Si la llave ya existe:
 *    - Si está en `PROCESSING` -> retorna `409 Conflict` (petición simultánea en curso).
 *    - Si está en `COMPLETED` -> retorna la respuesta original cacheada sin volver a llamar a Pey.
 * 4. Si adquiere el lock, intercepta la respuesta:
 *    - Respuestas < 500 se persisten en Redis como `COMPLETED` con TTL.
 *    - Respuestas >= 500 o errores inesperados liberan el lock (`DEL`) para permitir reintento seguro.
 */
export function createIdempotencyMiddleware(
  store: RedisStore = redis,
  options?: IdempotencyMiddlewareOptions
) {
  const ttlSeconds = options?.ttlSeconds ?? env.idempotencyTtlSeconds;
  const keyPrefix = options?.keyPrefix ?? 'idemp:';

  return async function idempotencyMiddleware(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    const rawHeader = req.header('Idempotency-Key');
    const idempotencyKey = rawHeader?.trim();

    if (!idempotencyKey) {
      res.status(400).json({
        error: 'MISSING_IDEMPOTENCY_KEY',
        message:
          'El header Idempotency-Key (UUID v4) es obligatorio para prevenir cobros duplicados.',
      });
      return;
    }

    if (!IDEMPOTENCY_KEY_PATTERN.test(idempotencyKey)) {
      res.status(400).json({
        error: 'INVALID_IDEMPOTENCY_KEY',
        message:
          'Idempotency-Key debe tener entre 8 y 64 caracteres alfanuméricos, guiones o guiones bajos.',
      });
      return;
    }

    const redisKey = `${keyPrefix}${idempotencyKey}`;
    req.idempotencyKey = idempotencyKey;
    res.setHeader('X-Idempotency-Key', idempotencyKey);

    let lockResult: string | null;
    try {
      lockResult = await store.set(
        redisKey,
        IDEMPOTENCY_PROCESSING_VALUE,
        'EX',
        ttlSeconds,
        'NX'
      );
    } catch (error) {
      console.error('[Idempotency] Error al adquirir lock en Redis:', error);
      res.status(503).json({
        error: 'IDEMPOTENCY_STORE_UNAVAILABLE',
        message:
          'El servicio de control de idempotencia (Redis) no está disponible temporalmente. Reintenta con la misma Idempotency-Key.',
      });
      return;
    }

    if (lockResult !== 'OK') {
      // Ya existía un registro para esta llave
      try {
        const existing = await store.get(redisKey);

        if (!existing || existing === IDEMPOTENCY_PROCESSING_VALUE) {
          res.status(409).json({
            error: 'IDEMPOTENCY_CONFLICT',
            message:
              'Ya existe una solicitud en progreso con esta Idempotency-Key. Espera un momento antes de reintentar.',
            idempotencyKey,
          });
          return;
        }

        const cached = JSON.parse(existing) as CachedIdempotentResponse;
        if (cached && cached.state === 'COMPLETED') {
          res.setHeader('X-Idempotency-Replayed', 'true');
          res.status(cached.statusCode).json(cached.body);
          return;
        }
      } catch (error) {
        console.error('[Idempotency] Error leyendo estado cacheado:', error);
      }

      res.status(409).json({
        error: 'IDEMPOTENCY_CONFLICT',
        message:
          'Conflicto de idempotencia. Reintenta en unos segundos con la misma Idempotency-Key.',
        idempotencyKey,
      });
      return;
    }

    // Lock adquirido: interceptamos res.json para persistir respuesta o liberar en fallo 5xx
    let finalized = false;
    const originalJson = res.json.bind(res);

    const finalizeResponse = async (statusCode: number, body: unknown) => {
      if (finalized) return;
      finalized = true;

      try {
        if (statusCode >= 500) {
          await store.del(redisKey);
        } else {
          const record: CachedIdempotentResponse = {
            state: 'COMPLETED',
            statusCode,
            body,
            cachedAt: new Date().toISOString(),
          };
          await store.set(
            redisKey,
            JSON.stringify(record),
            'EX',
            ttlSeconds
          );
        }
      } catch (error) {
        console.error('[Idempotency] Error guardando respuesta en Redis:', error);
      }
    };

    res.json = ((body: unknown) => {
      const statusCode = res.statusCode || 200;
      void finalizeResponse(statusCode, body);
      res.setHeader('X-Idempotency-Replayed', 'false');
      return originalJson(body);
    }) as Response['json'];

    // Si la conexión se cierra o termina sin llamar res.json (error no controlado), limpiamos el lock
    res.on('close', () => {
      if (!finalized) {
        finalized = true;
        void store.del(redisKey).catch(() => undefined);
      }
    });

    next();
  };
}

export const idempotencyMiddleware = createIdempotencyMiddleware(redis);
