import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

import pool from '../server/config/database.js';
import sseHub from '../server/sse/sseHub.js';
import {
  buildMasterSkuDuplicateKey,
  generateDeterministicSkuId,
  partitionMasterSkuBatch,
} from '../server/services/masterSkuService.js';
import { createSkuController } from '../server/controllers/skuController.js';
import { resolveRequiredPermissions } from '../server/middleware/rbacMiddleware.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

after(async () => {
  sseHub.close();
  await pool.end().catch(() => {});
});

function makeMockRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
}

test('buildMasterSkuDuplicateKey menormalkan spasi, kapitalisasi, deskripsi kosong, dan varian kosong secara konsisten', () => {
  const k1 = buildMasterSkuDuplicateKey({
    kodeSku: ' sku-001 ',
    skuDeskripsi: '  Sabun Wajah  ',
    skuVarian: '',
  });
  const k2 = buildMasterSkuDuplicateKey({
    kode_sku: 'SKU-001',
    sku_deskripsi: 'SABUN WAJAH',
    sku_varian: null,
  });
  const k3 = buildMasterSkuDuplicateKey({
    kodeSku: 'SKU-001',
    skuDeskripsi: 'SABUN WAJAH',
    skuVarian: '100ml',
  });
  const kBlankA = buildMasterSkuDuplicateKey({ kodeSku: 'SKU-002', skuDeskripsi: '', skuVarian: '' });
  const kBlankB = buildMasterSkuDuplicateKey({ kodeSku: 'SKU-002', skuDeskripsi: '-', skuVarian: '' });
  assert.equal(k1, k2);
  assert.notEqual(k1, k3);
  assert.equal(kBlankA, kBlankB);
});

test('partitionMasterSkuBatch hanya memfilter duplikat 3-kolom dan meloloskan seluruh item valid non-duplikat', () => {
  const existingRows = [
    {
      id: 'SKU-100',
      kode_sku: 'SKU-100',
      sku_deskripsi: 'Moisturizer Cica',
      sku_varian: '100ml',
    },
  ];

  const uploadRows = [
    // Duplikat DB (case-insensitive + spasi)
    { 'Kode SKU': ' sku-100 ', 'SKU Deksripsi': 'moisturizer cica', 'SKU Varian': '100ML' },
    // Kode SKU sama, deskripsi berbeda -> BUKAN duplikat
    { 'Kode SKU': 'SKU-100', 'SKU Deksripsi': 'Moisturizer Cica Gel', 'SKU Varian': '100ml' },
    // Kode SKU sama, deskripsi sama, varian berbeda -> BUKAN duplikat
    { 'Kode SKU': 'SKU-100', 'SKU Deksripsi': 'Moisturizer Cica', 'SKU Varian': '50ml' },
    // Item baru murni pertama
    { 'Kode SKU': 'SKU-200', 'SKU Deksripsi': 'Sunscreen SPF 50', 'SKU Varian': '30gr' },
    // Duplikat internal terhadap baris sebelumnya
    { 'Kode SKU': 'SKU-200', 'SKU Deksripsi': 'SUNSCREEN SPF 50', 'SKU Varian': '30GR' },
    // Baris kosong (invalid)
    { 'Kode SKU': '', 'SKU Deksripsi': 'Tanpa Kode', 'SKU Varian': '' },
  ];

  const { toInsert, duplicateItems, invalidItems } = partitionMasterSkuBatch(uploadRows, existingRows, 1700000000000);

  assert.equal(toInsert.length, 3);
  assert.equal(duplicateItems.length, 2);
  assert.equal(invalidItems.length, 1);

  assert.equal(duplicateItems[0].reason, 'Sudah terdaftar di database');
  assert.equal(duplicateItems[1].reason, 'Duplikat di dalam file upload');

  const assignedIds = new Set(toInsert.map((x) => x.id));
  assert.equal(assignedIds.size, 3);
  assert.equal(assignedIds.has('SKU-100'), false);
  for (const item of toInsert) {
    assert.ok(item.id.length > 0 && item.id.length <= 100);
  }
});

