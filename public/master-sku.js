/**
 * MODUL 7: MASTER SKU & WAREHOUSE SETUP (v1.5.7 - Master SKU Module)
 * Aplikasi : Inbound Management System - Oxygen Commerce Warehouse
 * Created by Delva Gestio • Powered by AI
 */

function skuEscapeHtml(value) {
  if (typeof oxyEscapeHtml === 'function') return oxyEscapeHtml(value);
  return String(value == null ? '' : value).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

function skuEscapeJsAttr(value) {
  if (typeof oxyEscapeJsAttr === 'function') return oxyEscapeJsAttr(value);
  return String(value == null ? '' : value)
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

let masterSkuCurrentPage = 1;
let masterSkuPageSize = 500;
let masterSkuEditOriginalKey = '';
let masterSkuEditOriginalId = '';

function getMasterSkuCompositeKey(kodeSku, skuDeskripsi = '', skuVarian = '') {
  const cleanSku = String(kodeSku || '').trim().toUpperCase();
  const cleanDesk = (String(skuDeskripsi || '').trim() || '-').toUpperCase();
  const cleanVar = String(skuVarian || '').trim().toUpperCase();
  return `${cleanSku}||${cleanDesk}||${cleanVar}`;
}

function sanitizeSkuFirebaseKey(kodeSku, skuDeskripsi = '', skuVarian = '') {
  const cleanSku = String(kodeSku || '').trim().toUpperCase().replace(/[.#$\[\]\/]/g, '_');
  const cleanDesk = String(skuDeskripsi || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '_').slice(0, 24);
  const cleanVar = String(skuVarian || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '_').slice(0, 16);
  const suffix = [cleanDesk, cleanVar].filter(Boolean).join('_');
  return suffix ? `${cleanSku}__${suffix}` : cleanSku;
}

function parseMasterSkuNumeric(val) {
  if (val === null || val === undefined || val === '') return 0;
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  const cleaned = String(val).trim().replace(/,/g, '.').replace(/[^0-9.-]/g, '');
  const num = parseFloat(cleaned);
  return Number.isFinite(num) ? num : 0;
}

/**
 * Menghitung CBM (m³) dari dimensi dalam satuan sentimeter (cm).
 * Formula: (Length cm × Width cm × Height cm) / 1.000.000
 */
function calculateSkuCbmFromCm(lengthCm, widthCm, heightCm, fallbackCbm = 0) {
  const l = parseMasterSkuNumeric(lengthCm);
  const w = parseMasterSkuNumeric(widthCm);
  const h = parseMasterSkuNumeric(heightCm);
  if (l > 0 && w > 0 && h > 0) {
    return Number(((l * w * h) / 1000000).toFixed(6));
  }
  const fb = parseMasterSkuNumeric(fallbackCbm);
  return fb > 0 ? Number(fb.toFixed(6)) : 0;
}

function formatCbmDisplay(cbmValue) {
  const num = parseMasterSkuNumeric(cbmValue);
  if (num <= 0) return '0';
  return num.toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 6 });
}

function resolveDefaultDeskripsiRules(skuRules, existingDesc = '') {
  const cleanRule = String(skuRules || '').trim().toUpperCase();
  const cleanDesc = String(existingDesc || '').trim();
  if (cleanDesc) return cleanDesc;
  if (cleanRule === 'FEFO') return 'First Expired First Out';
  if (cleanRule === 'FIFO') return 'First In First Out';
  if (cleanRule === 'LIFO') return 'Last In First Out';
  return cleanDesc || '-';
}

function normalizeSingleMasterSkuRecord(raw) {
  if (!raw || typeof raw !== 'object') return null;

  const kodeSku = String(
    raw.kodeSku ??
    raw.kode_sku ??
    raw['Kode SKU'] ??
    raw['KODE SKU'] ??
    raw.Kode_SKU ??
    raw.sku ??
    raw.SKU ??
    ''
  ).trim().toUpperCase();

  if (!kodeSku) return null;

  const rawDesc = String(
    raw.skuDeskripsi ??
    raw.sku_deskripsi ??
    raw['SKU Deksripsi'] ??
    raw['SKU Deskripsi'] ??
    raw.SKU_Deskripsi ??
    raw.SKU_Deksripsi ??
    raw.deskripsi ??
    raw.namaBarang ??
    raw.nama ??
    ''
  ).trim();
  const skuDeskripsi = rawDesc || '-';

  const skuVarian = String(
    raw.skuVarian ??
    raw.sku_varian ??
    raw['SKU Varian'] ??
    raw.SKU_Varian ??
    raw.varian ??
    ''
  ).trim();

  const rawStatus = String(raw.status ?? raw['Status'] ?? 'Active').trim();
  const status = /^inactive|nonaktif|non-aktif|mati$/i.test(rawStatus) ? 'Inactive' : 'Active';

  const grossWeightGr = parseMasterSkuNumeric(
    raw.grossWeightGr ?? raw.gross_weight_gr ?? raw['Gross Weight (gr)'] ?? raw.Gross_Weight ?? raw.grossWeight ?? raw.beratGr ?? 0
  );
  const netWeightGr = parseMasterSkuNumeric(
    raw.netWeightGr ?? raw.net_weight_gr ?? raw['Net Weight (gr)'] ?? raw.Net_Weight ?? raw.netWeight ?? 0
  );
  const lengthCm = parseMasterSkuNumeric(
    raw.lengthCm ?? raw.length_cm ?? raw.panjangCm ?? raw['Length (cm)'] ?? raw.Length_cm ?? raw.length ?? 0
  );
  const widthCm = parseMasterSkuNumeric(
    raw.widthCm ?? raw.width_cm ?? raw.lebarCm ?? raw['Width (cm)'] ?? raw.Width_cm ?? raw.width ?? 0
  );
  const heightCm = parseMasterSkuNumeric(
    raw.heightCm ?? raw.height_cm ?? raw.tinggiCm ?? raw['Height (cm)'] ?? raw.Height_cm ?? raw.height ?? 0
  );

  const skuRules = String(
    raw.skuRules ?? raw.sku_rules ?? raw['SKU Rules'] ?? raw.SKU_Rules ?? raw.fefoFifo ?? 'FEFO'
  ).trim().toUpperCase() || 'FEFO';

  const deskripsiRules = resolveDefaultDeskripsiRules(
    skuRules,
    raw.deskripsiRules ?? raw.deskripsi_rules ?? raw['Deskripsi Rules'] ?? raw.Deskripsi_Rules ?? ''
  );

  const rawCbm = raw.cbmM3 ?? raw.cbm_m3 ?? raw['CBM (m³)'] ?? raw['CBM (m3)'] ?? raw.CBM ?? 0;
  const cbmM3 = calculateSkuCbmFromCm(lengthCm, widthCm, heightCm, rawCbm);

  return {
    id: raw.id ? String(raw.id).trim() : '',
    kodeSku,
    skuDeskripsi,
    skuVarian,
    status,
    grossWeightGr,
    netWeightGr,
    lengthCm,
    widthCm,
    heightCm,
    skuRules,
    deskripsiRules,
    cbmM3,
    updatedAtMs: Number(raw.updatedAtMs ?? raw.updated_at_ms) || Date.now(),
    updatedBy: String(raw.updatedBy ?? raw.updated_by ?? '')
  };
}

function normalizeMasterSkuArray(rawInput) {
  if (!rawInput) return [];
  const items = Array.isArray(rawInput)
    ? rawInput
    : (typeof rawInput === 'object' ? Object.values(rawInput) : []);

  // Deduplicate by 3 kolom (kodeSku + skuDeskripsi + skuVarian): pertahankan entri pertama, filter duplikat berikutnya
  const bySkuMap = new Map();
  items.forEach(item => {
    const norm = normalizeSingleMasterSkuRecord(item);
    if (norm && norm.kodeSku) {
      const compKey = getMasterSkuCompositeKey(norm.kodeSku, norm.skuDeskripsi, norm.skuVarian);
      if (!bySkuMap.has(compKey)) {
        bySkuMap.set(compKey, norm);
      }
    }
  });

  const result = Array.from(bySkuMap.values());
  result.sort((a, b) => String(a.kodeSku).localeCompare(String(b.kodeSku), 'id-ID', { numeric: true }));
  return result;
}

const DB8_IDB_CACHE_KEY = 'db8_master_sku_v2';
const DB8_META_STORAGE_KEY = 'oxy_db8_meta_cache_v2';
let _db8LoadInFlightPromise = null;

function readDb8LocalMeta() {
  try {
    return JSON.parse(localStorage.getItem(DB8_META_STORAGE_KEY) || '{}') || { updatedAtMs: 0, totalSkus: 0, versionHash: '' };
  } catch (_e) {
    return { updatedAtMs: 0, totalSkus: 0, versionHash: '' };
  }
}

function saveDb8LocalMeta(meta) {
  try {
    safeSetItem(DB8_META_STORAGE_KEY, JSON.stringify({
      updatedAtMs: Number(meta && meta.updatedAtMs) || 0,
      totalSkus: Number(meta && meta.totalSkus) || 0,
      versionHash: String((meta && meta.versionHash) || ''),
      lastCheckedAtMs: Number(meta && meta.lastCheckedAtMs) || Date.now()
    }));
  } catch (_e) {}
}

function computeMasterSkuVersionHash(list) {
  const arr = Array.isArray(list) ? list : [];
  let h = 2166136261;
  for (let i = 0; i < arr.length; i++) {
    const it = arr[i];
    if (!it) continue;
    const s = `${it.id || ''}|${it.kodeSku || ''}|${it.updatedAtMs || 0}|${it.cbmM3 || it.cbm || 0}|${it.status || ''}`;
    for (let j = 0; j < s.length; j++) {
      h ^= s.charCodeAt(j);
      h = Math.imul(h, 16777619);
    }
  }
  return `${arr.length}_${(h >>> 0).toString(16)}`;
}

async function readMasterSkuCacheFromIDBOrMigrate() {
  if (typeof readAppCacheFromIDB === 'function') {
    const idbData = await readAppCacheFromIDB(DB8_IDB_CACHE_KEY).catch(() => null);
    if (Array.isArray(idbData) && idbData.length > 0) {
      // Pastikan key lama >800KB di localStorage tidak membebani kuota 5MB
      try { localStorage.removeItem(MASTER_SKU_STORAGE_KEY); } catch (_e) {}
      return idbData;
    }
  }
  // Migrasi satu kali dari localStorage lama -> IndexedDB lalu bersihkan localStorage
  try {
    const raw = localStorage.getItem(MASTER_SKU_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        if (typeof writeAppCacheToIDB === 'function') {
          const ok = await writeAppCacheToIDB(DB8_IDB_CACHE_KEY, parsed).catch(() => false);
          if (ok) {
            try { localStorage.removeItem(MASTER_SKU_STORAGE_KEY); } catch (_e) {}
          }
        }
        return parsed;
      }
    }
  } catch (_e) {}
  return [];
}

function saveMasterSkuToLocalCache(list) {
  const normalized = normalizeMasterSkuArray(list);
  masterSkuRecords = normalized;
  if (typeof window !== 'undefined') {
    window.masterSkuRecords = masterSkuRecords;
  }
  if (typeof writeAppCacheToIDB === 'function') {
    writeAppCacheToIDB(DB8_IDB_CACHE_KEY, normalized).then((ok) => {
      if (ok) {
        try { localStorage.removeItem(MASTER_SKU_STORAGE_KEY); } catch (_e) {}
      }
    }).catch(() => {});
  } else {
    try { safeSetItem(MASTER_SKU_STORAGE_KEY, JSON.stringify(normalized)); } catch (e) {}
  }
  const prevMeta = readDb8LocalMeta();
  saveDb8LocalMeta({
    ...prevMeta,
    totalSkus: normalized.length,
    versionHash: computeMasterSkuVersionHash(normalized),
    lastCheckedAtMs: prevMeta.lastCheckedAtMs || Date.now()
  });
  updateMasterSkuBadgeCount();
  return normalized;
}

function updateMasterSkuBadgeCount() {
  const count = Array.isArray(masterSkuRecords) ? masterSkuRecords.length : 0;
  const navBadge = getEl('navBadgeMasterSku');
  if (navBadge) {
    navBadge.textContent = count.toLocaleString('id-ID');
  }
  const db8Badge = getEl('cloudDb8CountBadge');
  if (db8Badge) {
    db8Badge.textContent = `${count.toLocaleString('id-ID')} SKU`;
  }
}

function syncMasterSkuMetaState(serverUpdatedAtMs, totalSkus, versionHash = '') {
  const prevMeta = readDb8LocalMeta();
  const resolvedTs = Number(serverUpdatedAtMs) > 0
    ? Math.max(Number(prevMeta.updatedAtMs) || 0, Number(serverUpdatedAtMs))
    : (Number(prevMeta.updatedAtMs) || 0);
  const resolvedTotal = Number(totalSkus) >= 0
    ? Number(totalSkus)
    : (Array.isArray(masterSkuRecords) ? masterSkuRecords.length : 0);

  saveDb8LocalMeta({
    updatedAtMs: resolvedTs,
    totalSkus: resolvedTotal,
    versionHash: versionHash || prevMeta.versionHash || '',
    lastCheckedAtMs: Date.now()
  });

  if (typeof localCloudMeta === 'object' && localCloudMeta && resolvedTs > 0) {
    localCloudMeta.masterSkuUpdatedAt = Math.max(Number(localCloudMeta.masterSkuUpdatedAt) || 0, resolvedTs);
    if (typeof saveLocalCloudMeta === 'function') saveLocalCloudMeta();
  }
}

async function parseMasterSkuApiResponse(res, fallbackMessage = 'Permintaan Master SKU ke server MySQL gagal.') {
  if (!res) {
    const err = new Error(fallbackMessage);
    err.status = 0;
    throw err;
  }
  let payload = null;
  try {
    payload = typeof res.json === 'function' ? await res.json() : null;
  } catch (_e) {
    payload = null;
  }
  if (!res.ok) {
    const msg = (payload && (payload.message || payload.error)) || `${fallbackMessage} (HTTP ${res.status})`;
    const err = new Error(msg);
    err.status = res.status;
    err.payload = payload;
    throw err;
  }
  return payload;
}

async function loadMasterSkuFromDB8(forceRemote = false, options = {}) {
  if (_db8LoadInFlightPromise && !forceRemote) {
    return _db8LoadInFlightPromise;
  }
  const runPromise = (async () => {
    const urls = typeof getMultiDbUrls === 'function' ? getMultiDbUrls() : {};
    const hasMysql = typeof isMysqlMode !== 'undefined' ? Boolean(isMysqlMode) : true;
    const db8Url = cleanFirebaseUrl(
      urls.db8 !== undefined
        ? urls.db8
        : (hasMysql ? '' : ((typeof DEFAULT_MULTI_DB_URLS === 'object' && DEFAULT_MULTI_DB_URLS ? DEFAULT_MULTI_DB_URLS.db8 : '') || ''))
    );

    const localMeta = readDb8LocalMeta();
    let hasLocalCache = Array.isArray(masterSkuRecords) && masterSkuRecords.length > 0;

    // 1. Hydrate instan dari cache lokal (IDB / localStorage)
    if (!forceRemote || !hasLocalCache) {
      try {
        const cached = await readMasterSkuCacheFromIDBOrMigrate();
        if (Array.isArray(cached) && cached.length > 0) {
          saveMasterSkuToLocalCache(cached);
          hasLocalCache = true;
          renderMasterSkuSection();
        }
      } catch (_e) {}
    }

    const hintUpdatedAt = Number(options && options.remoteUpdatedAt) || 0;
    if (!forceRemote && hasLocalCache && hintUpdatedAt > 0 && hintUpdatedAt <= (localMeta.updatedAtMs || 0)) {
      return masterSkuRecords;
    }

    // 2. Cek metadata ringan (/api/meta dengan fallback /oxygen_bekasi/meta_db8.json) bila cache lokal tersedia
    let remoteMetaTs = hintUpdatedAt;
    let remoteMarkedCleared = false;
    if (!forceRemote && hasLocalCache && (hasMysql || db8Url)) {
      try {
        const primaryMetaUrl = hasMysql ? '/api/meta' : `${db8Url}/oxygen_bekasi/meta_db8.json`;
        let metaRes = await fetchNoCache(primaryMetaUrl, { timeoutMs: 10000 }).catch(() => null);
        if ((!metaRes || !metaRes.ok) && hasMysql) {
          metaRes = await fetchNoCache('/oxygen_bekasi/meta_db8.json', { timeoutMs: 10000 }).catch(() => null);
        }
        if (metaRes && metaRes.ok) {
          const metaJson = await metaRes.json().catch(() => null);
          const metaData = (metaJson && metaJson.data && typeof metaJson.data === 'object') ? metaJson.data : metaJson;
          if (metaData && typeof metaData === 'object') {
            remoteMetaTs = Math.max(remoteMetaTs, Number(metaData.masterSkuUpdatedAt || metaData.updatedAtMs) || 0);
            remoteMarkedCleared = metaData.lastAction === 'CLEAR_DB8' || metaData.totalSkus === 0;
            if (!remoteMarkedCleared && remoteMetaTs > 0 && remoteMetaTs <= (localMeta.updatedAtMs || 0)) {
              syncMasterSkuMetaState(remoteMetaTs, masterSkuRecords.length, localMeta.versionHash);
              return masterSkuRecords;
            }
          }
        }
      } catch (_mErr) {}
    }

    // 3. Tarik data aktual langsung dari REST API MySQL (/api/master-sku)
    if (hasMysql || db8Url) {
      try {
        const endpoint = hasMysql ? '/api/master-sku' : `${db8Url}/oxygen_bekasi/master_sku.json`;
        const res = await fetchNoCache(endpoint, { timeoutMs: 30000 }).catch(() => null);
        if (res && res.ok) {
          const payload = await res.json().catch(() => null);
          const remoteData = Array.isArray(payload)
            ? payload
            : (payload && Array.isArray(payload.data) ? payload.data : (payload && typeof payload === 'object' && !('success' in payload) ? payload : null));

          if (Array.isArray(remoteData) && remoteData.length === 0) {
            masterSkuRecords = [];
            if (typeof window !== 'undefined') window.masterSkuRecords = masterSkuRecords;
            safeSetItem('oxy_db8_cleared_v154', '1');
            try { localStorage.removeItem(MASTER_SKU_STORAGE_KEY); } catch (_e) {}
            if (typeof deleteAppCacheFromIDB === 'function') {
              await deleteAppCacheFromIDB(DB8_IDB_CACHE_KEY).catch(() => null);
            }
            syncMasterSkuMetaState(remoteMetaTs, 0, '0_0');
            updateMasterSkuBadgeCount();
            renderMasterSkuSection();
            return masterSkuRecords;
          }

          if (remoteData && typeof remoteData === 'object') {
            const remoteList = normalizeMasterSkuArray(remoteData);
            if (remoteList.length > 0) {
              localStorage.removeItem('oxy_db8_cleared_v154');
              const normSaved = saveMasterSkuToLocalCache(remoteList);
              const maxRowTs = normSaved.reduce((acc, row) => Math.max(acc, Number(row.updatedAtMs) || 0), 0);
              const finalTs = Math.max(remoteMetaTs, maxRowTs);
              syncMasterSkuMetaState(finalTs, normSaved.length, computeMasterSkuVersionHash(normSaved));
              renderMasterSkuSection();
              return masterSkuRecords;
            }
          }
        }
      } catch (err) {
        console.warn('Gagal memuat Master SKU dari MySQL:', err);
      }
    }

    // 4. Fallback seed hanya jika non-MySQL dan belum pernah dibersihkan
    const wasCleared = remoteMarkedCleared || localStorage.getItem('oxy_db8_cleared_v154') === '1';
    if (!hasMysql && (!masterSkuRecords || masterSkuRecords.length === 0) && !wasCleared && typeof fetch === 'function') {
      try {
        const seedRes = await fetch('/master-sku-seed.json', { cache: 'no-store' }).catch(() => null);
        if (seedRes && seedRes.ok) {
          const seedData = await seedRes.json();
          if (Array.isArray(seedData) && seedData.length > 0) {
            saveMasterSkuToLocalCache(seedData);
            renderMasterSkuSection();
          }
        }
      } catch (_e) {}
    }

    renderMasterSkuSection();
    return masterSkuRecords;
  })();

  if (!forceRemote) _db8LoadInFlightPromise = runPromise;
  try {
    return await runPromise;
  } finally {
    if (!forceRemote) _db8LoadInFlightPromise = null;
  }
}

async function pushBulkMasterSkuToDB8(skuList, actionLabelOrOpts = 'BULK_UPLOAD') {
  const opts = typeof actionLabelOrOpts === 'object' ? (actionLabelOrOpts || {}) : { actionLabel: String(actionLabelOrOpts || 'BULK_UPLOAD') };
  const actorName = typeof currentUser === 'object' && currentUser ? (currentUser.fullName || currentUser.username || '') : '';
  const nowTs = Date.now();

  const normalizedList = [];
  (skuList || []).forEach(item => {
    const norm = normalizeSingleMasterSkuRecord(item);
    if (norm && norm.kodeSku) {
      normalizedList.push({
        ...norm,
        updatedAtMs: norm.updatedAtMs || nowTs,
        updatedBy: norm.updatedBy || actorName
      });
    }
  });

  if (normalizedList.length === 0) {
    return {
      totalReceived: 0,
      insertedCount: 0,
      duplicateCount: 0,
      invalidCount: 0,
      failedCount: 0,
      insertedItems: [],
      duplicates: [],
      invalid: [],
      failed: []
    };
  }

  const CHUNK_SIZE = 500;
  const aggregate = {
    totalReceived: normalizedList.length,
    insertedCount: 0,
    duplicateCount: 0,
    invalidCount: 0,
    failedCount: 0,
    insertedItems: [],
    duplicates: [],
    invalid: [],
    failed: []
  };

  let latestServerUpdatedAt = 0;

  for (let offset = 0; offset < normalizedList.length; offset += CHUNK_SIZE) {
    const chunk = normalizedList.slice(offset, offset + CHUNK_SIZE);
    const res = await fetchNoCache('/api/master-sku/batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: chunk, actionLabel: opts.actionLabel || 'BULK_UPLOAD' }),
      timeoutMs: 60000
    });
    const payload = await parseMasterSkuApiResponse(res, 'Gagal mengunggah data Master SKU ke server MySQL');
    const s = (payload && payload.summary) || {};
    aggregate.insertedCount += Number(s.insertedCount) || 0;
    aggregate.duplicateCount += Number(s.duplicateCount) || 0;
    aggregate.invalidCount += Number(s.invalidCount) || 0;
    aggregate.failedCount += Number(s.failedCount) || 0;
    latestServerUpdatedAt = Math.max(latestServerUpdatedAt, Number(payload?.masterSkuUpdatedAt) || 0);

    if (Array.isArray(payload?.insertedItems)) {
      aggregate.insertedItems.push(...payload.insertedItems);
    }
    if (Array.isArray(payload?.duplicates)) {
      aggregate.duplicates.push(...payload.duplicates);
    }
    if (Array.isArray(payload?.invalid)) {
      aggregate.invalid.push(...payload.invalid);
    }
    if (Array.isArray(payload?.failed)) {
      aggregate.failed.push(...payload.failed);
    }
  }

  if (aggregate.insertedCount > 0) {
    localStorage.removeItem('oxy_db8_cleared_v154');
    syncMasterSkuMetaState(latestServerUpdatedAt, masterSkuRecords.length, '');
  }

  return aggregate;
}

