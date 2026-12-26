/* AETHERIA Smart Exam Scanner 10,000 — Multi-Engine OCR Router
 * Selects the optimal engine PER PAGE without calling all engines at once.
 * API keys are NEVER stored in frontend code; external engines call configured backend proxy.
 */
(function (global) {
  'use strict';
  if (global.AETHERIA_OCR_ROUTER) return;

  const DEFAULT_THRESHOLDS = {
    highConfidence: 0.88,
    needsReview: 0.68,
    minDigitalCharsPerPage: 80
  };

  const ENGINE_META = {
    pdfjs_text: { id: 'pdfjs_text', version: 'pdfjs-text-1.0', label: 'ENGINE A · PDF.js Text Layer (Local)' },
    mathpix: { id: 'mathpix', version: 'mathpix-v3-proxy-1.0', label: 'ENGINE B · Mathpix OCR (Backend Proxy)' },
    google_docai: { id: 'google_docai', version: 'docai-layout-proxy-1.0', label: 'ENGINE C · Google Document AI (Backend Proxy)' },
    tesseract_local: { id: 'tesseract_local', version: 'tesseract-local-1.0', label: 'ENGINE D · Tesseract.js Local OCR' }
  };

  // Detect formula / chemistry / physics / multi-column cues from a page descriptor
  function classifyPageContent(pageInfo, subjectHint) {
    const text = String(pageInfo.text || '');
    const charCount = text.replace(/\s+/g, '').length;
    const hasEmbeddedText = charCount >= (pageInfo.minDigitalCharsPerPage || DEFAULT_THRESHOLDS.minDigitalCharsPerPage);

    const mathRegex = /\\(?:frac|int|sum|sqrt|lim|vec|matrix|begin|end)|[∫∑√∞≤≥≠±×÷∂ΔαβγλμνπθωΩ]/;
    const chemRegex = /\b(?:H2SO4|NaOH|HCl|CO2|CaCO3|Fe2O3|CH3COOH|NH3|NO3|SO4|PO4|→|⇌|↑|↓)\b|\b[A-Z][a-z]?\d+[A-Z]/;
    const hasFormulaSignals = mathRegex.test(text) || chemRegex.test(text) ||
      ['math', 'physics', 'chemistry'].includes(String(subjectHint || '').toLowerCase());
    const hasComplexLayout = !!pageInfo.multiColumn || !!pageInfo.hasTables || (pageInfo.imageCount || 0) >= 2;
    const isScan = !hasEmbeddedText && (pageInfo.imageCount > 0 || pageInfo.isImageOnly);

    return { charCount, hasEmbeddedText, hasFormulaSignals, hasComplexLayout, isScan };
  }

  // Decide ONE best engine per page (never blasts all engines simultaneously)
  function selectEngineForPage(pageInfo, opts) {
    const o = opts || {};
    const c = classifyPageContent(pageInfo, o.subject);
    const backendUrl = String(o.backendUrl || '').trim();
    const allowExternal = !!backendUrl && !o.offlineOnly;

    // Rule 1: Digital PDF with full text layer and no heavy formulas/broken layout -> Local PDF.js (0 API cost)
    if (c.hasEmbeddedText && !c.hasFormulaSignals && !o.forceOcr) {
      return {
        engine: 'pdfjs_text',
        reason: 'Trang có text layer đầy đủ (' + c.charCount + ' ký tự), không cần OCR lại.',
        signals: c
      };
    }

    // Rule 2: Math / Physics / Chemistry formulas (if backend proxy configured)
    if (c.hasFormulaSignals && allowExternal && o.enableMathpix !== false) {
      return {
        engine: 'mathpix',
        reason: 'Phát hiện môn/ký hiệu Toán-Lý-Hóa phức tạp — định tuyến tới Mathpix (LaTeX/MathML/SMILES).',
        signals: c
      };
    }

    // Rule 3: Multi-column / complex tables / mixed text+graphics
    if ((c.hasComplexLayout || c.isScan) && allowExternal && o.enableDocAi !== false) {
      return {
        engine: 'google_docai',
        reason: 'Bố cục nhiều cột / bảng biểu / hỗn hợp — định tuyến tới Google Document AI Layout Parser.',
        signals: c
      };
    }

    // Rule 4: Local digital fallback if text exists even with formulas (warn user!)
    if (c.hasEmbeddedText) {
      return {
        engine: 'pdfjs_text',
        reason: 'Chưa cấu hình backend OCR — giữ text layer gốc cục bộ và gắn cảnh báo kiểm tra công thức.',
        signals: c
      };
    }

    // Rule 5: Scanned/image page -> local Tesseract.js fallback
    return {
      engine: 'tesseract_local',
      reason: 'Trang ảnh/scan không có text layer — định tuyến tới OCR cục bộ (Tesseract.js).',
      signals: c
    };
  }

  function classifyConfidence(score, warnings, thresholds) {
    const th = Object.assign({}, DEFAULT_THRESHOLDS, thresholds || {});
    if (score === null || score === undefined || Number.isNaN(Number(score))) {
      return (warnings && warnings.length) ? 'NEEDS_REVIEW' : 'LOW_CONFIDENCE';
    }
    const n = Number(score);
    if (n >= th.highConfidence && !(warnings && warnings.some(w => /EXTRACTION|CRITICAL|MISSING_OPTIONS|BROKEN/i.test(w)))) {
      return 'HIGH_CONFIDENCE';
    }
    if (n >= th.needsReview) return 'NEEDS_REVIEW';
    return 'LOW_CONFIDENCE';
  }

  // Subject-specific confusion checks (never silently rewrites source text)
  function runSubjectSanityChecks(text, subject) {
    const t = String(text || '');
    const s = String(subject || '').toLowerCase();
    const warnings = [];

    if (s === 'physics' || s === 'vat-ly') {
      if (/\bO\s*(?:=|Ω|V|A|Hz|m\/s)\b/.test(t) || /\b[0-9]l[0-9]\b/.test(t)) {
        warnings.push('Vật lý: Kiểm tra nhầm ký tự 0/O hoặc 1/l trong số liệu/đơn vị.');
      }
      if (/[νv]\s*=/.test(t) && /Hz|m\/s/.test(t)) warnings.push('Vật lý: Xác minh lại ký hiệu vận tốc (v) vs tần số (ν).');
      if (/\buF\b|\bum\b/.test(t)) warnings.push('Vật lý: Kiểm tra đơn vị μ (micro) có bị đọc thành chữ u không.');
    }

    if (s === 'chemistry' || s === 'hoa') {
      const openP = (t.match(/\(/g) || []).length;
      const closeP = (t.match(/\)/g) || []).length;
      if (openP !== closeP) warnings.push('Hóa học: Lệch cặp ngoặc trong công thức/phương trình.');
      if (/[+\-]\s*$/.test(t)) warnings.push('Hóa học: Kiểm tra điện tích ion ở cuối công thức.');
    }

    if (s === 'math' || s === 'toan') {
      const lOpen = (t.match(/\\\(/g) || []).length;
      const lClose = (t.match(/\\\)/g) || []).length;
      if (lOpen !== lClose) warnings.push('Toán học: Lệch cặp delimiter LaTeX \\(\\).');
      const dOpen = (t.match(/\$\$/g) || []).length;
      if (dOpen % 2 !== 0) warnings.push('Toán học: Lệch cặp delimiter $$...$$.');
    }

    if (s === 'english' || s === 'tieng-anh') {
      if (/\([0-9]{1,2}\)\s*[_.\-]{2,}/.test(t) && /\nA\.\s/.test(t)) {
        // Cloze test present — remind to verify separation from reading passage
        warnings.push('Tiếng Anh: Đề có Cloze test — kiểm tra không trộn phương án A/B/C/D vào đoạn văn.');
      }
    }

    return warnings;
  }

  // Execute the selected engine (with IndexedDB cache keyed by hash + engine version + lang + settings)
  async function processPage(pageInfo, opts) {
    const core = global.AETHERIA_SCANNER_CORE;
    const o = opts || {};
    const route = selectEngineForPage(pageInfo, o);
    const meta = ENGINE_META[route.engine];
    const cacheKey = core.buildCacheKey({
      fileHash: o.fileHash || 'nohash',
      parserVersion: core.PARSER_VERSION,
      engineVersion: meta.version + '_p' + pageInfo.pageNumber,
      language: o.language || 'vi+en',
      settings: { subject: o.subject || 'auto', forceOcr: !!o.forceOcr }
    });

    if (!o.skipCache) {
      const cached = await core.idbGet('ocrCache', cacheKey);
      if (cached && cached.result) {
        return Object.assign({}, cached.result, { fromCache: true, cacheKey });
      }
    }

    const t0 = performance.now();
    let text = String(pageInfo.text || '');
    let blocks = Array.isArray(pageInfo.blocks) ? pageInfo.blocks : [];
    let confidence = null;
    let status = 'NEEDS_REVIEW';
    let warnings = [];
    let usedEngine = route.engine;

    try {
      if (route.engine === 'pdfjs_text') {
        confidence = route.signals.hasEmbeddedText ? (route.signals.hasFormulaSignals ? 0.76 : 0.94) : 0.45;
        if (route.signals.hasFormulaSignals) {
          warnings.push('Trang chứa ký hiệu công thức; đang dùng text layer cục bộ (nên bật Mathpix backend để lấy LaTeX chuẩn).');
        }
      } else if (route.engine === 'mathpix' || route.engine === 'google_docai') {
        const endpoint = o.backendUrl.replace(/\/$/, '') + (route.engine === 'mathpix' ? '/api/ocr/mathpix' : '/api/ocr/docai');
        const resp = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: o.signal,
          body: JSON.stringify({
            docId: o.docId,
            pageNumber: pageInfo.pageNumber,
            imageDataUrl: pageInfo.imageDataUrl || null,
            language: o.language || 'vi+en',
            subject: o.subject || 'auto',
            mode: route.engine === 'mathpix' ? 'latex_markdown' : 'layout_parser'
          })
        });
        if (!resp.ok) throw new Error('OCR proxy HTTP ' + resp.status);
        const data = await resp.json();
        text = String(data.text || data.markdown || '');
        blocks = Array.isArray(data.blocks) ? data.blocks : blocks;
        confidence = typeof data.confidence === 'number' ? data.confidence : 0.85;
        if (Array.isArray(data.warnings)) warnings.push(...data.warnings);
      } else if (route.engine === 'tesseract_local') {
        if (global.Tesseract && typeof global.Tesseract.recognize === 'function' && pageInfo.imageDataUrl) {
          const lang = o.language === 'en' ? 'eng' : 'vie+eng';
          const res = await global.Tesseract.recognize(pageInfo.imageDataUrl, lang);
          text = (res && res.data && res.data.text) ? res.data.text : '';
          confidence = (res && res.data && typeof res.data.confidence === 'number') ? (res.data.confidence / 100) : null;
          warnings.push('Đã dùng Tesseract.js cục bộ — nên rà soát lại ký tự đặc biệt/công thức.');
        } else {
          usedEngine = 'tesseract_local';
          confidence = null;
          status = 'NEEDS_REVIEW';
          warnings.push('Trang ảnh/scan chưa có Tesseract.js hoặc backend OCR. Vui lòng nạp Tesseract.js, cấu hình OCR proxy hoặc dùng chế độ Original Paper Exam / Smart Crop.');
        }
      }

      warnings.push(...runSubjectSanityChecks(text, o.subject));
      status = text.trim() ? classifyConfidence(confidence, warnings, o.thresholds) : 'EXTRACTION_FAILED';
    } catch (err) {
      status = 'EXTRACTION_FAILED';
      confidence = 0;
      warnings.push('Lỗi OCR engine (' + usedEngine + '): ' + String(err && err.message || err));
    }

    const result = {
      pageNumber: pageInfo.pageNumber,
      engine: usedEngine,
      engineVersion: (ENGINE_META[usedEngine] || ENGINE_META.pdfjs_text).version,
      routeReason: route.reason,
      text,
      blocks,
      confidence,
      status,
      warnings,
      durationMs: Math.round(performance.now() - t0),
      fromCache: false,
      cacheKey
    };

    await core.idbPut('ocrCache', { cacheKey, savedAt: Date.now(), result });
    return result;
  }

  global.AETHERIA_OCR_ROUTER = {
    ENGINE_META,
    DEFAULT_THRESHOLDS,
    classifyPageContent,
    selectEngineForPage,
    classifyConfidence,
    runSubjectSanityChecks,
    processPage
  };
})(window);
