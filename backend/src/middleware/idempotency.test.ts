import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import type { NextFunction, Request, Response } from 'express';
import {
  createIdempotencyMiddleware,
  IDEMPOTENCY_PROCESSING_VALUE,
} from './idempotency.js';
import type { RedisStore } from '../db/redis.js';

class InMemoryRedisMock implements RedisStore {
  private readonly store = new Map<string, string>();

  async get(key: string): Promise<string | null> {
    return this.store.get(key) ?? null;
  }

  async set(
    key: string,
    value: string,
    _secondsToken?: 'EX',
    _seconds?: number,
    nxToken?: 'NX'
  ): Promise<string | null> {
    if (nxToken === 'NX' && this.store.has(key)) {
      return null;
    }
    this.store.set(key, value);
    return 'OK';
  }

  async del(...keys: string[]): Promise<number> {
    let count = 0;
    for (const k of keys) {
      if (this.store.delete(k)) count++;
    }
    return count;
  }

  async ping(): Promise<string> {
    return 'PONG';
  }
}

interface MockResponseResult {
  statusCode: number;
  headers: Record<string, string>;
  body: unknown;
}

async function invokeMiddleware(
  middleware: ReturnType<typeof createIdempotencyMiddleware>,
  idempotencyHeader: string | undefined,
  handler: (req: Request, res: Response) => void | Promise<void>
): Promise<MockResponseResult> {
  const headers: Record<string, string> = {};
  let jsonBody: unknown;

  const emitter = new EventEmitter();
  const req = {
    header(name: string) {
      if (name.toLowerCase() === 'idempotency-key') return idempotencyHeader;
      return undefined;
    },
  } as unknown as Request;

  const res = Object.assign(emitter, {
    statusCode: 200,
    setHeader(name: string, value: string) {
      headers[name.toLowerCase()] = String(value);
    },
    status(code: number) {
      res.statusCode = code;
      return res;
    },
    json(body: unknown) {
      jsonBody = body;
      return res;
    },
  }) as unknown as Response;

  let nextCalled = false;
  const next: NextFunction = () => {
    nextCalled = true;
  };

  await middleware(req, res, next);

  if (nextCalled) {
    await handler(req, res);
  }

  // Permitimos que las promesas de finalizeResponse en Redis mock se resuelvan
  await new Promise((r) => setTimeout(r, 10));

  return { statusCode: res.statusCode, headers, body: jsonBody };
}

test('rechaza peticiones sin header Idempotency-Key con 400', async () => {
  const mockRedis = new InMemoryRedisMock();
  const middleware = createIdempotencyMiddleware(mockRedis);

  const res = await invokeMiddleware(middleware, undefined, (_req, r) => {
    r.status(201).json({ ok: true });
  });

  assert.equal(res.statusCode, 400);
  assert.equal((res.body as { error: string }).error, 'MISSING_IDEMPOTENCY_KEY');
});

test('retorna respuesta cacheada en reenvíos con la misma Idempotency-Key sin duplicar ejecución', async () => {
  const mockRedis = new InMemoryRedisMock();
  const middleware = createIdempotencyMiddleware(mockRedis);
  let handlerExecutions = 0;

  const key = '550e8400-e29b-41d4-a716-446655440000';
  const handler = (req: Request, r: Response) => {
    handlerExecutions++;
    r.status(201).json({
      orderId: `ord-${handlerExecutions}`,
      key: req.idempotencyKey,
    });
  };

  const first = await invokeMiddleware(middleware, key, handler);
  assert.equal(first.statusCode, 201);
  assert.equal(first.headers['x-idempotency-replayed'], 'false');

  // Segundo intento (doble clic / timeout de red en medio tiempo)
  const second = await invokeMiddleware(middleware, key, handler);
  assert.equal(second.statusCode, 201);
  assert.equal(second.headers['x-idempotency-replayed'], 'true');

  assert.deepEqual(second.body, first.body);
  assert.equal(handlerExecutions, 1);
});

test('retorna 409 Conflict cuando una llave sigue en estado PROCESSING', async () => {
  const mockRedis = new InMemoryRedisMock();
  const key = '550e8400-e29b-41d4-a716-446655440001';
  await mockRedis.set(`idemp:${key}`, IDEMPOTENCY_PROCESSING_VALUE, 'EX', 300);

  const middleware = createIdempotencyMiddleware(mockRedis);
  let handlerExecuted = false;

  const res = await invokeMiddleware(middleware, key, (_req, r) => {
    handlerExecuted = true;
    r.status(201).json({ ok: true });
  });

  assert.equal(res.statusCode, 409);
  assert.equal((res.body as { error: string }).error, 'IDEMPOTENCY_CONFLICT');
  assert.equal(handlerExecuted, false);
});

test('libera el lock en Redis si el handler responde 5xx para permitir reintento seguro', async () => {
  const mockRedis = new InMemoryRedisMock();
  const middleware = createIdempotencyMiddleware(mockRedis);
  const key = '550e8400-e29b-41d4-a716-446655440002';
  let attempt = 0;

  const handler = (_req: Request, r: Response) => {
    attempt++;
    if (attempt === 1) {
      r.status(502).json({ error: 'UPSTREAM_TIMEOUT' });
      return;
    }
    r.status(201).json({ orderId: 'ord-recovered' });
  };

  const first = await invokeMiddleware(middleware, key, handler);
  assert.equal(first.statusCode, 502);

  const second = await invokeMiddleware(middleware, key, handler);
  assert.equal(second.statusCode, 201);
  assert.equal((second.body as { orderId: string }).orderId, 'ord-recovered');
});
