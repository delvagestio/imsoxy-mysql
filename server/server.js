import { env } from './config/bootEnv.js';
import { createApp } from './app.js';
import pool, { testConnection } from './config/database.js';
import { getAllGate } from './controllers/gateController.js';
import { getAllUnloading } from './controllers/unloadingController.js';
import { getAllSchedules } from './controllers/scheduleController.js';
import { getAllPoTemplates } from './controllers/poController.js';
import { getAllNotifications } from './controllers/notifController.js';
import { getRoles } from './controllers/authController.js';
import { getAllSku } from './controllers/skuController.js';
import sseHub from './sse/sseHub.js';
import { logger } from './utils/logger.js';

const app = createApp({ envConfig: env });
const PORT = env.PORT;
const LISTEN_BACKLOG = 2048;

async function warmHotCaches() {
  const noopReq = { query: {}, headers: {} };
  const noopRes = {
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    setHeader() {},
    json() { return this; },
    end() { return this; },
  };
  await Promise.allSettled([
    getAllGate(noopReq, noopRes),
    getAllUnloading(noopReq, noopRes),
    getAllSchedules(noopReq, noopRes),
    getAllPoTemplates(noopReq, noopRes),
    getAllNotifications(noopReq, noopRes),
    getRoles(noopReq, noopRes),
    getAllSku(noopReq, noopRes),
  ]);
}

const server = app.listen({ port: PORT, host: '0.0.0.0', backlog: LISTEN_BACKLOG }, async () => {
  logger.info(
    {
      port: PORT,
      env: env.NODE_ENV,
      backlog: LISTEN_BACKLOG,
      healthUrl: `http://localhost:${PORT}/health`,
      readyUrl: `http://localhost:${PORT}/ready`,
      legacyHealthUrl: `http://localhost:${PORT}/api/health`,
      sseUrl: `http://localhost:${PORT}/api/meta/stream`,
    },
    'IMS Backend API Server running'
  );
  const dbOk = await testConnection();
  if (dbOk) {
    await warmHotCaches().catch((err) => {
      logger.warn({ err: err.message }, 'Cache warm-up startup dilewati');
    });
    logger.info('IMS hot read caches warmed');
  }
});

// Selaraskan timeout keep-alive HTTP Node.js agar aman di belakang Nginx / reverse proxy
server.keepAliveTimeout = 65000;
server.headersTimeout = 66000;
server.requestTimeout = 30000;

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
