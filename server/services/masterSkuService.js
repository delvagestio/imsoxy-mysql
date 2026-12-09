import crypto from 'node:crypto';

const SKU_CODE_MAX_LEN = 100;
const SKU_DESC_MAX_LEN = 255;
const SKU_VARIANT_MAX_LEN = 100;
const SKU_RULES_MAX_LEN = 20;
const SKU_RULES_DESC_MAX_LEN = 150;
const SKU_UPDATED_BY_MAX_LEN = 100;
const SKU_ID_MAX_LEN = 100;

export function parseNumericValue(val, fallback = 0) {
  if (val === null || val === undefined || val === '') return fallback;
  if (typeof val === 'number') return Number.isFinite(val) ? val : fallback;
  const cleaned = String(val).trim().replace(/,/g, '.').replace(/[^0-9.-]/g, '');
  const num = parseFloat(cleaned);
  return Number.isFinite(num) ? num : fallback;
}

export function calculateSkuCbmM3(lengthCm, widthCm, heightCm, fallbackCbm = 0) {
  const l = parseNumericValue(lengthCm, 0);
  const w = parseNumericValue(widthCm, 0);
  const h = parseNumericValue(heightCm, 0);
  if (l > 0 && w > 0 && h > 0) {
    return Number(((l * w * h) / 1000000).toFixed(6));
  }
  const fb = parseNumericValue(fallbackCbm, 0);
  return fb > 0 ? Number(fb.toFixed(6)) : 0;
}

export function resolveDefaultDeskripsiRules(skuRules, existingDesc = '') {
  const cleanRule = String(skuRules || '').trim().toUpperCase();
  const cleanDesc = String(existingDesc || '').trim();
  if (cleanDesc) return cleanDesc.slice(0, SKU_RULES_DESC_MAX_LEN);
  if (cleanRule === 'FEFO') return 'First Expired First Out';
  if (cleanRule === 'FIFO') return 'First In First Out';
  if (cleanRule === 'LIFO') return 'Last In First Out';
  return '-';
}

export function buildMasterSkuDuplicateKey(record = {}) {
  const cleanCode = String(
    record.kodeSku ?? record.kode_sku ?? record.sku ?? ''
  ).trim().toUpperCase();
  const rawDesc = String(
    record.skuDeskripsi ?? record.sku_deskripsi ?? record.namaBarang ?? record.nama ?? ''
  ).trim();
  const cleanDesc = (rawDesc || '-').toUpperCase();
  const cleanVar = String(
    record.skuVarian ?? record.sku_varian ?? record.varian ?? ''
  ).trim().toUpperCase();
  return `${cleanCode}||${cleanDesc}||${cleanVar}`;
}

export function normalizeMasterSkuInput(raw, nowMs = Date.now()) {
  if (!raw || typeof raw !== 'object') return null;

  const rawCode = String(
    raw.kodeSku ??
    raw.kode_sku ??
    raw['Kode SKU'] ??
    raw['KODE SKU'] ??
    raw.Kode_SKU ??
    raw.sku ??
    raw.SKU ??
    ''
  ).trim().toUpperCase();

  if (!rawCode) return null;

  const kodeSku = rawCode.slice(0, SKU_CODE_MAX_LEN);

  const rawDesc = String(
    raw.skuDeskripsi ??
    raw.sku_deskripsi ??
    raw['SKU Deksripsi'] ??
    raw['SKU Deskripsi'] ??
    raw.SKU_Deskripsi ??
    raw.SKU_Deksripsi ??
    raw.namaBarang ??
    raw.nama ??
    raw.deskripsi ??
    ''
  ).trim();
  const skuDeskripsi = (rawDesc || '-').slice(0, SKU_DESC_MAX_LEN);

  const rawVarian = String(
    raw.skuVarian ??
    raw.sku_varian ??
    raw['SKU Varian'] ??
    raw.SKU_Varian ??
    raw.varian ??
    ''
  ).trim();
  const skuVarian = rawVarian.slice(0, SKU_VARIANT_MAX_LEN);

  const rawStatus = String(raw.status ?? raw['Status'] ?? 'Active').trim();
  const status = /^inactive|nonaktif|non-aktif|mati$/i.test(rawStatus) ? 'Inactive' : 'Active';

  const grossWeightGr = parseNumericValue(
    raw.grossWeightGr ?? raw.gross_weight_gr ?? raw['Gross Weight (gr)'] ?? raw.Gross_Weight ?? raw.beratGr,
    0
  );
  const netWeightGr = parseNumericValue(
    raw.netWeightGr ?? raw.net_weight_gr ?? raw['Net Weight (gr)'] ?? raw.Net_Weight,
    0
  );
  const lengthCm = parseNumericValue(
    raw.lengthCm ?? raw.length_cm ?? raw.panjangCm ?? raw['Length (cm)'] ?? raw.Length_cm ?? raw.length,
    0
  );
  const widthCm = parseNumericValue(
    raw.widthCm ?? raw.width_cm ?? raw.lebarCm ?? raw['Width (cm)'] ?? raw.Width_cm ?? raw.width,
    0
  );
  const heightCm = parseNumericValue(
    raw.heightCm ?? raw.height_cm ?? raw.tinggiCm ?? raw['Height (cm)'] ?? raw.Height_cm ?? raw.height,
    0
  );

  const rawRules = raw.skuRules ?? raw.sku_rules ?? raw['SKU Rules'] ?? raw.SKU_Rules ?? raw.fefoFifo;
  const skuRules = (
    rawRules !== undefined && rawRules !== null && String(rawRules).trim() !== ''
      ? String(rawRules).trim().toUpperCase()
      : (raw.isFefo === false ? 'FIFO' : 'FEFO')
  ).slice(0, SKU_RULES_MAX_LEN);

  const deskripsiRules = resolveDefaultDeskripsiRules(
    skuRules,
    raw.deskripsiRules ?? raw.deskripsi_rules ?? raw['Deskripsi Rules'] ?? raw.Deskripsi_Rules ?? ''
  );

  const rawCbm = raw.cbmM3 ?? raw.cbm_m3 ?? raw['CBM (m³)'] ?? raw['CBM (m3)'] ?? raw.CBM ?? 0;
  const cbmM3 = calculateSkuCbmM3(lengthCm, widthCm, heightCm, rawCbm);

  const rawId = raw.id !== undefined && raw.id !== null ? String(raw.id).trim().slice(0, SKU_ID_MAX_LEN) : '';
  const updatedBy = String(raw.updatedBy ?? raw.updated_by ?? '').trim().slice(0, SKU_UPDATED_BY_MAX_LEN);
  const parsedUpdatedAt = Number(raw.updatedAtMs ?? raw.updated_at_ms);
  const updatedAtMs = Number.isFinite(parsedUpdatedAt) && parsedUpdatedAt > 0 ? parsedUpdatedAt : nowMs;

  return {
    id: rawId,
    kodeSku,
    skuDeskripsi,
    skuVarian,
    status,
    grossWeightGr,
    netWeightGr,
    lengthCm,
    widthCm,
    heightCm,
    cbmM3,
    skuRules,
    deskripsiRules,
    updatedBy,
    updatedAtMs,
  };
}

