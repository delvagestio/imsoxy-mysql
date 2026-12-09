import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { fileURLToPath } from 'node:url';
import pool from '../server/config/database.js';
import sseHub from '../server/sse/sseHub.js';
import apiRoutes from '../server/routes/api.js';
import {
  serializeBaFotoBarang,
  parseBaFotoBarang
} from '../server/controllers/baController.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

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

test('serializeBaFotoBarang menormalkan array kosong, 1 foto, dan multi-foto ke JSON string atau null', () => {
  assert.equal(serializeBaFotoBarang([]), null);

  const single = serializeBaFotoBarang(['data:image/jpeg;base64,AAA']);
  assert.equal(typeof single, 'string');
  assert.equal(single, '["data:image/jpeg;base64,AAA"]');

  const multi = serializeBaFotoBarang([
    'data:image/jpeg;base64,A',
    'data:image/jpeg;base64,B'
  ]);
  assert.equal(typeof multi, 'string');
  assert.equal(Array.isArray(multi), false);
  assert.deepEqual(JSON.parse(multi), [
    'data:image/jpeg;base64,A',
    'data:image/jpeg;base64,B'
  ]);
});

test('parseBaFotoBarang menangani null, string kosong, raw single data URL, dan JSON array', () => {
  assert.deepEqual(parseBaFotoBarang(null), []);
  assert.deepEqual(parseBaFotoBarang(''), []);
  assert.deepEqual(parseBaFotoBarang('data:image/jpeg;base64,SINGLE'), [
    'data:image/jpeg;base64,SINGLE'
  ]);
  assert.deepEqual(parseBaFotoBarang('["data:image/jpeg;base64,ARR1"]'), [
    'data:image/jpeg;base64,ARR1'
  ]);
});

test('baController.js memetakan arm.gateInId || arm.id || null untuk ba_document_armada', () => {
  const baCtrlSrc = fs.readFileSync(
    path.join(rootDir, 'server', 'controllers', 'baController.js'),
    'utf8'
  );
  assert.match(
    baCtrlSrc,
    /toSqlStr\(\s*arm\.gateInId\s*\|\|\s*arm\.id\s*\)/,
    'saveBa wajib memetakan arm.gateInId || arm.id (fallback null melalui toSqlStr)'
  );
  assert.match(
    baCtrlSrc,
    /function\s+toSqlStr\s*\(\s*val\s*,\s*fallback\s*=\s*null\s*\)/,
    'toSqlStr harus memiliki fallback default null'
  );
  assert.match(
    baCtrlSrc,
    /gateInId:\s*a\.inbound_id/,
    'formatBaArmada wajib mengembalikan gateInId: a.inbound_id'
  );
});

