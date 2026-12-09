import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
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

function loadDbJsSandbox({ fetchImpl, records = [] } = {}) {
  const dbJs = fs.readFileSync(path.join(ROOT_DIR, 'public', 'db.js'), 'utf8');
  const storageMap = new Map();
  const sandbox = {
    console: { info: () => {}, warn: () => {}, error: () => {}, log: () => {} },
    window: {
      location: { origin: 'https://ims.oxycom.web.id', protocol: 'https:' },
      currentAuthToken: '',
      addEventListener: () => {},
    },
    document: {
      hidden: false,
      addEventListener: () => {},
    },
    navigator: { onLine: true },
    localStorage: {
      getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
      setItem: (k, v) => {
        storageMap.set(k, String(v));
      },
      removeItem: (k) => {
        storageMap.delete(k);
      },
    },
    AbortController,
    URL,
    setTimeout,
    clearTimeout,
    safeSetItem: (k, v) => {
      storageMap.set(k, String(v));
    },
    getEl: () => null,
    dbInstance: null,
    allRecords: records,
    findRecordByIdRobust: (id) => records.find((x) => String(x.id) === String(id)) || null,
    getMultiDbUrls: () => ({
      db1: 'https://ims.oxycom.web.id',
      db4: 'https://ims.oxycom.web.id',
      db5: 'https://ims.oxycom.web.id',
    }),
    fetch: fetchImpl || (async () => ({ ok: true, status: 200, json: async () => ({ success: true, data: {} }) })),
    Math,
    Date,
    Number,
    String,
    Array,
    Object,
    Boolean,
    RegExp,
    JSON,
    Error,
    Set,
    Map,
    Promise,
    encodeURIComponent,
    decodeURIComponent,
  };
  sandbox.globalThis = sandbox;
  sandbox.window.window = sandbox.window;
  vm.createContext(sandbox);
  vm.runInContext(dbJs, sandbox);
  return { sandbox, storageMap };
}

test('isPresignedMediaUrlExpired mendeteksi URL kedaluwarsa/mendekati kedaluwarsa dan mempertahankan data:image serta URL segar', () => {
  const { sandbox } = loadDbJsSandbox();
  const nowSec = Math.floor(Date.now() / 1000);

  const expiredUrl = `/api/media/object?key=inbound%2Fgate_photo%2FINB-1%2FfotoMasuk.jpg&op=get&expires=${nowSec - 60}&sig=abc`;
  const nearExpiryUrl = `/api/media/object?key=inbound%2Fgate_photo%2FINB-1%2FfotoMasuk.jpg&op=get&expires=${nowSec + 120}&sig=abc`;
  const freshUrl = `/api/media/object?key=inbound%2Fgate_photo%2FINB-1%2FfotoMasuk.jpg&op=get&expires=${nowSec + 3600}&sig=abc`;
  const dataUrl = 'data:image/jpeg;base64,/9j/4AAQ';

  assert.equal(sandbox.isPresignedMediaUrlExpired(expiredUrl), true);
  assert.equal(sandbox.isPresignedMediaUrlExpired(nearExpiryUrl), true);
  assert.equal(sandbox.isPresignedMediaUrlExpired(freshUrl), false);
  assert.equal(sandbox.isPresignedMediaUrlExpired(dataUrl), false);

  assert.equal(sandbox.isFreshPhotoMediaValue(expiredUrl), false);
  assert.equal(sandbox.isFreshPhotoMediaValue(nearExpiryUrl), false);
  assert.equal(sandbox.isFreshPhotoMediaValue(freshUrl), true);
  assert.equal(sandbox.isFreshPhotoMediaValue(dataUrl), true);
});

test('stripEphemeralPresignedPhotoUrlsForStorage menghapus presigned URL namun mempertahankan flag hasFoto* dan data:image lokal', () => {
  const { sandbox } = loadDbJsSandbox();
  const nowSec = Math.floor(Date.now() / 1000);
  const input = {
    id: 'INB-100',
    fotoMasuk: `/api/media/object?key=a.jpg&op=get&expires=${nowSec + 3600}&sig=1`,
    fotoKeluar: `https://ims.oxycom.web.id/api/media/object?key=b.jpg&op=get&expires=${nowSec + 3600}&sig=2`,
    fotoStartUnloading: '/api/media/object?key=c.jpg&op=get&expires=100&sig=3',
    fotoFinishUnloading: '',
    fotoBarangUnloading: '/api/media/object?key=d.jpg&op=get&expires=100&sig=4',
    fotoDokumenUnloading: 'data:image/jpeg;base64,LOCALDATA',
  };

  const stripped = sandbox.stripEphemeralPresignedPhotoUrlsForStorage(input);
  assert.equal(stripped.fotoMasuk, '');
  assert.equal(stripped.fotoKeluar, '');
  assert.equal(stripped.fotoStartUnloading, '');
  assert.equal(stripped.fotoBarangUnloading, '');
  assert.equal(stripped.fotoDokumenUnloading, 'data:image/jpeg;base64,LOCALDATA');
  assert.equal(stripped.hasFotoMasuk, true);
  assert.equal(stripped.hasFotoKeluar, true);
  assert.equal(stripped.hasFotoStart, true);
  assert.equal(stripped.hasFotoBarang, true);
  // Objek asli di memori tidak ikut terhapus
  assert.ok(input.fotoMasuk.startsWith('/api/media/object'));
});