export function buildBaseSkuId(kodeSku) {
  return String(kodeSku || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '_').slice(0, 60) || 'SKU';
}

export function generateDeterministicSkuId(norm, usedIdsSet = new Set()) {
  const explicitId = String(norm?.id || '').trim().slice(0, SKU_ID_MAX_LEN);
  if (explicitId && !usedIdsSet.has(explicitId)) {
    return explicitId;
  }

  const baseCode = buildBaseSkuId(norm?.kodeSku);
  if (!usedIdsSet.has(baseCode)) {
    return baseCode;
  }

  const dupKey = buildMasterSkuDuplicateKey(norm);
  const hash12 = crypto.createHash('sha1').update(dupKey, 'utf8').digest('hex').slice(0, 12);
  let candidate = `${baseCode}__${hash12}`.slice(0, SKU_ID_MAX_LEN);
  let counter = 1;
  while (usedIdsSet.has(candidate)) {
    const suffix = `_${counter}`;
    candidate = `${baseCode.slice(0, 48)}__${hash12}${suffix}`.slice(0, SKU_ID_MAX_LEN);
    counter += 1;
  }
  return candidate;
}

export function formatMasterSkuRow(s) {
  const skuRules = s.sku_rules || 'FEFO';
  const lengthCm = Number(s.length_cm) || 0;
  const widthCm = Number(s.width_cm) || 0;
  const heightCm = Number(s.height_cm) || 0;
  const grossWeightGr = Number(s.gross_weight_gr) || 0;
  return {
    id: s.id,
    sku: s.kode_sku,
    kodeSku: s.kode_sku,
    nama: s.sku_deskripsi,
    namaBarang: s.sku_deskripsi,
    skuDeskripsi: s.sku_deskripsi,
    varian: s.sku_varian || '',
    skuVarian: s.sku_varian || '',
    status: s.status || 'Active',
    grossWeightGr,
    netWeightGr: Number(s.net_weight_gr) || 0,
    beratGr: grossWeightGr,
    panjangCm: lengthCm,
    lebarCm: widthCm,
    tinggiCm: heightCm,
    lengthCm,
    widthCm,
    heightCm,
    cbmM3: Number(s.cbm_m3) || 0,
    skuRules,
    isFefo: skuRules === 'FEFO',
    deskripsiRules: s.deskripsi_rules || '',
    updatedBy: s.updated_by || '',
    updatedAtMs: Number(s.updated_at_ms) || undefined,
  };
}

export function partitionMasterSkuBatch(rawItems, existingRows = [], nowMs = Date.now()) {
  const existingKeySet = new Set();
  const usedIdsSet = new Set();

  for (const row of existingRows || []) {
    if (!row) continue;
    if (row.id) usedIdsSet.add(String(row.id).trim());
    existingKeySet.add(buildMasterSkuDuplicateKey(row));
  }

  const seenInBatchKeySet = new Set();
  const toInsert = [];
  const duplicateItems = [];
  const invalidItems = [];

  (rawItems || []).forEach((raw, idx) => {
    const rowNumber = idx + 1;
    const norm = normalizeMasterSkuInput(raw, nowMs);
    if (!norm || !norm.kodeSku) {
      invalidItems.push({ rowNumber, reason: 'Kode SKU wajib diisi' });
      return;
    }

    const dupKey = buildMasterSkuDuplicateKey(norm);
    if (existingKeySet.has(dupKey)) {
      duplicateItems.push({
        rowNumber,
        kodeSku: norm.kodeSku,
        skuDeskripsi: norm.skuDeskripsi,
        skuVarian: norm.skuVarian,
        reason: 'Sudah terdaftar di database',
      });
      return;
    }

    if (seenInBatchKeySet.has(dupKey)) {
      duplicateItems.push({
        rowNumber,
        kodeSku: norm.kodeSku,
        skuDeskripsi: norm.skuDeskripsi,
        skuVarian: norm.skuVarian,
        reason: 'Duplikat di dalam file upload',
      });
      return;
    }

    seenInBatchKeySet.add(dupKey);
    const assignedId = generateDeterministicSkuId(norm, usedIdsSet);
    usedIdsSet.add(assignedId);
    toInsert.push({ ...norm, id: assignedId, rowNumber });
  });

  return { toInsert, duplicateItems, invalidItems };
}
