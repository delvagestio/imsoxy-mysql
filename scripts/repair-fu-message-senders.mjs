import { fileURLToPath } from 'node:url';
import path from 'node:path';
import pool, { query, withTransaction } from '../server/config/database.js';

function parseJsonArraySafe(raw) {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw.filter(Boolean);
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    try {
      const parsed = JSON.parse(trimmed);
      return Array.isArray(parsed) ? parsed.filter(Boolean) : [];
    } catch {
      return [];
    }
  }
  return [];
}

function normalizeTextForMatch(str) {
  return String(str || '').replace(/\s+/g, ' ').trim();
}

function parseWibOrIsoToMs(raw, fallbackMs = 0) {
  if (Number(fallbackMs) > 0) return Number(fallbackMs);
  if (raw instanceof Date) return raw.getTime();
  const s = String(raw || '').trim();
  if (!s) return 0;
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(s)) {
    const parsed = Date.parse(`${s.replace(' ', 'T')}+07:00`);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  const parsed = Date.parse(s);
  return Number.isFinite(parsed) ? parsed : 0;
}

function parseUtcOrDateToMs(raw) {
  if (raw instanceof Date) return raw.getTime();
  const s = String(raw || '').trim();
  if (!s) return 0;
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(s)) {
    const parsed = Date.parse(`${s.replace(' ', 'T')}Z`);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  const parsed = Date.parse(s);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function parseFuChatNotification(notif) {
  if (!notif || String(notif.type || '').toUpperCase() !== 'FU_CHAT') return null;
  const msg = String(notif.message || '');
  const m = msg.match(/^(.+?)\s*\(([^()]+)\):\s*([\s\S]*)$/);
  if (!m) return null;
  return {
    id: String(notif.id || ''),
    title: String(notif.title || ''),
    senderName: m[1].trim(),
    senderRole: m[2].trim(),
    snippet: normalizeTextForMatch(m[3]),
    createdAtMs: parseUtcOrDateToMs(notif.created_at),
  };
}

function buildUserResolver(users = []) {
  const byUsername = new Map();
  const byFullName = new Map();
  for (const u of users) {
    if (!u) continue;
    const uname = String(u.username || '').trim();
    const fname = String(u.full_name || u.fullName || '').trim();
    const role = String(u.role || '').trim();
    const entry = { username: uname, fullName: fname || uname, role };
    if (uname) byUsername.set(uname.toLowerCase(), entry);
    if (fname) byFullName.set(fname.toLowerCase(), entry);
  }

  return function resolveIdentity(nameOrUsername, preferredRole = '') {
    const clean = String(nameOrUsername || '').trim();
    const key = clean.toLowerCase();
    const hit = byUsername.get(key) || byFullName.get(key) || null;
    if (hit) {
      return {
        senderName: hit.fullName || clean || 'Petugas',
        senderUsername: hit.username,
        senderRole: String(preferredRole || hit.role || 'QC Inbound').trim(),
      };
    }
    return {
      senderName: clean || 'Petugas',
      senderUsername: '',
      senderRole: String(preferredRole || 'QC Inbound').trim(),
    };
  };
}

/**
 * Rekonstruksi murni pengirim asli pada array pesan JSON milik 1 tiket Follow-Up.
 * Urutan prioritas sumber kebenaran:
 * 1. Pesan pembuka tiket -> submission.pengirim + submission.created_by_role + lookup users.
 * 2. Pesan penutup/sistem -> submission.petugas_done_feedback + submission.closed_by_role + lookup users.
 * 3. Pesan balasan -> log activity_notifications type='FU_CHAT' milik record_id & ticket_code terkait + lookup users.
 */
export function reconstructTicketMessages({ submission, notifications = [], users = [] }) {
  const msgs = parseJsonArraySafe(submission?.messages_json);
  const resolveIdentity = buildUserResolver(users);
  const ticketCode = String(submission?.ticket_code || '').trim();

  const chatNotifs = notifications
    .map(parseFuChatNotification)
    .filter(Boolean)
    .filter((n) => !ticketCode || !n.title || n.title.includes(ticketCode));
  const usedNotifIds = new Set();

  const changes = [];
  const updatedMessages = msgs.map((m, idx) => {
    const rawText = String(m.messageText ?? m.text ?? '');
    const normText = normalizeTextForMatch(rawText);
    const snippet70 = normalizeTextForMatch(rawText.trim().slice(0, 70));
    const isCreate =
      m.eventType === 'CREATE_TICKET' ||
      String(m.messageId || m.id || '').startsWith('MSG-INIT-') ||
      /^\[#TKT-\d+\s+DIBUKA\s*-/i.test(rawText);
    const isClose = Boolean(
      m.isSystemEvent ||
        m.eventType === 'CLOSE_TICKET' ||
        /^\[?TICKET CLOSED|^DONE FEEDBACK/i.test(rawText)
    );

    let nextSenderName = String(m.senderName || m.pengirim || 'Petugas').trim();
    let nextSenderUsername = String(m.senderUsername || '').trim();
    let nextSenderRole = String(m.senderRole || 'QC Inbound').trim();
    let source = 'unchanged';

    const creatorRaw = String(submission?.pengirim || '').trim();
    const closerRaw = String(submission?.petugas_done_feedback || '').trim();

    if (isCreate && creatorRaw && creatorRaw !== '-') {
      const resolved = resolveIdentity(creatorRaw, submission.created_by_role || m.senderRole);
      nextSenderName = resolved.senderName;
      nextSenderUsername = resolved.senderUsername || nextSenderUsername;
      nextSenderRole = resolved.senderRole;
      source = 'ticket_creator';
    } else if (isClose && closerRaw && closerRaw !== '-') {
      const resolved = resolveIdentity(closerRaw, submission.closed_by_role || m.senderRole);
      nextSenderName = resolved.senderName;
      nextSenderUsername = resolved.senderUsername || nextSenderUsername;
      nextSenderRole = resolved.senderRole;
      source = 'ticket_closer';
    } else if (isClose) {
      const resolved = resolveIdentity(nextSenderUsername || nextSenderName, nextSenderRole);
      if (resolved.senderUsername) {
        nextSenderName = resolved.senderName;
        nextSenderUsername = resolved.senderUsername;
        source = 'users_lookup';
      }
    } else {
      const msgTimeMs = parseWibOrIsoToMs(m.createdAt || m.waktu, m.createdAtMs);
      const candidates = chatNotifs.filter((n) => {
        if (usedNotifIds.has(n.id)) return false;
        if (normText === '[Lampiran Foto Bukti]') {
          return n.snippet === 'Mengirim foto bukti';
        }
        return n.snippet && (snippet70 === n.snippet || normText.startsWith(n.snippet));
      });

      if (candidates.length > 0) {
        candidates.sort((a, b) => {
          const diffA = msgTimeMs > 0 && a.createdAtMs > 0 ? Math.abs(msgTimeMs - a.createdAtMs) : 0;
          const diffB = msgTimeMs > 0 && b.createdAtMs > 0 ? Math.abs(msgTimeMs - b.createdAtMs) : 0;
          return diffA - diffB;
        });
        const best = candidates[0];
        usedNotifIds.add(best.id);
        const resolved = resolveIdentity(best.senderName, best.senderRole);
        nextSenderName = resolved.senderName;
        nextSenderUsername = resolved.senderUsername || nextSenderUsername;
        nextSenderRole = best.senderRole || resolved.senderRole;
        source = `fu_chat_notif:${best.id}`;
      } else {
        const resolved = resolveIdentity(nextSenderUsername || nextSenderName, nextSenderRole);
        if (resolved.senderUsername) {
          nextSenderName = resolved.senderName;
          nextSenderUsername = resolved.senderUsername;
          source = 'users_lookup';
        }
      }
    }

    const oldSenderName = String(m.senderName || '');
    const oldSenderUsername = String(m.senderUsername || '');
    const oldSenderRole = String(m.senderRole || '');

    if (
      nextSenderName !== oldSenderName ||
      nextSenderUsername !== oldSenderUsername ||
      nextSenderRole !== oldSenderRole
    ) {
      changes.push({
        index: idx,
        messageId: String(m.messageId || m.id || `MSG-${idx + 1}`),
        snippet: normText.slice(0, 60),
        oldSenderName,
        oldSenderUsername,
        oldSenderRole,
        newSenderName: nextSenderName,
        newSenderUsername: nextSenderUsername,
        newSenderRole: nextSenderRole,
        source,
      });
    }

    return {
      ...m,
      senderName: nextSenderName,
      senderUsername: nextSenderUsername,
      senderRole: nextSenderRole,
      ...(isCreate && !m.eventType ? { eventType: 'CREATE_TICKET' } : {}),
    };
  });

  return {
    changed: changes.length > 0,
    changes,
    updatedMessages,
  };
}

async function runCli() {
  const applyMode = process.argv.includes('--apply');
  const modeLabel = applyMode ? 'APPLY' : 'DRY-RUN';

  const [submissions, notifications, users] = await Promise.all([
    query(
      `SELECT s.*, f.no_polisi
       FROM inbound_followup_submissions s
       LEFT JOIN inbound_followups f ON f.id = s.fu_header_id
       WHERE s.messages_json IS NOT NULL
       ORDER BY s.waktu DESC`
    ),
    query(
      `SELECT id, type, title, message, record_id, created_at
       FROM activity_notifications
       WHERE type = 'FU_CHAT'
       ORDER BY created_at ASC`
    ),
    query('SELECT username, full_name, role FROM users'),
  ]);

  const notifsByRecord = new Map();
  for (const n of notifications) {
    const key = String(n.record_id || '').trim();
    if (!key) continue;
    if (!notifsByRecord.has(key)) notifsByRecord.set(key, []);
    notifsByRecord.get(key).push(n);
  }

  const pendingUpdates = [];
  for (const sub of submissions) {
    const recNotifs = notifsByRecord.get(String(sub.fu_header_id || '').trim()) || [];
    const res = reconstructTicketMessages({ submission: sub, notifications: recNotifs, users });
    if (res.changed) {
      pendingUpdates.push({ sub, ...res });
    }
  }

  console.log(`[${modeLabel}] Diperiksa ${submissions.length} tiket | Perlu pemulihan: ${pendingUpdates.length} tiket`);
  for (const item of pendingUpdates) {
    console.log(
      `\n- Tiket ${item.sub.ticket_code || item.sub.id} (${item.sub.no_polisi || item.sub.fu_header_id}) [${item.changes.length} pesan berubah]:`
    );
    for (const c of item.changes) {
      console.log(
        `  [${c.index + 1}] "${c.snippet}" | ${c.oldSenderName} (${c.oldSenderRole}) -> ${c.newSenderName} [@${c.newSenderUsername}] (${c.newSenderRole}) [${c.source}]`
      );
    }
  }

  if (applyMode && pendingUpdates.length > 0) {
    const nowMs = Date.now();
    await withTransaction(async (conn) => {
      const touchedHeaders = new Set();
      for (const item of pendingUpdates) {
        await conn.execute(
          'UPDATE inbound_followup_submissions SET messages_json = ? WHERE id = ? AND fu_header_id = ?',
          [JSON.stringify(item.updatedMessages), item.sub.id, item.sub.fu_header_id]
        );
        touchedHeaders.add(item.sub.fu_header_id);
      }
      for (const hdrId of touchedHeaders) {
        await conn.execute('UPDATE inbound_followups SET updated_at_ms = ? WHERE id = ?', [nowMs, hdrId]);
      }
      await conn.execute(
        `INSERT INTO system_meta_sync (module, updated_at_ms, last_action)
         VALUES ('FU_SELLER', ?, 'FU_HISTORY_REPAIR')
         ON DUPLICATE KEY UPDATE updated_at_ms = VALUES(updated_at_ms), last_action = VALUES(last_action)`,
        [nowMs]
      ).catch(() => null);
    });
    console.log(`\n[APPLY] Berhasil memulihkan ${pendingUpdates.length} tiket di database.`);
  } else if (!applyMode) {
    console.log('\n[DRY-RUN] Tidak ada perubahan ditulis ke database. Jalankan dengan --apply setelah persetujuan.');
  }
}

const isDirectCli = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isDirectCli) {
  runCli()
    .catch((err) => {
      console.error('[ERROR]', err);
      process.exitCode = 1;
    })
    .finally(() => pool.end().catch(() => {}));
}
