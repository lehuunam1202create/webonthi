/* AETHERIA Smart Exam Scanner 10,000 — Core (Preflight, Hash, Cache, Pipeline)
 * Independent module. Does NOT modify existing FERVID / RAW_DATA / grading rules.
 */
(function (global) {
  'use strict';
  if (global.AETHERIA_SCANNER_CORE) return;

  const PARSER_VERSION = '1.0.0';
  const IDB_NAME = 'AetheriaSmartScannerDB';
  const IDB_VERSION = 1;
  const STORES = ['blobs', 'ocrCache', 'sessions', 'assets', 'versions'];

  // ---------------- 1. MAGIC-BYTE FILE SIGNATURE DETECTION ----------------
  const SIGNATURES = [
    { kind: 'pdf', mime: 'application/pdf', bytes: [0x25, 0x50, 0x44, 0x46, 0x2D] }, // %PDF-
    { kind: 'png', mime: 'image/png', bytes: [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A] },
    { kind: 'jpg', mime: 'image/jpeg', bytes: [0xFF, 0xD8, 0xFF] },
    { kind: 'tiff_le', mime: 'image/tiff', bytes: [0x49, 0x49, 0x2A, 0x00] },
    { kind: 'tiff_be', mime: 'image/tiff', bytes: [0x4D, 0x4D, 0x00, 0x2A] },
    { kind: 'zip_or_office', mime: 'application/zip', bytes: [0x50, 0x4B, 0x03, 0x04] }, // ZIP / DOCX / PPTX / XLSX
    { kind: 'ole_office', mime: 'application/x-cfb', bytes: [0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1] } // DOC / PPT / XLS
  ];

  function detectFileSignature(arrayBuffer, fileName, reportedMime) {
    const u8 = new Uint8Array(arrayBuffer.slice(0, 32));
    const hex = Array.from(u8.slice(0, 12)).map(b => b.toString(16).padStart(2, '0')).join('');
    let matched = null;
    for (const sig of SIGNATURES) {
      if (sig.bytes.every((b, i) => u8[i] === b)) { matched = sig; break; }
    }
    // WEBP check: RIFF....WEBP
    if (!matched && u8[0] === 0x52 && u8[1] === 0x49 && u8[2] === 0x46 && u8[3] === 0x46 &&
        u8[8] === 0x57 && u8[9] === 0x45 && u8[10] === 0x42 && u8[11] === 0x50) {
      matched = { kind: 'webp', mime: 'image/webp' };
    }
    // HEIC/HEIF check: ftyp heic/heix/mif1
    const ascii4to12 = String.fromCharCode(...u8.slice(4, 12));
    if (!matched && ascii4to12.startsWith('ftyp') && /(heic|heix|hevc|mif1|msf1)/i.test(ascii4to12)) {
      matched = { kind: 'heic', mime: 'image/heic' };
    }

    const ext = String(fileName || '').split('.').pop().toLowerCase();
    let format = 'unknown';
    let trueMime = matched ? matched.mime : (reportedMime || 'application/octet-stream');

    if (matched) {
      if (matched.kind === 'pdf') format = 'pdf';
      else if (matched.kind === 'png' || matched.kind === 'jpg' || matched.kind === 'webp' || matched.kind === 'heic' || matched.kind.startsWith('tiff')) format = 'image';
      else if (matched.kind === 'zip_or_office') {
        if (ext === 'docx') { format = 'docx'; trueMime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'; }
        else if (ext === 'pptx') { format = 'pptx'; trueMime = 'application/vnd.openxmlformats-officedocument.presentationml.presentation'; }
        else if (ext === 'xlsx') { format = 'xlsx'; trueMime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'; }
        else format = 'zip';
      } else if (matched.kind === 'ole_office') {
        if (ext === 'doc') format = 'doc';
        else if (ext === 'ppt') format = 'ppt';
        else if (ext === 'xls') format = 'xls';
        else format = 'ole_office';
      }
    } else {
      // Text-based sniff (never rely on extension alone)
      const headText = new TextDecoder('utf-8', { fatal: false }).decode(arrayBuffer.slice(0, 512)).trim();
      if (headText.startsWith('{') || headText.startsWith('[')) { format = 'json'; trueMime = 'application/json'; }
      else if (/^<!doctype\s+html|^<html/i.test(headText)) { format = 'html'; trueMime = 'text/html'; }
      else if (ext === 'csv' && headText.includes(',')) { format = 'csv'; trueMime = 'text/csv'; }
      else if (ext === 'md' || /^#{1,6}\s/m.test(headText)) { format = 'md'; trueMime = 'text/markdown'; }
      else if (headText.length > 0 && !/[\x00-\x08\x0E-\x1F]/.test(headText)) { format = 'txt'; trueMime = 'text/plain'; }
    }

    return {
      format,
      trueMime,
      signatureHex: hex,
      reportedMime: reportedMime || '',
      extensionMismatch: matched && matched.kind === 'pdf' && ext !== 'pdf'
    };
  }

  // ---------------- 2. GOOGLE DRIVE URL PARSER ----------------
  function parseGoogleDriveUrl(url) {
    const raw = String(url || '').trim();
    if (!raw) return null;
    const patterns = [
      { type: 'gdoc', re: /docs\.google\.com\/document\/d\/([a-zA-Z0-9_-]+)/ },
      { type: 'gsheet', re: /docs\.google\.com\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/ },
      { type: 'gslides', re: /docs\.google\.com\/presentation\/d\/([a-zA-Z0-9_-]+)/ },
      { type: 'gdrive_file', re: /drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)/ },
      { type: 'gdrive_file', re: /drive\.google\.com\/open\?.*?id=([a-zA-Z0-9_-]+)/ },
      { type: 'gdrive_file', re: /[?&]id=([a-zA-Z0-9_-]{15,})/ }
    ];
    for (const p of patterns) {
      const m = raw.match(p.re);
      if (m) {
        return {
          provider: 'google_drive',
          resourceType: p.type,
          fileId: m[1],
          originalUrl: raw,
          exportHint: p.type === 'gdoc' ? 'application/pdf' :
                      p.type === 'gsheet' ? 'text/csv' :
                      p.type === 'gslides' ? 'application/pdf' : 'download'
        };
      }
    }
    return null;
  }

  // ---------------- 3. SHA-256 & COMPOSITE CACHE KEY ----------------
  async function computeSha256(arrayBuffer) {
    if (global.crypto && crypto.subtle && crypto.subtle.digest) {
      const hashBuf = await crypto.subtle.digest('SHA-256', arrayBuffer);
      return Array.from(new Uint8Array(hashBuf)).map(b => b.toString(16).padStart(2, '0')).join('');
    }
    // Lightweight fallback hash only if Web Crypto unavailable (e.g. non-HTTPS context)
    const u8 = new Uint8Array(arrayBuffer);
    let h = 2166136261 >>> 0;
    for (let i = 0; i < u8.length; i += Math.max(1, Math.floor(u8.length / 8192))) {
      h ^= u8[i]; h = Math.imul(h, 16777619) >>> 0;
    }
    return 'fnv_' + u8.length + '_' + h.toString(16).padStart(8, '0');
  }

  function buildCacheKey({ fileHash, parserVersion, engineVersion, language, settings }) {
    const s = JSON.stringify({
      h: fileHash || '',
      p: parserVersion || PARSER_VERSION,
      e: engineVersion || 'auto',
      l: language || 'vi+en',
      o: settings || {}
    });
    return s;
  }

  // ---------------- 4. INDEXEDDB STORAGE (BLOBS, CACHE, SESSIONS, ASSETS) ----------------
  let dbPromise = null;
  function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve) => {
      if (typeof indexedDB === 'undefined') { resolve(null); return; }
      const req = indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('blobs')) db.createObjectStore('blobs', { keyPath: 'docId' });
        if (!db.objectStoreNames.contains('ocrCache')) db.createObjectStore('ocrCache', { keyPath: 'cacheKey' });
        if (!db.objectStoreNames.contains('sessions')) db.createObjectStore('sessions', { keyPath: 'docId' });
        if (!db.objectStoreNames.contains('assets')) db.createObjectStore('assets', { keyPath: 'assetId' });
        if (!db.objectStoreNames.contains('versions')) db.createObjectStore('versions', { keyPath: 'versionId' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    });
    return dbPromise;
  }

  async function idbPut(store, record) {
    const db = await openDB();
    if (!db) return false;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(store, 'readwrite');
        tx.objectStore(store).put(record);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
      } catch (_) { resolve(false); }
    });
  }

  async function idbGet(store, key) {
    const db = await openDB();
    if (!db) return null;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(store, 'readonly');
        const req = tx.objectStore(store).get(key);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
      } catch (_) { resolve(null); }
    });
  }

  async function idbGetAll(store) {
    const db = await openDB();
    if (!db) return [];
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(store, 'readonly');
        const req = tx.objectStore(store).getAll();
        req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
        req.onerror = () => resolve([]);
      } catch (_) { resolve([]); }
    });
  }

  async function idbDelete(store, key) {
    const db = await openDB();
    if (!db) return false;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(store, 'readwrite');
        tx.objectStore(store).delete(key);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
      } catch (_) { resolve(false); }
    });
  }

  // ---------------- 5. FILE PREFLIGHT & DUPLICATE CHECK ----------------
  async function preflightFile(file, opts) {
    const maxBytes = (opts && opts.maxBytes) || 120 * 1024 * 1024; // 120 MB soft guard
    const warnings = [];
    const errors = [];

    if (!file) return { ok: false, errors: ['Không có tệp đầu vào.'], warnings };
    if (file.size === 0) return { ok: false, errors: ['Tệp rỗng (0 byte).'], warnings };
    if (file.size > maxBytes) warnings.push(`Dung lượng lớn (${(file.size / 1048576).toFixed(1)} MB) — sẽ xử lý theo từng trang và giới hạn đồng thời.`);

    const buf = await file.arrayBuffer();
    const sig = detectFileSignature(buf, file.name, file.type);
    const sha256 = await computeSha256(buf);
    if (sig.extensionMismatch) warnings.push('Đuôi file không khớp chữ ký nhị phân — đã nhận diện theo byte signature.');

    // Check password-protected PDF hint
    let encryptedHint = false;
    if (sig.format === 'pdf') {
      const tail = new TextDecoder('latin1').decode(buf.slice(Math.max(0, buf.byteLength - 4096)));
      const head = new TextDecoder('latin1').decode(buf.slice(0, Math.min(buf.byteLength, 16384)));
      if (/\/Encrypt\b/.test(head) || /\/Encrypt\b/.test(tail)) {
        encryptedHint = true;
        warnings.push('Phát hiện dấu hiệu PDF có thể được bảo vệ mật khẩu (/Encrypt).');
      }
    }

    // Duplicate detection against existing sessions
    const existingSessions = await idbGetAll('sessions');
    const duplicate = existingSessions.find(s => s && s.sha256 === sha256) || null;
    if (duplicate) warnings.push(`Tài liệu trùng SHA-256 với phiên "${duplicate.fileName}" (${duplicate.docId}). Có thể tái sử dụng kết quả cache.`);

    const docId = duplicate ? duplicate.docId : ('doc_' + sha256.slice(0, 16));
    return {
      ok: errors.length === 0,
      docId,
      fileName: file.name,
      sizeBytes: file.size,
      sha256,
      format: sig.format,
      trueMime: sig.trueMime,
      signatureHex: sig.signatureHex,
      encryptedHint,
      duplicateSession: duplicate,
      warnings,
      errors,
      buffer: buf
    };
  }

  // ---------------- 6. CONCURRENCY-LIMITED PIPELINE RUNNER ----------------
  async function runWithConcurrency(items, concurrency, workerFn, { signal, onProgress } = {}) {
    const limit = Math.max(1, Math.min(concurrency || 2, navigator.hardwareConcurrency ? Math.min(4, navigator.hardwareConcurrency) : 2));
    const results = new Array(items.length);
    let nextIdx = 0;
    let done = 0;

    async function worker() {
      while (nextIdx < items.length) {
        if (signal && signal.aborted) throw new DOMException('Task cancelled by user', 'AbortError');
        const idx = nextIdx++;
        results[idx] = await workerFn(items[idx], idx);
        done++;
        if (onProgress) onProgress({ done, total: items.length, idx, pct: Math.round((done * 100) / items.length) });
      }
    }
    const workers = [];
    for (let i = 0; i < Math.min(limit, items.length); i++) workers.push(worker());
    await Promise.all(workers);
    return results;
  }

  function isMobileDevice() {
    return window.innerWidth <= 768 || /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent || '');
  }

  global.AETHERIA_SCANNER_CORE = {
    PARSER_VERSION,
    IDB_NAME,
    detectFileSignature,
    parseGoogleDriveUrl,
    computeSha256,
    buildCacheKey,
    openDB,
    idbPut,
    idbGet,
    idbGetAll,
    idbDelete,
    preflightFile,
    runWithConcurrency,
    isMobileDevice
  };
})(window);