test('ensureRecordPhotosLoaded mengambil ulang presigned URL kedaluwarsa tanpa menghapus URL segar di memori, dan recoverBrokenPhotoImg memulihkan img onerror 1x', async () => {
  const nowSec = Math.floor(Date.now() / 1000);
  const oldGateUrl = `/api/media/object?key=gate.jpg&op=get&expires=${nowSec - 120}&sig=old`;
  const oldUnlUrl = `/api/media/object?key=unl.jpg&op=get&expires=${nowSec - 120}&sig=old`;
  const freshGateUrl = `/api/media/object?key=gate.jpg&op=get&expires=${nowSec + 3600}&sig=fresh1`;
  const freshUnlUrl = `/api/media/object?key=unl.jpg&op=get&expires=${nowSec + 3600}&sig=fresh1`;
  const forcedGateUrl = `/api/media/object?key=gate.jpg&op=get&expires=${nowSec + 7200}&sig=fresh2`;

  const record = {
    id: 'INB-EXPIRED-1',
    waktuMasuk: '2026-12-09 18:15:38',
    waktuStartUnloading: '2026-12-09 21:07:57',
    hasFotoMasuk: true,
    hasFotoStart: true,
    fotoMasuk: oldGateUrl,
    fotoStartUnloading: oldUnlUrl,
    fotoDokumenUnloading: 'data:image/jpeg;base64,KEPT',
  };

  let fetchStage = 1;
  const calledUrls = [];
  const { sandbox, storageMap } = loadDbJsSandbox({
    records: [record],
    fetchImpl: async (url) => {
      calledUrls.push(url);
      if (url.includes('/api/photos/gate/')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true, data: { fotoMasuk: fetchStage === 1 ? freshGateUrl : forcedGateUrl } }),
        };
      }
      if (url.includes('/api/photos/unloading/')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true, data: { fotoStartUnloading: freshUnlUrl } }),
        };
      }
      return { ok: true, status: 200, json: async () => ({ success: true, data: {} }) };
    },
  });

  // 1. ensureRecordPhotosLoaded harus refetch URL yang kedaluwarsa & menjaga URL segar tetap ada di record memori
  await sandbox.ensureRecordPhotosLoaded('INB-EXPIRED-1', { gate: true, unloading: true });
  assert.ok(calledUrls.some((u) => u.includes('/api/photos/gate/INB-EXPIRED-1?mode=url')));
  assert.ok(calledUrls.some((u) => u.includes('/api/photos/unloading/INB-EXPIRED-1?mode=url')));
  assert.equal(record.fotoMasuk, freshGateUrl);
  assert.equal(record.fotoStartUnloading, freshUnlUrl);

  // Penyimpanan lokal tetap bersih dari presigned URL sementara, namun data:image lokal aman
  const persisted = JSON.parse(storageMap.get('oxy_fallback_queues') || '[]');
  assert.equal(persisted.length, 1);
  assert.equal(persisted[0].fotoMasuk, '');
  assert.equal(persisted[0].hasFotoMasuk, true);
  assert.equal(persisted[0].fotoDokumenUnloading, 'data:image/jpeg;base64,KEPT');

  // 2. recoverBrokenPhotoImg memaksa refresh sekali saat img gagal dimuat, dan tidak mengulang jika sudah pernah dicoba
  fetchStage = 2;
  const imgMock = {
    src: freshGateUrl,
    dataset: {},
    getAttribute(attr) {
      return attr === 'src' ? this.src : '';
    },
  };
  const recovered = await sandbox.recoverBrokenPhotoImg(imgMock, 'INB-EXPIRED-1', 'fotoMasuk', 'gate');
  assert.equal(recovered, true);
  assert.equal(imgMock.src, forcedGateUrl);
  assert.equal(imgMock.dataset.photoRetried, '1');

  const countBeforeSecondCall = calledUrls.length;
  const recoveredAgain = await sandbox.recoverBrokenPhotoImg(imgMock, 'INB-EXPIRED-1', 'fotoMasuk', 'gate');
  assert.equal(recoveredAgain, false);
  assert.equal(calledUrls.length, countBeforeSecondCall);
});

test('monitor.js, ops.js, dan export.js terhubung dengan pemulihan otomatis foto presigned', () => {
  const monitorJs = fs.readFileSync(path.join(ROOT_DIR, 'public', 'monitor.js'), 'utf8');
  const opsJs = fs.readFileSync(path.join(ROOT_DIR, 'public', 'ops.js'), 'utf8');
  const exportJs = fs.readFileSync(path.join(ROOT_DIR, 'public', 'export.js'), 'utf8');

  assert.ok(monitorJs.includes('isFreshPhotoMediaValue'));
  assert.ok(monitorJs.includes('recoverBrokenPhotoImg'));
  assert.ok(opsJs.includes('recoverBrokenPhotoImg'));
  assert.ok(exportJs.includes('res.status === 403'));
  assert.ok(exportJs.includes('forceRefresh: true'));
});
