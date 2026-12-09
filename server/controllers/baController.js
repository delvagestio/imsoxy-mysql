import { query, withTransaction } from '../config/database.js';
import { formatDateSql } from '../utils/sqlDate.js';
import sseHub from '../sse/sseHub.js';

function toSqlStr(val, fallback = null) {
  if (val == null) return fallback;
  if (typeof val === 'string') return val || fallback;
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  return fallback;
}

/**
 * Serializes BA line photo references into a JSON array string or null for MySQL.
 */
export function serializeBaFotoBarang(raw) {
  if (raw == null) return null;
  if (Array.isArray(raw)) {
    const list = raw.map(x => (typeof x === 'string' ? x.trim() : '')).filter(Boolean);
    return list.length > 0 ? JSON.stringify(list) : null;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    if (trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) {
          const list = parsed.map(x => (typeof x === 'string' ? x.trim() : '')).filter(Boolean);
          return list.length > 0 ? JSON.stringify(list) : null;
        }
      } catch {
        // Fallback to wrapping raw string as single-element JSON array
      }
    }
    return JSON.stringify([trimmed]);
  }
  return null;
}

/**
 * Parses stored BA line photo column values into a normalized string array.
 */
export function parseBaFotoBarang(raw) {
  if (!raw) return [];
  if (Array.isArray(raw)) {
    return raw.filter(x => typeof x === 'string' && x.trim()).map(x => x.trim());
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    if (trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) {
          return parsed.filter(x => typeof x === 'string' && x.trim()).map(x => x.trim());
        }
      } catch {
        // Fallback to wrapping raw string as single-element array
      }
    }
    return [trimmed];
  }
  return [];
}

function formatBaLine(l) {
  return {
    noSj: l.no_sj,
    sku: l.sku,
    namaBarang: l.nama_barang,
    varian: l.varian || '',
    qtyPcs: Number(l.qty_pcs) || 0,
    qtySuratJalan: Number(l.qty_surat_jalan) || 0,
    qtyFisik: Number(l.qty_fisik) || 0,
    selisih: Number(l.selisih) || 0,
    kondisiBarang: l.kondisi_barang || '',
    kategoriTolakan: l.kategori_tolakan || '',
    keterangan: l.keterangan || '',
    fotoBarang: parseBaFotoBarang(l.foto_barang)
  };
}

function formatBaArmada(a) {
  return {
    id: a.inbound_id,
    gateInId: a.inbound_id,
    noAntrian: a.no_antrian,
    noPolisi: a.no_polisi,
    namaDriver: a.nama_driver
  };
}

function formatBaDocument(d, lines, armada) {
  return {
    id: d.id,
    namaSupplier: d.nama_supplier,
    tanggal: d.tanggal,
    tipeKunjungan: d.tipe_kunjungan,
    leaderInbound: d.leader_inbound || '',
    picInbound: d.pic_inbound ? d.pic_inbound.split(',').map(s => s.trim()) : [],
    schemaVersion: d.schema_version || 2,
    createdBy: d.created_by || '',
    createdAtMs: Number(d.created_at_ms) || undefined,
    updatedBy: d.updated_by || '',
    updatedAtMs: Number(d.updated_at_ms) || undefined,
    lines,
    armada
  };
}

export async function getAllBa(req, res) {
  try {
    const docs = await query('SELECT * FROM ba_documents ORDER BY tanggal DESC, created_at_ms DESC');
    if (docs.length === 0) {
      return res.json({ success: true, data: [] });
    }

    const docIds = docs.map(d => d.id);
    const [lines, armada] = await Promise.all([
      query(`SELECT * FROM ba_document_lines WHERE ba_document_id IN (${docIds.map(() => '?').join(',')})`, docIds),
      query(`SELECT * FROM ba_document_armada WHERE ba_document_id IN (${docIds.map(() => '?').join(',')})`, docIds)
    ]);

    const linesByDoc = new Map();
    for (const l of lines) {
      if (!linesByDoc.has(l.ba_document_id)) linesByDoc.set(l.ba_document_id, []);
      linesByDoc.get(l.ba_document_id).push(formatBaLine(l));
    }

    const armadaByDoc = new Map();
    for (const a of armada) {
      if (!armadaByDoc.has(a.ba_document_id)) armadaByDoc.set(a.ba_document_id, []);
      armadaByDoc.get(a.ba_document_id).push(formatBaArmada(a));
    }

    const formatted = docs.map(d =>
      formatBaDocument(d, linesByDoc.get(d.id) || [], armadaByDoc.get(d.id) || [])
    );

    res.json({ success: true, data: formatted });
  } catch (err) {
    console.error('Error getAllBa:', err);
    res.status(500).json({ success: false, message: err.message });
  }
}

