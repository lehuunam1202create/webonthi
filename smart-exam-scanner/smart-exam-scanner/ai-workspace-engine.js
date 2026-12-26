/* AETHERIA — NEXT GENERATION AI WORKSPACE ENGINE
 * Extends AI Chat & Exam Uploader with:
 *   A. Autonomous Task Planner & Runner (Pause / Resume / Cancel / Retry + Reload recovery)
 *   B. Multi-File Batch Intelligence (cross-file dedupe + merge + sourceRef tracking)
 *   C. AI Quality Control (schema, confidence, missing-answer flags, never invents answers)
 *   D. Smart Knowledge Base (session-scoped search across loaded banks)
 *   E. Version Control & Undo (immutable snapshots, diff, restore, never overwrites originals)
 *   F. AI Observability Center (OWNER/ADMIN verified claim gate only)
 *   G. Intelligent Model Routing (local-first -> backend Gemini Gateway -> safe fallback)
 *   H. Reliability & Integrity Check (idempotency guard + checksum + checkpoint persistence)
 *
 * Reuses AETHERIA_SCANNER_CORE, AETHERIA_SCANNER_PARSER, AETHERIA_FERVID_BRIDGE, AETHERIA_OPEN_WORKSPACE.
 * Zero changes to FERVID scoring or Exam Room. Zero API keys in client.
 */
