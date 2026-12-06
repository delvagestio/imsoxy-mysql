import { logger } from './logger.js';

/**
 * Builds a synthetic Express-like request that preserves authenticated session,
 * client IP, headers, and Pino request logger from the incoming compat request.
 */
export function createCompatReq(req, overrides = {}) {
  return {
    authUser: req.authUser || null,
    headers: req.headers || {},
    ip: req.ip,
    socket: req.socket,
    id: req.id,
    log: req.log || logger,
    params: overrides.params !== undefined ? overrides.params : (req.params || {}),
    query: overrides.query !== undefined ? overrides.query : (req.query || {}),
    body: overrides.body !== undefined ? overrides.body : (req.body || {}),
  };
}

/**
 * Invokes an Express controller and captures its HTTP status code and JSON payload
 * without leaking or double-writing the real HTTP response.
 */
export async function invokeController(controllerFn, req, overrides = {}) {
  let statusCode = 200;
  let payload;
  const compatReq = createCompatReq(req, overrides);
  const captureRes = {
    status(code) {
      statusCode = code;
      return this;
    },
    json(body) {
      payload = body;
      return this;
    },
  };

  await controllerFn(compatReq, captureRes);
  return { statusCode, payload };
}

export async function sendCompatList(controllerFn, req, res) {
  const { statusCode, payload } = await invokeController(controllerFn, req);
  if (statusCode >= 400) {
    return res.status(statusCode).json(payload);
  }
  return res.json(payload?.data || []);
}

export async function sendCompatMap(controllerFn, req, res) {
  const { statusCode, payload } = await invokeController(controllerFn, req);
  if (statusCode >= 400) {
    return res.status(statusCode).json(payload);
  }
  const map = {};
  for (const item of payload?.data || []) {
    if (item && item.id) {
      map[item.id] = item;
    }
  }
  return res.json(map);
}

export async function sendCompatSingle(controllerFn, req, res, fallbackValue = null) {
  const { statusCode, payload } = await invokeController(controllerFn, req);
  if (statusCode >= 400) {
    if (statusCode === 404 && (fallbackValue === null || typeof fallbackValue === 'object')) {
      return res.json(fallbackValue);
    }
    return res.status(statusCode).json(payload);
  }
  return res.json(payload?.data ?? fallbackValue);
}

export async function sendCompatWrite(
  controllerFn,
  req,
  res,
  { overrides = {}, successBody = { success: true }, useDataField = false } = {}
) {
  const { statusCode, payload } = await invokeController(controllerFn, req, overrides);
  if (statusCode >= 400) {
    return res.status(statusCode).json(payload);
  }
  if (useDataField) {
    return res.json(payload?.data || successBody);
  }
  return res.json(successBody);
}
