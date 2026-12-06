import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import express from 'express';
import pool from '../server/config/database.js';
import { createApp, createErrorHandler } from '../server/app.js';
import { ROLE_PERMISSION_COLUMNS, revokeUserTokens } from '../server/controllers/authController.js';
import { createCompatRbacMiddleware } from '../server/middleware/rbacMiddleware.js';
import { isAllowedMediaMime } from '../server/services/mediaRepository.js';
import { createPresignedGetUrl, verifySignedUrlParams } from '../server/services/objectStorage.js';
import { createCompatReq, invokeController } from '../server/utils/compatAdapter.js';
import { hashPasswordArgon2id, signSessionToken, verifyPasswordArgon2id } from '../server/utils/authSecurity.js';
import { getClientIp, getCookieValue, resolveRequestActor } from '../server/utils/requestContext.js';
import sseHub from '../server/sse/sseHub.js';

after(async () => {
  sseHub.close();
  await pool.end().catch(() => {});
});

async function withTestApp(app, fn) {
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  try {
    const { port } = server.address();
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
}

test('requestContext mem-parse cookie malformed dengan aman dan prioritaskan CF-Connecting-IP', () => {
  const req = {
    headers: {
      cookie: 'bad=%E0%A4%A; oxy_access_token=abc%2Edef',
      'cf-connecting-ip': '203.0.113.45',
    },
    ip: '127.0.0.1',
    authUser: { username: 'operator1', role: 'Admin Inbound' },
  };
  assert.equal(getCookieValue(req, 'bad'), '%E0%A4%A');
  assert.equal(getCookieValue(req, 'oxy_access_token'), 'abc.def');
  assert.equal(getClientIp(req), '203.0.113.45');

  const actor = resolveRequestActor(req, { fallbackUsername: 'spoofed' });
  assert.equal(actor.username, 'operator1');
  assert.equal(actor.source, 'session');
});

test('createApp menyetel trust proxy, menghapus x-powered-by, dan membatasi CORS serta pesan error 500 di mode production', async () => {
  const app = createApp({
    checkDbHealth: async () => ({ ok: true }),
    envConfig: {
      NODE_ENV: 'production',
      DB_NAME: 'database_imsoxycom',
      TRUST_PROXY: 1,
      CORS_ORIGINS: 'https://ims.oxycom.web.id,http://100.103.198.89:16001',
    },
  });
  assert.equal(app.get('trust proxy'), 1);
  assert.equal(app.get('x-powered-by'), false);

  await withTestApp(app, async (baseUrl) => {
    const allowedRes = await fetch(`${baseUrl}/health`, {
      headers: { Origin: 'https://ims.oxycom.web.id' },
    });
    assert.equal(allowedRes.status, 200);
    assert.equal(allowedRes.headers.get('x-powered-by'), null);
    assert.equal(allowedRes.headers.get('access-control-allow-origin'), 'https://ims.oxycom.web.id');

    const deniedRes = await fetch(`${baseUrl}/health`, {
      headers: { Origin: 'https://evil.example.com' },
    });
    assert.equal(deniedRes.headers.get('access-control-allow-origin'), null);
  });

  const crashApp = express();
  crashApp.get('/crash', () => {
    throw new Error('detail-rahasia-sql');
  });
  crashApp.use(createErrorHandler({ NODE_ENV: 'production' }));

  await withTestApp(crashApp, async (baseUrl) => {
    const crashRes = await fetch(`${baseUrl}/crash`);
    assert.equal(crashRes.status, 500);
    const crashBody = await crashRes.json();
    assert.equal(crashBody.message, 'Terjadi kesalahan internal server');
  });
});

test('isAllowedMediaMime menerima gambar & PDF serta menolak HTML/SVG (anti stored XSS)', () => {
  assert.equal(isAllowedMediaMime('image/jpeg'), true);
  assert.equal(isAllowedMediaMime('image/png; charset=utf-8'), true);
  assert.equal(isAllowedMediaMime('application/pdf'), true);
  assert.equal(isAllowedMediaMime('text/html'), false);
  assert.equal(isAllowedMediaMime('image/svg+xml'), false);
});

test('objectStorage mewarisi AUTH_TOKEN_SECRET saat MEDIA_SIGNING_SECRET kosong', () => {
  const prevMedia = process.env.MEDIA_SIGNING_SECRET;
  const prevAuth = process.env.AUTH_TOKEN_SECRET;
  delete process.env.MEDIA_SIGNING_SECRET;
  process.env.AUTH_TOKEN_SECRET = 'shared-prod-secret-for-test-123456';
  try {
    const presigned = createPresignedGetUrl({ storageKey: 'inbound/gate_photo/test/fotoMasuk.jpg' });
    const parsed = new URL(presigned.url, 'http://localhost');
    const check = verifySignedUrlParams({
      key: parsed.searchParams.get('key'),
      op: parsed.searchParams.get('op'),
      expires: parsed.searchParams.get('expires'),
      sig: parsed.searchParams.get('sig'),
    });
    assert.equal(check.valid, true);
  } finally {
    if (prevMedia === undefined) delete process.env.MEDIA_SIGNING_SECRET;
    else process.env.MEDIA_SIGNING_SECRET = prevMedia;
    if (prevAuth === undefined) delete process.env.AUTH_TOKEN_SECRET;
    else process.env.AUTH_TOKEN_SECRET = prevAuth;
  }
});

test('ROLE_PERMISSION_COLUMNS menyertakan permission_input_asn dan permission_preview_sj', () => {
  const cols = ROLE_PERMISSION_COLUMNS.map(([dbCol]) => dbCol);
  assert.ok(cols.includes('permission_input_asn'));
  assert.ok(cols.includes('permission_preview_sj'));
});

test('compatAdapter mempertahankan authUser dan compat RBAC menolak tulis tanpa sesi saat STRICT_RBAC=true', async () => {
  const req = {
    authUser: { username: 'admin1', role: 'Admin Inbound' },
    headers: { 'user-agent': 'test-agent' },
    params: { id: 'REC-1' },
    body: { ok: true },
  };
  const compatReq = createCompatReq(req);
  assert.deepEqual(compatReq.authUser, req.authUser);

  const invoked = await invokeController(async (cReq, cRes) => {
    cRes.status(200).json({ actor: cReq.authUser.username });
  }, req);
  assert.equal(invoked.statusCode, 200);
  assert.equal(invoked.payload.actor, 'admin1');

  const prevStrict = process.env.STRICT_RBAC;
  process.env.STRICT_RBAC = 'true';
  try {
    const middleware = createCompatRbacMiddleware();
    let statusCode = 200;
    let body = null;
    let nextCalled = false;
    await middleware(
      { method: 'PUT', path: '/users.json', authUser: null },
      {
        status(code) {
          statusCode = code;
          return this;
        },
        json(payload) {
          body = payload;
          return this;
        },
      },
      () => {
        nextCalled = true;
      }
    );
    assert.equal(nextCalled, false);
    assert.equal(statusCode, 401);
    assert.equal(body.success, false);
  } finally {
    if (prevStrict === undefined) delete process.env.STRICT_RBAC;
    else process.env.STRICT_RBAC = prevStrict;
  }
});

test('revokeUserTokens menolak pencabutan sesi milik pengguna lain oleh non-admin', async () => {
  const token = signSessionToken({ username: 'sec1', role: 'Security' });
  assert.ok(token);

  let statusCode = 200;
  let body = null;
  await revokeUserTokens(
    {
      authUser: { username: 'sec1', role: 'Security' },
      body: { username: 'superuser' },
    },
    {
      status(code) {
        statusCode = code;
        return this;
      },
      json(payload) {
        body = payload;
        return this;
      },
    },
    {
      loadRolePermissions: async () => ({ role_name: 'Security', can_manage_users: 0 }),
    }
  );
  assert.equal(statusCode, 403);
  assert.equal(body.success, false);
});

test('PATCH /oxygen_bekasi/meta.json menolak permintaan tanpa sesi saat STRICT_RBAC=true', async () => {
  const prevStrict = process.env.STRICT_RBAC;
  process.env.STRICT_RBAC = 'true';
  try {
    const app = createApp({
      checkDbHealth: async () => ({ ok: true }),
      envConfig: {
        NODE_ENV: 'test',
        DB_NAME: 'database_imsoxycom',
        TRUST_PROXY: 1,
      },
    });
    await withTestApp(app, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/oxygen_bekasi/meta.json`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ usersUpdatedAt: Date.now() }),
      });
      assert.equal(res.status, 401);
      const payload = await res.json();
      assert.equal(payload.success, false);
    });
  } finally {
    if (prevStrict === undefined) delete process.env.STRICT_RBAC;
    else process.env.STRICT_RBAC = prevStrict;
  }
});

test('verifyPasswordArgon2id mendukung password asli, scrypt$, dan argon2id tanpa auto-upgrade', async () => {
  assert.deepEqual(await verifyPasswordArgon2id('Secret123', 'Secret123'), {
    valid: true,
    needsUpgrade: false,
  });
  assert.deepEqual(await verifyPasswordArgon2id('WrongPass', 'Secret123'), {
    valid: false,
    needsUpgrade: false,
  });

  const argonHash = await hashPasswordArgon2id('Secret123');
  assert.deepEqual(await verifyPasswordArgon2id('Secret123', argonHash), {
    valid: true,
    needsUpgrade: false,
  });

  const saltHex = crypto.randomBytes(16).toString('hex');
  const scryptHex = crypto.scryptSync('Secret123', saltHex, 64).toString('hex');
  assert.deepEqual(await verifyPasswordArgon2id('Secret123', `scrypt$${saltHex}$${scryptHex}`), {
    valid: true,
    needsUpgrade: false,
  });
});
