import { query, withTransaction } from '../config/database.js';
import sseHub from '../sse/sseHub.js';
import { formatDateOnly, formatDateTimeSql } from '../utils/sqlDate.js';

function parseJsonArraySafe(raw) {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw.filter(Boolean);
  if (typeof raw === 'object') return Object.values(raw).filter(Boolean);
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) return parsed.filter(Boolean);
      if (parsed && typeof parsed === 'object') return Object.values(parsed).filter(Boolean);
    } catch {
      return [trimmed];
    }
  }
  return [];
}

function normalizeMessages(rawMessages, ticketId, recordId) {
  const list = parseJsonArraySafe(rawMessages);
  const normalized = list.map((m, idx) => {
    const msgId = String(m.messageId || m.id || `MSG-${idx + 1}`);
    const msgText = String(m.messageText ?? m.text ?? m.catatan ?? '');
    const photos = parseJsonArraySafe(m.photos);
    return {
      id: msgId,
      messageId: msgId,
      ticketId: String(m.ticketId || ticketId || ''),
      recordId: String(m.recordId || recordId || ''),
      senderName: String(m.senderName || m.pengirim || 'Petugas'),
      senderUsername: String(m.senderUsername || ''),
      senderRole: String(m.senderRole || 'QC Inbound'),
      text: msgText,
      messageText: msgText,
      hasPhotos: Boolean(m.hasPhotos || photos.length > 0),
      photoCount: photos.length || Number(m.photoCount) || 0,
      photos,
      createdAt: String(m.createdAt || m.waktu || ''),
      createdAtMs: Number(m.createdAtMs) || 0,
      isSystemEvent: Boolean(m.isSystemEvent),
      eventType: String(m.eventType || '')
    };
  });
  normalized.sort((a, b) => (a.createdAtMs || 0) - (b.createdAtMs || 0));
  return normalized;
}

function formatSubmissionRow(s, headerId, idx) {
  const fotosArr = parseJsonArraySafe(s.fotos);
  const tId = String(s.id || `TKT-${idx + 1}`);
  const ticketNumber = idx + 1;
  const ticketCode = s.ticket_code || `#TKT-${String(ticketNumber).padStart(3, '0')}`;
  let messages = normalizeMessages(s.messages_json, tId, headerId);

  if (messages.length === 0 && (s.waktu || s.catatan)) {
    const initMsgId = `${tId}-INIT`;
    const initText = s.catatan || '-';
    messages = [{
      id: initMsgId,
      messageId: initMsgId,
      ticketId: tId,
      recordId: headerId,
      senderName: s.pengirim || 'Petugas',
      senderUsername: '',
      senderRole: s.created_by_role || 'QC Inbound',
      text: initText,
      messageText: initText,
      hasPhotos: Boolean(s.has_foto || fotosArr.length > 0),
      photoCount: fotosArr.length || Number(s.foto_count) || 0,
      photos: fotosArr,
      createdAt: s.waktu || '',
      createdAtMs: 1,
      isSystemEvent: false,
      eventType: 'CREATE_TICKET'
    }];
    if (s.is_done && s.waktu_done_feedback) {
      const doneMsgId = `${tId}-DONE`;
      const doneText = s.catatan_done_feedback && s.catatan_done_feedback !== '-'
        ? s.catatan_done_feedback
        : 'DONE FEEDBACK / TICKET CLOSED';
      messages.push({
        id: doneMsgId,
        messageId: doneMsgId,
        ticketId: tId,
        recordId: headerId,
        senderName: s.petugas_done_feedback || 'Admin/Seller',
        senderUsername: '',
        senderRole: s.closed_by_role || 'Admin Inbound',
        text: doneText,
        messageText: doneText,
        hasPhotos: false,
        photoCount: 0,
        photos: [],
        createdAt: s.waktu_done_feedback || '',
        createdAtMs: 2,
        isSystemEvent: true,
        eventType: 'CLOSE_TICKET'
      });
    }
  }

  const isDone = Boolean(s.is_done);
  return {
    submissionId: tId,
    id: tId,
    ticketId: tId,
    ticketNumber,
    ticketCode,
    recordId: headerId,
    skuKode: s.sku_kode || '',
    skuDeskripsi: s.sku_deskripsi || '',
    timestampStart: s.waktu || '',
    waktu: s.waktu || '',
    createdAt: s.waktu || '',
    petugasStart: s.pengirim || '',
    pengirim: s.pengirim || '',
    createdBy: s.pengirim || '',
    createdByName: s.pengirim || '',
    createdByRole: s.created_by_role || '',
    kategoriKendala: s.kolom || '',
    kolom: s.kolom || '',
    catatanKasus: s.catatan || '',
    catatan: s.catatan || '',
    catatanAwal: s.catatan || '',
    isDone,
    status: isDone ? 'DONE' : 'OPEN',
    statusSubmission: isDone ? 'DONE_FEEDBACK' : 'WAITING_FEEDBACK',
    timestampDone: s.waktu_done_feedback || '',
    waktuDoneFeedback: s.waktu_done_feedback || '',
    closedAt: s.waktu_done_feedback || '',
    petugasDone: s.petugas_done_feedback || '',
    petugasDoneFeedback: s.petugas_done_feedback || '',
    closedBy: s.petugas_done_feedback || '',
    closedByName: s.petugas_done_feedback || '',
    closedByRole: s.closed_by_role || '',
    catatanFeedback: s.catatan_done_feedback || '',
    catatanDoneFeedback: s.catatan_done_feedback || '',
    closedNote: s.catatan_done_feedback || '',
    hasFoto: Boolean(s.has_foto || fotosArr.length > 0),
    hasPhotos: Boolean(s.has_foto || fotosArr.length > 0),
    fotoCount: fotosArr.length || Number(s.foto_count) || 0,
    photoCount: fotosArr.length || Number(s.foto_count) || 0,
    foto: fotosArr,
    fotos: fotosArr,
    messages
  };
}

