/* AETHERIA Smart Exam Scanner 10,000 — UI, Visual Verification & Original Paper Exam Mode
 * Mounts non-invasively into .topbar-right. Zero modification to existing FERVID UI or scoring rules.
 */
(function (global) {
  'use strict';
  if (global.AETHERIA_SMART_SCANNER) return;

  const PREF_KEY = 'aetheria_scanner_prefs_v1';
  const loadPrefs = () => {
    try { return Object.assign({ ratio: '37:63', backendUrl: '', language: 'vi+en', offlineOnly: true }, JSON.parse(localStorage.getItem(PREF_KEY) || '{}')); }
    catch (_) { return { ratio: '37:63', backendUrl: '', language: 'vi+en', offlineOnly: true }; }
  };
  const savePrefs = (p) => { try { localStorage.setItem(PREF_KEY, JSON.stringify(p)); } catch (_) {} };

  const prefs = loadPrefs();
  let activeTab = 'import'; // import | pipeline | verify | paper | publish
  let session = null;       // { docId, fileName, format, sha256, pages[], parsed, assets[], logs[], status }
  let selectedQIdx = 0;
  let currentPage = 1;
  let zoom = 1;
  let mobTab = 'ans';       // ans | pdf
  let abortCtrl = null;
  let pdfDocCache = null;   // PDF.js document if loaded
  let pdfObjectUrl = null;  // Native iframe/embed fallback URL
  let paperAns = { mcq: {}, ds: {}, flags: {}, submitted: false, result: null };
  let changeHistory = [];

  const esc = (s) => String(s || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const toast = (m) => { if (typeof global.showToast === 'function') global.showToast(m); };

  function splitLeftPct() {
    if (prefs.ratio === '35:65') return 35;
    if (prefs.ratio === '40:60') return 40;
    if (prefs.ratio === '45:55') return 45;
    return 37; // Default 37% Answer Sheet LEFT / 63% Original Paper RIGHT
  }

  function logLine(msg) {
    if (!session) return;
    session.logs.unshift('[' + new Date().toLocaleTimeString('vi-VN') + '] ' + msg);
    if (session.logs.length > 100) session.logs.length = 100;
  }

  // Lazy load PDF.js ONLY when a PDF file is imported (local-first, zero idle cost)
  async function ensurePdfJs() {
    if (global.pdfjsLib) return global.pdfjsLib;
    return null; // Never silently hits blocked external CDN; caller falls back cleanly to iframe/native PDF preview
  }

  // ---------------- PIPELINE EXECUTION ----------------
  async function ingestFile(file) {
    const core = global.AETHERIA_SCANNER_CORE;
    const router = global.AETHERIA_OCR_ROUTER;
    const parser = global.AETHERIA_SCANNER_PARSER;
    if (!core || !router || !parser) { toast('Thiếu module Smart Exam Scanner.'); return; }

    const pre = await core.preflightFile(file);
    if (!pre.ok) { toast('❌ ' + pre.errors.join(' ')); return; }

    if (pdfObjectUrl) { URL.revokeObjectURL(pdfObjectUrl); pdfObjectUrl = null; }
    if (pre.format === 'pdf') pdfObjectUrl = URL.createObjectURL(file);

    session = {
      docId: pre.docId,
      fileName: pre.fileName,
      format: pre.format,
      trueMime: pre.trueMime,
      sizeBytes: pre.sizeBytes,
      sha256: pre.sha256,
      warnings: pre.warnings.slice(),
      pages: [],
      parsed: null,
      assets: [],
      logs: [],
      progressPct: 0,
      status: 'running',
      startedAt: Date.now()
    };
    paperAns = { mcq: {}, ds: {}, flags: {}, submitted: false, result: null };
    selectedQIdx = 0; currentPage = 1; zoom = 1;
    logLine(`Preflight OK: ${pre.fileName} (${pre.format}, SHA-256 ${pre.sha256.slice(0, 12)}…)`);
    pre.warnings.forEach(w => logLine('⚠ ' + w));

    // Store raw Blob temporarily in IndexedDB (never uploads unchanged files)
    await core.idbPut('blobs', { docId: pre.docId, name: pre.fileName, mime: pre.trueMime, buffer: pre.buffer, savedAt: Date.now() });

    activeTab = 'pipeline';
    render();

    abortCtrl = new AbortController();
    try {
      let pageInputs = [];
      if (pre.format === 'txt' || pre.format === 'md' || pre.format === 'csv' || pre.format === 'html' || pre.format === 'json') {
        const text = new TextDecoder('utf-8').decode(pre.buffer);
        pageInputs = [{ pageNumber: 1, text, imageCount: 0, isImageOnly: false }];
      } else if (pre.format === 'pdf') {
        const pdfjs = await ensurePdfJs();
        if (pdfjs && pre.buffer) {
          const doc = await pdfjs.getDocument({ data: pre.buffer.slice(0) }).promise;
          pdfDocCache = doc;
          for (let p = 1; p <= doc.numPages; p++) {
            const pg = await doc.getPage(p);
            const tc = await pg.getTextContent();
            const text = (tc.items || []).map(it => it.str).join(' ');
            pageInputs.push({ pageNumber: p, text, imageCount: 0, isImageOnly: text.trim().length < 20 });
          }
          logLine(`PDF.js trích xuất text layer từ ${doc.numPages} trang.`);
        } else {
          pageInputs = [{ pageNumber: 1, text: '', imageCount: 1, isImageOnly: true }];
          logLine('PDF.js chưa được nạp — mở trực tiếp PDF gốc ở chế độ Original Paper Exam & kiểm duyệt.');
        }
      } else if (pre.format === 'image') {
        const dataUrl = await new Promise((res) => {
          const fr = new FileReader();
          fr.onload = () => res(String(fr.result || ''));
          fr.readAsDataURL(file);
        });
        pageInputs = [{ pageNumber: 1, text: '', imageCount: 1, isImageOnly: true, imageDataUrl: dataUrl }];
      } else {
        pageInputs = [{ pageNumber: 1, text: '', imageCount: 0, isImageOnly: false }];
        logLine(`Định dạng ${pre.format}: cần parser backend/Office converter để bóc tách đầy đủ (không tự bịa nội dung).`);
      }

      const processed = await core.runWithConcurrency(
        pageInputs,
        core.isMobileDevice() ? 1 : 2,
        async (pi) => {
          const res = await router.processPage(pi, {
            docId: session.docId,
            fileHash: session.sha256,
            language: prefs.language,
            backendUrl: prefs.backendUrl,
            offlineOnly: prefs.offlineOnly,
            signal: abortCtrl.signal
          });
          logLine(`Trang ${pi.pageNumber}: ${res.engine} (${res.status}${res.fromCache ? ', cache hit' : ''}, ${res.durationMs}ms)`);
          return res;
        },
        {
          signal: abortCtrl.signal,
          onProgress: ({ pct }) => {
            session.progressPct = pct;
            const bar = document.getElementById('sesProgBar');
            if (bar) bar.style.width = pct + '%';
          }
        }
      );

      session.pages = processed;
      session.parsed = parser.parsePagesToQuestions(processed, { docId: session.docId, fileName: session.fileName });
      session.status = 'ready';
      session.progressPct = 100;
      await core.idbPut('sessions', {
        docId: session.docId, fileName: session.fileName, sha256: session.sha256,
        format: session.format, summary: session.parsed.summary, updatedAt: Date.now()
      });
      logLine(`Hoàn tất: nhận diện ${session.parsed.summary.total} câu hỏi.`);
      toast(`✅ Đã phân tích ${session.fileName} (${session.parsed.summary.total} câu)`);
      render();
    } catch (err) {
      session.status = err && err.name === 'AbortError' ? 'cancelled' : 'error';
      logLine('⚠ Dừng pipeline: ' + String(err && err.message || err));
      render();
    }
  }

  // ---------------- UI OVERLAY ----------------
  function ensureOv() {
    let ov = document.getElementById('sesOv');
    if (ov) return ov;
    ov = document.createElement('div'); ov.id = 'sesOv'; ov.className = 'ses-ov';
    ov.innerHTML =
      '<div class="ses-head">' +
      '  <div><div class="ses-title">📸 AETHERIA SMART EXAM SCANNER 10,000</div><div class="ses-sub">One-Click Import · Multi-Engine OCR Router · Original Paper Exam Mode (37:63)</div></div>' +
      '  <div class="ses-row">' +
      '    <button type="button" class="ses-btn soft" id="sesCfgBtn">⚙ OCR Backend</button>' +
      '    <button type="button" class="ses-btn soft" id="sesClose">✕ Đóng</button>' +
      '  </div>' +
      '</div>' +
      '<div class="ses-tabs" id="sesTabs"></div>' +
      '<div class="ses-main" id="sesMain"></div>';
    document.body.appendChild(ov);
    ov.querySelector('#sesClose').onclick = () => ov.classList.remove('open');
    ov.querySelector('#sesCfgBtn').onclick = () => {
      const url = prompt('Nhập URL OCR Backend Proxy (để trống = chế độ local-only):', prefs.backendUrl || '');
      if (url === null) return;
      prefs.backendUrl = url.trim();
      prefs.offlineOnly = !prefs.backendUrl;
      savePrefs(prefs);
      toast(prefs.backendUrl ? '☁ Đã lưu OCR Backend Proxy' : '🔒 Đang ở chế độ Local-only');
    };
    return ov;
  }

  function renderTabs(ov) {
    const el = ov.querySelector('#sesTabs'); el.replaceChildren();
    const defs = [
      ['import', '1. Nhập đề (1-Click)'],
      ['pipeline', '2. Pipeline & OCR Router'],
      ['verify', '3. Kiểm duyệt trực quan'],
      ['paper', '4. Original Paper Exam'],
      ['publish', '5. Duyệt & Xuất FERVID']
    ];
    defs.forEach(([k, lbl]) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'ses-tab' + (activeTab === k ? ' active' : '');
      b.textContent = lbl;
      b.onclick = () => { activeTab = k; render(); };
      el.appendChild(b);
    });
  }

  function renderImport(main) {
    const sc = document.createElement('div'); sc.className = 'ses-scroll';
    const drop = document.createElement('div'); drop.className = 'ses-drop';
    drop.innerHTML =
      '<b style="font-size:15px">📂 Kéo thả tài liệu đề thi hoặc nhấn để chọn (1 lần)</b>' +
      '<div style="font-size:12px;opacity:.78;margin-top:6px">PDF (Digital/Scan/Mixed) · DOCX/PPTX/XLSX · JPG/PNG/WEBP/TIFF/HEIC · TXT/CSV/JSON/HTML/MD/ZIP</div>' +
      '<input type="file" id="sesFileInp" accept=".pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.jpg,.jpeg,.png,.webp,.tif,.tiff,.heic,.csv,.txt,.html,.md,.zip,.json" style="display:none"/>';
    const fi = drop.querySelector('#sesFileInp');
    drop.onclick = () => fi.click();
    fi.onchange = (e) => { if (e.target.files && e.target.files[0]) ingestFile(e.target.files[0]); };
    drop.ondragover = (e) => { e.preventDefault(); drop.classList.add('drag'); };
    drop.ondragleave = () => drop.classList.remove('drag');
    drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove('drag'); if (e.dataTransfer.files && e.dataTransfer.files[0]) ingestFile(e.dataTransfer.files[0]); };
    sc.appendChild(drop);

    // Google Drive URL import
    const gd = document.createElement('div'); gd.className = 'ses-card';
    gd.innerHTML =
      '<b>🔗 Hoặc dán link Google Drive / Google Docs / Sheets / Slides</b>' +
      '<div class="ses-row" style="margin-top:9px">' +
      '  <input class="ses-inp" id="sesDriveUrl" style="flex:1;min-width:240px" placeholder="https://drive.google.com/file/d/... hoặc docs.google.com/..." />' +
      '  <button type="button" class="ses-btn" id="sesDriveGo">Phân tích link</button>' +
      '</div>' +
      '<div style="font-size:11.6px;opacity:.74;margin-top:6px">Cần cấu hình Backend Connector (`backend/ocr-connectors.js` hoặc `Code_Scanner_QB_Addon.gs`) để tải file riêng tư an toàn bằng quyền OAuth máy chủ.</div>';
    gd.querySelector('#sesDriveGo').onclick = () => {
      const info = global.AETHERIA_SCANNER_CORE.parseGoogleDriveUrl(gd.querySelector('#sesDriveUrl').value);
      if (!info) { toast('⚠ Link Google Drive không hợp lệ.'); return; }
      toast(`✅ Nhận diện ${info.resourceType} ID: ${info.fileId} (${info.exportHint}).`);
    };
    sc.appendChild(gd);

    // Quick sample text demo (real parser run)
    const demo = document.createElement('div'); demo.className = 'ses-card';
    demo.innerHTML =
      '<b>📋 Hoặc dán văn bản đề thi nhanh để kiểm thử Parser</b>' +
      '<textarea class="ses-ta" id="sesPasteTa" style="margin-top:8px" placeholder="PHẦN I\nCâu 1. Đạo hàm của x^2 là:\nA. x\nB. 2x\nC. x^2\nD. 2\nĐáp án: B"></textarea>' +
      '<div class="ses-row" style="margin-top:8px"><button type="button" class="ses-btn soft" id="sesPasteRun">▶ Chạy Parser ngay</button></div>';
    demo.querySelector('#sesPasteRun').onclick = () => {
      const txt = demo.querySelector('#sesPasteTa').value.trim();
      if (!txt) return;
      const f = new File([txt], 'de_dan_nhanh.txt', { type: 'text/plain' });
      ingestFile(f);
    };
    sc.appendChild(demo);
    main.appendChild(sc);
  }

  function renderPipeline(main) {
    const sc = document.createElement('div'); sc.className = 'ses-scroll';
    if (!session) {
      sc.innerHTML = '<div class="ses-card">Chưa có tài liệu nào được nạp. Hãy chọn tệp ở tab <b>1. Nhập đề</b>.</div>';
      main.appendChild(sc); return;
    }
    const sum = (session.parsed && session.parsed.summary) || { total: 0, high: 0, review: 0, low: 0, failed: 0 };
    const top = document.createElement('div'); top.className = 'ses-card';
    top.innerHTML =
      `<div class="ses-row" style="justify-content:space-between"><b>${esc(session.fileName)} · <span class="ses-badge ses-b-eng">${esc(session.format.toUpperCase())}</span></b>` +
      `<div class="ses-row"><button type="button" class="ses-btn warn" id="sesCancelBtn">⏹ Hủy tác vụ</button></div></div>` +
      `<div style="font-size:11.6px;opacity:.75;margin-top:4px">SHA-256: <code>${esc(session.sha256.slice(0, 24))}…</code> · Trạng thái: <b>${esc(session.status)}</b></div>` +
      `<div class="ses-pbar"><i id="sesProgBar" style="width:${session.progressPct || 0}%"></i></div>` +
      `<div class="ses-grid-4" style="margin-top:10px">` +
      `  <div class="ses-kpi"><b>${sum.total}</b><span>Tổng câu</span></div>` +
      `  <div class="ses-kpi"><b style="color:#4ADE80">${sum.high}</b><span>High confidence</span></div>` +
      `  <div class="ses-kpi"><b style="color:#FBBF24">${sum.review}</b><span>Needs review</span></div>` +
      `  <div class="ses-kpi"><b style="color:#FB7185">${sum.low + sum.failed}</b><span>Low / Failed</span></div>` +
      `</div>`;
    top.querySelector('#sesCancelBtn').onclick = () => { if (abortCtrl) abortCtrl.abort(); };
    sc.appendChild(top);

    const logCard = document.createElement('div'); logCard.className = 'ses-card';
    logCard.innerHTML = '<b>🛰 Nhật ký OCR Router (theo từng trang)</b><pre style="white-space:pre-wrap;font-size:11.8px;max-height:280px;overflow:auto;opacity:.88">' + esc(session.logs.join('\n') || 'Chưa có log.') + '</pre>';
    sc.appendChild(logCard);
    main.appendChild(sc);
  }

  function renderPdfViewerPane(parent, activeQ, isVerify) {
    const tb = document.createElement('div'); tb.className = 'ses-paper-toolbar';
    const totalP = Math.max(1, (session && session.pages && session.pages.length) || 1);
    tb.innerHTML =
      `<div class="ses-row"><button type="button" class="ses-btn soft" id="sesPPrev">‹</button><span style="font-size:12px;font-weight:800">Trang ${currentPage}/${totalP}</span><button type="button" class="ses-btn soft" id="sesPNext">›</button></div>` +
      `<div class="ses-row"><button type="button" class="ses-btn soft" id="sesZm">−</button><span style="font-size:12px">${Math.round(zoom * 100)}%</span><button type="button" class="ses-btn soft" id="sesZp">+</button>` +
      (!isVerify ? `<select class="ses-sel" id="sesRatioSel"><option value="35:65">35:65</option><option value="37:63">37:63 (Mặc định)</option><option value="40:60">40:60</option><option value="45:55">45:55</option></select>` : '') +
      `</div>`;
    tb.querySelector('#sesPPrev').onclick = () => { currentPage = Math.max(1, currentPage - 1); render(); };
    tb.querySelector('#sesPNext').onclick = () => { currentPage = Math.min(totalP, currentPage + 1); render(); };
    tb.querySelector('#sesZm').onclick = () => { zoom = Math.max(0.6, +(zoom - 0.1).toFixed(1)); render(); };
    tb.querySelector('#sesZp').onclick = () => { zoom = Math.min(2.2, +(zoom + 0.1).toFixed(1)); render(); };
    const rSel = tb.querySelector('#sesRatioSel');
    if (rSel) { rSel.value = prefs.ratio; rSel.onchange = () => { prefs.ratio = rSel.value; savePrefs(prefs); render(); }; }
    parent.appendChild(tb);

    const stage = document.createElement('div'); stage.className = 'ses-paper-stage';
    const frame = document.createElement('div'); frame.className = 'ses-a4-frame';
    frame.style.transform = `scale(${zoom})`;
    if (pdfObjectUrl) {
      const ifr = document.createElement('iframe');
      ifr.src = pdfObjectUrl + '#page=' + currentPage;
      ifr.style.cssText = 'width:595px;height:842px;max-width:100%;border:0;background:#fff;display:block';
      frame.appendChild(ifr);
    } else {
      const pg = session && session.pages && session.pages[currentPage - 1];
      const box = document.createElement('div'); box.className = 'ses-a4-placeholder';
      box.textContent = (pg && pg.text) ? pg.text : 'Chưa có trang PDF gốc để hiển thị.';
      frame.appendChild(box);
    }
    if (activeQ && activeQ.sourceRef && activeQ.sourceRef.pageNumber === currentPage && activeQ.sourceRef.bbox) {
      const b = activeQ.sourceRef.bbox;
      const hl = document.createElement('div'); hl.className = 'ses-bbox-hl';
      hl.style.left = (b.x * 100) + '%'; hl.style.top = (b.y * 100) + '%';
      hl.style.width = (b.w * 100) + '%'; hl.style.height = (b.h * 100) + '%';
      frame.appendChild(hl);
    }
    stage.appendChild(frame);
    parent.appendChild(stage);
  }

  function renderVerify(main) {
    if (!session || !session.parsed) {
      main.innerHTML = '<div class="ses-scroll"><div class="ses-card">Hãy nạp tài liệu ở tab <b>1. Nhập đề</b> trước khi kiểm duyệt.</div></div>';
      return;
    }
    const qs = session.parsed.questions;
    const activeQ = qs[selectedQIdx] || null;
    const sp = document.createElement('div'); sp.className = 'ses-split';
    const left = document.createElement('div'); left.className = 'ses-pane ses-pane-pdf'; left.style.width = '50%';
    const div = document.createElement('div'); div.className = 'ses-divider';
    const right = document.createElement('div'); right.className = 'ses-pane'; right.style.flex = '1';

    renderPdfViewerPane(left, activeQ, true);

    qs.forEach((q, idx) => {
      const c = document.createElement('div'); c.className = 'ses-card';
      if (idx === selectedQIdx) c.style.borderColor = '#38BDF8';
      const bCls = q.status === 'HIGH_CONFIDENCE' ? 'ses-b-high' : (q.status === 'NEEDS_REVIEW' ? 'ses-b-review' : 'ses-b-low');
      c.innerHTML =
        `<div class="ses-row" style="justify-content:space-between;margin-bottom:6px">` +
        `  <b>Câu ${q.orig_num} (Phần ${q.part}) · tr.${q.sourceRef.pageNumber}</b>` +
        `  <span class="ses-row"><span class="ses-badge ses-b-eng">${esc(q.ocrEngine)}</span><span class="ses-badge ${bCls}">${esc(q.status)}</span></span>` +
        `</div>` +
        `<div style="font-size:13px;white-space:pre-line">${esc(q.stem)}</div>` +
        (q.part === 'I' ? Object.entries(q.options || {}).map(([k, v]) => `<div style="font-size:12.4px;margin-top:3px"><b>${k}.</b> ${esc(v)}</div>`).join('') : '') +
        (q.warnings.length ? `<div style="font-size:11.5px;color:#FBBF24;margin-top:6px">⚠ ${esc(q.warnings.join(' · '))}</div>` : '') +
        `<div class="ses-row" style="margin-top:8px">` +
        `  <button type="button" class="ses-btn soft" data-jmp="${idx}">📍 Nhảy tới trang gốc</button>` +
        `  <button type="button" class="ses-btn ${q.approved ? 'ok' : 'soft'}" data-app="${idx}">${q.approved ? '✓ Đã duyệt' : 'Duyệt câu'}</button>` +
        `</div>`;
      c.querySelector('[data-jmp]').onclick = () => { selectedQIdx = idx; currentPage = q.sourceRef.pageNumber; render(); };
      c.querySelector('[data-app]').onclick = () => {
        q.approved = !q.approved;
        changeHistory.unshift({ at: Date.now(), qid: q.id, action: q.approved ? 'approved' : 'unapproved' });
        render();
      };
      right.appendChild(c);
    });
    sp.append(left, div, right); main.appendChild(sp);
  }

  // ---------------- ORIGINAL PAPER EXAM MODE (Desktop 37:63, Mobile 2 Tabs) ----------------
  function renderOriginalPaperExam(main) {
    if (!session || !session.parsed) {
      main.innerHTML = '<div class="ses-scroll"><div class="ses-card">Hãy nạp tài liệu đề thi PDF/TXT ở tab <b>1. Nhập đề</b> để mở phòng thi Original Paper Exam.</div></div>';
      return;
    }
    const bank = global.AETHERIA_FERVID_BRIDGE.toFervidBank(session.parsed, { fileName: session.fileName, sha256: session.sha256, hasOriginalPdf: !!pdfObjectUrl });
    const allItems = [...bank.mcq.map(q => ({ type: 'I', q })), ...bank.ds.map(q => ({ type: 'II', q }))];
    const activeItem = allItems[selectedQIdx] || null;

    // Mobile tab switcher (ĐÁP ÁN / ĐỀ THI)
    const mb = document.createElement('div'); mb.className = 'ses-mob-bar';
    [['ans', '📝 ĐÁP ÁN'], ['pdf', '📄 ĐỀ THI GỐC']].forEach(([k, lbl]) => {
      const b = document.createElement('button'); b.type = 'button';
      b.className = 'ses-tab' + (mobTab === k ? ' active' : ''); b.textContent = lbl;
      b.onclick = () => { mobTab = k; render(); };
      mb.appendChild(b);
    });
    main.appendChild(mb);

    const sp = document.createElement('div');
    sp.className = 'ses-split ' + (mobTab === 'pdf' ? 'mob-pdf' : 'mob-ans');

    // LEFT PANEL: Answer Sheet (default 37%)
    const leftPct = splitLeftPct();
    const sheet = document.createElement('div'); sheet.className = 'ses-pane ses-pane-sheet'; sheet.style.width = leftPct + '%';
    const doneCnt = Object.keys(paperAns.mcq).length + Object.keys(paperAns.ds).length;
    const hdr = document.createElement('div'); hdr.className = 'ses-card';
    hdr.innerHTML =
      `<div class="ses-row" style="justify-content:space-between"><b>📋 Phiếu trả lời (${doneCnt}/${allItems.length})</b>` +
      `<button type="button" class="ses-btn ${paperAns.submitted ? 'soft' : 'ok'}" id="sesPaperSub">${paperAns.submitted ? '↺ Làm lại' : '✓ Nộp bài'}</button></div>` +
      (paperAns.submitted && paperAns.result ? `<div style="margin-top:8px;font-weight:900;color:#4ADE80">Điểm THPT: ${paperAns.result.totalScore} / ${paperAns.result.maxScore}</div>` : '');
    hdr.querySelector('#sesPaperSub').onclick = () => {
      if (paperAns.submitted) { paperAns = { mcq: {}, ds: {}, flags: {}, submitted: false, result: null }; render(); return; }
      paperAns.submitted = true;
      paperAns.result = global.AETHERIA_FERVID_BRIDGE.gradePaperAnswers(bank, paperAns.mcq, paperAns.ds);
      render();
    };
    sheet.appendChild(hdr);

    // Quick nav map
    const nav = document.createElement('div'); nav.className = 'ses-ans-nav';
    allItems.forEach((it, idx) => {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'ses-ans-dot'; b.textContent = String(it.q.orig_num);
      const isDone = it.type === 'I' ? !!paperAns.mcq[it.q.id] : (Object.keys(paperAns.ds[it.q.id] || {}).length > 0);
      if (isDone) b.classList.add('done');
      if (paperAns.flags[it.q.id]) b.classList.add('flag');
      if (idx === selectedQIdx) b.classList.add('cur');
      b.onclick = () => { selectedQIdx = idx; if (it.q.sourceRef && it.q.sourceRef.pageNumber) currentPage = it.q.sourceRef.pageNumber; render(); };
      nav.appendChild(b);
    });
    sheet.appendChild(nav);

    // Answer rows
    allItems.forEach((it, idx) => {
      const r = document.createElement('div'); r.className = 'ses-ans-row' + (idx === selectedQIdx ? ' cur' : '');
      const lbl = document.createElement('span'); lbl.innerHTML = `<b>Câu ${it.q.orig_num}</b>`;
      lbl.style.cursor = 'pointer';
      lbl.onclick = () => { selectedQIdx = idx; if (it.q.sourceRef) currentPage = it.q.sourceRef.pageNumber; render(); };
      r.appendChild(lbl);

      const grp = document.createElement('div'); grp.className = 'ses-row';
      if (it.type === 'I') {
        ['A', 'B', 'C', 'D'].forEach(L => {
          const b = document.createElement('button'); b.type = 'button'; b.className = 'ses-bub'; b.textContent = L;
          const pk = paperAns.mcq[it.q.id];
          if (!paperAns.submitted && pk === L) b.classList.add('sel');
          if (paperAns.submitted) {
            if (it.q.answer && L === it.q.answer) b.classList.add('ok');
            else if (pk === L) b.classList.add('bad');
          }
          b.onclick = () => { if (paperAns.submitted) return; paperAns.mcq[it.q.id] = L; selectedQIdx = idx; render(); };
          grp.appendChild(b);
        });
      } else {
        (it.q.statements || []).forEach(st => {
          const sb = document.createElement('button'); sb.type = 'button'; sb.className = 'ses-btn soft';
          const cur = (paperAns.ds[it.q.id] || {})[st.key];
          sb.textContent = st.key + ':' + (cur === true ? 'Đ' : cur === false ? 'S' : '?');
          sb.onclick = () => {
            if (paperAns.submitted) return;
            if (!paperAns.ds[it.q.id]) paperAns.ds[it.q.id] = {};
            paperAns.ds[it.q.id][st.key] = cur === true ? false : true;
            render();
          };
          grp.appendChild(sb);
        });
      }
      const fl = document.createElement('button'); fl.type = 'button'; fl.className = 'ses-btn soft'; fl.textContent = paperAns.flags[it.q.id] ? '🚩' : '⚐';
      fl.onclick = () => { paperAns.flags[it.q.id] = !paperAns.flags[it.q.id]; render(); };
      grp.appendChild(fl);
      r.appendChild(grp);
      sheet.appendChild(r);
    });

    // RIGHT PANEL: Original Exam Paper A4 (default 63%)
    const div = document.createElement('div'); div.className = 'ses-divider';
    const pdfPane = document.createElement('div'); pdfPane.className = 'ses-pane ses-pane-pdf'; pdfPane.style.flex = '1';
    renderPdfViewerPane(pdfPane, activeItem ? activeItem.q : null, false);

    sp.append(sheet, div, pdfPane);
    main.appendChild(sp);
  }

  function renderPublish(main) {
    const sc = document.createElement('div'); sc.className = 'ses-scroll';
    if (!session || !session.parsed) {
      sc.innerHTML = '<div class="ses-card">Chưa có bản nháp nào để xuất bản.</div>';
      main.appendChild(sc); return;
    }
    const bridge = global.AETHERIA_FERVID_BRIDGE;
    const bank = bridge.toFervidBank(session.parsed, { fileName: session.fileName, sha256: session.sha256, hasOriginalPdf: !!pdfObjectUrl });
    const manifest = bridge.buildManifestEntry(bank);
    const c = document.createElement('div'); c.className = 'ses-card';
    c.innerHTML =
      `<b>🚀 Xuất bản bộ đề sang FERVID (Cần Admin duyệt)</b>` +
      `<div style="font-size:12.6px;margin:8px 0">Ngân hàng: <b>${esc(bank.title)}</b> · MCQ: <b>${bank.mcq.length}</b> · Đúng/Sai: <b>${bank.ds.length}</b> · Trả lời ngắn: <b>${bank.sa.length}</b> · Hash: <code>${esc(session.sha256.slice(0, 14))}…</code></div>` +
      `<div class="ses-row">` +
      `  <button type="button" class="ses-btn ok" id="sesExJson">⬇ Xuất JSON chuẩn FERVID</button>` +
      `  <button type="button" class="ses-btn soft" id="sesExMan">⬇ Xuất manifest.json</button>` +
      `</div>` +
      `<pre style="white-space:pre-wrap;font-size:11.5px;max-height:220px;overflow:auto;margin-top:10px;opacity:.82">${esc(JSON.stringify(manifest, null, 2))}</pre>`;
    c.querySelector('#sesExJson').onclick = () => bridge.exportBankJsonDownload(bank);
    c.querySelector('#sesExMan').onclick = () => {
      const blob = new Blob([JSON.stringify(manifest, null, 2)], { type: 'application/json' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `${bank.bankId}_manifest.json`; a.click();
    };
    sc.appendChild(c); main.appendChild(sc);
  }

  function render() {
    const ov = ensureOv();
    renderTabs(ov);
    const main = ov.querySelector('#sesMain'); main.replaceChildren();
    if (activeTab === 'import') renderImport(main);
    else if (activeTab === 'pipeline') renderPipeline(main);
    else if (activeTab === 'verify') renderVerify(main);
    else if (activeTab === 'paper') renderOriginalPaperExam(main);
    else renderPublish(main);
  }

  function mount() {
    const right = document.querySelector('.topbar-right');
    if (!right || document.getElementById('sesLaunchBtn')) return;
    const b = document.createElement('button');
    b.id = 'sesLaunchBtn'; b.type = 'button'; b.className = 'ses-launch-btn';
    b.textContent = '📸 Exam Scanner';
    b.title = 'AETHERIA Smart Exam Scanner 10,000 & Original Paper Exam Mode';
    b.onclick = () => { render(); ensureOv().classList.add('open'); };
    right.insertBefore(b, right.firstChild);
  }

  global.AETHERIA_SMART_SCANNER = {
    version: '1.0.0',
    open: (tab) => { if (tab) activeTab = tab; render(); ensureOv().classList.add('open'); },
    ingestFile,
    getSession: () => session,
    getChangeHistory: () => changeHistory.slice()
  };

  if (document.body) mount();
  else document.addEventListener('DOMContentLoaded', mount, { once: true });
})(window);