test('generateDeterministicSkuId mempertahankan baseCode saat belum dipakai dan menghasilkan hash unik saat bentrok', () => {
  const used = new Set(['ABC-1']);
  const firstId = generateDeterministicSkuId({ kodeSku: 'ABC-2', skuDeskripsi: 'Item A', skuVarian: 'V1' }, used);
  assert.equal(firstId, 'ABC-2');

  const secondId = generateDeterministicSkuId({ kodeSku: 'ABC-1', skuDeskripsi: 'Item B', skuVarian: 'V2' }, used);
  assert.ok(secondId.startsWith('ABC-1__'));
  assert.ok(secondId.length <= 100);
  assert.notEqual(secondId, 'ABC-1');
});

test('createSkuController saveSku dan updateSku menerapkan filter duplikat 3-kolom dan broadcast SSE', async () => {
  const dbRows = [
    {
      id: '899001',
      kode_sku: '899001',
      sku_deskripsi: 'Serum Niacinamide',
      sku_varian: '20ml',
      status: 'Active',
    },
  ];
  const broadcasts = [];
  const invalidated = [];

  const ctrl = createSkuController({
    query: async (sql, params) => {
      if (sql.includes('AND id <> ?')) {
        return dbRows.filter((r) => r.kode_sku === params[0] && r.id !== params[1]);
      }
      if (sql.includes('WHERE id = ? LIMIT 1')) {
        return dbRows.filter((r) => r.id === params[0]).slice(0, 1);
      }
      if (sql.includes('WHERE kode_sku = ?')) {
        return dbRows.filter((r) => r.kode_sku === params[0] || (params[1] && r.id === params[1]));
      }
      return [];
    },
    execute: async (sql, params) => {
      if (sql.startsWith('INSERT INTO master_sku')) {
        dbRows.push({
          id: params[0],
          kode_sku: params[1],
          sku_deskripsi: params[2],
          sku_varian: params[3],
          status: params[4],
        });
      } else if (sql.startsWith('UPDATE master_sku')) {
        const idx = dbRows.findIndex((r) => r.id === params[14]);
        if (idx >= 0) {
          dbRows[idx] = {
            ...dbRows[idx],
            kode_sku: params[0],
            sku_deskripsi: params[1],
            sku_varian: params[2],
            status: params[3],
          };
        }
      }
      return { affectedRows: 1 };
    },
    broadcast: async (patch) => {
      broadcasts.push(patch);
    },
    invalidate: (prefix) => {
      invalidated.push(prefix);
    },
  });

  // 1. Duplikat 3-kolom ditolak dengan 409 tanpa menimpa data lama
  const dupRes = makeMockRes();
  await ctrl.saveSku(
    {
      authUser: { username: 'tester' },
      body: { kodeSku: '899001', skuDeskripsi: 'Serum Niacinamide', skuVarian: '20ml', mode: 'create' },
    },
    dupRes
  );
  assert.equal(dupRes.statusCode, 409);
  assert.equal(dupRes.body.duplicate, true);
  assert.equal(dbRows.length, 1);

  // 2. Kode SKU sama tapi Varian berbeda -> masuk sebagai baris baru
  const newVarRes = makeMockRes();
  await ctrl.saveSku(
    {
      authUser: { username: 'tester' },
      body: { kodeSku: '899001', skuDeskripsi: 'Serum Niacinamide', skuVarian: '50ml', mode: 'create' },
    },
    newVarRes
  );
  assert.equal(newVarRes.statusCode, 200);
  assert.equal(newVarRes.body.success, true);
  assert.equal(dbRows.length, 2);
  assert.equal(invalidated.includes('sku:'), true);
  assert.equal(broadcasts.some((b) => b.lastAction === 'CREATE_SKU' && b.masterSkuUpdatedAt > 0), true);

  // 3. Edit baris kedua sehingga bentrok 3-kolom dengan baris pertama -> ditolak 409
  const conflictEditRes = makeMockRes();
  await ctrl.updateSku(
    {
      authUser: { username: 'tester' },
      params: { id: newVarRes.body.id },
      body: { kodeSku: '899001', skuDeskripsi: 'Serum Niacinamide', skuVarian: '20ml' },
    },
    conflictEditRes
  );
  assert.equal(conflictEditRes.statusCode, 409);
  assert.equal(conflictEditRes.body.duplicate, true);

  // 4. Edit baris kedua dengan nilai valid -> berhasil update
  const okEditRes = makeMockRes();
  await ctrl.updateSku(
    {
      authUser: { username: 'tester' },
      params: { id: newVarRes.body.id },
      body: { kodeSku: '899001', skuDeskripsi: 'Serum Niacinamide', skuVarian: '50ml Refill' },
    },
    okEditRes
  );
  assert.equal(okEditRes.statusCode, 200);
  assert.equal(okEditRes.body.data.skuVarian, '50ml Refill');
  assert.equal(broadcasts.some((b) => b.lastAction === 'UPDATE_SKU'), true);
});

