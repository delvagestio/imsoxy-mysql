import { query as dbQuery, execute as dbExecute } from '../config/database.js';
import sseHub from '../sse/sseHub.js';
import { invalidateCache, sendCachedJson } from '../utils/readCache.js';
import {
  buildBaseSkuId,
  buildMasterSkuDuplicateKey,
  formatMasterSkuRow,
  generateDeterministicSkuId,
  normalizeMasterSkuInput,
  partitionMasterSkuBatch,
} from '../services/masterSkuService.js';

const INSERT_SKU_COLUMNS = `(
  id, kode_sku, sku_deskripsi, sku_varian, status, gross_weight_gr,
  net_weight_gr, length_cm, width_cm, height_cm, cbm_m3, sku_rules,
  deskripsi_rules, updated_by, updated_at_ms
)`;

const LOOKUP_CHUNK_SIZE = 500;
const INSERT_CHUNK_SIZE = 200;

function toSqlMutationColumns(item, actorFallback = '') {
  return [
    item.kodeSku,
    item.skuDeskripsi,
    item.skuVarian || null,
    item.status === 'Inactive' ? 'Inactive' : 'Active',
    item.grossWeightGr,
    item.netWeightGr,
    item.lengthCm,
    item.widthCm,
    item.heightCm,
    item.cbmM3,
    item.skuRules || 'FEFO',
    item.deskripsiRules || null,
    item.updatedBy || actorFallback || null,
    item.updatedAtMs,
  ];
}

function toSqlRowParams(item, actorFallback = '') {
  return [item.id, ...toSqlMutationColumns(item, actorFallback)];
}

function respondDuplicateConflict(res, message, existingId = undefined) {
  return res.status(409).json({
    success: false,
    duplicate: true,
    message,
    ...(existingId ? { existingId } : {}),
  });
}

function toFormattedRecord(item, actorFallback = '') {
  return formatMasterSkuRow({
    id: item.id,
    kode_sku: item.kodeSku,
    sku_deskripsi: item.skuDeskripsi,
    sku_varian: item.skuVarian || '',
    status: item.status === 'Inactive' ? 'Inactive' : 'Active',
    gross_weight_gr: item.grossWeightGr,
    net_weight_gr: item.netWeightGr,
    length_cm: item.lengthCm,
    width_cm: item.widthCm,
    height_cm: item.heightCm,
    cbm_m3: item.cbmM3,
    sku_rules: item.skuRules || 'FEFO',
    deskripsi_rules: item.deskripsiRules || '',
    updated_by: item.updatedBy || actorFallback || '',
    updated_at_ms: item.updatedAtMs,
  });
}

