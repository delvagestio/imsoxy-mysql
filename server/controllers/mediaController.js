import { query, execute } from '../config/database.js';
import { formatDateSql, formatDateTimeSql } from '../utils/sqlDate.js';

// ==========================================
// 1. FOTO GATE (Masuk & Keluar)
// ==========================================
export async function getGatePhotos(req, res) {
  try {
    const { id } = req.params;
    const rows = await query('SELECT foto_masuk, foto_keluar FROM inbound_photos_gate WHERE inbound_id = ? LIMIT 1', [id]);
    if (rows.length === 0) {
      return res.json({ success: true, data: { fotoMasuk: null, fotoKeluar: null } });
    }
    res.json({
      success: true,
      data: {
        fotoMasuk: rows[0].foto_masuk || null,
        fotoKeluar: rows[0].foto_keluar || null
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
}

export async function saveGatePhotos(req, res) {
  try {
    const { id } = req.params;
    const { fotoMasuk, fotoKeluar } = req.body;
    if (!id) {
      return res.status(400).json({ success: false, message: 'ID inbound wajib diisi' });
    }

    await execute(
      `INSERT INTO inbound_photos_gate (inbound_id, foto_masuk, foto_keluar)
       VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE
         foto_masuk = COALESCE(VALUES(foto_masuk), foto_masuk),
         foto_keluar = COALESCE(VALUES(foto_keluar), foto_keluar)`,
      [id, fotoMasuk || null, fotoKeluar || null]
    );

    res.json({ success: true, message: 'Foto gate berhasil disimpan', id });
  } catch (err) {
    console.error('Error saveGatePhotos:', err);
    res.status(500).json({ success: false, message: err.message });
  }
}

// ==========================================
// 2. FOTO UNLOADING (Bongkar QC 1-4)
// ==========================================
export async function getUnloadingPhotos(req, res) {
  try {
    const { id } = req.params;
    const rows = await query(
      'SELECT foto_start_unloading, foto_finish_unloading, foto_barang_unloading, foto_dokumen_unloading FROM inbound_photos_unloading WHERE inbound_id = ? LIMIT 1',
      [id]
    );
    if (rows.length === 0) {
      return res.json({
        success: true,
        data: {
          fotoStartUnloading: null,
          fotoFinishUnloading: null,
          fotoTotalBarang: null,
          fotoSuratJalan: null
        }
      });
    }
    const r = rows[0];
    res.json({
      success: true,
      data: {
        fotoStartUnloading: r.foto_start_unloading || null,
        fotoFinishUnloading: r.foto_finish_unloading || null,
        fotoTotalBarang: r.foto_barang_unloading || null,
        fotoSuratJalan: r.foto_dokumen_unloading || null
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
}

export async function saveUnloadingPhotos(req, res) {
  try {
    const { id } = req.params;
    const b = req.body;
    if (!id) {
      return res.status(400).json({ success: false, message: 'ID inbound wajib diisi' });
    }

    const fotoStart = b.fotoStartUnloading || b.foto1 || null;
    const fotoFinish = b.fotoFinishUnloading || b.foto2 || null;
    const fotoBarang = b.fotoTotalBarang || b.foto3 || null;
    const fotoDokumen = b.fotoSuratJalan || b.foto4 || null;

    await execute(
      `INSERT INTO inbound_photos_unloading (inbound_id, foto_start_unloading, foto_finish_unloading, foto_barang_unloading, foto_dokumen_unloading)
       VALUES (?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         foto_start_unloading = COALESCE(VALUES(foto_start_unloading), foto_start_unloading),
         foto_finish_unloading = COALESCE(VALUES(foto_finish_unloading), foto_finish_unloading),
         foto_barang_unloading = COALESCE(VALUES(foto_barang_unloading), foto_barang_unloading),
         foto_dokumen_unloading = COALESCE(VALUES(foto_dokumen_unloading), foto_dokumen_unloading)`,
      [id, fotoStart, fotoFinish, fotoBarang, fotoDokumen]
    );

    res.json({ success: true, message: 'Foto bongkar berhasil disimpan', id });
  } catch (err) {
    console.error('Error saveUnloadingPhotos:', err);
    res.status(500).json({ success: false, message: err.message });
  }
}

// ==========================================
// 3. FILE PDF DIGITAL SJ / PO / DO
// ==========================================
export async function getPdfDocument(req, res) {
  try {
    const { id } = req.params;
    const rows = await query('SELECT * FROM inbound_pdf_documents WHERE inbound_id = ? LIMIT 1', [id]);
    if (rows.length === 0) {
      return res.status(404).json({ success: false, message: 'PDF dokumen tidak ditemukan' });
    }
    const r = rows[0];
    res.json({
      success: true,
      data: {
        id: r.inbound_id,
        inboundId: r.inbound_id,
        pdfSjDoFileName: r.pdf_sj_do_filename,
        pdfSjDoFileSize: Number(r.pdf_sj_do_filesize) || 0,
        pdfSjDoData: r.pdf_sj_do_data,
        waktuUploadPdfSj: r.waktu_upload_pdf_sj,
        adminPdfSjOfficer: r.admin_pdf_sj_officer || '',
        noPolisi: r.no_polisi || '',
        namaSupplier: r.nama_supplier || '',
        tanggal: r.tanggal || ''
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
}

export async function savePdfDocument(req, res) {
  try {
    const { id } = req.params;
    const b = req.body;
    if (!id) {
      return res.status(400).json({ success: false, message: 'ID inbound wajib diisi' });
    }

    await execute(
      `INSERT INTO inbound_pdf_documents (inbound_id, pdf_sj_do_filename, pdf_sj_do_filesize, pdf_sj_do_data, waktu_upload_pdf_sj, admin_pdf_sj_officer, no_polisi, nama_supplier, tanggal)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         pdf_sj_do_filename = VALUES(pdf_sj_do_filename),
         pdf_sj_do_filesize = VALUES(pdf_sj_do_filesize),
         pdf_sj_do_data = VALUES(pdf_sj_do_data),
         waktu_upload_pdf_sj = VALUES(waktu_upload_pdf_sj),
         admin_pdf_sj_officer = VALUES(admin_pdf_sj_officer),
         no_polisi = VALUES(no_polisi),
         nama_supplier = VALUES(nama_supplier),
         tanggal = VALUES(tanggal)`,
      [
        id,
        b.pdfSjDoFileName || 'Dokumen_SJ.pdf',
        parseInt(b.pdfSjDoFileSize, 10) || 0,
        b.pdfSjDoData,
        formatDateTimeSql(b.waktuUploadPdfSj),
        b.adminPdfSjOfficer || null,
        b.noPolisi || null,
        b.namaSupplier || null,
        formatDateSql(b.tanggal)
      ]
    );

    res.json({ success: true, message: 'PDF dokumen berhasil disimpan', id });
  } catch (err) {
    console.error('Error savePdfDocument:', err);
    res.status(500).json({ success: false, message: err.message });
  }
}

export async function deleteGatePhotos(req, res) {
  try {
    const { id } = req.params;
    await execute('DELETE FROM inbound_photos_gate WHERE inbound_id = ?', [id]);
    res.json({ success: true, message: 'Foto gate berhasil dihapus' });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
}

export async function deleteUnloadingPhotos(req, res) {
  try {
    const { id } = req.params;
    await execute('DELETE FROM inbound_photos_unloading WHERE inbound_id = ?', [id]);
    res.json({ success: true, message: 'Foto unloading berhasil dihapus' });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
}

export async function deletePdfDocument(req, res) {
  try {
    const { id } = req.params;
    await execute('DELETE FROM inbound_pdf_documents WHERE inbound_id = ?', [id]);
    res.json({ success: true, message: 'PDF dokumen berhasil dihapus' });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
}