test('createSkuController deleteSku hanya menghapus baris target dan upsertCompatSku mendukung update eksisting', async () => {
  const dbRows = [
    { id: '899002', kode_sku: '899002', sku_deskripsi: 'Toner', sku_varian: '100ml', status: 'Active' },
    { id: '899002__abcd1234', kode_sku: '899002', sku_deskripsi: 'Toner', sku_varian: '200ml', status: 'Active' },
  ];

  const ctrl = createSkuController({
    query: async (sql, params) => {
      if (sql.includes('SELECT id FROM master_sku WHERE id = ? LIMIT 1') || sql.includes('WHERE id = ? LIMIT 1')) {
        return dbRows.filter((r) => r.id === params[0]).slice(0, 1);
      }
      if (sql.includes('AND id <> ?')) {
        return dbRows.filter((r) => r.kode_sku === params[0] && r.id !== params[1]);
      }
      if (sql.includes('WHERE kode_sku = ?')) {
        return dbRows.filter((r) => r.kode_sku === params[0]);
      }
      return [];
    },
    execute: async (sql, params) => {
      if (sql.startsWith('DELETE FROM master_sku WHERE id = ?')) {
        const before = dbRows.length;
        const remaining = dbRows.filter((r) => r.id !== params[0]);
        dbRows.splice(0, dbRows.length, ...remaining);
        return { affectedRows: before - dbRows.length };
      }
      if (sql.startsWith('UPDATE master_sku')) {
        const idx = dbRows.findIndex((r) => r.id === params[14]);
        if (idx >= 0) {
          dbRows[idx] = { ...dbRows[idx], sku_varian: params[2] };
        }
        return { affectedRows: 1 };
      }
      return { affectedRows: 1 };
    },
    broadcast: async () => {},
    invalidate: () => {},
  });

  // upsertCompatSku pada id eksisting harus memperbarui, bukan 409
  const compatRes = makeMockRes();
  await ctrl.upsertCompatSku(
    {
      authUser: { username: 'tester' },
      params: { id: '899002__abcd1234' },
      body: { id: '899002__abcd1234', kodeSku: '899002', skuDeskripsi: 'Toner', skuVarian: '250ml' },
    },
    compatRes
  );
  assert.equal(compatRes.statusCode, 200);
  assert.equal(dbRows[1].sku_varian, '250ml');

  // deleteSku pada baris pertama (id = '899002') TIDAK boleh menghapus baris kedua dengan kode_sku sama
  const delRes = makeMockRes();
  await ctrl.deleteSku({ params: { id: '899002' } }, delRes);
  assert.equal(delRes.statusCode, 200);
  assert.equal(dbRows.length, 1);
  assert.equal(dbRows[0].id, '899002__abcd1234');
});

test('createSkuController batchSaveSku menyelamatkan baris valid saat bulk chunk fallback baris-per-baris', async () => {
  const dbRows = [
    { id: 'SKU-EXIST', kode_sku: 'SKU-EXIST', sku_deskripsi: 'Produk Lama', sku_varian: 'Regular' },
  ];
  const broadcasts = [];

  const ctrl = createSkuController({
    query: async (_sql, params) => dbRows.filter((r) => params.includes(r.kode_sku)),
    execute: async (_sql, params) => {
      // Simulasikan bulk insert 2 baris gagal agar fallback per baris terpanggil
      if (params.length > 15) {
        throw new Error('Simulated bulk chunk error');
      }
      if (params[1] === 'SKU-RACE') {
        const dupErr = new Error('Duplicate entry');
        dupErr.code = 'ER_DUP_ENTRY';
        throw dupErr;
      }
      dbRows.push({
        id: params[0],
        kode_sku: params[1],
        sku_deskripsi: params[2],
        sku_varian: params[3],
      });
      return { affectedRows: 1 };
    },
    broadcast: async (patch) => {
      broadcasts.push(patch);
    },
    invalidate: () => {},
  });

  const res = makeMockRes();
  await ctrl.batchSaveSku(
    {
      authUser: { username: 'uploader' },
      body: {
        items: [
          { kodeSku: 'SKU-EXIST', skuDeskripsi: 'Produk Lama', skuVarian: 'Regular' },
          { kodeSku: 'SKU-RACE', skuDeskripsi: 'Produk Race', skuVarian: 'V1' },
          { kodeSku: 'SKU-NEW-1', skuDeskripsi: 'Produk Baru 1', skuVarian: 'V1' },
        ],
      },
    },
    res
  );

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.success, true);
  assert.equal(res.body.summary.insertedCount, 1);
  assert.equal(res.body.summary.duplicateCount, 2);
  assert.equal(dbRows.some((r) => r.kode_sku === 'SKU-NEW-1'), true);
  assert.equal(broadcasts.some((b) => b.lastAction === 'BULK_IMPORT_SKU'), true);
});

