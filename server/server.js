import { env } from './config/bootEnv.js';
import { createApp } from './app.js';
import pool, { testConnection } from './config/database.js';
import sseHub from './sse/sseHub.js';
import { logger } from './utils/logger.js';

const app = createApp({ envConfig: env });
const PORT = env.PORT;

const server = app.listen(PORT, async () => {
  logger.info(
    {
      port: PORT,
      env: env.NODE_ENV,
      healthUrl: `http://localhost:${PORT}/health`,
      readyUrl: `http://localhost:${PORT}/ready`,
      legacyHealthUrl: `http://localhost:${PORT}/api/health`,
      sseUrl: `http://localhost:${PORT}/api/meta/stream`,
    },
    'IMS Backend API Server running'
  );
  await testConnection();
});

let isShuttingDown = false;

async function shutdown(signal) {
  if (isShuttingDown) return;
  isShuttingDown = true;
  logger.info({ signal }, 'Menerima sinyal shutdown, menutup koneksi server...');

  const forceExitTimer = setTimeout(() => {
    logger.error('Shutdown timeout terlampaui, memaksa keluar proses');
    process.exit(1);
  }, 10000);
  forceExitTimer.unref?.();

  sseHub.close();
  server.closeIdleConnections?.();
  await new Promise((resolve) => {
    server.close(() => resolve());
  });
  await pool.end().catch((err) => {
    logger.warn({ err: err.message }, 'Peringatan saat menutup pool MySQL');
  });

  clearTimeout(forceExitTimer);
  logger.info('Server IMS berhenti dengan bersih');
  process.exit(0);
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

export default app;
