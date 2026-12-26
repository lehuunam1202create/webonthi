/* AETHERIA AUTO EXAM FACTORY 10,000 — OCR Learning Lab
 * Builds a curated, Admin-verified correction dataset (NEVER auto-trains external models).
 * Private documents are never shared externally.
 */
(function (global) {
  'use strict';
  if (global.AETHERIA_OCR_LEARNING_LAB) return;

  const KEY = 'aetheria_ocr_learning_lab_v1';
  const ERROR_CATEGORIES = [
    { id: 'char', label: 'Sai ký tự' },
    { id: 'diacritic', label: 'Sai dấu tiếng Việt' },
    { id: 'superscript', label: 'Sai số mũ' },
    { id: 'subscript', label: 'Sai chỉ số dưới' },
    { id: 'formula', label: 'Sai công thức' },
    { id: 'option', label: 'Sai phương án' },
    { id: 'column_order', label: 'Sai thứ tự cột' },
    { id: 'image_link', label: 'Sai liên kết hình' },
    { id: 'label', label: 'Sai nhãn hình' },
    { id: 'missing_text', label: 'Thiếu văn bản' }
  ];

  function loadAll() {
    try {
      const a = JSON.parse(localStorage.getItem(KEY) || '[]');
      return Array.isArray(a) ? a : [];
    } catch (_) { return []; }
  }
  function saveAll(arr) {
    try { localStorage.setItem(KEY, JSON.stringify(arr.slice(0, 500))); } catch (_) {}
  }

  function recordCorrection({ docId, pageNumber, bbox, originalText, correctedText, engine, engineVersion, errorCategory, adminVerified, isPrivate }) {
    const list = loadAll();
    const entry = {
      id: 'cor_' + Date.now().toString(36) + '_' + Math.floor(Math.random() * 999),
      docId: docId || 'unknown',
      pageNumber: Number(pageNumber) || 1,
      bbox: bbox || null,
      originalText: String(originalText || ''),
      correctedText: String(correctedText || ''),
      engine: engine || 'unknown',
      engineVersion: engineVersion || '1.0',
      errorCategory: ERROR_CATEGORIES.some(c => c.id === errorCategory) ? errorCategory : 'char',
      adminVerified: !!adminVerified,
      isPrivate: isPrivate !== false, // default private-safe
      createdAt: new Date().toISOString()
    };
    list.unshift(entry);
    saveAll(list);
    return entry;
  }

  function getStats() {
    const list = loadAll();
    const byCategory = {};
    const byEngine = {};
    ERROR_CATEGORIES.forEach(c => { byCategory[c.id] = 0; });
    list.forEach(it => {
      byCategory[it.errorCategory] = (byCategory[it.errorCategory] || 0) + 1;
      byEngine[it.engine] = (byEngine[it.engine] || 0) + 1;
    });
    const topCategory = Object.entries(byCategory).sort((a, b) => b[1] - a[1])[0];
    return {
      total: list.length,
      verified: list.filter(x => x.adminVerified).length,
      byCategory,
      byEngine,
      recommendation: topCategory && topCategory[1] > 0
        ? `Lỗi lặp lại nhiều nhất: "${(ERROR_CATEGORIES.find(c => c.id === topCategory[0]) || {}).label}" (${topCategory[1]} lần) — ưu tiên rà soát hoặc chuyển engine chuyên dụng cho nhóm này.`
        : 'Chưa có dữ liệu hiệu chỉnh.'
    };
  }

  function exportDatasetJson(includePrivate) {
    const list = loadAll().filter(x => includePrivate ? true : !x.isPrivate);
    const payload = {
      schema: 'aetheria-ocr-learning-lab-1.0',
      exportedAt: new Date().toISOString(),
      count: list.length,
      entries: list
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'aetheria_ocr_corrections_testset.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  global.AETHERIA_OCR_LEARNING_LAB = {
    ERROR_CATEGORIES,
    loadAll,
    recordCorrection,
    getStats,
    exportDatasetJson
  };
})(window);