test('RBAC middleware melindungi POST, PUT, dan DELETE /master-sku dengan can_manage_master_sku', () => {
  assert.deepEqual(resolveRequiredPermissions('POST', '/master-sku'), ['can_manage_master_sku']);
  assert.deepEqual(resolveRequiredPermissions('PUT', '/master-sku/SKU-1'), ['can_manage_master_sku']);
  assert.deepEqual(resolveRequiredPermissions('DELETE', '/master-sku/SKU-1'), ['can_manage_master_sku']);
});

test('public/db.js fetchNoCache menyertakan credentials dan refresh token otomatis untuk URL same-origin absolut dan relatif', async () => {
  const dbJs = fs.readFileSync(path.join(rootDir, 'public', 'db.js'), 'utf8');
  const fetchCalls = [];
  let skuCallCount = 0;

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
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    AbortController,
    setTimeout,
    clearTimeout,
    safeSetItem: () => {},
    getEl: () => null,
    fetch: async (url, init = {}) => {
      fetchCalls.push({ url, credentials: init.credentials });
      if (url === '/api/auth/refresh') {
        return { ok: true, status: 200, json: async () => ({ success: true }) };
      }
      skuCallCount += 1;
      if (skuCallCount % 2 === 1) {
        return { ok: false, status: 401, json: async () => ({ success: false }) };
      }
      return { ok: true, status: 200, json: async () => ({ success: true, data: [] }) };
    },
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
  };
  sandbox.globalThis = sandbox;
  sandbox.window.window = sandbox.window;

  vm.createContext(sandbox);
  vm.runInContext(dbJs, sandbox);

  // Uji URL same-origin absolut
  const absRes = await sandbox.fetchNoCache('https://ims.oxycom.web.id/api/master-sku', { method: 'POST' });
  assert.equal(absRes.status, 200);
  assert.equal(fetchCalls[0].credentials, 'include');
  assert.equal(fetchCalls[1].url, '/api/auth/refresh');
  assert.equal(fetchCalls[2].url, 'https://ims.oxycom.web.id/api/master-sku');

  // Uji URL relatif
  fetchCalls.length = 0;
  const relRes = await sandbox.fetchNoCache('/api/master-sku', { method: 'POST' });
  assert.equal(relRes.status, 200);
  assert.equal(fetchCalls[0].credentials, 'include');
  assert.equal(fetchCalls[1].url, '/api/auth/refresh');
  assert.equal(fetchCalls[2].url, '/api/master-sku');
});

