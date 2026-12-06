import { execute, query } from '../config/database.js';
import { getActiveStorageDriver } from './objectStorage.js';

export const ALLOWED_MEDIA_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
  'application/pdf',
]);

export function normalizeMediaMime(mime) {
  return String(mime || '').split(';')[0].trim().toLowerCase();
}

export function isAllowedMediaMime(mime) {
  return ALLOWED_MEDIA_MIME_TYPES.has(normalizeMediaMime(mime));
}

/**
 * Inserts or updates an active media_objects row and returns its numeric primary key id.
 * Accepts an optional MySQL transaction connection (`executor`) to participate in ACID transactions.
 */
export async function upsertMediaObjectRow(
  {
    refType,
    refId,
    slot,
    storageKey,
    mime = 'image/jpeg',
    bytes = 0,
    checksumSha256 = null,
    driver = null,
    createdBy = null,
  },
  executor = null
) {
  const sql = `
    INSERT INTO media_objects
      (ref_type, ref_id, slot, storage_key, mime, bytes, checksum_sha256, storage_driver, created_by, deleted_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
    ON DUPLICATE KEY UPDATE
      id = LAST_INSERT_ID(id),
      storage_key = VALUES(storage_key),
      mime = VALUES(mime),
      bytes = VALUES(bytes),
      checksum_sha256 = VALUES(checksum_sha256),
      storage_driver = VALUES(storage_driver),
      created_by = COALESCE(VALUES(created_by), created_by),
      deleted_at = NULL
  `;
  const params = [
    refType,
    refId,
    slot,
    storageKey,
    normalizeMediaMime(mime) || 'image/jpeg',
    Number(bytes) || 0,
    checksumSha256 || null,
    driver || getActiveStorageDriver(),
    createdBy || null,
  ];

  if (executor && typeof executor.execute === 'function') {
    const [result] = await executor.execute(sql, params);
    return result.insertId || null;
  }

  const result = await execute(sql, params);
  if (result?.insertId) {
    return result.insertId;
  }
  const rows = await query(
    'SELECT id FROM media_objects WHERE ref_type = ? AND ref_id = ? AND slot = ? AND deleted_at IS NULL LIMIT 1',
    [refType, refId, slot]
  );
  return rows[0]?.id ?? null;
}

export async function findActiveMediaObjectByKey(storageKey) {
  const rows = await query(
    `SELECT id, ref_type, ref_id, slot, storage_key, mime, bytes, checksum_sha256, storage_driver
     FROM media_objects
     WHERE storage_key = ? AND deleted_at IS NULL
     LIMIT 1`,
    [storageKey]
  );
  return rows[0] || null;
}