export function createSkuController({
  query = dbQuery,
  execute = dbExecute,
  broadcast = (patch) => sseHub.broadcast(patch),
  invalidate = invalidateCache,
  sendCached = sendCachedJson,
} = {}) {
  async function getAllSku(req, res) {
    try {
      const { search, limit, offset } = req.query;
      const loadSkuPayload = async () => {
        let sql = 'SELECT * FROM master_sku';
        const params = [];

        if (search) {
          sql += ' WHERE kode_sku LIKE ? OR sku_deskripsi LIKE ? OR sku_varian LIKE ?';
          const term = `%${search}%`;
          params.push(term, term, term);
        }

        sql += ' ORDER BY kode_sku ASC';

        if (limit) {
          sql += ' LIMIT ? OFFSET ?';
          params.push(parseInt(limit, 10), parseInt(offset || 0, 10));
        }

        const rows = await query(sql, params);
        const formatted = rows.map(formatMasterSkuRow);
        return { success: true, count: formatted.length, data: formatted };
      };

      if (!search) {
        const cacheKey = limit ? `sku:page:${parseInt(limit, 10)}:${parseInt(offset || 0, 10)}` : 'sku:all';
        return await sendCached(req, res, { key: cacheKey, ttlMs: 60000, compute: loadSkuPayload });
      }

      return res.json(await loadSkuPayload());
    } catch (err) {
      return res.status(500).json({ success: false, message: err.message });
    }
  }

  async function getSingleSku(req, res) {
    try {
      const { id } = req.params;
      const rows = await query('SELECT * FROM master_sku WHERE id = ? OR kode_sku = ? LIMIT 1', [id, id]);
      if (rows.length === 0) {
        return res.status(404).json({ success: false, message: 'SKU tidak ditemukan' });
      }
      return res.json({ success: true, data: formatMasterSkuRow(rows[0]) });
    } catch (err) {
      return res.status(500).json({ success: false, message: err.message });
    }
  }

  async function updateSku(req, res) {
    try {
      const lookupId = String(req.params?.id || req.body?.id || '').trim();
      if (!lookupId) {
        return res.status(400).json({ success: false, message: 'ID SKU wajib diisi untuk pembaruan' });
      }

      let targetRows = await query(
        'SELECT id, kode_sku, sku_deskripsi, sku_varian FROM master_sku WHERE id = ? LIMIT 1',
        [lookupId]
      );
      if (targetRows.length === 0) {
        targetRows = await query(
          'SELECT id, kode_sku, sku_deskripsi, sku_varian FROM master_sku WHERE kode_sku = ? LIMIT 1',
          [lookupId]
        );
      }
      if (targetRows.length === 0) {
        return res.status(404).json({ success: false, message: 'SKU yang akan diperbarui tidak ditemukan' });
      }

      const targetId = targetRows[0].id;
      const actorFallback = req.authUser?.username || '';
      const norm = normalizeMasterSkuInput(req.body, Date.now());
      if (!norm || !norm.kodeSku) {
        return res.status(400).json({ success: false, message: 'Kode SKU wajib diisi' });
      }

      const otherRows = await query(
        'SELECT id, kode_sku, sku_deskripsi, sku_varian FROM master_sku WHERE kode_sku = ? AND id <> ?',
        [norm.kodeSku, targetId]
      );
      const targetKey = buildMasterSkuDuplicateKey(norm);
      const conflict = otherRows.find((r) => buildMasterSkuDuplicateKey(r) === targetKey);
      if (conflict) {
        return respondDuplicateConflict(
          res,
          'Gagal memperbarui: kombinasi Kode SKU, SKU Deskripsi, dan SKU Varian sudah dipakai baris lain.',
          conflict.id
        );
      }

      const serverNowMs = Date.now();
      const updatedItem = { ...norm, id: targetId, updatedAtMs: serverNowMs };
      await execute(
        `UPDATE master_sku SET
          kode_sku = ?,
          sku_deskripsi = ?,
          sku_varian = ?,
          status = ?,
          gross_weight_gr = ?,
          net_weight_gr = ?,
          length_cm = ?,
          width_cm = ?,
          height_cm = ?,
          cbm_m3 = ?,
          sku_rules = ?,
          deskripsi_rules = ?,
          updated_by = ?,
          updated_at_ms = ?
        WHERE id = ?`,
        [...toSqlMutationColumns(updatedItem, actorFallback), targetId]
      );

      invalidate('sku:');
      await broadcast({
        masterSkuUpdatedAt: serverNowMs,
        lastRecordId: targetId,
        lastAction: 'UPDATE_SKU',
      }).catch(() => {});

      return res.json({
        success: true,
        message: 'SKU berhasil diperbarui',
        id: targetId,
        masterSkuUpdatedAt: serverNowMs,
        data: toFormattedRecord(updatedItem, actorFallback),
      });
    } catch (err) {
      console.error('Error updateSku:', err);
      return res.status(500).json({ success: false, message: err.message });
    }
  }

  async function saveSku(req, res) {
    try {
      const actorFallback = req.authUser?.username || '';
      const serverNowMs = Date.now();
      const norm = normalizeMasterSkuInput(req.body, serverNowMs);
      if (!norm || !norm.kodeSku) {
        return res.status(400).json({ success: false, message: 'Kode SKU wajib diisi' });
      }

      const baseCode = buildBaseSkuId(norm.kodeSku);
      const idPrefixLike = `${baseCode}%`;
      const existingRows = norm.id
        ? await query(
            'SELECT id, kode_sku, sku_deskripsi, sku_varian FROM master_sku WHERE kode_sku = ? OR id = ? OR id LIKE ?',
            [norm.kodeSku, norm.id, idPrefixLike]
          )
        : await query(
            'SELECT id, kode_sku, sku_deskripsi, sku_varian FROM master_sku WHERE kode_sku = ? OR id LIKE ?',
            [norm.kodeSku, idPrefixLike]
          );

      const targetKey = buildMasterSkuDuplicateKey(norm);
      const matched = existingRows.find((r) => buildMasterSkuDuplicateKey(r) === targetKey);
      if (matched) {
        return respondDuplicateConflict(
          res,
          'Data duplikat: kombinasi Kode SKU, SKU Deskripsi, dan SKU Varian sudah terdaftar.',
          matched.id
        );
      }

      const usedIdsSet = new Set(existingRows.map((r) => String(r.id || '').trim()).filter(Boolean));
      const id = generateDeterministicSkuId(norm, usedIdsSet);
      const createdItem = { ...norm, id, updatedAtMs: serverNowMs };

      await execute(
        `INSERT INTO master_sku ${INSERT_SKU_COLUMNS} VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        toSqlRowParams(createdItem, actorFallback)
      );

      invalidate('sku:');
      await broadcast({
        masterSkuUpdatedAt: serverNowMs,
        lastRecordId: id,
        lastAction: 'CREATE_SKU',
      }).catch(() => {});

      return res.json({
        success: true,
        message: 'SKU berhasil disimpan',
        id,
        masterSkuUpdatedAt: serverNowMs,
        data: toFormattedRecord(createdItem, actorFallback),
      });
    } catch (err) {
      if (err?.code === 'ER_DUP_ENTRY') {
        return respondDuplicateConflict(
          res,
          'Data duplikat: kombinasi Kode SKU, SKU Deskripsi, dan SKU Varian sudah terdaftar.'
        );
      }
      console.error('Error saveSku:', err);
      return res.status(500).json({ success: false, message: err.message });
    }
  }

  async function upsertCompatSku(req, res) {
    try {
      const lookupId = String(req.params?.id || req.body?.id || '').trim();
      if (lookupId) {
        const existing = await query('SELECT id FROM master_sku WHERE id = ? LIMIT 1', [lookupId]);
        if (existing.length > 0) {
          return await updateSku(req, res);
        }
      }
      return await saveSku(req, res);
    } catch (err) {
      return res.status(500).json({ success: false, message: err.message });
    }
  }

  async function batchSaveSku(req, res) {
    try {
      const { items } = req.body || {};
      if (!Array.isArray(items) || items.length === 0) {
        return res.status(400).json({ success: false, message: 'Array items SKU wajib diisi' });
      }

      const actorFallback = req.authUser?.username || '';
      const nowMs = Date.now();
      const candidateCodes = Array.from(
        new Set(
          items
            .map((raw) => normalizeMasterSkuInput(raw, nowMs)?.kodeSku)
            .filter(Boolean)
        )
      );

      const existingRows = [];
      for (let offset = 0; offset < candidateCodes.length; offset += LOOKUP_CHUNK_SIZE) {
        const codeChunk = candidateCodes.slice(offset, offset + LOOKUP_CHUNK_SIZE);
        const placeholders = codeChunk.map(() => '?').join(',');
        const rows = await query(
          `SELECT id, kode_sku, sku_deskripsi, sku_varian FROM master_sku WHERE kode_sku IN (${placeholders})`,
          codeChunk
        );
        existingRows.push(...rows);
      }

      const { toInsert, duplicateItems, invalidItems } = partitionMasterSkuBatch(items, existingRows, nowMs);

      // Pastikan seluruh ID kandidat tidak bentrok dengan baris eksisting yang kode_sku-nya pernah diubah
      if (toInsert.length > 0) {
        const candidateIds = Array.from(new Set(toInsert.map((item) => item.id).filter(Boolean)));
        const takenIdsSet = new Set(existingRows.map((r) => String(r.id || '').trim()).filter(Boolean));
        for (let offset = 0; offset < candidateIds.length; offset += LOOKUP_CHUNK_SIZE) {
          const idChunk = candidateIds.slice(offset, offset + LOOKUP_CHUNK_SIZE);
          const placeholders = idChunk.map(() => '?').join(',');
          const idRows = await query(`SELECT id FROM master_sku WHERE id IN (${placeholders})`, idChunk);
          idRows.forEach((r) => {
            if (r?.id) takenIdsSet.add(String(r.id).trim());
          });
        }
        const batchAssignedIds = new Set(takenIdsSet);
        for (const item of toInsert) {
          if (takenIdsSet.has(item.id)) {
            item.id = generateDeterministicSkuId({ ...item, id: '' }, batchAssignedIds);
          }
          batchAssignedIds.add(item.id);
        }
      }

      const insertedItems = [];
      const failedItems = [];

      for (let offset = 0; offset < toInsert.length; offset += INSERT_CHUNK_SIZE) {
        const chunk = toInsert.slice(offset, offset + INSERT_CHUNK_SIZE);
        const placeholders = chunk.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').join(', ');
        const flatParams = chunk.flatMap((item) => toSqlRowParams(item, actorFallback));

        try {
          await execute(`INSERT INTO master_sku ${INSERT_SKU_COLUMNS} VALUES ${placeholders}`, flatParams);
          insertedItems.push(...chunk);
        } catch (_chunkErr) {
          for (const item of chunk) {
            try {
              await execute(
                `INSERT INTO master_sku ${INSERT_SKU_COLUMNS} VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                toSqlRowParams(item, actorFallback)
              );
              insertedItems.push(item);
            } catch (rowErr) {
              if (rowErr?.code === 'ER_DUP_ENTRY') {
                duplicateItems.push({
                  rowNumber: item.rowNumber,
                  kodeSku: item.kodeSku,
                  skuDeskripsi: item.skuDeskripsi,
                  skuVarian: item.skuVarian,
                  reason: 'Sudah terdaftar di database',
                });
              } else {
                failedItems.push({
                  rowNumber: item.rowNumber,
                  kodeSku: item.kodeSku,
                  reason: rowErr?.message || 'Gagal menyimpan baris SKU',
                });
              }
            }
          }
        }
      }

      if (insertedItems.length > 0) {
        invalidate('sku:');
        await broadcast({
          masterSkuUpdatedAt: nowMs,
          lastAction: 'BULK_IMPORT_SKU',
        }).catch(() => {});
      }

      const summary = {
        totalReceived: items.length,
        insertedCount: insertedItems.length,
        duplicateCount: duplicateItems.length,
        invalidCount: invalidItems.length,
        failedCount: failedItems.length,
      };

      return res.json({
        success: true,
        message: `Selesai memproses ${items.length} SKU: ${summary.insertedCount} masuk, ${summary.duplicateCount} duplikat difilter`,
        masterSkuUpdatedAt: nowMs,
        summary,
        insertedItems: insertedItems.slice(0, 500).map((it) => toFormattedRecord(it, actorFallback)),
        duplicates: duplicateItems.slice(0, 200),
        invalid: invalidItems.slice(0, 100),
        failed: failedItems.slice(0, 100),
      });
    } catch (err) {
      console.error('Error batchSaveSku:', err);
      return res.status(500).json({ success: false, message: err.message });
    }
  }

  async function deleteSku(req, res) {
    try {
      const { id } = req.params;
      const delByIdRes = await execute('DELETE FROM master_sku WHERE id = ?', [id]);
      if (!delByIdRes?.affectedRows) {
        const byCodeRows = await query('SELECT id FROM master_sku WHERE kode_sku = ? LIMIT 2', [id]);
        if (byCodeRows.length === 1) {
          await execute('DELETE FROM master_sku WHERE id = ?', [byCodeRows[0].id]);
        } else if (byCodeRows.length > 1) {
          return res.status(409).json({
            success: false,
            message: 'Terdapat beberapa SKU dengan kode yang sama. Hapus menggunakan ID spesifik baris.',
          });
        }
      }
      const serverNowMs = Date.now();
      invalidate('sku:');
      await broadcast({
        masterSkuUpdatedAt: serverNowMs,
        lastRecordId: String(id || ''),
        lastAction: 'DELETE_SKU',
      }).catch(() => {});
      return res.json({ success: true, message: 'SKU berhasil dihapus', masterSkuUpdatedAt: serverNowMs });
    } catch (err) {
      return res.status(500).json({ success: false, message: err.message });
    }
  }

  return {
    getAllSku,
    getSingleSku,
    saveSku,
    updateSku,
    upsertCompatSku,
    batchSaveSku,
    deleteSku,
  };
}

const defaultController = createSkuController();

export const {
  getAllSku,
  getSingleSku,
  saveSku,
  updateSku,
  upsertCompatSku,
  batchSaveSku,
  deleteSku,
} = defaultController;
