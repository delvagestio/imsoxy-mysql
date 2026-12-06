/**
 * Extracts a single cookie value safely from a raw Cookie header.
 * Returns empty string if the cookie is absent or contains malformed URI encoding.
 */
export function getCookieValue(req, name) {
  const cookieHeader = req?.headers?.cookie;
  if (!cookieHeader || typeof cookieHeader !== 'string' || !name) {
    return '';
  }

  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    if (key !== name) continue;
    const rawVal = part.slice(eqIdx + 1).trim();
    try {
      return decodeURIComponent(rawVal);
    } catch {
      return rawVal;
    }
  }
  return '';
}

/**
 * Resolves the client IP address with Cloudflare CF-Connecting-IP precedence,
 * falling back to Express req.ip (respecting trust proxy) and socket remoteAddress.
 */
export function getClientIp(req, { maxLen = 64, fallback = 'unknown' } = {}) {
  if (!req) return fallback;
  const cfIp = req.headers?.['cf-connecting-ip'];
  const rawCf = Array.isArray(cfIp) ? cfIp[0] : cfIp;
  const candidate = String(rawCf || req.ip || req.socket?.remoteAddress || '').trim();
  if (!candidate) return fallback;
  return maxLen > 0 ? candidate.slice(0, maxLen) : candidate;
}

/**
 * Resolves the acting user prioritizing verified session context (req.authUser)
 * over unverified request payload hints.
 */
export function resolveRequestActor(
  req,
  {
    fallbackUsername = 'system',
    fallbackName = '',
    fallbackRole = null,
    defaultSessionRole = null,
  } = {}
) {
  if (req?.authUser?.username) {
    const username = String(req.authUser.username).trim().slice(0, 100);
    const name = String(req.authUser.name || req.authUser.fullName || username)
      .trim()
      .slice(0, 150);
    const role = String(req.authUser.role || defaultSessionRole || '').trim().slice(0, 100) || null;
    return { username, name, role, source: 'session' };
  }

  const username = String(fallbackUsername || 'system').trim().slice(0, 100) || 'system';
  const name = String(fallbackName || username).trim().slice(0, 150) || username;
  const role = fallbackRole ? String(fallbackRole).trim().slice(0, 100) || null : null;
  return { username, name, role, source: 'fallback' };
}
