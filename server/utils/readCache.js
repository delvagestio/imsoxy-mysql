import crypto from 'node:crypto';
import zlib from 'node:zlib';

const MAX_CACHE_ENTRIES = 200;
const GZIP_THRESHOLD_BYTES = 1024;

const cacheStore = new Map();
const inFlight = new Map();
let cacheVersion = 0;

export function acceptsGzipEncoding(req) {
  const header = req?.headers?.['accept-encoding'];
  if (!header) return false;
  const value = Array.isArray(header) ? header.join(',') : String(header);
  return /\bgzip\b(?![^,;]*;\s*q=0(?:\.0+)?(?:\s|,|;|$))/i.test(value);
}

export function invalidateCache(...prefixes) {
  cacheVersion += 1;
  if (!prefixes || prefixes.length === 0) {
    cacheStore.clear();
    return;
  }
  for (const key of cacheStore.keys()) {
    if (prefixes.some((prefix) => key.startsWith(prefix))) {
      cacheStore.delete(key);
    }
  }
}

export function clearAllCache() {
  cacheVersion += 1;
  cacheStore.clear();
}

export function getCacheStats() {
  return {
    entries: cacheStore.size,
    inFlight: inFlight.size,
    version: cacheVersion,
  };
}

async function getOrComputeCacheEntry({ key, ttlMs, compute }) {
  const now = Date.now();
  const existing = cacheStore.get(key);
  if (existing && existing.expiresAt > now) {
    return existing;
  }
  if (existing) {
    cacheStore.delete(key);
  }

  if (inFlight.has(key)) {
    return inFlight.get(key);
  }

  const startVersion = cacheVersion;
  const computePromise = (async () => {
    const payload = await compute();
    const jsonBuffer = Buffer.from(JSON.stringify(payload), 'utf8');
    const gzipBuffer =
      jsonBuffer.length >= GZIP_THRESHOLD_BYTES
        ? zlib.gzipSync(jsonBuffer, { level: 6 })
        : null;
    const digest = crypto.createHash('sha1').update(jsonBuffer).digest('base64url').slice(0, 16);
    const entry = {
      data: payload,
      jsonBuffer,
      gzipBuffer,
      etag: `W/"${jsonBuffer.length}-${digest}"`,
      expiresAt: Date.now() + Math.max(500, Number(ttlMs) || 5000),
    };

    if (startVersion === cacheVersion) {
      if (cacheStore.size >= MAX_CACHE_ENTRIES && !cacheStore.has(key)) {
        const oldestKey = cacheStore.keys().next().value;
        if (oldestKey !== undefined) {
          cacheStore.delete(oldestKey);
        }
      }
      cacheStore.set(key, entry);
    }

    return entry;
  })().finally(() => {
    inFlight.delete(key);
  });

  inFlight.set(key, computePromise);
  return computePromise;
}

export async function sendCachedJson(req, res, { key, ttlMs, compute }) {
  const entry = await getOrComputeCacheEntry({ key, ttlMs, compute });

  if (typeof res?.setHeader !== 'function' || typeof res?.end !== 'function') {
    return res.json(entry.data);
  }

  res.setHeader('ETag', entry.etag);
  res.setHeader('Vary', 'Accept-Encoding');

  const clientEtag = req?.headers?.['if-none-match'];
  if (clientEtag && clientEtag === entry.etag) {
    res.status(304);
    return res.end();
  }

  if (entry.gzipBuffer && acceptsGzipEncoding(req)) {
    res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Length', entry.gzipBuffer.length);
    return res.end(entry.gzipBuffer);
  }

  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Length', entry.jsonBuffer.length);
  return res.end(entry.jsonBuffer);
}

export default sendCachedJson;