export async function getSingleBa(req, res) {
  try {
    const { id } = req.params;
    const docs = await query('SELECT * FROM ba_documents WHERE id = ? LIMIT 1', [id]);
    if (docs.length === 0) {
      return res.status(404).json({ success: false, message: 'Dokumen BA tidak ditemukan' });
    }
    const d = docs[0];
    const [lines, armada] = await Promise.all([
      query('SELECT * FROM ba_document_lines WHERE ba_document_id = ?', [id]),
      query('SELECT * FROM ba_document_armada WHERE ba_document_id = ?', [id])
    ]);

    res.json({
      success: true,
      data: formatBaDocument(d, lines.map(formatBaLine), armada.map(formatBaArmada))
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
}

export async function saveBa(req, res) {
  try {
    const ba = req.body;
    const baId = toSqlStr(ba?.id);
    if (!baId) {
      return res.status(400).json({ success: false, message: 'ID Dokumen BA wajib diisi' });
    }

    const now = Date.now();
    const createdAtMs = Number(ba.createdAtMs) || now;
    const updatedAtMs = Number(ba.updatedAtMs) || now;
    const picInboundStr = Array.isArray(ba.picInbound)
      ? (ba.picInbound.map(x => (typeof x === 'string' ? x.trim() : '')).filter(Boolean).join(', ') || null)
      : toSqlStr(ba.picInbound);

    await withTransaction(async (conn) => {
      // 1. Simpan Header Dokumen
      await conn.execute(
        `INSERT INTO ba_documents (
          id, nama_supplier, tanggal, tipe_kunjungan, leader_inbound, pic_inbound,
          schema_version, created_by, created_at_ms, updated_by, updated_at_ms
        ) VALUES (
          ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
        ) ON DUPLICATE KEY UPDATE
          nama_supplier = VALUES(nama_supplier),
          tanggal = VALUES(tanggal),
          tipe_kunjungan = VALUES(tipe_kunjungan),
          leader_inbound = VALUES(leader_inbound),
          pic_inbound = VALUES(pic_inbound),
          schema_version = VALUES(schema_version),
          updated_by = VALUES(updated_by),
          updated_at_ms = VALUES(updated_at_ms)`,
        [
          baId,
          toSqlStr(ba.namaSupplier, '-'),
          toSqlStr(formatDateSql(ba.tanggal) || ba.tanggal),
          toSqlStr(ba.tipeKunjungan, 'Inbound Normal'),
          toSqlStr(ba.leaderInbound),
          picInboundStr,
          Number(ba.schemaVersion) || 2,
          toSqlStr(ba.createdBy),
          createdAtMs,
          toSqlStr(ba.updatedBy),
          updatedAtMs
        ]
      );

      // 2. Refresh Lines (Chunked multi-row batch insert)
      await conn.execute('DELETE FROM ba_document_lines WHERE ba_document_id = ?', [baId]);
      const validLines = Array.isArray(ba.lines) ? ba.lines.filter(Boolean) : [];
      const LINE_CHUNK_SIZE = 250;
      for (let offset = 0; offset < validLines.length; offset += LINE_CHUNK_SIZE) {
        const chunk = validLines.slice(offset, offset + LINE_CHUNK_SIZE);
        const placeholders = chunk.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').join(', ');
        const flatParams = [];
        for (const l of chunk) {
          flatParams.push(
            baId,
            toSqlStr(l.noSj, '-'),
            toSqlStr(l.sku, '-'),
            toSqlStr(l.namaBarang, '-'),
            toSqlStr(l.varian),
            parseInt(l.qtyPcs, 10) || 0,
            parseInt(l.qtySuratJalan, 10) || 0,
            parseInt(l.qtyFisik, 10) || 0,
            parseInt(l.selisih, 10) || 0,
            toSqlStr(l.kondisiBarang),
            toSqlStr(l.kategoriTolakan),
            toSqlStr(l.keterangan),
            serializeBaFotoBarang(l.fotoBarang)
          );
        }
        await conn.query(
          `INSERT INTO ba_document_lines (
            ba_document_id, no_sj, sku, nama_barang, varian, qty_pcs,
            qty_surat_jalan, qty_fisik, selisih, kondisi_barang, kategori_tolakan,
            keterangan, foto_barang
          ) VALUES ${placeholders}`,
          flatParams
        );
      }

      // 3. Refresh Armada (Chunked multi-row batch insert)
      await conn.execute('DELETE FROM ba_document_armada WHERE ba_document_id = ?', [baId]);
      const validArmada = Array.isArray(ba.armada) ? ba.armada.filter(Boolean) : [];
      const ARMADA_CHUNK_SIZE = 250;
      for (let offset = 0; offset < validArmada.length; offset += ARMADA_CHUNK_SIZE) {
        const chunk = validArmada.slice(offset, offset + ARMADA_CHUNK_SIZE);
        const placeholders = chunk.map(() => '(?, ?, ?, ?, ?)').join(', ');
        const flatParams = [];
        for (const arm of chunk) {
          flatParams.push(
            baId,
            toSqlStr(arm.gateInId || arm.id),
            toSqlStr(arm.noAntrian),
            toSqlStr(arm.noPolisi),
            toSqlStr(arm.namaDriver)
          );
        }
        await conn.query(
          `INSERT INTO ba_document_armada (ba_document_id, inbound_id, no_antrian, no_polisi, nama_driver)
           VALUES ${placeholders}`,
          flatParams
        );
      }
    });

    await sseHub.broadcast({ detailsUpdatedAt: updatedAtMs, lastRecordId: baId, lastAction: 'BA_DOCUMENT_SAVE' }).catch(() => null);

    res.json({ success: true, message: 'Dokumen BA berhasil disimpan', id: baId });
  } catch (err) {
    console.error('Error saveBa:', err);
    res.status(500).json({ success: false, message: err.message });
  }
}

export async function deleteBa(req, res) {
  try {
    const id = toSqlStr(req.params?.id);
    await withTransaction(async (conn) => {
      await conn.execute('DELETE FROM ba_document_lines WHERE ba_document_id = ?', [id]);
      await conn.execute('DELETE FROM ba_document_armada WHERE ba_document_id = ?', [id]);
      await conn.execute('DELETE FROM ba_documents WHERE id = ?', [id]);
    });
    await sseHub.broadcast({ detailsUpdatedAt: Date.now(), lastRecordId: id, lastAction: 'BA_DOCUMENT_DELETE' }).catch(() => null);
    res.json({ success: true, message: 'Dokumen BA berhasil dihapus' });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
}
