import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import http from 'node:http';
import express from 'express';
import {
  acceptsGzipEncoding,
  clearAllCache,
  getCacheStats,
  invalidateCache,
  sendCachedJson,
} from '../server/utils/readCache.js';
import { compressionMiddleware } from '../server/middleware/compressionMiddleware.js';

async function withServer(app, fn) {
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

function rawHttpGet(url, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        resolve({
          status: res.statusCode,
          headers: res.headers,
          body: Buffer.concat(chunks),
        });
      });
    });
    req.on('error', reject);
  });
}

test('acceptsGzipEncoding mendeteksi dukungan gzip secara akurat', () => {
  assert.equal(acceptsGzipEncoding({ headers: { 'accept-encoding': 'gzip, deflate, br' } }), true);
  assert.equal(acceptsGzipEncoding({ headers: { 'accept-encoding': 'gzip;q=0, deflate' } }), false);
  assert.equal(acceptsGzipEncoding({ headers: {} }), false);
});

test('readCache menggabungkan request dingin bersamaan (single-flight), gzip, ETag 304, dan invalidasi prefix', async () => {
  clearAllCache();
  let computeCount = 0;

  const app = express();
  app.get('/items', async (req, res) => {
    await sendCachedJson(req, res, {
      key: 'sku:all',
      ttlMs: 10000,
      compute: async () => {
        computeCount += 1;
        await new Promise((r) => setTimeout(r, 20));
        return {
          success: true,
          count: 40,
          data: Array.from({ length: 40 }, (_, i) => ({
            sku: `SKU-${i}`,
            nama: `Produk Uji Performa Gudang Oxygen ${i}`,
          })),
        };
      },
    });
  });

  app.get('/other', async (req, res) => {
    await sendCachedJson(req, res, {
      key: 'gate:all',
      ttlMs: 10000,
      compute: async () => ({ success: true, data: [{ id: 'G-1' }] }),
    });
  });

  await withServer(app, async (baseUrl) => {
    // 20 request dingin paralel harus memicu compute() tepat 1 kali
    const burst = await Promise.all(
      Array.from({ length: 20 }, () =>
        rawHttpGet(`${baseUrl}/items`, { 'Accept-Encoding': 'gzip' })
      )
    );
    assert.equal(computeCount, 1);
    for (const r of burst) {
      assert.equal(r.status, 200);
      assert.equal(r.headers['content-encoding'], 'gzip');
      const parsed = JSON.parse(zlib.gunzipSync(r.body).toString('utf8'));
      assert.equal(parsed.count, 40);
    }

    const etag = burst[0].headers.etag;
    assert.ok(etag && etag.startsWith('W/"'));

    // If-None-Match mengembalikan 304 Not Modified tanpa body
    const notModified = await rawHttpGet(`${baseUrl}/items`, {
      'Accept-Encoding': 'gzip',
      'If-None-Match': etag,
    });
    assert.equal(notModified.status, 304);
    assert.equal(notModified.body.length, 0);

    // Hit /other agar ada 2 key
    await rawHttpGet(`${baseUrl}/other`, { 'Accept-Encoding': 'gzip' });
    assert.equal(getCacheStats().entries, 2);

    // Invalidate hanya prefix 'sku:' -> 'gate:all' tetap ada
    invalidateCache('sku:');
    assert.equal(getCacheStats().entries, 1);

    const afterInvalidate = await rawHttpGet(`${baseUrl}/items`, { 'Accept-Encoding': 'identity' });
    assert.equal(computeCount, 2);
    assert.equal(afterInvalidate.headers['content-encoding'], undefined);
    assert.equal(JSON.parse(afterInvalidate.body.toString('utf8')).count, 40);
  });

  clearAllCache();
});

test('sendCachedJson bekerja dengan captureRes milik compatAdapter', async () => {
  clearAllCache();
  let captured = null;
  const fakeReq = { headers: { 'accept-encoding': 'gzip' } };
  const captureRes = {
    json(body) {
      captured = body;
      return this;
    },
  };
  await sendCachedJson(fakeReq, captureRes, {
    key: 'compat:test',
    ttlMs: 5000,
    compute: async () => ({ success: true, data: [1, 2, 3] }),
  });
  assert.deepEqual(captured, { success: true, data: [1, 2, 3] });
  clearAllCache();
});

test('compressionMiddleware mengompres JSON >= 1KB dan melewati SSE serta payload kecil', async () => {
  const app = express();
  app.use(compressionMiddleware);

  app.get('/large', (req, res) => {
    res.json({ ok: true, items: Array.from({ length: 80 }, (_, i) => `item-ke-${i}`) });
  });
  app.get('/small', (req, res) => {
    res.json({ ok: true });
  });
  app.get('/stream', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.flushHeaders?.();
    res.end('data: ping\n\n');
  });
  app.get('/binary', (req, res) => {
    res.setHeader('Content-Type', 'application/pdf');
    res.end(Buffer.alloc(2048, 0x25));
  });

  await withServer(app, async (baseUrl) => {
    const largeRes = await rawHttpGet(`${baseUrl}/large`, { 'Accept-Encoding': 'gzip' });
    assert.equal(largeRes.status, 200);
    assert.equal(largeRes.headers['content-encoding'], 'gzip');
    const decoded = JSON.parse(zlib.gunzipSync(largeRes.body).toString('utf8'));
    assert.equal(decoded.items.length, 80);

    const smallRes = await rawHttpGet(`${baseUrl}/small`, { 'Accept-Encoding': 'gzip' });
    assert.equal(smallRes.status, 200);
    assert.equal(smallRes.headers['content-encoding'], undefined);
    assert.deepEqual(JSON.parse(smallRes.body.toString('utf8')), { ok: true });

    const sseRes = await rawHttpGet(`${baseUrl}/stream`, { 'Accept-Encoding': 'gzip' });
    assert.equal(sseRes.status, 200);
    assert.equal(sseRes.headers['content-encoding'], undefined);
    assert.equal(sseRes.body.toString('utf8'), 'data: ping\n\n');

    const pdfRes = await rawHttpGet(`${baseUrl}/binary`, { 'Accept-Encoding': 'gzip' });
    assert.equal(pdfRes.status, 200);
    assert.equal(pdfRes.headers['content-encoding'], undefined);
    assert.equal(pdfRes.body.length, 2048);
  });
});