test('POST /api/sync/firebase-to-mysql mengembalikan HTTP 410 Gone', async () => {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.authUser = { username: 'verifier', role: 'Superuser' };
    next();
  });
  app.use('/api', apiRoutes);

  await withTestApp(app, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/api/sync/firebase-to-mysql`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}'
    });
    assert.equal(res.status, 410);
    const body = await res.json();
    assert.equal(body.success, false);
    assert.match(body.message, /MySQL/i);
  });
});

test('public/db.js BA save/load/delete memakai /api/ba-documents dan bebas pesan DB6 menolak penyimpanan BA', () => {
  const dbJs = fs.readFileSync(path.join(rootDir, 'public', 'db.js'), 'utf8');

  assert.equal(
    dbJs.includes('DB6 menolak penyimpanan BA.'),
    false,
    'public/db.js tidak boleh mengandung pesan error lama DB6 menolak penyimpanan BA.'
  );

  const loadMatch = dbJs.match(/async function loadBaInboundFromDB6[\s\S]*?\n\}/);
  assert.ok(loadMatch, 'loadBaInboundFromDB6 harus ditemukan di public/db.js');
  assert.ok(
    loadMatch[0].includes("fetchNoCache('/api/ba-documents')"),
    'loadBaInboundFromDB6 wajib membaca dari /api/ba-documents'
  );

  const saveMatch = dbJs.match(/async function saveBaInboundRecordToDB6[\s\S]*?\n\}/);
  assert.ok(saveMatch, 'saveBaInboundRecordToDB6 harus ditemukan di public/db.js');
  assert.ok(
    saveMatch[0].includes("fetchNoCache('/api/ba-documents'"),
    'saveBaInboundRecordToDB6 wajib menyimpan ke /api/ba-documents'
  );

  const delMatch = dbJs.match(/async function deleteBaInboundRecordFromDB6[\s\S]*?\n\}/);
  assert.ok(delMatch, 'deleteBaInboundRecordFromDB6 harus ditemukan di public/db.js');
  assert.ok(
    delMatch[0].includes('fetchNoCache(`/api/ba-documents/${encodeURIComponent(baId)}`'),
    'deleteBaInboundRecordFromDB6 wajib menghapus melalui /api/ba-documents/:id'
  );
});

test('public/core.js window.alert mengklasifikasikan kata error sebagai isSuccess = false', () => {
  const coreJs = fs.readFileSync(path.join(rootDir, 'public', 'core.js'), 'utf8');
  const renderedToasts = [];
  const elements = new Map();

  const makeEl = (tag) => ({
    tagName: String(tag || 'div').toUpperCase(),
    id: '',
    className: '',
    innerHTML: '',
    style: {},
    parentNode: null,
    children: [],
    classList: {
      add: () => {},
      remove: () => {},
      contains: () => false,
      toggle: () => {}
    },
    appendChild(child) {
      child.parentNode = this;
      this.children.push(child);
      if (this.id === 'oxyCustomToastContainer') {
        renderedToasts.push({
          className: child.className,
          innerHTML: child.innerHTML,
          isSuccess: child.className.includes('bg-emerald-950') && !child.className.includes('bg-rose-950')
        });
      }
      return child;
    },
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener: () => {},
    remove() {}
  });

  const toastContainer = makeEl('div');
  toastContainer.id = 'oxyCustomToastContainer';
  elements.set('oxyCustomToastContainer', toastContainer);

  const documentMock = {
    hidden: false,
    body: makeEl('body'),
    documentElement: { style: { setProperty: () => {} }, setAttribute: () => {}, removeAttribute: () => {} },
    getElementById: (id) => elements.get(id) || null,
    createElement: (tag) => makeEl(tag),
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener: () => {},
    removeEventListener: () => {}
  };

  const sandbox = {
    console: { log: () => {}, warn: () => {}, error: () => {}, info: () => {} },
    window: {},
    document: documentMock,
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    addEventListener: () => {},
    removeEventListener: () => {},
    setTimeout: () => 0,
    clearTimeout: () => {},
    Math, Date, Number, String, Array, Object, Boolean, RegExp, JSON, Error,
    encodeURIComponent, decodeURIComponent
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  vm.createContext(sandbox);
  vm.runInContext(coreJs, sandbox);

  const errorWords = ['menolak', 'ditolak', 'gagal', 'galat', 'error'];
  for (const word of errorWords) {
    renderedToasts.length = 0;
    sandbox.window.alert(`Operasi ${word} saat memproses BA`);
    assert.equal(renderedToasts.length, 1, `alert('${word}') harus merender 1 toast`);
    assert.equal(
      renderedToasts[0].isSuccess,
      false,
      `Kata kunci '${word}' wajib diklasifikasikan sebagai error (isSuccess = false)`
    );
  }

  renderedToasts.length = 0;
  sandbox.window.alert('Dokumen BA berhasil disimpan');
  assert.equal(renderedToasts.length, 1);
  assert.equal(renderedToasts[0].isSuccess, true);
});

test('Zero kemunculan literal firebasedatabase.app di public/*.js dan index.html', () => {
  const publicDir = path.join(rootDir, 'public');
  const publicJsFiles = fs
    .readdirSync(publicDir)
    .filter((name) => name.endsWith('.js'))
    .map((name) => path.join(publicDir, name));

  const targets = [...publicJsFiles, path.join(rootDir, 'index.html')];
  for (const filePath of targets) {
    const content = fs.readFileSync(filePath, 'utf8');
    assert.equal(
      content.toLowerCase().includes('firebasedatabase.app'),
      false,
      `${path.relative(rootDir, filePath)} tidak boleh mengandung firebasedatabase.app`
    );
  }
});
