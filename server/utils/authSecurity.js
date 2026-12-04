import crypto from 'crypto';

const SCRYPT_PREFIX = 'scrypt$';
const SCRYPT_KEYLEN = 64;
const DEFAULT_TOKEN_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

function getTokenSecret() {
  return process.env.AUTH_TOKEN_SECRET || process.env.IMS_WDK_B64 || 'oxy-ims-sql-hmac-v157';
}

/**
 * Hash a plaintext password with Node crypto.scryptSync.
 * Format: scrypt$<16-byte-salt-hex>$<64-byte-key-hex>
 */
export function hashPasswordScrypt(plain) {
  const str = String(plain ?? '');
  if (str.startsWith(SCRYPT_PREFIX)) {
    return str;
  }
  const saltHex = crypto.randomBytes(16).toString('hex');
  const derivedHex = crypto.scryptSync(str, saltHex, SCRYPT_KEYLEN).toString('hex');
  return `${SCRYPT_PREFIX}${saltHex}$${derivedHex}`;
}

/**
 * Verify a candidate plaintext password against a stored scrypt hash or legacy plaintext.
 * Returns { valid: boolean, needsUpgrade: boolean }
 */
export function verifyPasswordScryptOrLegacy(plain, stored) {
  if (plain === undefined || plain === null || stored === undefined || stored === null) {
    return { valid: false, needsUpgrade: false };
  }
  const plainStr = String(plain);
  const storedStr = String(stored);
  if (!plainStr || !storedStr) {
    return { valid: false, needsUpgrade: false };
  }

  if (storedStr.startsWith(SCRYPT_PREFIX)) {
    const parts = storedStr.split('$');
    if (parts.length !== 3 || !parts[1] || !parts[2]) {
      return { valid: false, needsUpgrade: false };
    }
    const [, saltHex, hashHex] = parts;
    try {
      const expectedBuf = Buffer.from(hashHex, 'hex');
      const actualBuf = crypto.scryptSync(plainStr, saltHex, expectedBuf.length);
      if (expectedBuf.length !== actualBuf.length) {
        return { valid: false, needsUpgrade: false };
      }
      const valid = crypto.timingSafeEqual(expectedBuf, actualBuf);
      return { valid, needsUpgrade: false };
    } catch {
      return { valid: false, needsUpgrade: false };
    }
  }

  // Timing-safe comparison for legacy plaintext passwords via SHA-256 digests
  const plainDigest = crypto.createHash('sha256').update(plainStr, 'utf8').digest();
  const storedDigest = crypto.createHash('sha256').update(storedStr, 'utf8').digest();
  const valid = crypto.timingSafeEqual(plainDigest, storedDigest) && plainStr === storedStr;
  return { valid, needsUpgrade: valid };
}

/**
 * Create a stateless HMAC-SHA256 signed session token.
 */
export function signSessionToken({ username, role }, ttlMs = DEFAULT_TOKEN_TTL_MS) {
  const payload = {
    u: String(username || ''),
    r: String(role || ''),
    iat: Date.now(),
    exp: Date.now() + ttlMs
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sigB64 = crypto
    .createHmac('sha256', getTokenSecret())
    .update(payloadB64)
    .digest('base64url');
  return `${payloadB64}.${sigB64}`;
}

/**
 * Verify a stateless HMAC-SHA256 session token.
 * Returns { username, role, iat, exp } if valid, or null if invalid/expired.
 */
export function verifySessionToken(token) {
  if (!token || typeof token !== 'string') return null;
  const trimmed = token.trim();
  const dotIdx = trimmed.indexOf('.');
  if (dotIdx <= 0 || dotIdx !== trimmed.lastIndexOf('.')) return null;

  const payloadB64 = trimmed.slice(0, dotIdx);
  const sigB64 = trimmed.slice(dotIdx + 1);
  if (!payloadB64 || !sigB64) return null;

  try {
    const expectedSig = crypto
      .createHmac('sha256', getTokenSecret())
      .update(payloadB64)
      .digest();
    const actualSig = Buffer.from(sigB64, 'base64url');
    if (expectedSig.length !== actualSig.length || !crypto.timingSafeEqual(expectedSig, actualSig)) {
      return null;
    }

    const decoded = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    if (!decoded || !decoded.u || typeof decoded.exp !== 'number' || decoded.exp <= Date.now()) {
      return null;
    }
    return {
      username: decoded.u,
      role: decoded.r || '',
      iat: decoded.iat,
      exp: decoded.exp
    };
  } catch {
    return null;
  }
}