async function upsertSingleMasterSkuToDB8(rawRecord, options = {}) {
  const norm = normalizeSingleMasterSkuRecord(rawRecord);
  if (!norm || !norm.kodeSku) {
    throw new Error('Kode SKU wajib diisi!');
  }

  const nowTs = Date.now();
  norm.updatedAtMs = nowTs;
  norm.updatedBy = (typeof currentUser === 'object' && currentUser)
    ? (currentUser.fullName || currentUser.username || 'Sistem')
    : 'Sistem';

  const editId = String((options && options.editId) || '').trim();
  const editKey = String((options && options.editKey) || '').trim();
  const isUpdateMode = Boolean(editId);
  const endpoint = isUpdateMode
    ? `/api/master-sku/${encodeURIComponent(editId)}`
    : '/api/master-sku';
  const method = isUpdateMode ? 'PUT' : 'POST';

  const res = await fetchNoCache(endpoint, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(norm),
    timeoutMs: 20000
  });

  if (res && res.status === 409) {
    const dupPayload = await res.json().catch(() => null);
    return {
      record: norm,
      isUpdated: false,
      isReplaced: false,
      duplicate: true,
      message: (dupPayload && dupPayload.message) || 'Data duplikat: kombinasi Kode SKU, SKU Deskripsi, dan SKU Varian sudah terdaftar.'
    };
  }

  const payload = await parseMasterSkuApiResponse(res, 'Gagal menyimpan Master SKU ke server MySQL');
  const savedRecord = normalizeSingleMasterSkuRecord(
    (payload && payload.data) || { ...norm, id: (payload && payload.id) || norm.id }
  ) || { ...norm, id: (payload && payload.id) || norm.id };

  const currentList = Array.isArray(masterSkuRecords) ? masterSkuRecords.slice() : [];
  if (isUpdateMode) {
    const editIdx = currentList.findIndex(
      x => (editId && String(x.id || '') === editId) ||
           (editKey && getMasterSkuCompositeKey(x.kodeSku, x.skuDeskripsi, x.skuVarian) === editKey)
    );
    if (editIdx >= 0) {
      currentList[editIdx] = savedRecord;
    } else {
      currentList.push(savedRecord);
    }
  } else {
    currentList.push(savedRecord);
  }

  localStorage.removeItem('oxy_db8_cleared_v154');
  saveMasterSkuToLocalCache(currentList);

  const serverUpdatedAt = Number(payload?.masterSkuUpdatedAt || savedRecord.updatedAtMs) || 0;
  syncMasterSkuMetaState(serverUpdatedAt, masterSkuRecords.length, computeMasterSkuVersionHash(masterSkuRecords));
  renderMasterSkuSection();

  return {
    record: savedRecord,
    isUpdated: isUpdateMode,
    isReplaced: isUpdateMode,
    duplicate: false
  };
}

