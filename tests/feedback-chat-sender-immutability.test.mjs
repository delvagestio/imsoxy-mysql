import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import pool from '../server/config/database.js';
import sseHub from '../server/sse/sseHub.js';
import {
  createSaveFuMessageHandler,
  mergePreservingExistingMessages,
  resolveAuthenticatedSender,
} from '../server/controllers/fuController.js';
import { reconstructTicketMessages } from '../scripts/repair-fu-message-senders.mjs';

after(async () => {
  sseHub.close();
  await pool.end().catch(() => {});
});

function makeMockRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
}

test('mergePreservingExistingMessages mempertahankan pengirim asli dan menggabungkan lampiran foto baru', () => {
  const prev = [
    {
      id: 'MSG-1',
      messageId: 'MSG-1',
      ticketId: 'TKT-1',
      recordId: 'INB-1',
      senderName: 'HARI YUDISTIRA',
      senderUsername: 'WHBKS1213STIRA',
      senderRole: 'QC Inbound',
      text: 'Barang gift expired dekat',
      createdAt: '2026-12-10 15:26:03',
      createdAtMs: 1000,
      isSystemEvent: false,
      eventType: 'CREATE_TICKET',
      photos: [],
    },
    {
      id: 'MSG-2',
      messageId: 'MSG-2',
      ticketId: 'TKT-1',
      recordId: 'INB-1',
      senderName: 'Admin Inbound TNT',
      senderUsername: 'admininboundtnt',
      senderRole: 'Seller',
      text: 'Tolong kirim foto lebih jelas',
      createdAt: '2026-12-10 15:39:51',
      createdAtMs: 2000,
      isSystemEvent: false,
      photos: [],
    },
  ];

  // Simulasi client mengirim payload yang mencoba menimpa pengirim pesan lama + satu balasan baru
  const incoming = [
    {
      id: 'MSG-1',
      messageId: 'MSG-1',
      senderName: 'admininboundtnt',
      senderUsername: 'admininboundtnt',
      senderRole: 'Seller',
      text: 'DIUBAH',
      createdAt: '2026-12-10 15:50:00',
      createdAtMs: 9999,
      photos: ['data:image/jpeg;base64,ABC'],
    },
    {
      id: 'MSG-3',
      messageId: 'MSG-3',
      senderName: 'HARI YUDISTIRA',
      senderUsername: 'WHBKS1213STIRA',
      senderRole: 'QC Inbound',
      text: 'Ini foto jelasnya',
      createdAt: '2026-12-10 15:42:34',
      createdAtMs: 3000,
    },
  ];

  const merged = mergePreservingExistingMessages(prev, incoming, 'TKT-1', 'INB-1');
  assert.equal(merged.length, 3);
  assert.equal(merged[0].messageId, 'MSG-1');
  assert.equal(merged[0].senderName, 'HARI YUDISTIRA');
  assert.equal(merged[0].senderUsername, 'WHBKS1213STIRA');
  assert.equal(merged[0].senderRole, 'QC Inbound');
  assert.equal(merged[0].text, 'Barang gift expired dekat');
  assert.equal(merged[0].eventType, 'CREATE_TICKET');
  assert.deepEqual(merged[0].photos, ['data:image/jpeg;base64,ABC']);

  // MSG-2 tidak dikirim client (stale) tetap bertahan
  assert.equal(merged[1].messageId, 'MSG-2');
  assert.equal(merged[1].senderName, 'Admin Inbound TNT');

  // MSG-3 baru tersisip berurutan
  assert.equal(merged[2].messageId, 'MSG-3');
  assert.equal(merged[2].senderName, 'HARI YUDISTIRA');
});