(function (global) {
  'use strict';
  if (global.AETHERIA_AI_WORKSPACE) return;

  const TASKS_KEY = 'aetheria_ws_tasks_v1';
  const VERSIONS_KEY = 'aetheria_ws_versions_v1';
  const KB_KEY = 'aetheria_ws_kb_v1';
  const METRICS_KEY = 'aetheria_ws_metrics_v1';
  const MAX_VERSIONS = 25;
  const MAX_TASKS = 20;
  const MAX_UPLOAD_BYTES = 35 * 1024 * 1024;
  const BLOCKED_EXT_RE = /\.(html|htm|svg|js|mjs|cjs|exe|bat|cmd|ps1|sh|php)$/i;

  const loadJson = (k, fallback) => {
    try { const raw = localStorage.getItem(k); return raw ? JSON.parse(raw) : fallback; } catch (_) { return fallback; }
  };
  const saveJson = (k, val) => {
    try { localStorage.setItem(k, JSON.stringify(val)); return true; } catch (_) { return false; }
  };

  let tasks = loadJson(TASKS_KEY, []);
  let versions = loadJson(VERSIONS_KEY, []);
  let kbEntries = loadJson(KB_KEY, []);
  let metrics = loadJson(METRICS_KEY, { totalRuns: 0, errors: 0, totalMs: 0, errorLog: [] });
  let activeRunControl = null; // { taskId, paused, cancelled }
  let pendingListeners = new Set();
  const inFlightKeys = new Set();

  function emit() {
    pendingListeners.forEach(fn => { try { fn(); } catch (_) {} });
  }
  function subscribe(fn) {
    pendingListeners.add(fn);
    return () => pendingListeners.delete(fn);
  }
  function persistAll() {
    saveJson(TASKS_KEY, tasks.slice(0, MAX_TASKS));
    saveJson(VERSIONS_KEY, versions.slice(0, MAX_VERSIONS));
    saveJson(KB_KEY, kbEntries.slice(0, 40));
    saveJson(METRICS_KEY, {
      totalRuns: metrics.totalRuns || 0,
      errors: metrics.errors || 0,
      totalMs: metrics.totalMs || 0,
      errorLog: (metrics.errorLog || []).slice(0, 20)
    });
  }

  function normText(s) {
    return String(s || '').toLowerCase().replace(/\s+/g, ' ').replace(/[^\p{L}\p{N}\s]/gu, '').trim();
  }
  function quickChecksum(str) {
    let h = 2166136261 >>> 0;
    const s = String(str || '');
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
    return 'chk_' + h.toString(16).padStart(8, '0');
  }

  // ---------------- G. INTELLIGENT MODEL ROUTING ----------------
  function chooseRoute({ format, needsSemantic, gatewayUrl }) {
    if (['txt', 'md', 'csv', 'json'].includes(format) && !needsSemantic) {
      return { engine: 'local_text_parser', cost: '0_token', external: false, fallback: 'manual_review' };
    }
    if (needsSemantic && gatewayUrl) {
      return { engine: 'gemini_gateway', cost: 'metered_backend', external: true, fallback: 'local_text_parser' };
    }
    if (['pdf', 'docx', 'doc', 'xlsx', 'xls', 'image'].includes(format)) {
      return { engine: 'requires_server_02_03', cost: 'backend_ocr', external: false, fallback: 'direct_pdf_exam_room' };
    }
    return { engine: 'local_text_parser', cost: '0_token', external: false, fallback: 'manual_review' };
  }

  // ---------------- C. AI QUALITY CONTROL ----------------
  function runQualityControl(bank) {
    const mcqs = Array.isArray(bank && bank.mcq) ? bank.mcq : [];
    const dss = Array.isArray(bank && bank.ds) ? bank.ds : [];
    const sas = Array.isArray(bank && bank.sa) ? bank.sa : [];
    const report = { high: 0, review: 0, low: 0, missingAnswers: [], issues: [] };

    const checkItem = (q, label, requireOpts) => {
      const hasStem = !!(q && q.stem && String(q.stem).trim().length >= 5);
      const ans = q && (q.answer || q.ans);
      const hasAns = ans !== undefined && ans !== null && String(ans).trim() !== '';
      let itemIssues = [];
      if (!hasStem) itemIssues.push('Thiếu/quá ngắn nội dung câu hỏi');
      if (requireOpts) {
        const o = q.options || q.opts || {};
        if (!o.A || !o.B || !o.C || !o.D) itemIssues.push('Thiếu phương án A/B/C/D');
      }
      if (!hasAns) {
        report.missingAnswers.push(label);
        itemIssues.push('Chưa có đáp án xác minh (NOT_PROVIDED)');
      }
      if (itemIssues.length === 0) report.high++;
      else if (hasStem && (!requireOpts || (q.options && q.options.A && q.options.D))) report.review++;
      else report.low++;
      if (itemIssues.length) report.issues.push({ label, source: q && q.sourceRef, problems: itemIssues });
    };

    mcqs.forEach((q, i) => checkItem(q, `MCQ-${q.orig_num || i + 1}`, true));
    dss.forEach((q, i) => {
      const stmts = q.statements || q.stmts || [];
      if (stmts.length !== 4) {
        report.low++;
        report.issues.push({ label: `DS-${q.orig_num || i + 1}`, source: q && q.sourceRef, problems: ['Phải có đủ 4 mệnh đề'] });
      } else {
        const missingSt = stmts.filter(s => typeof s.answer !== 'boolean').length;
        if (missingSt) { report.review++; report.missingAnswers.push(`DS-${q.orig_num || i + 1}`); }
        else report.high++;
      }
    });
    sas.forEach((q, i) => checkItem(q, `SA-${q.orig_num || i + 1}`, false));

    report.total = mcqs.length + dss.length + sas.length;
    report.validation = global.AETHERIA_OPEN_WORKSPACE
      ? global.AETHERIA_OPEN_WORKSPACE.validateForCommunity(bank)
      : { ok: report.low === 0, errors: [], warnings: [] };
    return report;
  }

  // ---------------- B. MULTI-FILE DEDUPE & MERGE ----------------
  function mergeBanks(bankList, title) {
    const merged = {
      bankId: 'ws_merged_' + Date.now().toString(36),
      title: String(title || 'Ngân hàng đề hợp nhất').slice(0, 140),
      subject: (bankList[0] && bankList[0].subject) || 'general',
      mcq: [], ds: [], sa: [],
      sources: [],
      duplicateCount: 0,
      createdAt: new Date().toISOString()
    };
    const seenStems = new Set();

    bankList.forEach(b => {
      if (!b) return;
      merged.sources.push({ title: b.title || '', fileName: b.sourceDocument?.fileName || '', sha256: b.sourceDocument?.sha256 || '' });
      ['mcq', 'ds', 'sa'].forEach(kind => {
        (Array.isArray(b[kind]) ? b[kind] : []).forEach((q, idx) => {
          const fp = normText(q.stem || q.passage || '').slice(0, 140);
          if (fp && fp.length >= 12 && seenStems.has(fp)) {
            merged.duplicateCount++;
            return;
          }
          if (fp) seenStems.add(fp);
          merged[kind].push(Object.assign({}, q, {
            id: `${kind}_${merged[kind].length + 1}_${idx}`,
            sourceRef: Object.assign({ fileName: b.sourceDocument?.fileName || b.title || '', pageNumber: 1 }, q.sourceRef || {})
          }));
        });
      });
    });
    return merged;
  }

  // ---------------- E. VERSION CONTROL & UNDO ----------------
  function saveVersion(bank, reason, taskId) {
    if (!bank) return null;
    const serialized = JSON.stringify(bank);
    const checksum = quickChecksum(serialized);
    if (versions[0] && versions[0].checksum === checksum) return versions[0]; // idempotent guard
    const ver = {
      versionId: 'v_' + Date.now().toString(36),
      versionNum: versions.length + 1,
      taskId: taskId || null,
      reason: String(reason || 'Lưu bản nháp').slice(0, 100),
      title: bank.title || 'Chưa đặt tên',
      counts: {
        mcq: (bank.mcq || []).length,
        ds: (bank.ds || []).length,
        sa: (bank.sa || []).length
      },
      checksum,
      createdAt: new Date().toISOString(),
      snapshot: JSON.parse(serialized)
    };
    versions.unshift(ver);
    versions = versions.slice(0, MAX_VERSIONS);
    // Index into session Knowledge Base
    indexIntoKnowledgeBase(bank, ver.versionId);
    persistAll();
    emit();
    return ver;
  }

  function diffVersions(verIdA, verIdB) {
    const a = versions.find(v => v.versionId === verIdA);
    const b = versions.find(v => v.versionId === verIdB);
    if (!a || !b) return null;
    const extractSet = (snap) => {
      const s = new Set();
      ['mcq', 'ds', 'sa'].forEach(k => (snap[k] || []).forEach(q => s.add(normText(q.stem || q.passage || q.id).slice(0, 100))));
      return s;
    };
    const setA = extractSet(a.snapshot);
    const setB = extractSet(b.snapshot);
    let added = 0, removed = 0;
    setB.forEach(x => { if (!setA.has(x)) added++; });
    setA.forEach(x => { if (!setB.has(x)) removed++; });
    return { from: a.versionId, to: b.versionId, fromLabel: `v${a.versionNum}`, toLabel: `v${b.versionNum}`, added, removed, aCounts: a.counts, bCounts: b.counts };
  }

  function restoreVersion(verId) {
    const v = versions.find(x => x.versionId === verId);
    if (!v) return null;
    return JSON.parse(JSON.stringify(v.snapshot));
  }

  // ---------------- D. SMART KNOWLEDGE BASE ----------------
  function indexIntoKnowledgeBase(bank, versionId) {
    if (!bank) return;
    const existingIdx = kbEntries.findIndex(e => e.bankId === bank.bankId);
    const items = [];
    ['mcq', 'ds', 'sa'].forEach(k => {
      (bank[k] || []).forEach(q => {
        items.push({ kind: k, num: q.orig_num || '', text: String(q.stem || q.passage || '').slice(0, 260), hasAns: !!(q.answer || q.ans) });
      });
    });
    const entry = {
      bankId: bank.bankId || ('kb_' + Date.now().toString(36)),
      versionId: versionId || null,
      title: bank.title || 'Bộ đề',
      subject: bank.subject || 'general',
      updatedAt: new Date().toISOString(),
      items: items.slice(0, 120)
    };
    if (existingIdx >= 0) kbEntries[existingIdx] = entry;
    else kbEntries.unshift(entry);
    kbEntries = kbEntries.slice(0, 40);
  }

  function searchKnowledgeBase(query) {
    const qNorm = normText(query);
    if (!qNorm) return kbEntries.map(e => ({ bankId: e.bankId, title: e.title, subject: e.subject, count: e.items.length, hits: [] }));
    const tokens = qNorm.split(' ').filter(t => t.length >= 2);
    const results = [];
    kbEntries.forEach(e => {
      const titleHit = tokens.every(t => normText(e.title + ' ' + e.subject).includes(t));
      const hits = e.items.filter(it => {
        const hay = normText(it.text + ' ' + e.subject + ' ' + it.kind);
        return tokens.some(t => hay.includes(t));
      }).slice(0, 5);
      if (titleHit || hits.length) {
        results.push({ bankId: e.bankId, title: e.title, subject: e.subject, count: e.items.length, score: (titleHit ? 10 : 0) + hits.length, hits });
      }
    });
    return results.sort((a, b) => b.score - a.score);
  }

  // ---------------- A. AUTONOMOUS TASK PLANNER & RUNNER ----------------
  function planSteps(goalText, filesCount) {
    const low = String(goalText || '').toLowerCase();
    const steps = [
      { id: 'preflight', label: `Kiểm tra chữ ký, MIME & SHA-256 (${filesCount || 0} file)`, status: 'pending', detail: '' },
      { id: 'extract', label: 'Phân luồng OCR & trích xuất câu hỏi (local-first)', status: 'pending', detail: '' }
    ];
    if (filesCount > 1 || /h[ợo]p\s*nh[ấa]t|g[ộo]p|merge|tr[ùu]ng/.test(low)) {
      steps.push({ id: 'merge', label: 'Phát hiện câu trùng & hợp nhất ngân hàng đề', status: 'pending', detail: '' });
    }
    steps.push({ id: 'qc', label: 'AI Quality Control (kiểm tra cấu trúc & đáp án thiếu)', status: 'pending', detail: '' });
    steps.push({ id: 'version', label: 'Lưu phiên bản (Version Snapshot & Knowledge Base)', status: 'pending', detail: '' });
    if (/c[ôo]ng\s*khai|chung|publish|chia\s*s[ẻe]/.test(low)) {
      steps.push({ id: 'publish', label: 'Xuất bản Community Question Bank (nếu đạt chuẩn)', status: 'pending', detail: '' });
    }
    return steps;
  }

  async function waitIfPaused(ctrl) {
    while (ctrl.paused && !ctrl.cancelled) {
      await new Promise(r => setTimeout(r, 150));
    }
  }

  async function runBatchTask(files, goalText, opts) {
    const fileArr = Array.from(files || []);
    const o = opts || {};
    const idemKey = quickChecksum((goalText || '') + '|' + fileArr.map(f => `${f.name}:${f.size}:${f.lastModified}`).join(';'));
    if (inFlightKeys.has(idemKey)) {
      return { ok: false, error: 'Tác vụ giống hệt đang chạy (chống tạo tác vụ trùng).' };
    }
    inFlightKeys.add(idemKey);

    const task = {
      taskId: 'task_' + Date.now().toString(36),
      goal: String(goalText || 'Phân tích & chuyển đổi tài liệu').slice(0, 140),
      fileNames: fileArr.map(f => f.name),
      status: 'running',
      startedAt: new Date().toISOString(),
      finishedAt: null,
      durationMs: 0,
      steps: planSteps(goalText, fileArr.length),
      resultSummary: '',
      bank: null,
      qc: null
    };
    const startTs = Date.now();
    tasks.unshift(task);
    activeRunControl = { taskId: task.taskId, paused: false, cancelled: false };
    persistAll(); emit();

    const setStep = (id, status, detail) => {
      const s = task.steps.find(x => x.id === id);
      if (s) { s.status = status; if (detail !== undefined) s.detail = detail; }
      persistAll(); emit();
    };

    try {
      const core = global.AETHERIA_SCANNER_CORE;
      const parser = global.AETHERIA_SCANNER_PARSER;
      const bridge = global.AETHERIA_FERVID_BRIDGE;
      if (!core || !parser || !bridge) throw new Error('Thiếu module lõi scanner-core / parser / fervid-bridge.');

      // Step 1: Preflight
      setStep('preflight', 'running');
      const preflighted = [];
      const skipped = [];
      for (const f of fileArr) {
        await waitIfPaused(activeRunControl);
        if (activeRunControl.cancelled) throw new Error('CANCELLED');
        if (BLOCKED_EXT_RE.test(f.name) || f.size > MAX_UPLOAD_BYTES) {
          skipped.push(`${f.name} (bị chặn/vượt 35MB)`);
          continue;
        }
        const pre = await core.preflightFile(f, { maxBytes: MAX_UPLOAD_BYTES });
        if (!pre.ok) { skipped.push(`${f.name} (${pre.errors.join(', ')})`); continue; }
        preflighted.push(pre);
      }
      setStep('preflight', 'done', `${preflighted.length} hợp lệ` + (skipped.length ? `, bỏ qua ${skipped.length}` : ''));

      // Step 2: Model Routing & Extract
      setStep('extract', 'running');
      const extractedBanks = [];
      const binaryNotes = [];
      for (const pre of preflighted) {
        await waitIfPaused(activeRunControl);
        if (activeRunControl.cancelled) throw new Error('CANCELLED');
        const route = chooseRoute({ format: pre.format, needsSemantic: false, gatewayUrl: o.gatewayUrl || '' });
        if (['txt', 'md', 'csv', 'json'].includes(pre.format)) {
          const text = new TextDecoder('utf-8').decode(pre.buffer);
          const parsed = parser.parsePagesToQuestions([{ pageNumber: 1, text, engine: route.engine, confidence: 0.9 }], { docId: pre.docId, fileName: pre.fileName });
          const bank = bridge.toFervidBank(parsed, { fileName: pre.fileName, sha256: pre.sha256, title: pre.fileName.replace(/\.[^.]+$/, '') });
          extractedBanks.push(bank);
        } else {
          binaryNotes.push(`${pre.fileName} (${pre.format.toUpperCase()} — cần SERVER 02/03 hoặc mở nút Đề PDF/Word)`);
        }
      }
      setStep('extract', 'done', `Tách local: ${extractedBanks.length} bộ` + (binaryNotes.length ? ` | Nhị phân: ${binaryNotes.length}` : ''));

      if (!extractedBanks.length) {
        task.status = 'done';
        task.resultSummary = binaryNotes.length
          ? 'File nhị phân đã kiểm tra chữ ký & SHA-256. Mở trong "📄 Đề PDF / Word" hoặc kết nối SERVER 02/03 để OCR sâu.'
          : 'Không có file văn bản hợp lệ để tách.';
        task.durationMs = Date.now() - startTs;
        task.finishedAt = new Date().toISOString();
        persistAll(); emit();
        return { ok: true, task };
      }

      // Step 3: Merge & Dedupe (if present)
      let finalBank = extractedBanks[0];
      if (task.steps.some(s => s.id === 'merge')) {
        setStep('merge', 'running');
        finalBank = mergeBanks(extractedBanks, o.title || `Hợp nhất ${extractedBanks.length} tài liệu`);
        setStep('merge', 'done', `Đã loại ${finalBank.duplicateCount || 0} câu trùng`);
      }

      // Step 4: Quality Control
      setStep('qc', 'running');
      const qc = runQualityControl(finalBank);
      task.qc = qc;
      setStep('qc', 'done', `Đạt ${qc.high}/${qc.total} | Cần xem lại ${qc.review} | Thiếu ĐA ${qc.missingAnswers.length}`);

      // Step 5: Version Snapshot + KB
      setStep('version', 'running');
      const ver = saveVersion(finalBank, task.goal, task.taskId);
      setStep('version', 'done', ver ? `Đã lưu v${ver.versionNum} (${ver.checksum})` : 'Giữ nguyên phiên bản');

      // Step 6: Optional Community Publish
      if (task.steps.some(s => s.id === 'publish')) {
        setStep('publish', 'running');
        if (global.AETHERIA_OPEN_WORKSPACE) {
          const pub = await global.AETHERIA_OPEN_WORKSPACE.publishToCommunity(finalBank, 'Người dùng AETHERIA');
          setStep('publish', pub.ok ? 'done' : 'error', pub.ok ? `${pub.channel}: ${pub.bankId}` : (pub.error || 'Không đạt chuẩn'));
        } else {
          setStep('publish', 'error', 'Thiếu module open-workspace.js');
        }
      }

      task.bank = finalBank;
      task.status = 'done';
      task.resultSummary = `Hoàn tất ${qc.total} câu (${finalBank.mcq.length} MCQ, ${finalBank.ds.length} Đ/S, ${finalBank.sa.length} SA).` + (binaryNotes.length ? ` Lưu ý: ${binaryNotes.length} file nhị phân chưa OCR.` : '');
      metrics.totalRuns = (metrics.totalRuns || 0) + 1;
      metrics.totalMs = (metrics.totalMs || 0) + (Date.now() - startTs);
      return { ok: true, task, bank: finalBank, qc };
    } catch (err) {
      if (err && err.message === 'CANCELLED') {
        task.status = 'cancelled';
        task.resultSummary = 'Đã hủy tác vụ theo yêu cầu người dùng.';
      } else {
        task.status = 'error';
        task.resultSummary = String(err.message || err);
        metrics.errors = (metrics.errors || 0) + 1;
        metrics.errorLog = [{ ts: new Date().toISOString(), taskId: task.taskId, msg: task.resultSummary }].concat(metrics.errorLog || []).slice(0, 20);
      }
      return { ok: false, task, error: task.resultSummary };
    } finally {
      task.durationMs = Date.now() - startTs;
      task.finishedAt = new Date().toISOString();
      if (activeRunControl && activeRunControl.taskId === task.taskId) activeRunControl = null;
      inFlightKeys.delete(idemKey);
      persistAll(); emit();
    }
  }

  // Task Controls
  function pauseActive() { if (activeRunControl) { activeRunControl.paused = true; const t = tasks.find(x => x.taskId === activeRunControl.taskId); if (t) t.status = 'paused'; emit(); } }
  function resumeActive() { if (activeRunControl) { activeRunControl.paused = false; const t = tasks.find(x => x.taskId === activeRunControl.taskId); if (t) t.status = 'running'; emit(); } }
  function cancelActive() { if (activeRunControl) { activeRunControl.cancelled = true; activeRunControl.paused = false; } }

  // ---------------- F. ADMIN-ONLY OBSERVABILITY ----------------
  async function isVerifiedAdmin() {
    try {
      const auth = global.firebase && global.firebase.auth && global.firebase.auth();
      const user = auth && auth.currentUser;
      if (!user || user.isAnonymous) return false;
      const tokenRes = await user.getIdTokenResult();
      const role = tokenRes && tokenRes.claims && tokenRes.claims.role;
      return role === 'OWNER' || role === 'ADMIN';
    } catch (_) {
      return false;
    }
  }

  async function getObservabilitySnapshot(gatewayUrl) {
    const allowed = await isVerifiedAdmin();
    if (!allowed) return { ok: false, denied: true, reason: 'Khu vực vận hành nhạy cảm chỉ dành cho Quản trị viên được xác thực (OWNER/ADMIN).' };
    let gw = { configured: false, ok: false };
    if (gatewayUrl) {
      try {
        const r = await fetch(gatewayUrl.replace(/\/$/, '') + '/api/gemini/health', { method: 'GET' });
        gw = await r.json();
      } catch (_) { gw = { ok: false, error: 'Không kết nối được Gateway' }; }
    }
    const runs = metrics.totalRuns || 0;
    return {
      ok: true,
      geminiGateway: gw,
      firebaseSession: global.AETHERIA_OPEN_WORKSPACE ? global.AETHERIA_OPEN_WORKSPACE.getSession() : { mode: 'unavailable' },
      activeTasks: tasks.filter(t => t.status === 'running' || t.status === 'paused').length,
      totalRuns: runs,
      avgMs: runs ? Math.round((metrics.totalMs || 0) / runs) : 0,
      errorRate: runs ? Math.round(((metrics.errors || 0) * 100) / runs) : 0,
      errorLog: (metrics.errorLog || []).slice(0, 10)
    };
  }

  // On page reload: mark interrupted running tasks honestly so user can see/retry
  let recovered = false;
  tasks.forEach(t => {
    if (t.status === 'running') { t.status = 'interrupted'; t.resultSummary = 'Bị gián đoạn do tải lại trang — bấm Chạy lại nếu cần.'; recovered = true; }
  });
  if (recovered) persistAll();

  global.AETHERIA_AI_WORKSPACE = {
    subscribe,
    getTasks: () => tasks.slice(),
    getVersions: () => versions.slice(),
    getKnowledgeBase: () => kbEntries.slice(),
    runBatchTask,
    pauseActive,
    resumeActive,
    cancelActive,
    mergeBanks,
    runQualityControl,
    saveVersion,
    diffVersions,
    restoreVersion,
    searchKnowledgeBase,
    chooseRoute,
    isVerifiedAdmin,
    getObservabilitySnapshot
  };
})(window);
