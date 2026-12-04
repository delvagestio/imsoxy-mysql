import express from 'express';
import cors from 'cors';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import apiRouter from './routes/api.js';
import compatRouter from './routes/compat.js';
import { testConnection, checkHealth } from './config/database.js';
import { securityHeadersMiddleware, attachAuthContext } from './middleware/securityMiddleware.js';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const app = express();
const PORT = process.env.PORT || 5000;

// Security Headers Middleware (SEC-04)
app.use(securityHeadersMiddleware);

// Middleware CORS
app.use(cors({
  origin: '*',
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'Accept', 'X-IMS-Token']
}));

// Body parser dengan batas 60MB untuk mendukung transfer base64 foto & dokumen PDF
app.use(express.json({ limit: '60mb' }));
app.use(express.urlencoded({ extended: true, limit: '60mb' }));

// Attach & validate session token context if Bearer token is provided (SEC-02)
app.use('/api', attachAuthContext);
app.use('/oxygen_bekasi', attachAuthContext);

// Health Check Endpoint
app.get('/api/health', async (req, res) => {
  const health = await checkHealth(2500);
  if (!health.ok) {
    return res.status(503).json({
      status: 'DEGRADED',
      system: 'Inbound Management System (IMS) - Oxygen Commerce Warehouse Bekasi',
      database: 'MySQL database_imsoxycom (Offline / Disconnected)',
      error: health.error,
      timestamp: new Date().toISOString()
    });
  }
  res.json({
    status: 'ONLINE',
    system: 'Inbound Management System (IMS) - Oxygen Commerce Warehouse Bekasi',
    database: 'MySQL database_imsoxycom',
    timestamp: new Date().toISOString()
  });
});

// Daftarkan Router REST API Modern
app.use('/api', apiRouter);

// Daftarkan Router Kompatibilitas Multi-DB Firebase RTDB (100% diproses oleh MySQL)
app.use('/oxygen_bekasi', compatRouter);

// Sajikan Static Assets di Mode Produksi jika folder dist ada (selalu revalidasi ETag agar update instan di mobile)
const staticOpts = {
  etag: true,
  maxAge: 0,
  setHeaders: (res) => {
    res.setHeader('Cache-Control', 'no-cache, must-revalidate');
  }
};
app.use(express.static(path.join(rootDir, 'dist'), staticOpts));
app.use(express.static(path.join(rootDir, 'public'), staticOpts));

// SPA Fallback jika route bukan API / endpoint data
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api') || req.path.startsWith('/oxygen_bekasi')) {
    return next();
  }
  res.setHeader('Cache-Control', 'no-cache, must-revalidate');
  const indexPath = path.join(rootDir, 'dist', 'index.html');
  res.sendFile(indexPath, (err) => {
    if (err) {
      res.sendFile(path.join(rootDir, 'index.html'));
    }
  });
});

// Centralized Error Handler
app.use((err, req, res, next) => {
  console.error('[API Server Error]:', err);
  res.status(500).json({
    success: false,
    message: err.message || 'Internal Server Error'
  });
});

// Mulai Server
app.listen(PORT, async () => {
  console.log(`======================================================================`);
  console.log(`🚀 IMS BACKEND API SERVER RUNNING ON PORT ${PORT}`);
  console.log(`📡 Health Check : http://localhost:${PORT}/api/health`);
  console.log(`🔄 SSE Realtime : http://localhost:${PORT}/api/meta/stream`);
  console.log(`======================================================================`);
  await testConnection();
});

export default app;