test('saveFuMessage menyelesaikan Nama Lengkap dari tabel users dan menolak penimpaan saat balasan multi-user', async () => {
  const users = [
    { username: 'WHBKS1213STIRA', full_name: 'HARI YUDISTIRA', role: 'QC Inbound' },
    { username: 'admininboundtnt', full_name: 'Admin Inbound TNT', role: 'Seller' },
  ];
  const fuHeaders = new Map([
    ['INB-2435', { id: 'INB-2435', inbound_id: 'INB-2435', status_fu_seller: 'Waiting Feedback' }],
  ]);
  const subRows = new Map([
    [
      'TKT-1',
      {
        id: 'TKT-1',
        fu_header_id: 'INB-2435',
        ticket_code: '#TKT-001',
        pengirim: 'HARI YUDISTIRA',
        created_by_role: 'QC Inbound',
        is_done: 0,
        messages_json: null,
      },
    ],
  ]);

  const mockConn = {
    async execute(sql, params = []) {
      if (sql.includes('FROM inbound_followups WHERE')) {
        const h = fuHeaders.get(params[0]);
        return [h ? [h] : []];
      }
      if (sql.includes('FROM inbound_followup_submissions WHERE')) {
        const s = subRows.get(params[0]);
        return [s ? [s] : []];
      }
      if (sql.includes('FROM users WHERE LOWER(username)')) {
        const u = users.find((x) => x.username.toLowerCase() === String(params[0] || '').toLowerCase());
        return [u ? [u] : []];
      }
      if (sql.startsWith('UPDATE inbound_followup_submissions')) {
        const s = subRows.get(params[2]);
        if (s) s.messages_json = params[0];
        return [{ affectedRows: 1 }];
      }
      return [{ affectedRows: 1 }];
    },
  };

  const handler = createSaveFuMessageHandler({
    withTransaction: async (fn) => fn(mockConn),
    sseHub: { broadcast: async () => {} },
    recordAuditLog: async () => {},
  });

  // 1. QC mengirim pesan pembuka
  const r1 = makeMockRes();
  await handler(
    {
      params: { id: 'INB-2435', ticketId: 'TKT-1', msgId: 'MSG-OPEN' },
      authUser: { username: 'WHBKS1213STIRA', role: 'QC Inbound' },
      body: { text: 'Barang gift expired dekat', createdAtMs: 1000 },
    },
    r1
  );
  assert.equal(r1.statusCode, 200);
  assert.equal(r1.body.data.senderName, 'HARI YUDISTIRA');
  assert.equal(r1.body.data.senderUsername, 'WHBKS1213STIRA');

  // 2. Seller membalas sekaligus memicu replay PUT pesan lama MSG-OPEN (simulasi compat batch)
  const rReplay = makeMockRes();
  await handler(
    {
      params: { id: 'INB-2435', ticketId: 'TKT-1', msgId: 'MSG-OPEN' },
      authUser: { username: 'admininboundtnt', role: 'Seller' },
      body: { text: 'Barang gift expired dekat', createdAtMs: 1000 },
    },
    rReplay
  );
  assert.equal(rReplay.statusCode, 200);

  const r2 = makeMockRes();
  await handler(
    {
      params: { id: 'INB-2435', ticketId: 'TKT-1', msgId: 'MSG-REPLY-1' },
      authUser: { username: 'admininboundtnt', role: 'Seller' },
      body: { text: 'Boleh minta fotonya yang jelas?', createdAtMs: 2000 },
    },
    r2
  );
  assert.equal(r2.statusCode, 200);

  // 3. Verifikasi kedua pesan mempertahankan pengirim asli & Nama Lengkap masing-masing
  const storedMsgs = JSON.parse(subRows.get('TKT-1').messages_json);
  assert.equal(storedMsgs.length, 2);
  assert.equal(storedMsgs[0].senderName, 'HARI YUDISTIRA');
  assert.equal(storedMsgs[0].senderUsername, 'WHBKS1213STIRA');
  assert.equal(storedMsgs[0].senderRole, 'QC Inbound');
  assert.equal(storedMsgs[1].senderName, 'Admin Inbound TNT');
  assert.equal(storedMsgs[1].senderUsername, 'admininboundtnt');
  assert.equal(storedMsgs[1].senderRole, 'Seller');

  const resolvedFallback = await resolveAuthenticatedSender(null, { authUser: { username: 'budi', role: 'QC Inbound' } }, { senderName: 'Budi Santoso' });
  assert.equal(resolvedFallback.senderName, 'Budi Santoso');
  assert.equal(resolvedFallback.senderUsername, 'budi');
});

