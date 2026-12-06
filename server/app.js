import cors from 'cors';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { checkHealth as defaultCheckDbHealth } from './config/database.js';
import { getEnv } from './config/env.js';
import { compressionMiddleware } from './middleware/compressionMiddleware.js';
import { requestLoggerMiddleware } from './middleware/requestLogger.js';
import { attachAuthContext, securityHeadersMiddleware } from './middleware/securityMiddleware.js';
import apiRouter from './routes/api.js';
import compatRouter from './routes/compat.js';
import { createHealthRouter } from './routes/health.js';
import { logger } from './utils/logger.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

function parseAllowedOrigins(envConfig) {
  const raw = String(envConfig.CORS_ORIGINS || '').trim();
  const list = raw
    ? raw.split(',').map((item) => item.trim()).filter(Boolean)
    : (envConfig.NODE_ENV === 'production'
      ? ['https://ims.oxycom.web.id', 'http://100.103.198.89:16001']
      : []);
  return new Set(list);
}

export function createCorsOptions(envConfig) {
  const allowedOrigins = parseAllowedOrigins(envConfig);
  const isProd = envConfig.NODE_ENV === 'production';

  return {
    origin(origin, callback) {
      // Allow same-origin/non-browser calls (no Origin header) and all origins outside production
      if (!origin || !isProd || allowedOrigins.has('*') || allowedOrigins.has(origin)) {
        return callback(null, true);
      }
      return callback(null, false);
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Accept', 'X-IMS-Token', 'X-Request-Id'],
    exposedHeaders: ['X-Request-Id'],
  };
}

export function createErrorHandler(envConfig = getEnv()) {
  return (err, req, res, next) => {
    if (res.headersSent) {
      return next(err);
    }
    const status = err.status || err.statusCode || 500;
    const reqLogger = req.log || logger;
    reqLogger.error(
      { err, requestId: req.id, method: req.method, path: req.originalUrl },
      'Unhandled API error'
    );
    const isProdInternalError = envConfig.NODE_ENV === 'production' && status >= 500;
    res.status(status).json({
      success: false,
      message: isProdInternalError ? 'Terjadi kesalahan internal server' : (err.message || 'Internal Server Error'),
      requestId: req.id,
    });
  };
}

export function createApp({
  checkDbHealth = defaultCheckDbHealth,
  envConfig = getEnv(),
} = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', envConfig.TRUST_PROXY ?? 1);

  app.use(securityHeadersMiddleware);
  app.use(requestLoggerMiddleware);
  app.use(compressionMiddleware);
  app.use(cors(createCorsOptions(envConfig)));

  app.use(express.json({ limit: '60mb' }));
  app.use(express.urlencoded({ extended: true, limit: '60mb' }));
  app.use(express.raw({ type: ['image/*', 'application/pdf', 'application/octet-stream'], limit: '25mb' }));

  app.use('/api', attachAuthContext);
  app.use('/oxygen_bekasi', attachAuthContext);

  app.use(createHealthRouter({ checkDbHealth, dbName: envConfig.DB_NAME }));
  app.use('/api', apiRouter);
  app.use('/oxygen_bekasi', compatRouter);

  // Cache aset Vite ber-hash (/assets) selama 30 hari, sementara HTML/root tetap revalidate ETag
  app.use(
    '/assets',
    express.static(path.join(rootDir, 'dist', 'assets'), {
      etag: true,
      maxAge: '30d',
      immutable: true,
    })
  );
  const staticOpts = {
    etag: true,
    maxAge: 0,
    setHeaders: (res) => {
      res.setHeader('Cache-Control', 'no-cache, must-revalidate');
    },
  };
  app.use(express.static(path.join(rootDir, 'dist'), staticOpts));
  app.use(express.static(path.join(rootDir, 'public'), staticOpts));

  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api') || req.path.startsWith('/oxygen_bekasi')) {
      return next();
    }
    res.setHeader('Cache-Control', 'no-cache, must-revalidate');
    const indexPath = path.join(rootDir, 'dist', 'index.html');
    res.sendFile(indexPath, (err) => {
      if (err && !res.headersSent) {
        res.sendFile(path.join(rootDir, 'index.html'));
      }
    });
  });

  app.use(createErrorHandler(envConfig));

  return app;
}

export default createApp;