async function deleteMasterSkuFromDB8(kodeSku, skuDeskripsi = '', skuVarian = '', skuId = '') {
  if (typeof canCurrentUserManageMasterSku === 'function' && !canCurrentUserManageMasterSku()) {
    alert('Akses Ditolak: Anda tidak memiliki izin mengelola Master SKU.');
    return false;
  }
  const cleanCode = String(kodeSku || '').trim().toUpperCase();
  const cleanId = String(skuId || '').trim();
  if (!cleanCode && !cleanId) return false;

  const hasExactMeta = Boolean(skuDeskripsi || skuVarian);
  const targetKey = hasExactMeta ? getMasterSkuCompositeKey(cleanCode, skuDeskripsi, skuVarian) : '';
  const existing = (masterSkuRecords || []).find(x => {
    if (cleanId && String(x.id || '').trim() === cleanId) return true;
    if (targetKey) {
      return getMasterSkuCompositeKey(x.kodeSku, x.skuDeskripsi, x.skuVarian) === targetKey;
    }
    return String(x.kodeSku || '').trim().toUpperCase() === cleanCode;
  });
  if (!existing) return false;

  const confirmed = await showCustomConfirm({
    title: 'Hapus Master SKU',
    message: `Yakin ingin menghapus SKU "${existing.kodeSku}" (${existing.skuDeskripsi || '-'}${existing.skuVarian ? ` - ${existing.skuVarian}` : ''}) dari Master SKU MySQL?`,
    confirmText: 'Ya, Hapus SKU',
    cancelText: 'Batal',
    isDanger: true
  });
  if (!confirmed) return false;

  const keyId = String(existing.id || existing.kodeSku || cleanId).trim();
  let delPayload = null;
  try {
    const res = await fetchNoCache(`/api/master-sku/${encodeURIComponent(keyId)}`, {
      method: 'DELETE',
      timeoutMs: 20000
    });
    delPayload = await parseMasterSkuApiResponse(res, 'Gagal menghapus Master SKU di server MySQL');
  } catch (err) {
    alert('Gagal menghapus Master SKU: ' + (err.message || err));
    return false;
  }

  const nextList = (masterSkuRecords || []).filter(x => {
    if (existing.id && String(x.id || '').trim() === String(existing.id).trim()) {
      return false;
    }
    return getMasterSkuCompositeKey(x.kodeSku, x.skuDeskripsi, x.skuVarian) !==
           getMasterSkuCompositeKey(existing.kodeSku, existing.skuDeskripsi, existing.skuVarian);
  });
  saveMasterSkuToLocalCache(nextList);

  syncMasterSkuMetaState(
    Number(delPayload?.masterSkuUpdatedAt) || 0,
    masterSkuRecords.length,
    computeMasterSkuVersionHash(masterSkuRecords)
  );
  renderMasterSkuSection();

  if (typeof pushSystemNotification === 'function') {
    pushSystemNotification({
      type: 'DELETE_MASTER_SKU',
      title: 'Hapus Master SKU',
      message: `SKU "${existing.kodeSku}" (${existing.skuDeskripsi || '-'}) dihapus dari Master SKU MySQL.`,
      icon: 'fa-box-open',
      badgeClass: 'bg-rose-100 text-rose-800'
    });
  }

  if (typeof showCustomToast === 'function') {
    showCustomToast(`Master SKU "${existing.kodeSku}" berhasil dihapus.`, true);
  }
  return true;
}