test('reconstructTicketMessages memulihkan pengirim pesan tiket B 2435 KME dari pembuat tiket dan log FU_CHAT', () => {
  const users = [
    { username: 'WHBKS1213STIRA', full_name: 'HARI YUDISTIRA', role: 'QC Inbound' },
    { username: 'admininboundtnt', full_name: 'Admin Inbound TNT', role: 'Seller' },
  ];
  const submission = {
    id: 'TKT-1796891163700-11l6',
    fu_header_id: 'INB-1796890566129',
    ticket_code: '#TKT-001',
    pengirim: 'HARI YUDISTIRA',
    created_by_role: 'QC Inbound',
    petugas_done_feedback: 'admininboundtnt',
    closed_by_role: 'Seller',
    messages_json: JSON.stringify([
      {
        messageId: 'MSG-1',
        senderName: 'admininboundtnt',
        senderUsername: 'admininboundtnt',
        senderRole: 'Seller',
        text: '[#TKT-001 DIBUKA - BARANG NED (EXPIRED <=18 BULAN)]\nBARANG GIFT',
        createdAt: '2026-12-10 15:26:03',
      },
      {
        messageId: 'MSG-2',
        senderName: 'admininboundtnt',
        senderUsername: 'admininboundtnt',
        senderRole: 'Seller',
        text: 'boleh minta fotonya yg jelas ga ka',
        createdAt: '2026-12-10 15:39:51',
      },
      {
        messageId: 'MSG-3',
        senderName: 'admininboundtnt',
        senderUsername: 'admininboundtnt',
        senderRole: 'Seller',
        text: 'Ini kak jelas ngga fotonya',
        createdAt: '2026-12-10 15:42:34',
      },
      {
        messageId: 'MSG-4',
        senderName: 'admininboundtnt',
        senderUsername: 'admininboundtnt',
        senderRole: 'Seller',
        text: '[Lampiran Foto Bukti]',
        createdAt: '2026-12-10 15:43:02',
      },
      {
        messageId: 'MSG-CLOSE-PLACEHOLDER',
        senderName: 'Admin/Seller',
        senderRole: 'Admin Inbound',
        text: 'DONE FEEDBACK / TICKET CLOSED',
        isSystemEvent: true,
        eventType: 'CLOSE_TICKET',
      },
    ]),
  };
  const notifications = [
    {
      id: 'n1',
      type: 'FU_CHAT',
      title: 'Pesan Baru #TKT-001 (B 2435 KME)',
      message: 'Admin Inbound TNT (Seller): boleh minta fotonya yg jelas ga ka',
      created_at: '2026-12-10 08:39:51',
    },
    {
      id: 'n2',
      type: 'FU_CHAT',
      title: 'Pesan Baru #TKT-001 (B 2435 KME)',
      message: 'HARI YUDISTIRA (QC Inbound): Ini kak jelas ngga fotonya',
      created_at: '2026-12-10 08:42:34',
    },
    {
      id: 'n3',
      type: 'FU_CHAT',
      title: 'Pesan Baru #TKT-001 (B 2435 KME)',
      message: 'HARI YUDISTIRA (QC Inbound): Mengirim foto bukti',
      created_at: '2026-12-10 08:43:02',
    },
  ];

  // Simulasikan petugas_done_feedback '-' tidak menimpa senderName 'Admin/Seller'
  const result = reconstructTicketMessages({
    submission: { ...submission, petugas_done_feedback: '-' },
    notifications,
    users,
  });
  assert.equal(result.changed, true);
  assert.equal(result.updatedMessages[0].senderName, 'HARI YUDISTIRA');
  assert.equal(result.updatedMessages[0].senderUsername, 'WHBKS1213STIRA');
  assert.equal(result.updatedMessages[0].senderRole, 'QC Inbound');
  assert.equal(result.updatedMessages[1].senderName, 'Admin Inbound TNT');
  assert.equal(result.updatedMessages[1].senderUsername, 'admininboundtnt');
  assert.equal(result.updatedMessages[2].senderName, 'HARI YUDISTIRA');
  assert.equal(result.updatedMessages[2].senderUsername, 'WHBKS1213STIRA');
  assert.equal(result.updatedMessages[2].senderRole, 'QC Inbound');
  assert.equal(result.updatedMessages[3].senderName, 'HARI YUDISTIRA');
  assert.equal(result.updatedMessages[3].senderUsername, 'WHBKS1213STIRA');
  assert.equal(result.updatedMessages[4].senderName, 'Admin/Seller');
});