async function ensureFollowupHeaderExists(conn, recordId, hints = {}) {
  const [existing] = await conn.execute('SELECT id FROM inbound_followups WHERE id = ? LIMIT 1', [recordId]);
  if (existing.length > 0) return;

  let noPolisi = hints.noPolisi || null;
  let namaSupplier = hints.namaSupplier || null;
  let tanggal = formatDateOnly(hints.tanggal);
  if (!noPolisi || !namaSupplier || !tanggal) {
    const [gateRows] = await conn.execute(
      'SELECT no_polisi, nama_supplier, tanggal FROM inbound_gate WHERE id = ? LIMIT 1',
      [recordId]
    );
    if (gateRows.length > 0) {
      noPolisi = noPolisi || gateRows[0].no_polisi;
      namaSupplier = namaSupplier || gateRows[0].nama_supplier;
      tanggal = tanggal || gateRows[0].tanggal;
    }
  }

  await conn.execute(
    `INSERT INTO inbound_followups (
      id, inbound_id, no_polisi, nama_supplier, tanggal, status_fu_seller, updated_at_ms
    ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      recordId,
      recordId,
      noPolisi,
      namaSupplier,
      tanggal,
      hints.statusFuSeller || 'Waiting Feedback',
      Date.now()
    ]
  );
}

async function recomputeFollowupHeaderStatus(conn, recordId, updatedAtMs) {
  const [subRows] = await conn.execute(
    'SELECT is_done, waktu, waktu_done_feedback, pengirim, kolom, catatan, petugas_done_feedback, catatan_done_feedback FROM inbound_followup_submissions WHERE fu_header_id = ? ORDER BY waktu ASC, id ASC',
    [recordId]
  );
  if (subRows.length === 0) return;

  const allDone = subRows.every(s => Boolean(s.is_done));
  const latestDone = subRows.map(s => s.waktu_done_feedback).filter(Boolean).sort().pop() || null;
  const lastSub = subRows[subRows.length - 1];
  const statusFu = allDone ? 'Done Feedback' : 'Waiting Feedback';

  await conn.execute(
    `UPDATE inbound_followups SET
      status_fu_seller = ?,
      kolom_fu_seller = COALESCE(kolom_fu_seller, ?),
      catatan_fu_seller = COALESCE(catatan_fu_seller, ?),
      waktu_fu_seller = COALESCE(waktu_fu_seller, ?),
      petugas_fu_seller = COALESCE(petugas_fu_seller, ?),
      waktu_done_feedback = ?,
      petugas_done_feedback = ?,
      catatan_done_feedback = ?,
      updated_at_ms = ?
     WHERE id = ?`,
    [
      statusFu,
      lastSub.kolom || null,
      lastSub.catatan || null,
      subRows[0].waktu || null,
      subRows[0].pengirim || null,
      allDone ? latestDone : null,
      allDone ? (lastSub.petugas_done_feedback || null) : null,
      allDone ? (lastSub.catatan_done_feedback || null) : null,
      updatedAtMs || Date.now(),
      recordId
    ]
  );
}

export async function getAllFollowups(req, res) {
  try {
    const headers = await query('SELECT * FROM inbound_followups ORDER BY tanggal DESC, updated_at_ms DESC');
    if (headers.length === 0) {
      return res.json({ success: true, data: {} });
    }

    const headerIds = headers.map(h => h.id);
    const subRows = await query(
      `SELECT * FROM inbound_followup_submissions WHERE fu_header_id IN (${headerIds.map(() => '?').join(',')}) ORDER BY waktu ASC, id ASC`,
      headerIds
    );

    const subsByHeader = new Map();
    for (const s of subRows) {
      if (!subsByHeader.has(s.fu_header_id)) subsByHeader.set(s.fu_header_id, []);
      const list = subsByHeader.get(s.fu_header_id);
      list.push(formatSubmissionRow(s, s.fu_header_id, list.length));
    }

    const resultObj = {};
    for (const h of headers) {
      const subs = subsByHeader.get(h.id) || [];
      resultObj[h.id] = {
        id: h.id,
        recordId: h.inbound_id,
        inboundId: h.inbound_id,
        noPolisi: h.no_polisi || '',
        namaSupplier: h.nama_supplier || '',
        tanggal: h.tanggal || '',
        statusFuSeller: h.status_fu_seller || 'PENDING',
        kolomFuSeller: h.kolom_fu_seller || '',
        catatanFuSeller: h.catatan_fu_seller || '',
        waktuFuSeller: h.waktu_fu_seller || '',
        petugasFuSeller: h.petugas_fu_seller || '',
        waktuDoneFeedback: h.waktu_done_feedback || '',
        catatanDoneFeedback: h.catatan_done_feedback || '',
        petugasDoneFeedback: h.petugas_done_feedback || '',
        updatedAtMs: Number(h.updated_at_ms) || undefined,
        fuSellerCase: {
          status: subs.length > 0 && subs.every(s => s.isDone) ? 'DONE' : 'PENDING',
          firstFuAt: h.waktu_fu_seller || (subs[0]?.waktu || ''),
          doneAt: h.waktu_done_feedback || '',
          doneBy: h.petugas_done_feedback || '',
          doneNote: h.catatan_done_feedback || '',
          submissions: subs
        }
      };
    }

    res.json({ success: true, data: resultObj });
  } catch (err) {
    console.error('Error getAllFollowups:', err);
    res.status(500).json({ success: false, message: err.message });
  }
}

export async function getSingleFollowup(req, res) {
  try {
    const { id } = req.params;
    const headers = await query('SELECT * FROM inbound_followups WHERE id = ? OR inbound_id = ? LIMIT 1', [id, id]);
    if (headers.length === 0) {
      return res.status(404).json({ success: false, message: 'Follow-Up tidak ditemukan' });
    }
    const h = headers[0];
    const subRows = await query('SELECT * FROM inbound_followup_submissions WHERE fu_header_id = ? ORDER BY waktu ASC, id ASC', [h.id]);
    const submissions = subRows.map((s, idx) => formatSubmissionRow(s, h.id, idx));

    res.json({
      success: true,
      data: {
        id: h.id,
        recordId: h.inbound_id,
        inboundId: h.inbound_id,
        noPolisi: h.no_polisi || '',
        namaSupplier: h.nama_supplier || '',
        tanggal: h.tanggal || '',
        statusFuSeller: h.status_fu_seller || 'PENDING',
        kolomFuSeller: h.kolom_fu_seller || '',
        catatanFuSeller: h.catatan_fu_seller || '',
        waktuFuSeller: h.waktu_fu_seller || '',
        petugasFuSeller: h.petugas_fu_seller || '',
        waktuDoneFeedback: h.waktu_done_feedback || '',
        catatanDoneFeedback: h.catatan_done_feedback || '',
        petugasDoneFeedback: h.petugas_done_feedback || '',
        updatedAtMs: Number(h.updated_at_ms) || undefined,
        submissions,
        fuSellerCase: {
          status: submissions.length > 0 && submissions.every(s => s.isDone) ? 'DONE' : 'PENDING',
          firstFuAt: h.waktu_fu_seller || (submissions[0]?.waktu || ''),
          doneAt: h.waktu_done_feedback || '',
          doneBy: h.petugas_done_feedback || '',
          doneNote: h.catatan_done_feedback || '',
          submissions
        }
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
}

export async function saveFollowup(req, res) {
  try {
    const fu = req.body || {};
    const id = String(fu.id || fu.recordId || req.params?.id || '').trim();
    if (!id) {
      return res.status(400).json({ success: false, message: 'ID FU wajib diisi' });
    }

    const updatedAtMs = Number(fu.updatedAtMs) || Date.now();

    await withTransaction(async (conn) => {
      await conn.execute(
        `INSERT INTO inbound_followups (
          id, inbound_id, no_polisi, nama_supplier, tanggal, status_fu_seller,
          kolom_fu_seller, catatan_fu_seller, waktu_fu_seller, petugas_fu_seller,
          waktu_done_feedback, catatan_done_feedback, petugas_done_feedback, updated_at_ms
        ) VALUES (
          ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
        ) ON DUPLICATE KEY UPDATE
          no_polisi = COALESCE(VALUES(no_polisi), no_polisi),
          nama_supplier = COALESCE(VALUES(nama_supplier), nama_supplier),
          tanggal = COALESCE(VALUES(tanggal), tanggal),
          status_fu_seller = VALUES(status_fu_seller),
          kolom_fu_seller = VALUES(kolom_fu_seller),
          catatan_fu_seller = VALUES(catatan_fu_seller),
          waktu_fu_seller = VALUES(waktu_fu_seller),
          petugas_fu_seller = VALUES(petugas_fu_seller),
          waktu_done_feedback = VALUES(waktu_done_feedback),
          catatan_done_feedback = VALUES(catatan_done_feedback),
          petugas_done_feedback = VALUES(petugas_done_feedback),
          updated_at_ms = VALUES(updated_at_ms)`,
        [
          id,
          fu.recordId || fu.inboundId || id,
          fu.noPolisi || null,
          fu.namaSupplier || null,
          formatDateOnly(fu.tanggal),
          fu.statusFuSeller || 'PENDING',
          fu.kolomFuSeller || null,
          fu.catatanFuSeller || null,
          formatDateTimeSql(fu.waktuFuSeller),
          fu.petugasFuSeller || null,
          formatDateTimeSql(fu.waktuDoneFeedback),
          fu.catatanDoneFeedback || null,
          fu.petugasDoneFeedback || null,
          updatedAtMs
        ]
      );

      // Pertahankan foto & message photos yang sudah ada jika payload tidak mengirim ulang base64 foto
      const [existingSubRows] = await conn.execute(
        'SELECT id, fotos, messages_json FROM inbound_followup_submissions WHERE fu_header_id = ?',
        [id]
      );
      const existingSubMap = new Map(existingSubRows.map(r => [r.id, r]));

      await conn.execute('DELETE FROM inbound_followup_submissions WHERE fu_header_id = ?', [id]);
      const subs = fu.fuSellerCase?.submissions || fu.submissions;
      if (Array.isArray(subs) && subs.length > 0) {
        for (let idx = 0; idx < subs.length; idx++) {
          const s = subs[idx];
          if (!s) continue;
          const subId = String(s.submissionId || s.ticketId || s.id || `TKT-${idx + 1}`);
          const prev = existingSubMap.get(subId);
          const ticketCode = s.ticketCode || `#TKT-${String(Number(s.ticketNumber) || (idx + 1)).padStart(3, '0')}`;
          const isDone = (s.isDone || s.status === 'DONE' || s.statusSubmission === 'DONE_FEEDBACK') ? 1 : 0;

          let fotosArr = parseJsonArraySafe(s.fotos ?? s.foto);
          if (fotosArr.length === 0 && prev && prev.fotos) {
            fotosArr = parseJsonArraySafe(prev.fotos);
          }

          const prevMsgs = prev ? normalizeMessages(prev.messages_json, subId, id) : [];
          const prevMsgPhotoMap = new Map(prevMsgs.map(pm => [pm.messageId, pm.photos]));
          const normMsgs = normalizeMessages(s.messages, subId, id).map(m => {
            if ((!m.photos || m.photos.length === 0) && prevMsgPhotoMap.has(m.messageId)) {
              const oldPhotos = prevMsgPhotoMap.get(m.messageId) || [];
              if (oldPhotos.length > 0) {
                return { ...m, photos: oldPhotos, photoCount: oldPhotos.length, hasPhotos: true };
              }
            }
            return m;
          });

          const hasFoto = (s.hasFoto || s.hasPhotos || fotosArr.length > 0) ? 1 : 0;
          const fotoCount = fotosArr.length || parseInt(s.fotoCount || s.photoCount, 10) || 0;

          await conn.execute(
            `INSERT INTO inbound_followup_submissions (
              id, fu_header_id, ticket_code, sku_kode, sku_deskripsi, waktu, pengirim, created_by_role,
              kolom, catatan, is_done, waktu_done_feedback, petugas_done_feedback, closed_by_role,
              catatan_done_feedback, has_foto, foto_count, fotos, messages_json
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              subId,
              id,
              ticketCode,
              s.skuKode || null,
              s.skuDeskripsi ? String(s.skuDeskripsi).slice(0, 255) : null,
              formatDateTimeSql(s.timestampStart || s.waktu || s.createdAt),
              s.petugasStart || s.pengirim || s.createdByName || s.createdBy || null,
              s.createdByRole || s.senderRole || null,
              s.kategoriKendala || s.kolom || s.kategori || null,
              s.catatanKasus || s.catatan || s.catatanAwal || null,
              isDone,
              formatDateTimeSql(s.timestampDone || s.waktuDoneFeedback || s.closedAt),
              s.petugasDone || s.petugasDoneFeedback || s.closedByName || s.closedBy || null,
              s.closedByRole || null,
              s.catatanFeedback || s.catatanDoneFeedback || s.closedNote || null,
              hasFoto,
              fotoCount,
              fotosArr.length > 0 ? JSON.stringify(fotosArr) : null,
              normMsgs.length > 0 ? JSON.stringify(normMsgs) : null
            ]
          );
        }
      }
    });

    await sseHub.broadcast({
      fuSellerUpdatedAt: updatedAtMs,
      lastRecordId: id,
      lastAction: 'FU_SELLER_UPDATE'
    });

    res.json({ success: true, message: 'Kasus follow-up berhasil disimpan', id });
  } catch (err) {
    console.error('Error saveFollowup:', err);
    res.status(500).json({ success: false, message: err.message });
  }
}

export async function deleteFollowup(req, res) {
  try {
    const { id } = req.params;
    await withTransaction(async (conn) => {
      await conn.execute('DELETE FROM inbound_followup_submissions WHERE fu_header_id = ?', [id]);
      await conn.execute('DELETE FROM inbound_followups WHERE id = ?', [id]);
    });
    await sseHub.broadcast({
      fuSellerUpdatedAt: Date.now(),
      lastRecordId: id,
      lastAction: 'FU_SELLER_DELETE'
    });
    res.json({ success: true, message: 'Kasus follow-up berhasil dihapus' });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
}

// ============================================================================
// MULTI-TICKET, GROUP CHAT MESSAGES & LAZY PHOTOS ENDPOINTS (DB 11 v1.5.7)
// ============================================================================
export async function getFuTickets(req, res) {
  try {
    const recordId = req.params.id || req.params.recordId;
    const rows = await query(
      'SELECT * FROM inbound_followup_submissions WHERE fu_header_id = ? ORDER BY waktu ASC, id ASC',
      [recordId]
    );
    const ticketsMap = {};
    rows.forEach((s, idx) => {
      const formatted = formatSubmissionRow(s, recordId, idx);
      ticketsMap[formatted.ticketId] = formatted;
    });
    res.json({ success: true, data: ticketsMap });
  } catch (err) {
    console.error('Error getFuTickets:', err);
    res.status(500).json({ success: false, message: err.message });
  }
}

export async function saveFuTicket(req, res) {
  try {
    const recordId = String(req.params.id || req.body?.recordId || '').trim();
    const ticketObj = req.body || {};
    const ticketId = String(req.params.ticketId || ticketObj.ticketId || ticketObj.id || `TKT-${Date.now()}`).trim();
    if (!recordId || !ticketId) {
      return res.status(400).json({ success: false, message: 'recordId dan ticketId wajib diisi' });
    }

    const updatedAtMs = Number(ticketObj.updatedAtMs) || Date.now();

    await withTransaction(async (conn) => {
      await ensureFollowupHeaderExists(conn, recordId, ticketObj);

      const [existingRows] = await conn.execute(
        'SELECT * FROM inbound_followup_submissions WHERE id = ? AND fu_header_id = ? LIMIT 1',
        [ticketId, recordId]
      );
      const existing = existingRows.length > 0 ? existingRows[0] : null;

      let fotosArr = parseJsonArraySafe(ticketObj.foto ?? ticketObj.fotos);
      if (fotosArr.length === 0 && existing && existing.fotos) {
        fotosArr = parseJsonArraySafe(existing.fotos);
      }

      let normMsgs = normalizeMessages(ticketObj.messages, ticketId, recordId);
      if (normMsgs.length === 0 && existing && existing.messages_json) {
        normMsgs = normalizeMessages(existing.messages_json, ticketId, recordId);
      }

      const isDone = Boolean(ticketObj.isDone || ticketObj.status === 'DONE' || ticketObj.statusSubmission === 'DONE_FEEDBACK') ? 1 : 0;
      const ticketCode = ticketObj.ticketCode || existing?.ticket_code || '#TKT-001';
      const hasFoto = (ticketObj.hasFoto || ticketObj.hasPhotos || fotosArr.length > 0) ? 1 : 0;
      const fotoCount = fotosArr.length || parseInt(ticketObj.fotoCount || ticketObj.photoCount, 10) || (existing?.foto_count || 0);

      await conn.execute(
        `INSERT INTO inbound_followup_submissions (
          id, fu_header_id, ticket_code, sku_kode, sku_deskripsi, waktu, pengirim, created_by_role,
          kolom, catatan, is_done, waktu_done_feedback, petugas_done_feedback, closed_by_role,
          catatan_done_feedback, has_foto, foto_count, fotos, messages_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE
          ticket_code = VALUES(ticket_code),
          sku_kode = COALESCE(VALUES(sku_kode), sku_kode),
          sku_deskripsi = COALESCE(VALUES(sku_deskripsi), sku_deskripsi),
          waktu = COALESCE(VALUES(waktu), waktu),
          pengirim = COALESCE(VALUES(pengirim), pengirim),
          created_by_role = COALESCE(VALUES(created_by_role), created_by_role),
          kolom = COALESCE(VALUES(kolom), kolom),
          catatan = COALESCE(VALUES(catatan), catatan),
          is_done = VALUES(is_done),
          waktu_done_feedback = VALUES(waktu_done_feedback),
          petugas_done_feedback = VALUES(petugas_done_feedback),
          closed_by_role = VALUES(closed_by_role),
          catatan_done_feedback = VALUES(catatan_done_feedback),
          has_foto = GREATEST(has_foto, VALUES(has_foto)),
          foto_count = GREATEST(foto_count, VALUES(foto_count)),
          fotos = COALESCE(VALUES(fotos), fotos),
          messages_json = COALESCE(VALUES(messages_json), messages_json)`,
        [
          ticketId,
          recordId,
          ticketCode,
          ticketObj.skuKode || null,
          ticketObj.skuDeskripsi ? String(ticketObj.skuDeskripsi).slice(0, 255) : null,
          formatDateTimeSql(ticketObj.timestampStart || ticketObj.waktu || ticketObj.createdAt),
          ticketObj.petugasStart || ticketObj.pengirim || ticketObj.createdByName || ticketObj.createdBy || null,
          ticketObj.createdByRole || ticketObj.senderRole || null,
          ticketObj.kategoriKendala || ticketObj.kolom || null,
          ticketObj.catatanKasus || ticketObj.catatan || ticketObj.catatanAwal || null,
          isDone,
          formatDateTimeSql(ticketObj.timestampDone || ticketObj.waktuDoneFeedback || ticketObj.closedAt),
          ticketObj.petugasDone || ticketObj.petugasDoneFeedback || ticketObj.closedByName || ticketObj.closedBy || null,
          ticketObj.closedByRole || null,
          ticketObj.catatanFeedback || ticketObj.catatanDoneFeedback || ticketObj.closedNote || null,
          hasFoto,
          fotoCount,
          fotosArr.length > 0 ? JSON.stringify(fotosArr) : null,
          normMsgs.length > 0 ? JSON.stringify(normMsgs) : null
        ]
      );

      await recomputeFollowupHeaderStatus(conn, recordId, updatedAtMs);
    });

    await sseHub.broadcast({
      fuSellerUpdatedAt: updatedAtMs,
      lastRecordId: recordId,
      lastAction: 'FU_TICKET_SAVE'
    });

    res.json({ success: true, message: 'Ticket FU berhasil disimpan', id: ticketId, ticketId, recordId });
  } catch (err) {
    console.error('Error saveFuTicket:', err);
    res.status(500).json({ success: false, message: err.message });
  }
}

export async function getFuMessages(req, res) {
  try {
    const recordId = req.params.id || req.params.recordId;
    const ticketIdFilter = req.params.ticketId || req.query.ticketId || '';

    const sql = ticketIdFilter
      ? 'SELECT * FROM inbound_followup_submissions WHERE fu_header_id = ? AND id = ? ORDER BY waktu ASC'
      : 'SELECT * FROM inbound_followup_submissions WHERE fu_header_id = ? ORDER BY waktu ASC, id ASC';
    const params = ticketIdFilter ? [recordId, ticketIdFilter] : [recordId];
    const rows = await query(sql, params);

    const byTicketMap = {};
    rows.forEach((s, idx) => {
      const formatted = formatSubmissionRow(s, recordId, idx);
      const msgMap = {};
      for (const m of formatted.messages) {
        msgMap[m.messageId] = m;
      }
      byTicketMap[formatted.ticketId] = msgMap;
    });

    if (ticketIdFilter) {
      return res.json({ success: true, data: byTicketMap[ticketIdFilter] || {} });
    }
    res.json({ success: true, data: byTicketMap });
  } catch (err) {
    console.error('Error getFuMessages:', err);
    res.status(500).json({ success: false, message: err.message });
  }
}

export async function saveFuMessage(req, res) {
  try {
    const recordId = String(req.params.id || req.body?.recordId || '').trim();
    const msgBody = req.body || {};
    const ticketId = String(req.params.ticketId || msgBody.ticketId || '').trim();
    const msgId = String(req.params.msgId || msgBody.messageId || msgBody.id || `MSG-${Date.now()}`).trim();

    if (!recordId || !ticketId) {
      return res.status(400).json({ success: false, message: 'recordId dan ticketId wajib diisi' });
    }

    const msgText = String(msgBody.messageText ?? msgBody.text ?? msgBody.catatan ?? '');
    const photos = parseJsonArraySafe(msgBody.photos);
    const createdAtMs = Number(msgBody.createdAtMs) || Date.now();
    const normalizedMsg = {
      id: msgId,
      messageId: msgId,
      ticketId,
      recordId,
      senderName: String(msgBody.senderName || msgBody.pengirim || 'Petugas'),
      senderUsername: String(msgBody.senderUsername || ''),
      senderRole: String(msgBody.senderRole || 'QC Inbound'),
      text: msgText,
      messageText: msgText,
      hasPhotos: Boolean(msgBody.hasPhotos || photos.length > 0),
      photoCount: photos.length || Number(msgBody.photoCount) || 0,
      photos,
      createdAt: String(msgBody.createdAt || msgBody.waktu || ''),
      createdAtMs,
      isSystemEvent: Boolean(msgBody.isSystemEvent),
      eventType: String(msgBody.eventType || '')
    };

    await withTransaction(async (conn) => {
      await ensureFollowupHeaderExists(conn, recordId, msgBody);

      const [subRows] = await conn.execute(
        'SELECT * FROM inbound_followup_submissions WHERE id = ? AND fu_header_id = ? LIMIT 1',
        [ticketId, recordId]
      );

      let existingMsgs = [];
      if (subRows.length === 0) {
        await conn.execute(
          `INSERT INTO inbound_followup_submissions (
            id, fu_header_id, ticket_code, waktu, pengirim, created_by_role, kolom, catatan, is_done, has_foto, foto_count, messages_json
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`,
          [
            ticketId,
            recordId,
            '#TKT-001',
            formatDateTimeSql(normalizedMsg.createdAt) || formatDateTimeSql(new Date()),
            normalizedMsg.senderName,
            normalizedMsg.senderRole,
            'LAINNYA',
            msgText || '-',
            normalizedMsg.hasPhotos ? 1 : 0,
            normalizedMsg.photoCount,
            JSON.stringify([normalizedMsg])
          ]
        );
      } else {
        const s = subRows[0];
        existingMsgs = normalizeMessages(s.messages_json, ticketId, recordId);
        const existingIdx = existingMsgs.findIndex(m => m.messageId === msgId);
        if (existingIdx >= 0) {
          const prev = existingMsgs[existingIdx];
          if ((!normalizedMsg.photos || normalizedMsg.photos.length === 0) && Array.isArray(prev.photos) && prev.photos.length > 0) {
            normalizedMsg.photos = prev.photos;
            normalizedMsg.photoCount = prev.photos.length;
            normalizedMsg.hasPhotos = true;
          }
          existingMsgs[existingIdx] = normalizedMsg;
        } else {
          existingMsgs.push(normalizedMsg);
        }
        existingMsgs.sort((a, b) => (a.createdAtMs || 0) - (b.createdAtMs || 0));

        await conn.execute(
          `UPDATE inbound_followup_submissions
           SET messages_json = ?,
               has_foto = GREATEST(has_foto, ?)
           WHERE id = ? AND fu_header_id = ?`,
          [JSON.stringify(existingMsgs), normalizedMsg.hasPhotos ? 1 : 0, ticketId, recordId]
        );
      }

      await conn.execute(
        'UPDATE inbound_followups SET updated_at_ms = ? WHERE id = ?',
        [Date.now(), recordId]
      );
    });

    await sseHub.broadcast({
      fuSellerUpdatedAt: Date.now(),
      lastRecordId: recordId,
      lastAction: 'FU_MESSAGE_SAVE'
    });

    res.json({ success: true, message: 'Pesan chat FU berhasil disimpan', id: msgId, messageId: msgId, data: normalizedMsg });
  } catch (err) {
    console.error('Error saveFuMessage:', err);
    res.status(500).json({ success: false, message: err.message });
  }
}

export async function getFuPhotos(req, res) {
  try {
    const recordId = req.params.id || req.params.recordId;
    const rows = await query(
      'SELECT id, fotos, messages_json FROM inbound_followup_submissions WHERE fu_header_id = ? ORDER BY waktu ASC, id ASC',
      [recordId]
    );
    const photosMap = {};
    for (const s of rows) {
      const subFotos = parseJsonArraySafe(s.fotos);
      if (subFotos.length > 0) {
        photosMap[s.id] = subFotos;
      }
      const msgs = normalizeMessages(s.messages_json, s.id, recordId);
      for (const m of msgs) {
        if (Array.isArray(m.photos) && m.photos.length > 0) {
          if (!photosMap.msgPhotos) photosMap.msgPhotos = {};
          if (!photosMap.msgPhotos[s.id]) photosMap.msgPhotos[s.id] = {};
          photosMap.msgPhotos[s.id][m.messageId] = m.photos;
        }
      }
    }
    res.json({ success: true, data: photosMap });
  } catch (err) {
    console.error('Error getFuPhotos:', err);
    res.status(500).json({ success: false, message: err.message });
  }
}

export async function saveFuPhotos(req, res) {
  try {
    const recordId = String(req.params.id || req.body?.recordId || '').trim();
    const payload = req.body || {};
    if (!recordId) {
      return res.status(400).json({ success: false, message: 'recordId wajib diisi' });
    }

    await withTransaction(async (conn) => {
      for (const [key, val] of Object.entries(payload)) {
        if (key === 'msgPhotos' && val && typeof val === 'object') {
          for (const [tktId, msgMap] of Object.entries(val)) {
            if (!msgMap || typeof msgMap !== 'object') continue;
            const [subRows] = await conn.execute(
              'SELECT messages_json FROM inbound_followup_submissions WHERE id = ? AND fu_header_id = ? LIMIT 1',
              [tktId, recordId]
            );
            if (subRows.length === 0) continue;
            const msgs = normalizeMessages(subRows[0].messages_json, tktId, recordId);
            let changed = false;
            for (const m of msgs) {
              if (Array.isArray(msgMap[m.messageId]) && msgMap[m.messageId].length > 0) {
                m.photos = msgMap[m.messageId];
                m.photoCount = m.photos.length;
                m.hasPhotos = true;
                changed = true;
              }
            }
            if (changed) {
              await conn.execute(
                'UPDATE inbound_followup_submissions SET messages_json = ?, has_foto = 1 WHERE id = ? AND fu_header_id = ?',
                [JSON.stringify(msgs), tktId, recordId]
              );
            }
          }
        } else if (Array.isArray(val)) {
          await conn.execute(
            'UPDATE inbound_followup_submissions SET fotos = ?, has_foto = ?, foto_count = ? WHERE id = ? AND fu_header_id = ?',
            [val.length > 0 ? JSON.stringify(val) : null, val.length > 0 ? 1 : 0, val.length, key, recordId]
          );
        }
      }
      await conn.execute('UPDATE inbound_followups SET updated_at_ms = ? WHERE id = ?', [Date.now(), recordId]);
    });

    await sseHub.broadcast({
      fuSellerUpdatedAt: Date.now(),
      lastRecordId: recordId,
      lastAction: 'FU_PHOTOS_SAVE'
    });

    res.json({ success: true, message: 'Foto FU berhasil disimpan', id: recordId });
  } catch (err) {
    console.error('Error saveFuPhotos:', err);
    res.status(500).json({ success: false, message: err.message });
  }
}