test('public/master-sku.js pushBulkMasterSkuToDB8, upsertSingleMasterSkuToDB8, dan deleteMasterSkuFromDB8 patuh pada respons server', async () => {
  const masterSkuJs = fs.readFileSync(path.join(rootDir, 'public', 'master-sku.js'), 'utf8');
  const apiRequests = [];
  let mockHandler = async () => ({ ok: true, status: 200, json: async () => ({ success: true }) });

  const sandbox = {
    console: { log: () => {}, warn: () => {}, error: () => {} },
    window: {},
    document: { querySelectorAll: () => [] },
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    masterSkuRecords: [
      { id: 'SKU-OLD', kodeSku: 'SKU-OLD', skuDeskripsi: 'Barang Lama', skuVarian: 'V1', status: 'Active', cbmM3: 0.001 },
    ],
    currentUser: { username: 'admin', fullName: 'Admin Gudang' },
    isMysqlMode: true,
    MASTER_SKU_STORAGE_KEY: 'oxy_local_master_sku_v154',
    localCloudMeta: { masterSkuUpdatedAt: 0 },
    saveLocalCloudMeta: () => {},
    safeSetItem: () => {},
    getEl: () => null,
    getMultiDbUrls: () => ({ db8: '' }),
    cleanFirebaseUrl: (u) => String(u || '').trim(),
    canCurrentUserManageMasterSku: () => true,
    showCustomConfirm: async () => true,
    showCustomToast: () => {},
    alert: () => {},
    fetchNoCache: async (url, init = {}) => {
      apiRequests.push({ url, method: init.method || 'GET', body: init.body ? JSON.parse(init.body) : null });
      return mockHandler(url, init);
    },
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
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  vm.createContext(sandbox);
  vm.runInContext(masterSkuJs, sandbox);

  // 1. pushBulkMasterSkuToDB8 selalu mengirim item ke POST /api/master-sku/batch (tidak kosong seperti delta-diff lama)
  mockHandler = async (_url, init) => {
    const parsed = JSON.parse(init.body);
    assert.equal(parsed.items.length, 2);
    return {
      ok: true,
      status: 200,
      json: async () => ({
        success: true,
        summary: { totalReceived: 2, insertedCount: 1, duplicateCount: 1, invalidCount: 0, failedCount: 0 },
        duplicates: [{ kodeSku: 'SKU-OLD', skuDeskripsi: 'Barang Lama', skuVarian: 'V1' }],
      }),
    };
  };
  const bulkSummary = await sandbox.pushBulkMasterSkuToDB8([
    { kodeSku: 'SKU-OLD', skuDeskripsi: 'Barang Lama', skuVarian: 'V1' },
    { kodeSku: 'SKU-NEW', skuDeskripsi: 'Barang Baru', skuVarian: 'V2' },
  ]);
  assert.equal(bulkSummary.insertedCount, 1);
  assert.equal(bulkSummary.duplicateCount, 1);
  assert.equal(apiRequests[0].url, '/api/master-sku/batch');
  assert.equal(apiRequests[0].method, 'POST');

  // 2. upsertSingleMasterSkuToDB8 tidak mengubah masterSkuRecords saat HTTP 409 atau HTTP 500
  mockHandler = async () => ({
    ok: false,
    status: 409,
    json: async () => ({ success: false, duplicate: true, message: 'Duplikat 3 kolom' }),
  });
  const dupResult = await sandbox.upsertSingleMasterSkuToDB8({
    kodeSku: 'SKU-OLD',
    skuDeskripsi: 'Barang Lama',
    skuVarian: 'V1',
  });
  assert.equal(dupResult.duplicate, true);
  assert.equal(sandbox.masterSkuRecords.length, 1);

  mockHandler = async () => ({
    ok: false,
    status: 500,
    json: async () => ({ success: false, message: 'DB error' }),
  });
  await assert.rejects(
    () => sandbox.upsertSingleMasterSkuToDB8({ kodeSku: 'SKU-ERR', skuDeskripsi: 'Gagal', skuVarian: 'V1' }),
    /DB error/
  );
  assert.equal(sandbox.masterSkuRecords.length, 1);

  // 3. upsertSingleMasterSkuToDB8 menambah ke masterSkuRecords hanya setelah HTTP 200
  mockHandler = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      success: true,
      id: 'SKU-OK',
      data: { id: 'SKU-OK', kodeSku: 'SKU-OK', skuDeskripsi: 'Produk Sukses', skuVarian: 'V1', status: 'Active' },
    }),
  });
  const okResult = await sandbox.upsertSingleMasterSkuToDB8({
    kodeSku: 'SKU-OK',
    skuDeskripsi: 'Produk Sukses',
    skuVarian: 'V1',
  });
  assert.equal(okResult.duplicate, false);
  assert.equal(sandbox.masterSkuRecords.length, 2);

  // 4. deleteMasterSkuFromDB8 tidak menghapus dari masterSkuRecords jika server gagal
  mockHandler = async () => ({
    ok: false,
    status: 500,
    json: async () => ({ success: false, message: 'Gagal hapus' }),
  });
  const deletedFail = await sandbox.deleteMasterSkuFromDB8('SKU-OK', 'Produk Sukses', 'V1', 'SKU-OK');
  assert.equal(deletedFail, false);
  assert.equal(sandbox.masterSkuRecords.length, 2);
});
