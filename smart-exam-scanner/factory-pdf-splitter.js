/* AETHERIA AUTO EXAM FACTORY 10,000 — Smart PDF Splitter (Non-destructive)
 * Parses page ranges, plans splits/merges/deletes on a COPY — never mutates original PDF.
 * Executes locally with pdf-lib if available, or outputs a clean JSON split plan for PyMuPDF backend.
 */
(function (global) {
  'use strict';
  if (global.AETHERIA_PDF_SPLITTER) return;

  // Parse range expressions like "1-3, 5, 8-10" into sorted unique 1-indexed page numbers
  function parsePageRanges(expr, maxPages) {
    const max = Math.max(1, Number(maxPages) || 1);
    const out = new Set();
    const parts = String(expr || '').split(/[,;]+/).map(s => s.trim()).filter(Boolean);
    for (const part of parts) {
      const mRange = part.match(/^(\d+)\s*-\s*(\d+)$/);
      if (mRange) {
        let a = Number(mRange[1]), b = Number(mRange[2]);
        if (a > b) { const tmp = a; a = b; b = tmp; }
        for (let p = Math.max(1, a); p <= Math.min(max, b); p++) out.add(p);
      } else if (/^\d+$/.test(part)) {
        const p = Number(part);
        if (p >= 1 && p <= max) out.add(p);
      }
    }
    return Array.from(out).sort((a, b) => a - b);
  }

  // Build non-destructive split plan (original file untouched)
  function buildSplitPlan({ docId, fileName, totalPages, groups, excludeBlankPages, blankPages }) {
    const blankSet = new Set(Array.isArray(blankPages) ? blankPages : []);
    const planned = (groups || []).map((g, i) => {
      let pages = parsePageRanges(g.range, totalPages);
      if (excludeBlankPages) pages = pages.filter(p => !blankSet.has(p));
      return {
        partId: `${docId}_part_${i + 1}`,
        label: g.label || `Phần ${i + 1}`,
        rangeInput: g.range,
        pages,
        pageCount: pages.length
      };
    });
    return {
      schema: 'aetheria-pdf-split-plan-1.0',
      docId: docId || 'unknown',
      sourceFile: fileName || 'document.pdf',
      totalPages: Number(totalPages) || 0,
      keepOriginalUntouched: true,
      parts: planned,
      createdAt: new Date().toISOString()
    };
  }

  // Execute real split if window.PDFLib is loaded in browser
  async function executeSplitWithPdfLib(pdfArrayBuffer, pages1Indexed) {
    if (!global.PDFLib || !global.PDFLib.PDFDocument) {
      return { ok: false, reason: 'PDFLib chưa được nạp — đã tạo split-plan JSON để backend PyMuPDF/pdf-lib xử lý.' };
    }
    const srcDoc = await global.PDFLib.PDFDocument.load(pdfArrayBuffer);
    const outDoc = await global.PDFLib.PDFDocument.create();
    const zeroIdx = pages1Indexed.map(p => p - 1).filter(i => i >= 0 && i < srcDoc.getPageCount());
    const copied = await outDoc.copyPages(srcDoc, zeroIdx);
    copied.forEach(pg => outDoc.addPage(pg));
    const bytes = await outDoc.save();
    return { ok: true, bytes, pageCount: zeroIdx.length };
  }

  global.AETHERIA_PDF_SPLITTER = {
    parsePageRanges,
    buildSplitPlan,
    executeSplitWithPdfLib
  };
})(window);
