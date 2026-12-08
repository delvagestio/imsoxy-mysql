import fs from 'node:fs';
import path from 'node:path';
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import pool from '../server/config/database.js';
import { UNLOADING_SLOTS, commitMediaObject } from '../server/controllers/mediaController.js';
import { requirePermissionForRoute, resolveRequiredPermissions } from '../server/middleware/rbacMiddleware.js';

const ROOT_DIR = process.cwd();

after(async () => {
  await pool.end().catch(() => {});
});

test('public/db.js bebas dari identifier undefined USE_MYSQL_BACKEND dan memakai isMysqlMode', () => {
  const dbJs = fs.readFileSync(path.join(ROOT_DIR, 'public', 'db.js'), 'utf8');
  assert.equal(dbJs.includes('USE_MYSQL_BACKEND'), false, 'USE_MYSQL_BACKEND tidak boleh muncul di public/db.js');
  assert.ok(dbJs.includes('function isValidPhotoMediaValue'), 'Helper isValidPhotoMediaValue wajib ada di public/db.js');
  assert.ok(dbJs.includes('isMysqlMode'), 'isMysqlMode wajib dipakai di public/db.js');
});

test('RBAC melindungi GET /photos/* saat STRICT_RBAC aktif dan mengizinkan can_input_sj_do pada upload media', async () => {
  const getGatePerms = resolveRequiredPermissions('GET', '/photos/gate/INB-1');
  const getUnlPerms = resolveRequiredPermissions('GET', '/photos/unloading/INB-1');
  assert.deepEqual(getGatePerms, ['*']);
  assert.deepEqual(getUnlPerms, ['*']);

  const postUnlPhotoPerms = resolveRequiredPermissions('POST', '/photos/unloading/INB-1');
  assert.ok(postUnlPhotoPerms.includes('can_input_sj_do'));

  const presignPutPerms = resolveRequiredPermissions('POST', '/media/presign-put');
  const commitPerms = resolveRequiredPermissions('POST', '/media/commit');
  assert.ok(presignPutPerms.includes('can_input_sj_do'));
  assert.ok(commitPerms.includes('can_input_sj_do'));

  const prevStrict = process.env.STRICT_RBAC;
  process.env.STRICT_RBAC = 'true';
  try {
    let statusCode = 200;
    let body = null;
    let nextCalled = false;

    await requirePermissionForRoute(
      { method: 'GET', path: '/photos/gate/INB-1', authUser: null },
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

    assert.equal(statusCode, 401);
    assert.equal(nextCalled, false);
    assert.equal(body?.success, false);

    let authNextCalled = false;
    await requirePermissionForRoute(
      { method: 'GET', path: '/photos/unloading/INB-1', authUser: { username: 'qc1', role: 'QC Inbound' } },
      { status: () => ({ json: () => {} }) },
      () => {
        authNextCalled = true;
      }
    );
    assert.equal(authNextCalled, true);
  } finally {
    if (prevStrict === undefined) {
      delete process.env.STRICT_RBAC;
    } else {
      process.env.STRICT_RBAC = prevStrict;
    }
  }
});

test('mediaController UNLOADING_SLOTS mendukung alias fotoBarangUnloading dan fotoDokumenUnloading serta validasi objek commit', async () => {
  const barangSlot = UNLOADING_SLOTS.find((s) => s.key === 'fotoTotalBarang');
  const docSlot = UNLOADING_SLOTS.find((s) => s.key === 'fotoSuratJalan');
  assert.ok(barangSlot?.aliases.includes('fotoBarangUnloading'));
  assert.ok(docSlot?.aliases.includes('fotoDokumenUnloading'));

  let statusCode = 200;
  let body = null;
  await commitMediaObject(
    {
      body: {
        refType: 'gate_photo',
        refId: 'INB-MISSING-TEST',
        slot: 'fotoMasuk',
        storageKey: 'inbound/gate_photo/INB-MISSING-TEST/fotoMasuk.jpg',
        mime: 'image/jpeg',
        bytes: 123,
      },
      authUser: { username: 'tester' },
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
    }
  );
  assert.equal(statusCode, 400);
  assert.equal(body?.success, false);
});

test('Modul tampilan monitoring, operasional, core, dan export PDF mendukung URL /api/media/object', () => {
  const monitorJs = fs.readFileSync(path.join(ROOT_DIR, 'public', 'monitor.js'), 'utf8');
  const opsJs = fs.readFileSync(path.join(ROOT_DIR, 'public', 'ops.js'), 'utf8');
  const coreJs = fs.readFileSync(path.join(ROOT_DIR, 'public', 'core.js'), 'utf8');
  const exportJs = fs.readFileSync(path.join(ROOT_DIR, 'public', 'export.js'), 'utf8');

  assert.ok(monitorJs.includes('/api/media/object') || monitorJs.includes('isValidPhotoMediaValue'));
  assert.ok(opsJs.includes('function isRenderablePhoto'));
  assert.ok(opsJs.includes('r.fotoDokumenUnloading || r.fotoSjDo'));
  assert.ok(coreJs.includes('function isCorePhotoMediaValue'));
  assert.ok(exportJs.includes('async function resolvePhotoDataUrlForPdf'));
});
