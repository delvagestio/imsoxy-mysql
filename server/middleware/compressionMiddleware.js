import zlib from 'node:zlib';
import { acceptsGzipEncoding } from '../utils/readCache.js';

const GZIP_THRESHOLD_BYTES = 1024;
const MAX_BUFFER_BYTES = 8 * 1024 * 1024;

function isCompressibleContentType(contentType) {
  if (!contentType) return false;
  const ct = String(contentType).toLowerCase();
  if (ct.includes('text/event-stream')) return false;
  return (
    ct.startsWith('text/') ||
    ct.includes('application/json') ||
    ct.includes('+json') ||
    ct.includes('application/javascript') ||
    ct.includes('text/javascript') ||
    ct.includes('application/xml') ||
    ct.includes('+xml') ||
    ct.includes('image/svg+xml')
  );
}

function toBuffer(chunk, encoding) {
  if (chunk === undefined || chunk === null) return Buffer.alloc(0);
  if (Buffer.isBuffer(chunk)) return chunk;
  if (chunk instanceof Uint8Array) return Buffer.from(chunk);
  return Buffer.from(String(chunk), typeof encoding === 'string' ? encoding : 'utf8');
}

export function compressionMiddleware(req, res, next) {
  if (
    req.method === 'HEAD' ||
    req.headers?.range ||
    req.path === '/api/meta/stream' ||
    String(req.originalUrl || '').startsWith('/api/meta/stream') ||
    !acceptsGzipEncoding(req)
  ) {
    return next();
  }

  const origWrite = res.write.bind(res);
  const origEnd = res.end.bind(res);
  const origWriteHead = res.writeHead.bind(res);
  const origFlushHeaders = typeof res.flushHeaders === 'function' ? res.flushHeaders.bind(res) : null;

  let passthrough = false;
  let totalBytes = 0;
  const chunks = [];

  const shouldBypass = () => {
    if (res.headersSent) return true;
    if (res.statusCode === 204 || res.statusCode === 304) return true;
    if (res.getHeader('Content-Encoding')) return true;
    const ct = res.getHeader('Content-Type');
    if (ct && !isCompressibleContentType(ct)) return true;
    return false;
  };

  const switchToPassthrough = () => {
    passthrough = true;
    if (chunks.length > 0) {
      for (const buf of chunks) {
        origWrite(buf);
      }
      chunks.length = 0;
      totalBytes = 0;
    }
  };

  if (origFlushHeaders) {
    res.flushHeaders = function wrappedFlushHeaders() {
      switchToPassthrough();
      return origFlushHeaders();
    };
  }

  res.writeHead = function wrappedWriteHead(...args) {
    switchToPassthrough();
    return origWriteHead(...args);
  };

  res.write = function wrappedWrite(chunk, encoding, cb) {
    let enc = encoding;
    let callback = cb;
    if (typeof encoding === 'function') {
      callback = encoding;
      enc = undefined;
    }

    if (passthrough) {
      return origWrite(chunk, enc, callback);
    }

    const buf = toBuffer(chunk, enc);
    if (shouldBypass() || totalBytes + buf.length > MAX_BUFFER_BYTES) {
      switchToPassthrough();
      return origWrite(chunk, enc, callback);
    }

    if (buf.length > 0) {
      chunks.push(buf);
      totalBytes += buf.length;
    }
    if (typeof callback === 'function') {
      callback();
    }
    return true;
  };

  res.end = function wrappedEnd(chunk, encoding, cb) {
    let actualChunk = chunk;
    let enc = encoding;
    let callback = cb;

    if (typeof chunk === 'function') {
      callback = chunk;
      actualChunk = undefined;
      enc = undefined;
    } else if (typeof encoding === 'function') {
      callback = encoding;
      enc = undefined;
    }

    if (passthrough) {
      return origEnd(actualChunk, enc, callback);
    }

    const tail = toBuffer(actualChunk, enc);
    if (tail.length > 0) {
      chunks.push(tail);
      totalBytes += tail.length;
    }

    const ct = res.getHeader('Content-Type');
    if (shouldBypass() || !isCompressibleContentType(ct) || totalBytes < GZIP_THRESHOLD_BYTES) {
      passthrough = true;
      const body = chunks.length === 1 ? chunks[0] : (chunks.length > 1 ? Buffer.concat(chunks, totalBytes) : undefined);
      chunks.length = 0;
      totalBytes = 0;
      return origEnd(body, callback);
    }

    const rawBody = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks, totalBytes);
    chunks.length = 0;
    totalBytes = 0;
    passthrough = true;

    zlib.gzip(rawBody, { level: 6 }, (err, compressed) => {
      if (res.headersSent) return;
      if (err || compressed.length >= rawBody.length) {
        return origEnd(rawBody, callback);
      }
      res.removeHeader('Content-Length');
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Vary', 'Accept-Encoding');
      res.setHeader('Content-Length', compressed.length);
      return origEnd(compressed, callback);
    });

    return res;
  };

  next();
}

export default compressionMiddleware;
