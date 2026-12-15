import { createApp } from './app.js';
import { assertSecurityConfig, env } from './config/env.js';
import { pool } from './db/pool.js';
import { redis } from './db/redis.js';
import { peyClient } from './services/peyClient.js';

// Fail-fast si faltan secretos seguros en producción
assertSecurityConfig(env);

const app = createApp();

const server = app.listen(env.port, () => {
  console.log(`⚽ CoDi Gol Backend escuchando en http://localhost:${env.port}`);
  console.log(
    `   Entorno: ${env.nodeEnv} | Pey Mode: ${peyClient.isMockMode() ? 'MOCK' : 'LIVE'} | Simulador Webhook: ${env.isProduction ? 'OFF' : 'ON'}`
  );
});

async function shutdown(signal: string) {
  console.log(`\n[Server] Señal ${signal} recibida, cerrando conexiones...`);
  server.close(async () => {
    await Promise.allSettled([pool.end(), redis.quit()]);
    process.exit(0);
  });
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
