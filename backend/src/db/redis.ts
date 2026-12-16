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

function formatSafeRedisTarget(redisUrl: string): string {
  try {
    const parsed = new URL(redisUrl);
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return 'redis';
  }
}

export const redis = new Redis(env.redisUrl, {
  family: 0, // Soporta IPv4 e IPv6 (necesario en Railway Private Networking)
  maxRetriesPerRequest: 2,
  enableReadyCheck: true,
  lazyConnect: true,
  retryStrategy(times) {
    if (times > 5) return null;
    return Math.min(times * 200, 2000);
  },
});

redis.on('connect', () => {
  console.log('[Redis] Connected to', formatSafeRedisTarget(env.redisUrl));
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