// ============================================================================
// FILTERING, PENCARIAN & RENDER TABEL MASTER SKU
// ============================================================================
function getFilteredMasterSkuRecords() {
  const list = Array.isArray(masterSkuRecords) ? masterSkuRecords : [];
  const searchEl = getEl('masterSkuSearchInput');
  const statusEl = getEl('masterSkuStatusFilter');
  const rulesEl = getEl('masterSkuRulesFilter');
  const cbmEl = getEl('masterSkuCbmFilter');

  const q = searchEl ? String(searchEl.value || '').trim().toLowerCase() : '';
  const statusFilter = statusEl ? statusEl.value : 'ALL';
  const rulesFilter = rulesEl ? rulesEl.value : 'ALL';
  const cbmFilter = cbmEl ? cbmEl.value : 'ALL';

  return list.filter(item => {
    if (!item) return false;
    if (statusFilter !== 'ALL' && String(item.status || '').toLowerCase() !== statusFilter.toLowerCase()) {
      return false;
    }
    if (rulesFilter !== 'ALL' && String(item.skuRules || '').toUpperCase() !== rulesFilter.toUpperCase()) {
      return false;
    }
    if (cbmFilter === 'WITH_CBM' && !(Number(item.cbmM3) > 0)) {
      return false;
    }
    if (cbmFilter === 'NO_CBM' && Number(item.cbmM3) > 0) {
      return false;
    }
    if (q) {
      const hay = `${item.kodeSku || ''} ${item.skuDeskripsi || ''} ${item.skuVarian || ''} ${item.skuRules || ''} ${item.deskripsiRules || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function handleMasterSkuFilterChange(resetPage = true) {
  if (resetPage) masterSkuCurrentPage = 1;
  const pageSizeEl = getEl('masterSkuPageSizeSelect');
  if (pageSizeEl) {
    const val = pageSizeEl.value;
    masterSkuPageSize = val === 'ALL' ? 999999 : (parseInt(val, 10) || 500);
  }
  renderMasterSkuSection();
}

function resetMasterSkuFilters() {
  const searchEl = getEl('masterSkuSearchInput');
  const statusEl = getEl('masterSkuStatusFilter');
  const rulesEl = getEl('masterSkuRulesFilter');
  const cbmEl = getEl('masterSkuCbmFilter');
  const pageSizeEl = getEl('masterSkuPageSizeSelect');
  if (searchEl) searchEl.value = '';
  if (statusEl) statusEl.value = 'ALL';
  if (rulesEl) rulesEl.value = 'ALL';
  if (cbmEl) cbmEl.value = 'ALL';
  if (pageSizeEl) pageSizeEl.value = '500';
  masterSkuPageSize = 500;
  masterSkuCurrentPage = 1;
  renderMasterSkuSection();
}

function applyMasterSkuSummaryFilter(type) {
  const statusFilter = getEl('masterSkuStatusFilter');
  const rulesFilter = getEl('masterSkuRulesFilter');
  const cbmFilter = getEl('masterSkuCbmFilter');
  const searchInput = getEl('masterSkuSearchInput');

  if (type === 'ALL') {
    if (statusFilter) statusFilter.value = 'ALL';
    if (rulesFilter) rulesFilter.value = 'ALL';
    if (cbmFilter) cbmFilter.value = 'ALL';
    if (searchInput) searchInput.value = '';
  } else if (type === 'ACTIVE') {
    if (statusFilter) statusFilter.value = 'Active';
    if (rulesFilter) rulesFilter.value = 'ALL';
    if (cbmFilter) cbmFilter.value = 'ALL';
  } else if (type === 'RULES') {
    if (rulesFilter) {
      rulesFilter.value = rulesFilter.value === 'FEFO' ? 'FIFO' : 'FEFO';
    }
  } else if (type === 'WITH_CBM') {
    if (cbmFilter) cbmFilter.value = 'WITH_CBM';
  }
  handleMasterSkuFilterChange(true);
}

function changeMasterSkuPage(delta) {
  const filtered = getFilteredMasterSkuRecords();
  const totalPages = Math.max(1, Math.ceil(filtered.length / masterSkuPageSize));
  const next = Math.min(totalPages, Math.max(1, masterSkuCurrentPage + delta));
  if (next !== masterSkuCurrentPage) {
    masterSkuCurrentPage = next;
    renderMasterSkuSection();
  }
}

function renderMasterSkuSection() {
  updateMasterSkuBadgeCount();
  const tbody = getEl('masterSkuTableBody');
  if (!tbody) return;

  const allList = Array.isArray(masterSkuRecords) ? masterSkuRecords : [];
  const activeCount = allList.filter(x => String(x.status || '').toLowerCase() === 'active').length;
  const fefoCount = allList.filter(x => String(x.skuRules || '').toUpperCase() === 'FEFO').length;
  const fifoCount = allList.filter(x => String(x.skuRules || '').toUpperCase() === 'FIFO').length;
  const withCbmCount = allList.filter(x => Number(x.cbmM3) > 0).length;

  const setStat = (id, val) => {
    const els = document.querySelectorAll(`.${id}, #${id}`);
    if (els && els.length > 0) {
      els.forEach(el => { el.textContent = val; });
    } else {
      const el = getEl(id);
      if (el) el.textContent = val;
    }
  };
  setStat('statMasterSkuTotal', allList.length.toLocaleString('id-ID'));
  setStat('statMasterSkuActive', activeCount.toLocaleString('id-ID'));
  setStat('statMasterSkuFefoFifo', `${fefoCount.toLocaleString('id-ID')} / ${fifoCount.toLocaleString('id-ID')}`);
  setStat('statMasterSkuWithCbm', withCbmCount.toLocaleString('id-ID'));

  const filtered = getFilteredMasterSkuRecords();
  const totalItems = filtered.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / masterSkuPageSize));
  if (masterSkuCurrentPage > totalPages) masterSkuCurrentPage = totalPages;
  if (masterSkuCurrentPage < 1) masterSkuCurrentPage = 1;

  const startIndex = (masterSkuCurrentPage - 1) * masterSkuPageSize;
  const pageItems = filtered.slice(startIndex, startIndex + masterSkuPageSize);

  const infoEl = getEl('masterSkuPaginationInfo');
  if (infoEl) {
    if (totalItems === 0) {
      infoEl.textContent = 'Menampilkan 0 SKU';
    } else {
      const endNum = Math.min(totalItems, startIndex + pageItems.length);
      infoEl.textContent = `Menampilkan ${(startIndex + 1).toLocaleString('id-ID')}–${endNum.toLocaleString('id-ID')} dari ${totalItems.toLocaleString('id-ID')} SKU`;
    }
  }

  const pageLabelEl = getEl('masterSkuPageIndicator');
  if (pageLabelEl) {
    pageLabelEl.textContent = `Hal ${masterSkuCurrentPage} / ${totalPages}`;
  }

  const prevBtn = getEl('btnMasterSkuPrevPage');
  const nextBtn = getEl('btnMasterSkuNextPage');
  if (prevBtn) prevBtn.disabled = masterSkuCurrentPage <= 1;
  if (nextBtn) nextBtn.disabled = masterSkuCurrentPage >= totalPages;

  if (pageItems.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="13" class="py-10 px-4 text-center text-slate-400">
          <div class="flex flex-col items-center justify-center gap-2">
            <div class="w-12 h-12 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center text-xl">
              <i class="fa-solid fa-boxes-packing"></i>
            </div>
            <p class="font-bold text-xs text-slate-600">Tidak ada data Master SKU yang sesuai filter pencarian.</p>
            <p class="text-[11px] text-slate-400">Gunakan tombol <strong>+ Input Manual SKU</strong> atau <strong>Upload Excel</strong> untuk menambahkan SKU baru.</p>
          </div>
        </td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = pageItems.map((item, idx) => {
    const rowNo = startIndex + idx + 1;
    const isActive = String(item.status || '').toLowerCase() === 'active';
    const isFefo = String(item.skuRules || '').toUpperCase() === 'FEFO';
    const cbmVal = Number(item.cbmM3) || 0;
    const safeSkuAttr = skuEscapeJsAttr(item.kodeSku || '');
    const safeDeskAttr = skuEscapeJsAttr(item.skuDeskripsi || '');
    const safeVarAttr = skuEscapeJsAttr(item.skuVarian || '');
    const safeIdAttr = skuEscapeJsAttr(item.id || '');

    return `
      <tr class="hover:bg-sky-50/50 transition border-b border-slate-100 last:border-b-0 text-[11px]">
        <td class="py-2 px-2 text-center font-bold text-slate-400">${rowNo}</td>
        <td class="py-2 px-2 font-extrabold text-[#1d236e] whitespace-nowrap">
          <span class="inline-flex items-center gap-1 bg-indigo-50 border border-indigo-200/80 px-2 py-0.5 rounded text-[10.5px] font-mono">
            <i class="fa-solid fa-barcode text-[#0077d8] text-[9.5px]"></i>
            <span>${skuEscapeHtml(item.kodeSku || '-')}</span>
          </span>
        </td>
        <td class="py-2 px-2.5 font-bold text-slate-800 min-w-[180px] max-w-[260px]">
          <div class="leading-tight break-words line-clamp-2" title="${skuEscapeHtml(item.skuDeskripsi || '-')}">${skuEscapeHtml(item.skuDeskripsi || '-')}</div>
        </td>
        <td class="py-2 px-2 text-slate-600 font-semibold whitespace-nowrap">${skuEscapeHtml(item.skuVarian || '-')}</td>
        <td class="py-2 px-2 text-center whitespace-nowrap">
          <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9.5px] font-extrabold uppercase ${
            isActive
              ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
              : 'bg-slate-200 text-slate-600 border border-slate-300'
          }">
            <span class="w-1.5 h-1.5 rounded-full ${isActive ? 'bg-emerald-500' : 'bg-slate-400'}"></span>
            <span>${skuEscapeHtml(item.status || 'Active')}</span>
          </span>
        </td>
        <td class="py-2 px-2 text-right font-semibold text-slate-700 whitespace-nowrap">${Number(item.grossWeightGr || 0).toLocaleString('id-ID')}</td>
        <td class="py-2 px-2 text-right font-semibold text-slate-700 whitespace-nowrap">${Number(item.netWeightGr || 0).toLocaleString('id-ID')}</td>
        <td class="py-2 px-2 text-right font-semibold text-slate-700 whitespace-nowrap">${Number(item.lengthCm || 0).toLocaleString('id-ID')}</td>
        <td class="py-2 px-2 text-right font-semibold text-slate-700 whitespace-nowrap">${Number(item.widthCm || 0).toLocaleString('id-ID')}</td>
        <td class="py-2 px-2 text-right font-semibold text-slate-700 whitespace-nowrap">${Number(item.heightCm || 0).toLocaleString('id-ID')}</td>
        <td class="py-2 px-2 text-center whitespace-nowrap">
          <span class="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-extrabold ${
            isFefo
              ? 'bg-amber-100 text-amber-800 border border-amber-300'
              : 'bg-sky-100 text-sky-800 border border-sky-300'
          }">${skuEscapeHtml(item.skuRules || 'FEFO')}</span>
        </td>
        <td class="py-2 px-2 text-right whitespace-nowrap">
          <span class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded font-extrabold text-[10.5px] ${
            cbmVal > 0
              ? 'bg-teal-50 text-teal-800 border border-teal-200'
              : 'bg-slate-100 text-slate-400'
          }">
            <i class="fa-solid fa-cube text-[8.5px] ${cbmVal > 0 ? 'text-teal-600' : 'text-slate-400'}"></i>
            <span>${formatCbmDisplay(cbmVal)}</span>
          </span>
        </td>
        <td class="py-2 px-2 text-center whitespace-nowrap">
          <div class="inline-flex items-center gap-1">
            <button type="button" onclick="openMasterSkuFormModal('${safeSkuAttr}', '${safeDeskAttr}', '${safeVarAttr}', '${safeIdAttr}')"
              class="px-2 py-1 rounded-lg bg-sky-50 hover:bg-sky-100 text-[#0077d8] border border-sky-200 font-bold text-[11px] transition cursor-pointer"
              title="Edit SKU ${skuEscapeHtml(item.kodeSku)}">
              <i class="fa-solid fa-pen-to-square"></i>
            </button>
            <button type="button" onclick="deleteMasterSkuFromDB8('${safeSkuAttr}', '${safeDeskAttr}', '${safeVarAttr}', '${safeIdAttr}')"
              class="px-2 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200 font-bold text-[11px] transition cursor-pointer"
              title="Hapus SKU ${skuEscapeHtml(item.kodeSku)}">
              <i class="fa-solid fa-trash-can"></i>
            </button>
          </div>
        </td>
      </tr>
    `;
  }).join('');
}

// ============================================================================
// FORM MODAL INPUT / EDIT MANUAL MASTER SKU & KALKULATOR CBM (m³)
// ============================================================================
function openMasterSkuFormModal(editKodeSku = '', editDeskripsi = '', editVarian = '', editId = '') {
  const modal = getEl('masterSkuFormModal');
  const form = getEl('formMasterSkuManual');
  if (!modal || !form) return;

  form.reset();
  const cleanTargetId = String(editId || '').trim();
  const cleanTargetSku = String(editKodeSku || '').trim().toUpperCase();
  const cleanTargetDesk = String(editDeskripsi || '').trim().toLowerCase();
  const cleanTargetVar = String(editVarian || '').trim().toLowerCase();
  const hasVarianArg = arguments.length >= 3;

  const existing = (cleanTargetId || cleanTargetSku)
    ? (masterSkuRecords || []).find(x => {
        if (cleanTargetId && String(x.id || '').trim() === cleanTargetId) return true;
        const matchSku = String(x.kodeSku || '').trim().toUpperCase() === cleanTargetSku;
        if (!matchSku) return false;
        if (cleanTargetDesk && String(x.skuDeskripsi || '').trim().toLowerCase() !== cleanTargetDesk) return false;
        if (hasVarianArg && String(x.skuVarian || '').trim().toLowerCase() !== cleanTargetVar) return false;
        return true;
      })
    : null;

  masterSkuEditOriginalId = existing ? String(existing.id || existing.kodeSku || '').trim() : '';
  masterSkuEditOriginalKey = existing
    ? getMasterSkuCompositeKey(existing.kodeSku, existing.skuDeskripsi, existing.skuVarian)
    : '';

  const titleEl = getEl('masterSkuModalTitle');
  const subtitleEl = getEl('masterSkuModalSubtitle');
  const badgeEl = getEl('masterSkuReplaceNoticeBadge');

  if (existing) {
    if (titleEl) titleEl.textContent = `Edit / Update Master SKU: ${existing.kodeSku}`;
    if (subtitleEl) subtitleEl.textContent = 'Perubahan akan langsung memperbarui baris SKU ini di database MySQL.';
    if (badgeEl) badgeEl.classList.add('hidden');

    getEl('inputSkuKode').value = existing.kodeSku || '';
    getEl('inputSkuDeskripsi').value = existing.skuDeskripsi || '';
    getEl('inputSkuVarian').value = existing.skuVarian || '';
    getEl('inputSkuStatus').value = existing.status || 'Active';
    getEl('inputSkuGrossWeight').value = existing.grossWeightGr || 0;
    getEl('inputSkuNetWeight').value = existing.netWeightGr || 0;
    getEl('inputSkuLength').value = existing.lengthCm || 0;
    getEl('inputSkuWidth').value = existing.widthCm || 0;
    getEl('inputSkuHeight').value = existing.heightCm || 0;
    getEl('inputSkuRules').value = existing.skuRules || 'FEFO';
    getEl('inputSkuDeskripsiRules').value = existing.deskripsiRules || resolveDefaultDeskripsiRules(existing.skuRules);
    getEl('inputSkuCbmPreview').value = formatCbmDisplay(existing.cbmM3);
  } else {
    if (titleEl) titleEl.textContent = 'Input Manual Master SKU Baru';
    if (subtitleEl) subtitleEl.textContent = 'Data baru disimpan ke MySQL. Jika Kode SKU, SKU Deskripsi, dan SKU Varian sama persis dengan data eksisting, data duplikat difilter tanpa menimpa data lama.';
    if (badgeEl) badgeEl.classList.add('hidden');

    getEl('inputSkuStatus').value = 'Active';
    getEl('inputSkuRules').value = 'FEFO';
    getEl('inputSkuDeskripsiRules').value = 'First Expired First Out';
    getEl('inputSkuGrossWeight').value = 0;
    getEl('inputSkuNetWeight').value = 0;
    getEl('inputSkuLength').value = 0;
    getEl('inputSkuWidth').value = 0;
    getEl('inputSkuHeight').value = 0;
    getEl('inputSkuCbmPreview').value = '0';
  }

  modal.classList.remove('hidden');
  modal.classList.add('flex');
  setTimeout(() => {
    const firstIn = getEl('inputSkuKode');
    if (firstIn) firstIn.focus();
  }, 50);
}

function closeMasterSkuFormModal() {
  masterSkuEditOriginalId = '';
  masterSkuEditOriginalKey = '';
  const modal = getEl('masterSkuFormModal');
  if (modal) {
    modal.classList.add('hidden');
    modal.classList.remove('flex');
  }
}

function handleSkuKodeLiveCheck() {
  const codeEl = getEl('inputSkuKode');
  const deskEl = getEl('inputSkuDeskripsi');
  const varEl = getEl('inputSkuVarian');
  const badgeEl = getEl('masterSkuReplaceNoticeBadge');
  if (!codeEl || !badgeEl) return;
  const cleanCode = String(codeEl.value || '').trim().toUpperCase();
  const cleanDesk = String(deskEl ? deskEl.value : '').trim().toUpperCase();
  const cleanVar = String(varEl ? varEl.value : '').trim().toUpperCase();
  if (!cleanCode || !cleanDesk) {
    badgeEl.classList.add('hidden');
    return;
  }
  const targetKey = getMasterSkuCompositeKey(cleanCode, cleanDesk, cleanVar);
  const exists = (masterSkuRecords || []).some(x => {
    if (masterSkuEditOriginalId && String(x.id || '').trim() === masterSkuEditOriginalId) {
      return false;
    }
    return getMasterSkuCompositeKey(x.kodeSku, x.skuDeskripsi, x.skuVarian) === targetKey;
  });
  badgeEl.classList.toggle('hidden', !exists);
}

function handleSkuRulesSelectChange() {
  const rulesEl = getEl('inputSkuRules');
  const descRulesEl = getEl('inputSkuDeskripsiRules');
  if (!rulesEl || !descRulesEl) return;
  descRulesEl.value = resolveDefaultDeskripsiRules(rulesEl.value, '');
}

function updateModalSkuCbmPreview() {
  const l = getEl('inputSkuLength') ? getEl('inputSkuLength').value : 0;
  const w = getEl('inputSkuWidth') ? getEl('inputSkuWidth').value : 0;
  const h = getEl('inputSkuHeight') ? getEl('inputSkuHeight').value : 0;
  const cbm = calculateSkuCbmFromCm(l, w, h, 0);
  const outEl = getEl('inputSkuCbmPreview');
  if (outEl) {
    const formatted = cbm > 0 ? `${cbm.toFixed(6)} m³` : '0 m³';
    if ('value' in outEl && outEl.tagName === 'INPUT') {
      outEl.value = cbm > 0 ? cbm.toFixed(6) : '0';
    } else {
      outEl.textContent = formatted;
    }
  }
}

async function handleMasterSkuFormSubmit(e) {
  e.preventDefault();
  if (typeof canCurrentUserManageMasterSku === 'function' && !canCurrentUserManageMasterSku()) {
    alert('Akses Ditolak: Anda tidak memiliki izin mengelola Master SKU.');
    return;
  }
  const kodeSku = String(getEl('inputSkuKode')?.value || '').trim().toUpperCase();
  const skuDeskripsi = String(getEl('inputSkuDeskripsi')?.value || '').trim();
  const skuVarian = String(getEl('inputSkuVarian')?.value || '').trim();
  const status = String(getEl('inputSkuStatus')?.value || 'Active').trim();
  const grossWeightGr = parseMasterSkuNumeric(getEl('inputSkuGrossWeight')?.value);
  const netWeightGr = parseMasterSkuNumeric(getEl('inputSkuNetWeight')?.value);
  const lengthCm = parseMasterSkuNumeric(getEl('inputSkuLength')?.value);
  const widthCm = parseMasterSkuNumeric(getEl('inputSkuWidth')?.value);
  const heightCm = parseMasterSkuNumeric(getEl('inputSkuHeight')?.value);
  const skuRules = String(getEl('inputSkuRules')?.value || 'FEFO').trim().toUpperCase();
  const deskripsiRules = resolveDefaultDeskripsiRules(
    skuRules,
    getEl('inputSkuDeskripsiRules')?.value
  );
  const cbmM3 = calculateSkuCbmFromCm(lengthCm, widthCm, heightCm, 0);

  if (!kodeSku) {
    alert('Kode SKU wajib diisi!');
    return;
  }
  if (!skuDeskripsi) {
    alert('SKU Deskripsi wajib diisi!');
    return;
  }

  try {
    const result = await upsertSingleMasterSkuToDB8(
      {
        kodeSku,
        skuDeskripsi,
        skuVarian,
        status,
        grossWeightGr,
        netWeightGr,
        lengthCm,
        widthCm,
        heightCm,
        skuRules,
        deskripsiRules,
        cbmM3
      },
      { editId: masterSkuEditOriginalId, editKey: masterSkuEditOriginalKey }
    );

    if (result && result.duplicate) {
      if (typeof showInteractiveActionNotification === 'function') {
        showInteractiveActionNotification({
          title: 'Data Duplikat Difilter',
          subtitle: result.message || 'Kombinasi Kode SKU, SKU Deskripsi, dan SKU Varian sudah terdaftar di MySQL. Data lama tidak ditimpa.',
          badgeText: 'DUPLICATE SKIPPED',
          theme: 'amber',
          icon: 'fa-filter',
          details: [
            { label: 'Kode SKU', value: kodeSku },
            { label: 'SKU Varian', value: skuVarian || '-' },
            { label: 'SKU Deskripsi', value: skuDeskripsi, fullWidth: true }
          ],
          autoCloseMs: 4500
        });
      } else {
        alert(result.message || 'Data duplikat difilter: kombinasi Kode SKU, SKU Deskripsi, dan SKU Varian sudah terdaftar.');
      }
      return;
    }

    const { record, isUpdated } = result;
    closeMasterSkuFormModal();

    if (typeof pushSystemNotification === 'function') {
      pushSystemNotification({
        type: isUpdated ? 'UPDATE_MASTER_SKU' : 'CREATE_MASTER_SKU',
        title: isUpdated ? 'Perbarui Master SKU' : 'Input Master SKU Baru',
        message: `SKU "${record.kodeSku}" (${record.skuDeskripsi}) ${isUpdated ? 'berhasil diperbarui' : 'berhasil disimpan'} ke MySQL (CBM: ${formatCbmDisplay(record.cbmM3)} m³).`,
        icon: 'fa-boxes-packing',
        badgeClass: isUpdated ? 'bg-sky-100 text-sky-800' : 'bg-emerald-100 text-emerald-800'
      });
    }

    if (typeof showInteractiveActionNotification === 'function') {
      showInteractiveActionNotification({
        title: isUpdated ? 'Master SKU Berhasil Diperbarui!' : 'Master SKU Baru Tersimpan ke MySQL!',
        subtitle: isUpdated
          ? `Perubahan pada SKU "${record.kodeSku}" telah disimpan permanen di database MySQL.`
          : `SKU "${record.kodeSku}" telah disimpan permanen ke database MySQL.`,
        badgeText: isUpdated ? 'MASTER SKU UPDATED' : 'NEW MASTER SKU SAVED',
        theme: isUpdated ? 'sky' : 'emerald',
        icon: 'fa-boxes-packing',
        details: [
          { label: 'Kode SKU', value: record.kodeSku },
          { label: 'SKU Varian', value: record.skuVarian || '-' },
          { label: 'Status & Rules', value: `${record.status} • ${record.skuRules}` },
          { label: 'SKU Deskripsi', value: record.skuDeskripsi, fullWidth: true },
          { label: 'Dimensi (P×L×T)', value: `${record.lengthCm} × ${record.widthCm} × ${record.heightCm} cm` },
          { label: 'Kalkulasi CBM (m³)', value: `${formatCbmDisplay(record.cbmM3)} m³` }
        ],
        autoCloseMs: 4200
      });
    }
  } catch (err) {
    alert('Gagal menyimpan Master SKU: ' + (err.message || err));
  }
}

// ============================================================================
// WIDGET KALKULATOR CBM CEPAT (cm -> m³) DI HALAMAN MASTER SKU
// ============================================================================
function toggleQuickCbmCalculatorPanel() {
  const panel = getEl('quickCbmCalculatorPanel');
  if (!panel) return;
  panel.classList.toggle('hidden');
}

function updateQuickCbmCalculator() {
  const l = parseMasterSkuNumeric(getEl('quickCbmLengthCm')?.value);
  const w = parseMasterSkuNumeric(getEl('quickCbmWidthCm')?.value);
  const h = parseMasterSkuNumeric(getEl('quickCbmHeightCm')?.value);
  const qty = Math.max(1, parseMasterSkuNumeric(getEl('quickCbmQtyPcs')?.value) || 1);

  const singleCbm = calculateSkuCbmFromCm(l, w, h, 0);
  const totalCbm = Number((singleCbm * qty).toFixed(6));

  const singleEl = getEl('quickCbmSingleResult');
  const totalEl = getEl('quickCbmTotalResult');
  if (singleEl) singleEl.textContent = `${formatCbmDisplay(singleCbm)} m³`;
  if (totalEl) totalEl.textContent = `${formatCbmDisplay(totalCbm)} m³`;
}

// ============================================================================
// TEMPLATE EXCEL & BULK UPLOAD MASTER SKU (AUTO-REPLACE DUPLICATE)
// ============================================================================
function downloadMasterSkuTemplateExcel() {
  if (typeof XLSX === 'undefined') {
    alert('Pustaka Excel (SheetJS) sedang dimuat. Silakan coba sesaat lagi.');
    return;
  }

  const sampleRows = [
    {
      'Kode SKU': '8997236410104',
      'SKU Deksripsi': 'Glowsophy Cica Panthenol Soothing Moisturizer Size 100ml',
      'SKU Varian': '',
      'Status': 'Active',
      'Gross Weight (gr)': 135,
      'Net Weight (gr)': 100,
      'Length (cm)': 6.5,
      'Width (cm)': 6.5,
      'Height (cm)': 7.2,
      'SKU Rules': 'FEFO',
      'Deskripsi Rules': 'First Expired First Out',
      'CBM (m³)': calculateSkuCbmFromCm(6.5, 6.5, 7.2)
    },
    {
      'Kode SKU': '8997236410081',
      'SKU Deksripsi': 'Glowsophy Watermelon Brightening Moisturizer [Size 100 ml]',
      'SKU Varian': '',
      'Status': 'Active',
      'Gross Weight (gr)': 135,
      'Net Weight (gr)': 100,
      'Length (cm)': 6.5,
      'Width (cm)': 6.5,
      'Height (cm)': 7.2,
      'SKU Rules': 'FEFO',
      'Deskripsi Rules': 'First Expired First Out',
      'CBM (m³)': calculateSkuCbmFromCm(6.5, 6.5, 7.2)
    },
    {
      'Kode SKU': '9551015111011',
      'SKU Deksripsi': 'YOU Golden Age Refining Serum',
      'SKU Varian': '',
      'Status': 'Active',
      'Gross Weight (gr)': 95,
      'Net Weight (gr)': 20,
      'Length (cm)': 4.2,
      'Width (cm)': 4.2,
      'Height (cm)': 10.5,
      'SKU Rules': 'FIFO',
      'Deskripsi Rules': 'First In First Out',
      'CBM (m³)': calculateSkuCbmFromCm(4.2, 4.2, 10.5)
    }
  ];

  const ws = XLSX.utils.json_to_sheet(sampleRows);
  ws['!cols'] = [
    { wch: 20 },
    { wch: 48 },
    { wch: 16 },
    { wch: 12 },
    { wch: 18 },
    { wch: 16 },
    { wch: 14 },
    { wch: 14 },
    { wch: 14 },
    { wch: 12 },
    { wch: 24 },
    { wch: 16 }
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'SKU LIST');
  XLSX.writeFile(wb, 'Template_Master_SKU_Oxygen_v154.xlsx');

  if (typeof showCustomToast === 'function') {
    showCustomToast('Template Excel Master SKU berhasil diunduh!', true);
  }
}

async function handleMasterSkuExcelUpload(event) {
  const inputEl = event && event.target ? event.target : null;
  if (typeof canCurrentUserManageMasterSku === 'function' && !canCurrentUserManageMasterSku()) {
    alert('Akses Ditolak: Anda tidak memiliki izin mengelola Master SKU.');
    if (inputEl) inputEl.value = '';
    return;
  }
  const file = inputEl && inputEl.files ? inputEl.files[0] : null;
  if (!file) return;

  if (typeof XLSX === 'undefined') {
    alert('Pustaka Excel belum siap. Silakan muat ulang halaman.');
    if (inputEl) inputEl.value = '';
    return;
  }

  const reader = new FileReader();
  reader.onload = async function (e) {
    try {
      const data = new Uint8Array(e.target.result);
      const workbook = XLSX.read(data, { type: 'array' });
      const sheetName = workbook.SheetNames.includes('SKU LIST')
        ? 'SKU LIST'
        : workbook.SheetNames[0];
      const sheet = workbook.Sheets[sheetName];
      const rows = XLSX.utils.sheet_to_json(sheet, { defval: '' });

      if (!rows || rows.length === 0) {
        alert('File Excel/CSV kosong atau tidak memiliki baris data SKU!');
        if (inputEl) inputEl.value = '';
        return;
      }

      const validParsedRows = [];
      let emptyRowCount = 0;
      const actorName = (typeof currentUser === 'object' && currentUser)
        ? (currentUser.fullName || currentUser.username || 'Sistem')
        : 'Sistem';
      const nowTs = Date.now();

      rows.forEach(rawRow => {
        const norm = normalizeSingleMasterSkuRecord(rawRow);
        if (!norm || !norm.kodeSku) {
          emptyRowCount++;
          return;
        }
        norm.updatedAtMs = nowTs;
        norm.updatedBy = actorName;
        validParsedRows.push(norm);
      });

      if (inputEl) inputEl.value = '';

      if (validParsedRows.length === 0) {
        alert('Tidak ada baris data SKU yang valid (Kode SKU kosong pada seluruh baris).');
        return;
      }

      if (typeof showCustomToast === 'function') {
        showCustomToast(`Mengunggah ${validParsedRows.length.toLocaleString('id-ID')} baris SKU ke MySQL...`, true);
      }

      const uploadSummary = await pushBulkMasterSkuToDB8(validParsedRows, 'EXCEL_UPLOAD');
      await loadMasterSkuFromDB8(true);

      const totalSkippedInvalid = emptyRowCount + (uploadSummary.invalidCount || 0);
      const insertedCount = uploadSummary.insertedCount || 0;
      const duplicateCount = uploadSummary.duplicateCount || 0;
      const failedCount = uploadSummary.failedCount || 0;
      const sampleDupCodes = (uploadSummary.duplicates || [])
        .slice(0, 5)
        .map(d => `${d.kodeSku}${d.skuVarian ? ` (${d.skuVarian})` : ''}`)
        .join(', ');

      if (typeof pushSystemNotification === 'function') {
        pushSystemNotification({
          type: 'UPLOAD_MASTER_SKU',
          title: 'Upload Excel Master SKU (MySQL)',
          message: `Upload "${file.name}" selesai: ${insertedCount} SKU baru masuk, ${duplicateCount} duplikat difilter (Total: ${masterSkuRecords.length} SKU).`,
          icon: 'fa-file-arrow-up',
          badgeClass: insertedCount > 0 ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
        });
      }

      if (typeof showInteractiveActionNotification === 'function') {
        const details = [
          { label: 'Nama File', value: file.name, fullWidth: true },
          { label: 'SKU Baru Masuk MySQL', value: `${insertedCount.toLocaleString('id-ID')} SKU` },
          { label: 'Duplikat Difilter/Dilewati', value: `${duplicateCount.toLocaleString('id-ID')} SKU` },
          { label: 'Baris Kosong / Tidak Valid', value: `${totalSkippedInvalid.toLocaleString('id-ID')} Baris` },
          { label: 'Total Master SKU di MySQL', value: `${masterSkuRecords.length.toLocaleString('id-ID')} SKU` }
        ];
        if (failedCount > 0) {
          details.push({ label: 'Baris Gagal Simpan', value: `${failedCount.toLocaleString('id-ID')} Baris` });
        }
        if (sampleDupCodes) {
          details.push({ label: 'Contoh Duplikat Dilewati', value: sampleDupCodes, fullWidth: true });
        }
        showInteractiveActionNotification({
          title: insertedCount > 0 ? 'Upload Master SKU Selesai!' : 'Upload Selesai (Semua Duplikat Difilter)',
          subtitle: insertedCount > 0
            ? 'Seluruh SKU baru non-duplikat telah tersimpan permanen di MySQL, sedangkan data duplikat difilter.'
            : 'Tidak ada SKU baru yang ditambahkan karena seluruh baris valid sudah terdaftar di database.',
          badgeText: failedCount > 0 ? 'PARTIAL IMPORT WARNING' : 'MYSQL MASTER SKU SYNCED',
          theme: failedCount > 0 || insertedCount === 0 ? 'amber' : 'emerald',
          icon: 'fa-file-circle-check',
          details,
          autoCloseMs: 6000
        });
      }
    } catch (err) {
      console.error('Upload Master SKU error:', err);
      await loadMasterSkuFromDB8(true).catch(() => null);
      alert('Gagal mengunggah Master SKU ke MySQL: ' + (err.message || 'Pastikan sesi login masih aktif dan format sesuai Template Excel.'));
      if (inputEl) inputEl.value = '';
    }
  };
  reader.readAsArrayBuffer(file);
}

// ============================================================================
// EXPORT LANGSUNG MASTER SKU KE EXCEL / CSV ( MENGIKUTI TABEL YANG TERSEDIA )
// ============================================================================
function buildMasterSkuExportRows(sourceList) {
  const list = Array.isArray(sourceList) ? sourceList : getFilteredMasterSkuRecords();
  return list.map(item => ({
    'Kode SKU': item.kodeSku || '',
    'SKU Deksripsi': item.skuDeskripsi || '',
    'SKU Varian': item.skuVarian || '',
    'Status': item.status || 'Active',
    'Gross Weight (gr)': Number(item.grossWeightGr) || 0,
    'Net Weight (gr)': Number(item.netWeightGr) || 0,
    'Length (cm)': Number(item.lengthCm) || 0,
    'Width (cm)': Number(item.widthCm) || 0,
    'Height (cm)': Number(item.heightCm) || 0,
    'SKU Rules': item.skuRules || 'FEFO',
    'Deskripsi Rules': item.deskripsiRules || '',
    'CBM (m³)': Number(item.cbmM3) || 0
  }));
}

function exportMasterSkuDirect(format = 'xlsx') {
  const fmt = String(format || 'xlsx').toLowerCase();
  const filtered = getFilteredMasterSkuRecords();
  if (!filtered || filtered.length === 0) {
    alert('Tidak ada data Master SKU pada tabel saat ini untuk diekspor!');
    return;
  }

  const exportRows = buildMasterSkuExportRows(filtered);
  const dateStr = typeof getTodayDateStr === 'function' ? getTodayDateStr() : 'Export';

  if (fmt === 'csv' || typeof XLSX === 'undefined') {
    const headers = Object.keys(exportRows[0]);
    const csvLines = [
      headers.join(','),
      ...exportRows.map(row =>
        headers.map(h => `"${String(row[h] ?? '').replace(/"/g, '""')}"`).join(',')
      )
    ];
    const blob = new Blob(['\uFEFF' + csvLines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Master_SKU_Oxygen_${dateStr}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  } else {
    const ws = XLSX.utils.json_to_sheet(exportRows);
    ws['!cols'] = [
      { wch: 20 }, { wch: 48 }, { wch: 16 }, { wch: 12 },
      { wch: 18 }, { wch: 16 }, { wch: 14 }, { wch: 14 },
      { wch: 14 }, { wch: 12 }, { wch: 24 }, { wch: 16 }
    ];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'SKU LIST');
    XLSX.writeFile(wb, `Master_SKU_Oxygen_${dateStr}.xlsx`);
  }

  if (typeof showCustomToast === 'function') {
    showCustomToast(`Berhasil mengekspor ${exportRows.length.toLocaleString('id-ID')} baris Master SKU!`, true);
  }
}

function openMasterSkuInCustomExportMenu() {
  if (typeof switchTab === 'function') {
    switchTab('exportcsv');
    setTimeout(() => {
      const reportTypeSelect = getEl('exportReportType');
      if (reportTypeSelect) {
        reportTypeSelect.value = 'MASTER_SKU';
        if (typeof handleExportReportTypeChange === 'function') {
          handleExportReportTypeChange();
        }
      }
    }, 80);
  }
}

if (typeof window !== 'undefined') {
  window.applyMasterSkuSummaryFilter = applyMasterSkuSummaryFilter;
  window.getMasterSkuCompositeKey = getMasterSkuCompositeKey;
  window.sanitizeSkuFirebaseKey = sanitizeSkuFirebaseKey;
  window.calculateSkuCbmFromCm = calculateSkuCbmFromCm;
  window.normalizeSingleMasterSkuRecord = normalizeSingleMasterSkuRecord;
  window.normalizeMasterSkuArray = normalizeMasterSkuArray;
  window.loadMasterSkuFromDB8 = loadMasterSkuFromDB8;
  window.pushBulkMasterSkuToDB8 = pushBulkMasterSkuToDB8;
  window.upsertSingleMasterSkuToDB8 = upsertSingleMasterSkuToDB8;
  window.deleteMasterSkuFromDB8 = deleteMasterSkuFromDB8;
  window.getFilteredMasterSkuRecords = getFilteredMasterSkuRecords;
  window.handleMasterSkuFilterChange = handleMasterSkuFilterChange;
  window.handleMasterSkuSearchOrFilter = handleMasterSkuFilterChange;
  window.resetMasterSkuFilters = resetMasterSkuFilters;
  window.changeMasterSkuPage = changeMasterSkuPage;
  window.renderMasterSkuSection = renderMasterSkuSection;
  window.openMasterSkuFormModal = openMasterSkuFormModal;
  window.openMasterSkuModal = openMasterSkuFormModal;
  window.closeMasterSkuFormModal = closeMasterSkuFormModal;
  window.closeMasterSkuModal = closeMasterSkuFormModal;
  window.handleSkuKodeLiveCheck = handleSkuKodeLiveCheck;
  window.checkMasterSkuDuplicateLive = handleSkuKodeLiveCheck;
  window.handleSkuRulesSelectChange = handleSkuRulesSelectChange;
  window.handleModalSkuRulesChange = handleSkuRulesSelectChange;
  window.updateModalSkuCbmPreview = updateModalSkuCbmPreview;
  window.updateModalMasterSkuCbmPreview = updateModalSkuCbmPreview;
  window.handleMasterSkuFormSubmit = handleMasterSkuFormSubmit;
  window.handleSaveMasterSkuSubmit = handleMasterSkuFormSubmit;
  window.toggleQuickCbmCalculatorPanel = toggleQuickCbmCalculatorPanel;
  window.toggleQuickCbmCalculator = toggleQuickCbmCalculatorPanel;
  window.updateQuickCbmCalculator = updateQuickCbmCalculator;
  window.handleQuickCbmCalculatorInput = updateQuickCbmCalculator;
  window.downloadMasterSkuTemplateExcel = downloadMasterSkuTemplateExcel;
  window.handleMasterSkuExcelUpload = handleMasterSkuExcelUpload;
  window.buildMasterSkuExportRows = buildMasterSkuExportRows;
  window.exportMasterSkuDirect = exportMasterSkuDirect;
  window.openMasterSkuInCustomExportMenu = openMasterSkuInCustomExportMenu;
}
