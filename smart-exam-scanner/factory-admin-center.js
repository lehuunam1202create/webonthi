/* AETHERIA AUTO EXAM FACTORY 10,000 — Admin Approval Center & Content Publisher
 * Separates content publishing (Firestore/Storage OR versioned JSON fallback)
 * from source code deployment (GitHub PR -> CI -> GitHub Actions Pages).
 * NEVER claims realtime active if Firebase is not genuinely configured.
 */
(function (global) {
  'use strict';
  if (global.AETHERIA_ADMIN_CENTER) return;

  const QUEUE_KEY = 'aetheria_factory_queue_v1';
  const STAGES = [
    { id: 'new_doc', label: 'Tài liệu mới' },
    { id: 'ocr_running', label: 'Đang OCR' },
    { id: 'images_extracted', label: 'Đã trích ảnh' },
    { id: 'pending_review', label: 'Chờ kiểm duyệt' },
    { id: 'approved', label: 'Đề đã duyệt' },
    { id: 'published', label: 'Đã xuất bản' },
    { id: 'history', label: 'Lịch sử' }
  ];

  function loadQueue() {
    try {
      const a = JSON.parse(localStorage.getItem(QUEUE_KEY) || '[]');
      return Array.isArray(a) ? a : [];
    } catch (_) { return []; }
  }
  function saveQueue(arr) {
    try { localStorage.setItem(QUEUE_KEY, JSON.stringify(arr.slice(0, 200))); } catch (_) {}
  }

  function buildPrePublishReport(bank, assets) {
    const mcqs = Array.isArray(bank && bank.mcq) ? bank.mcq : [];
    const dss = Array.isArray(bank && bank.ds) ? bank.ds : [];
    const all = [...mcqs, ...dss];
    const seen = new Set();
    let valid = 0, unverified = 0, error = 0, dup = 0;

    all.forEach(q => {
      if (seen.has(q.id)) { dup++; return; }
      seen.add(q.id);
      const st = q.ocrMeta && q.ocrMeta.status;
      if (st === 'EXTRACTION_FAILED' || st === 'LOW_CONFIDENCE') error++;
      else if (q.type === 'II') {
        if (!q.statements || q.statements.length !== 4) error++;
        else if (q.statements.some(s => typeof s.answer !== 'boolean')) unverified++;
        else valid++;
      } else {
        if (!q.options || !q.options.A || !q.options.B || !q.options.C || !q.options.D) error++;
        else if (!q.answer) unverified++;
        else valid++;
      }
    });

    const assetList = Array.isArray(assets) ? assets : [];
    const linkedIds = new Set((bank && bank.assetLinks || []).map(x => x.assetId));
    const linkedCount = assetList.filter(a => linkedIds.has(a.assetId)).length;
    const unlinkedCount = Math.max(0, assetList.length - linkedCount);

    return {
      total: all.length,
      valid,
      unverified,
      error,
      dup,
      linkedImages: linkedCount,
      unlinkedImages: unlinkedCount,
      version: (bank && bank.schemaVersion) || '1.0',
      source: (bank && bank.sourceDocument && bank.sourceDocument.fileName) || 'unknown',
      publishReady: all.length > 0 && error === 0 && dup === 0
    };
  }

  function detectPublishChannel() {
    const fb = global.AETHERIA_FIREBASE;
    if (fb && typeof fb.getState === 'function') {
      const st = fb.getState();
      if (st && st.status === 'ready' && st.liveStatus === 'live') {
        return { mode: 'firestore_realtime', label: 'Firebase Firestore (Realtime LIVE)', ready: true };
      }
    }
    return {
      mode: 'github_json_fallback',
      label: 'Versioned JSON Fallback (chưa phát hiện Firestore realtime)',
      ready: true
    };
  }

  function upsertJob(job) {
    const list = loadQueue();
    const idx = list.findIndex(x => x.docId === job.docId);
    const rec = Object.assign({ stage: 'new_doc', updatedAt: new Date().toISOString() }, job);
    if (idx >= 0) list[idx] = Object.assign({}, list[idx], rec);
    else list.unshift(rec);
    saveQueue(list);
    return rec;
  }

  global.AETHERIA_ADMIN_CENTER = {
    STAGES,
    loadQueue,
    upsertJob,
    buildPrePublishReport,
    detectPublishChannel
  };
})(window);
