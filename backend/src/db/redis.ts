import { Redis } from 'ioredis';
import { env } from '../config/env.js';

/**
 * Interfaz mínima de Redis usada por el middleware de idempotencia y caché de catálogo.
 * Permite inyectar mocks en pruebas unitarias sin perder tipado estricto.
 */
export interface RedisStore {
  get(key: string): Promise<string | null>;
  set(
    key: string,
    value: string,
    secondsToken: 'EX',
    seconds: number
  ): Promise<string | null>;
  set(
    key: string,
    value: string,
    secondsToken: 'EX',
    seconds: number,
    nxToken: 'NX'
  ): Promise<string | null>;
  del(...keys: string[]): Promise<number>;
  incr?(key: string): Promise<number>;
  expire?(key: string, seconds: number): Promise<number>;
  ping(): Promise<string>;
}

export const redis = new Redis(env.redisUrl, {
  maxRetriesPerRequest: 2,
  enableReadyCheck: true,
  lazyConnect: true,
  retryStrategy(times) {
    if (times > 5) return null;
    return Math.min(times * 200, 2000);
  },
});

redis.on('connect', () => {
  console.log('[Redis] Connected to', env.redisUrl);
});

redis.on('error', (err) => {
  console.error('[Redis] Connection error:', err.message);
});

export async function checkRedisHealth(): Promise<boolean> {
  try {
    const res = await redis.ping();
    return res === 'PONG';
  } catch {
    return false;
  }
}
