/* AETHERIA Smart Exam Scanner 10,000 — FERVID Bridge & Manifest Builder
 * Maps verified scanner output directly into existing RAW_DATA / FERVID schema.
 * NEVER duplicates question renderers, NEVER alters scoring rules, NEVER auto-publishes without Admin approval.
 */
(function (global) {
  'use strict';
  if (global.AETHERIA_FERVID_BRIDGE) return;

  function toFervidBank(parsedDoc, opts) {
    const o = opts || {};
    const lessonId = o.lessonId || ('scan_' + String(parsedDoc.docId || 'doc').slice(0, 12));
    const mcq = [];
    const ds = [];
    const sa = [];
    const essay = [];
    const assetLinks = [];

    (parsedDoc.questions || []).forEach((q) => {
      if (o.onlyApproved && !q.approved) return;
      const baseRef = {
        id: q.id,
        lesson: lessonId,
        orig_num: q.orig_num,
        subject: q.subject || parsedDoc.meta.subject,
        sourceRef: q.sourceRef,
        assetRefs: Array.isArray(q.assetRefs) ? q.assetRefs.slice() : [],
        ocrMeta: {
          engine: q.ocrEngine,
          engineVersion: q.engineVersion,
          confidence: q.confidence,
          status: q.status,
          warnings: q.warnings || []
        }
      };

      (q.assetRefs || []).forEach(aid => assetLinks.push({ questionId: q.id, assetId: aid, pageNumber: q.sourceRef && q.sourceRef.pageNumber }));

      if (q.part === 'II' || q.type === 'II') {
        ds.push(Object.assign(baseRef, {
          type: 'II',
          passage: q.passage || q.stem || '',
          tables: q.tables || [],
          statements: (q.statements || []).map(st => ({
            key: st.key,
            text: st.text,
            answer: typeof st.answer === 'boolean' ? st.answer : null,
            exp: st.exp || ''
          }))
        }));
      } else if (q.part === 'III' || q.type === 'III') {
        sa.push(Object.assign(baseRef, {
          stem: q.stem,
          ans: q.answer || '',
          exp: q.exp || ''
        }));
      } else if (q.part === 'ESSAY' || q.type === 'ESSAY') {
        essay.push(Object.assign(baseRef, {
          stem: q.stem,
          rubric: q.exp || ''
        }));
      } else {
        mcq.push(Object.assign(baseRef, {
          level: q.level || 'Thông hiểu',
          stem: q.stem,
          tables: q.tables || [],
          passage: q.passage || '',
          options: Object.assign({ A: '', B: '', C: '', D: '' }, q.options || {}),
          answer: q.answer || '',
          exp: q.exp || { trap: '', key: '' }
        }));
      }
    });

    return {
      schemaVersion: 'aetheria-fervid-bank-1.0',
      bankId: 'bank_' + parsedDoc.docId,
      title: o.title || parsedDoc.meta.title || 'Đề quét Smart Scanner',
      subject: o.subject || parsedDoc.meta.subject || 'general',
      grade: parsedDoc.meta.grade || '12',
      examCode: parsedDoc.meta.examCode || '',
      durationMin: parsedDoc.meta.durationMin || 50,
      status: o.status || 'draft_pending_admin',
      sourceDocument: {
        docId: parsedDoc.docId,
        fileName: o.fileName || '',
        sha256: o.sha256 || '',
        hasOriginalPdf: !!o.hasOriginalPdf
      },
      passages: parsedDoc.passages || [],
      mcq,
      ds,
      sa,
      essay,
      assetLinks,
      createdAt: new Date().toISOString()
    };
  }

  function buildManifestEntry(bank, versionTag) {
    return {
      bankId: bank.bankId,
      version: versionTag || ('v' + Date.now()),
      title: bank.title,
      subject: bank.subject,
      counts: {
        mcq: bank.mcq.length,
        ds: bank.ds.length,
        sa: bank.sa.length,
        essay: bank.essay.length,
        assets: bank.assetLinks.length
      },
      sourceSha256: bank.sourceDocument.sha256,
      publishedAt: new Date().toISOString(),
      status: bank.status
    };
  }

  // Safe local preview registration (does NOT mutate an active FERVID attempt snapshot)
  function exportBankJsonDownload(bank) {
    const blob = new Blob([JSON.stringify(bank, null, 2)], { type: 'application/json;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${bank.bankId || 'aetheria_scanned_exam'}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  // Submit draft to existing QB Manager Apps Script backend (no GitHub token in client)
  async function submitDraftToBackend(apiUrl, adminToken, bank, manifestEntry) {
    if (!apiUrl) throw new Error('Chưa cấu hình URL backend (QB_API_URL / Apps Script).');
    if (!adminToken) throw new Error('Cần đăng nhập Admin trước khi gửi bản nháp xuất bản.');
    const resp = await fetch(apiUrl, {
      method: 'POST',
      redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        fn: 'qb_upload_draft',
        args: [adminToken, { meta: manifestEntry, questions: [...bank.mcq, ...bank.ds], bank }]
      })
    });
    const txt = await resp.text();
    if (!resp.ok) throw new Error('Backend HTTP ' + resp.status);
    return JSON.parse(txt);
  }

  // Reuse existing scoring logic cleanly for Original Paper Exam Mode (same THPT rules)
  function gradePaperAnswers(bank, mcqAnswers, dsAnswers) {
    if (global.AETHERIA_FERVID_PRO && typeof global.AETHERIA_FERVID_PRO.scoreAttempt === 'function') {
      const flat = {};
      Object.entries(mcqAnswers || {}).forEach(([k, v]) => { flat['m_' + k] = v; });
      Object.entries(dsAnswers || {}).forEach(([qid, obj]) => {
        Object.entries(obj || {}).forEach(([sk, sv]) => { flat['d_' + qid + '_' + sk] = sv; });
      });
      return global.AETHERIA_FERVID_PRO.scoreAttempt(bank.mcq || [], bank.ds || [], flat, 'thpt');
    }
    // Identical fallback formula (never alters scoring rules)
    let mcqOk = 0, dsScore = 0;
    (bank.mcq || []).forEach(q => {
      if (q.answer && mcqAnswers[q.id] === q.answer) mcqOk++;
    });
    (bank.ds || []).forEach(q => {
      const p = dsAnswers[q.id] || {};
      let r = 0;
      (q.statements || []).forEach(st => { if (typeof st.answer === 'boolean' && p[st.key] === st.answer) r++; });
      dsScore += (r === 4 ? 1 : r === 3 ? 0.5 : r === 2 ? 0.25 : r === 1 ? 0.1 : 0);
    });
    const maxScore = (bank.mcq || []).length * 0.25 + (bank.ds || []).length;
    return {
      mode: 'thpt',
      mcqScore: Math.round(mcqOk * 0.25 * 1000) / 1000,
      dsScore: Math.round(dsScore * 1000) / 1000,
      totalScore: Math.round((mcqOk * 0.25 + dsScore) * 1000) / 1000,
      maxScore: Math.round(maxScore * 1000) / 1000,
      mcqCorrect: mcqOk
    };
  }

  global.AETHERIA_FERVID_BRIDGE = {
    toFervidBank,
    buildManifestEntry,
    exportBankJsonDownload,
    submitDraftToBackend,
    gradePaperAnswers
  };
})(window);
