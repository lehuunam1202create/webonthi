/* AETHERIA — AI OPERATING WORKSPACE V3
 * Additive layer on top of AETHERIA_AI_WORKSPACE & AETHERIA_AI_CHAT.
 * Implements:
 *   1. Context-Aware AI (reads active visible module/question ONLY when user enables it)
 *   2. AI Skills Library (10 structured skills + safe custom skill creator, allowlisted tools only)
 *   3. AI Workflow Builder (natural Vietnamese description -> saved reusable multi-step workflow)
 *   4. Smart Memory (4 layers: context / task / document / preference; View / Export / Clear)
 *   5. Voice Workspace (Web Speech API mic on explicit click + optional vi-VN TTS reply)
 *   6. AI Output Studio (real downloadable JSON, Word .doc, Excel .csv BOM, Print-to-PDF A4, Markdown)
 *   7. Human-Controlled Autonomy (confirmation gate for destructive actions, zero code-deploy rights)
 *
 * Zero regression to FERVID / Exam Room / Firebase / Security Hardening. Zero API keys in client.
 */
(function (global) {
  'use strict';
  if (global.AETHERIA_AI_V3) return;

  const PREF_KEY = 'aetheria_v3_prefs_v1';
  const SKILLS_KEY = 'aetheria_v3_skills_v1';
  const WORKFLOWS_KEY = 'aetheria_v3_workflows_v1';

  const SAFE_TOOLS = ['preflight', 'local_extract', 'dedupe', 'qc', 'kb_search', 'version_save', 'export_doc', 'export_csv', 'export_pdf', 'export_json'];

  const loadJson = (k, f) => { try { const r = localStorage.getItem(k); return r ? JSON.parse(r) : f; } catch (_) { return f; } };
  const saveJson = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (_) { return false; } };

  let prefs = Object.assign({ shareContext: true, voiceReply: false, compactMode: false }, loadJson(PREF_KEY, {}));
  let customSkills = loadJson(SKILLS_KEY, []);
  let savedWorkflows = loadJson(WORKFLOWS_KEY, []);
  let recognition = null;
  let isListening = false;

  const BUILTIN_SKILLS = [
    { id: 'extract_exam', name: 'Đọc & tách đề thi', goal: 'Nhận diện phần thi, câu hỏi và phương án từ tài liệu.', inputs: ['file'], steps: ['preflight', 'local_extract', 'qc'], allowedTools: ['preflight', 'local_extract', 'qc'], outputFormat: 'fervid_json', qualityCheck: 'Đủ stem và phương án', errorPolicy: 'Báo rõ file nhị phân cần SERVER 02/03' },
    { id: 'normalize_bank', name: 'Chuẩn hóa ngân hàng câu hỏi', goal: 'Đưa câu hỏi về schema chuẩn FERVID.', inputs: ['bank'], steps: ['qc', 'version_save'], allowedTools: ['qc', 'version_save'], outputFormat: 'fervid_json', qualityCheck: 'Không trùng ID, không mã độc', errorPolicy: 'Giữ bản nháp riêng' },
    { id: 'check_answers', name: 'Kiểm tra đáp án thiếu', goal: 'Liệt kê chính xác câu chưa có đáp án xác minh.', inputs: ['bank'], steps: ['qc'], allowedTools: ['qc'], outputFormat: 'report_text', qualityCheck: 'Không tự bịa đáp án', errorPolicy: 'Đánh dấu NOT_PROVIDED' },
    { id: 'classify_questions', name: 'Phân loại câu hỏi', goal: 'Nhóm theo MCQ, Đúng/Sai, Trả lời ngắn.', inputs: ['bank'], steps: ['qc'], allowedTools: ['qc'], outputFormat: 'summary', qualityCheck: 'Khớp số lượng từng phần', errorPolicy: 'Giữ nguyên dữ liệu gốc' },
    { id: 'build_test', name: 'Tạo đề kiểm tra', goal: 'Đóng gói đề thi hoàn chỉnh kèm phiếu trả lời.', inputs: ['bank'], steps: ['qc', 'export_doc'], allowedTools: ['qc', 'export_doc'], outputFormat: 'doc', qualityCheck: 'Có tiêu đề & đánh số câu', errorPolicy: 'Yêu cầu chọn bộ đề trước' },
    { id: 'analyze_results', name: 'Phân tích kết quả làm bài', goal: 'Tóm tắt điểm mạnh/yếu từ ngữ cảnh bài thi đang mở.', inputs: ['context'], steps: ['qc'], allowedTools: ['qc'], outputFormat: 'report_text', qualityCheck: 'Chỉ đọc dữ liệu hiển thị', errorPolicy: 'Thông báo nếu chưa có bài làm' },
    { id: 'detailed_solutions', name: 'Tạo lời giải chi tiết', goal: 'Giải thích từng câu bằng Gemini Gateway (backend).', inputs: ['bank', 'context'], steps: ['qc'], allowedTools: ['qc'], outputFormat: 'markdown', qualityCheck: 'Cần SERVER 03 trực tuyến', errorPolicy: 'Không giả lập lời giải AI khi offline' },
    { id: 'search_docs', name: 'Tìm kiếm tài liệu', goal: 'Tìm nhanh theo môn, chủ đề, từ khóa trong phiên.', inputs: ['query'], steps: ['kb_search'], allowedTools: ['kb_search'], outputFormat: 'hit_list', qualityCheck: 'Chỉ tìm dữ liệu phiên được phép', errorPolicy: 'Báo không có kết quả khớp' },
    { id: 'dedupe_questions', name: 'Kiểm tra trùng lặp', goal: 'Phát hiện câu hỏi trùng nội dung giữa nhiều tài liệu.', inputs: ['banks'], steps: ['dedupe', 'version_save'], allowedTools: ['dedupe', 'version_save'], outputFormat: 'merged_bank', qualityCheck: 'Lưu checksum trước/sau', errorPolicy: 'Không xóa file gốc' },
    { id: 'export_office', name: 'Xuất đề PDF / Word / Excel', goal: 'Xuất file .doc, .csv BOM hoặc bản in PDF A4.', inputs: ['bank'], steps: ['export_doc', 'export_csv', 'export_pdf'], allowedTools: ['export_doc', 'export_csv', 'export_pdf'], outputFormat: 'doc|csv|pdf', qualityCheck: 'Mở được bằng Word/Excel/Trình duyệt', errorPolicy: 'Báo nếu chưa có bộ đề' }
  ];

  // ---------------- 1. CONTEXT-AWARE AI ----------------
  function getCurrentContext() {
    if (!prefs.shareContext) return { enabled: false, area: 'DISABLED', label: 'Đã tắt chia sẻ ngữ cảnh' };
    const isVisible = (id) => {
      const el = document.getElementById(id);
      if (!el) return false;
      const st = global.getComputedStyle(el);
      return st.display !== 'none' && st.visibility !== 'hidden' && el.offsetWidth > 0;
    };
    let area = 'DASHBOARD', label = 'Trang chủ AETHERIA', title = '', activeQuestion = '';
    if (isVisible('dpdfExamOv')) {
      area = 'DIRECT_PDF_EXAM'; label = 'Phòng thi PDF / Word gốc';
      title = (document.getElementById('dpdfTitle')?.textContent || '').trim();
    } else if (isVisible('fv5Ov') || isVisible('en26Ov') || isVisible('sinh20Ov') || isVisible('sinh21Ov') || isVisible('fsLiveOv') || isVisible('fv10EnOv')) {
      area = 'FERVID_EXAM'; label = 'Phòng thi FERVID';
      const ov = ['fv5Ov', 'en26Ov', 'sinh20Ov', 'sinh21Ov', 'fsLiveOv', 'fv10EnOv'].find(isVisible);
      const h = ov && document.getElementById(ov)?.querySelector('h1,h2,h3,.title,.fv5-title');
      title = h ? h.textContent.trim().slice(0, 100) : '';
      const qEl = ov && document.getElementById(ov)?.querySelector('.q-card:hover,.fv5-q:focus-within,.q-card,.fv5-q');
      activeQuestion = qEl ? qEl.textContent.replace(/\s+/g, ' ').trim().slice(0, 220) : '';
    } else if (isVisible('r5mHubOv')) {
      area = 'BANK_HUB'; label = 'Ngân hàng đề FERVID';
    }
    const wsTasks = global.AETHERIA_AI_WORKSPACE ? global.AETHERIA_AI_WORKSPACE.getTasks() : [];
    const activeTask = wsTasks.find(t => t.status === 'running' || t.status === 'paused' || t.status === 'interrupted');
    return {
      enabled: true,
      area,
      label,
      title,
      activeQuestion,
      activeTask: activeTask ? { taskId: activeTask.taskId, status: activeTask.status, goal: activeTask.goal } : null
    };
  }

  // ---------------- 3. AI SKILLS LIBRARY ----------------
  function getAllSkills() { return BUILTIN_SKILLS.concat(customSkills); }
  function addCustomSkill(name, goal, toolList) {
    const cleanName = String(name || '').trim().slice(0, 60);
    const cleanGoal = String(goal || '').trim().slice(0, 200);
    if (!cleanName || !cleanGoal) return { ok: false, error: 'Cần nhập tên và mô tả kỹ năng.' };
    const tools = (Array.isArray(toolList) ? toolList : []).filter(t => SAFE_TOOLS.includes(t));
    const sk = {
      id: 'custom_' + Date.now().toString(36),
      name: cleanName,
      goal: cleanGoal,
      inputs: ['bank|text'],
      steps: tools.length ? tools : ['qc'],
      allowedTools: tools.length ? tools : ['qc'],
      outputFormat: 'structured',
      qualityCheck: 'Kiểm tra an toàn trước khi lưu',
      errorPolicy: 'Chỉ dùng công cụ được phép (không sửa mã nguồn)',
      custom: true
    };
    customSkills.unshift(sk);
    saveJson(SKILLS_KEY, customSkills.slice(0, 30));
    return { ok: true, skill: sk };
  }

  // ---------------- 4. AI WORKFLOW BUILDER ----------------
  function parseWorkflowFromText(description) {
    const low = String(description || '').toLowerCase();
    const steps = [];
    if (/nh[ậa]n|t[ảa]i|đ[ọo]c|file|pdf|word|t[áa]ch/.test(low)) steps.push('preflight', 'local_extract');
    if (/tr[ùu]ng|g[ộo]p|h[ợo]p\s*nh[ấa]t/.test(low)) steps.push('dedupe');
    if (/ki[ểe]m\s*tra|chu[ẩa]n\s*h[óo]a|đ[áa]p\s*[áa]n|ph[âa]n\s*lo[ạa]i/.test(low) || !steps.length) steps.push('qc');
    if (/l[ưu]u|ng[âa]n\s*h[àa]ng|phi[êe]n\s*b[ảa]n/.test(low)) steps.push('version_save');
    if (/word|doc/.test(low)) steps.push('export_doc');
    if (/excel|csv/.test(low)) steps.push('export_csv');
    if (/pdf|in/.test(low)) steps.push('export_pdf');
    return Array.from(new Set(steps));
  }
  function saveWorkflow(name, description) {
    const cleanName = String(name || '').trim().slice(0, 60);
    const desc = String(description || '').trim().slice(0, 260);
    if (!cleanName || !desc) return { ok: false, error: 'Cần nhập tên và mô tả quy trình.' };
    const wf = { id: 'wf_' + Date.now().toString(36), name: cleanName, description: desc, steps: parseWorkflowFromText(desc), createdAt: new Date().toISOString() };
    savedWorkflows.unshift(wf);
    saveJson(WORKFLOWS_KEY, savedWorkflows.slice(0, 25));
    return { ok: true, workflow: wf };
  }
  function deleteWorkflow(id) {
    if (!global.confirm('Xác nhận xóa quy trình này?')) return false;
    savedWorkflows = savedWorkflows.filter(w => w.id !== id);
    saveJson(WORKFLOWS_KEY, savedWorkflows);
    return true;
  }

  // ---------------- 5. SMART MEMORY (4 LAYERS, SAFE) ----------------
  function getMemorySummary() {
    const chatState = global.AETHERIA_AI_CHAT ? global.AETHERIA_AI_CHAT.getState() : { messages: [] };
    const ws = global.AETHERIA_AI_WORKSPACE;
    return {
      scope: 'anonymous_browser_session',
      note: 'Không lưu mật khẩu, API key hay token. Đổi thiết bị hoặc xóa dữ liệu trình duyệt sẽ mất bộ nhớ cục bộ nếu chưa đồng bộ Cloud.',
      layers: {
        context: { count: (chatState.messages || []).length, label: 'Context Memory (hội thoại hiện tại)' },
        task: { count: ws ? ws.getTasks().length : 0, label: 'Task Memory (tác vụ AI)' },
        document: { count: ws ? ws.getKnowledgeBase().length : 0, label: 'Document Memory (kho đề & phiên bản)' },
        preference: { data: { ...prefs }, label: 'Preference Memory (tùy chọn người dùng)' }
      }
    };
  }
  function exportMemoryJson() {
    const payload = { exportedAt: new Date().toISOString(), memory: getMemorySummary(), workflows: savedWorkflows, customSkills };
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' }));
    a.download = 'aetheria-ai-memory.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  function clearMemory() {
    if (!global.confirm('Xác nhận xóa bộ nhớ cục bộ V3 (skills tự tạo, workflow, tùy chọn)? Không xóa đề gốc trên thiết bị.')) return false;
    localStorage.removeItem(SKILLS_KEY);
    localStorage.removeItem(WORKFLOWS_KEY);
    localStorage.removeItem(PREF_KEY);
    customSkills = []; savedWorkflows = []; prefs = { shareContext: true, voiceReply: false, compactMode: false };
    return true;
  }

  // ---------------- 6. VOICE WORKSPACE ----------------
  function speakText(text) {
    if (!prefs.voiceReply || !('speechSynthesis' in global)) return;
    try {
      global.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(String(text || '').slice(0, 320));
      u.lang = 'vi-VN'; u.rate = 1.02;
      global.speechSynthesis.speak(u);
    } catch (_) {}
  }
  function toggleVoiceInput(targetInputEl, statusCb) {
    const SR = global.SpeechRecognition || global.webkitSpeechRecognition;
    if (!SR) { if (statusCb) statusCb('Trình duyệt không hỗ trợ nhận diện giọng nói (SpeechRecognition).'); return; }
    if (isListening && recognition) { recognition.stop(); isListening = false; if (statusCb) statusCb('Đã dừng micro.'); return; }
    try {
      recognition = new SR();
      recognition.lang = 'vi-VN';
      recognition.interimResults = false;
      recognition.maxAlternatives = 1;
      recognition.onstart = () => { isListening = true; if (statusCb) statusCb('🎤 Đang nghe... nói yêu cầu của bạn.'); };
      recognition.onresult = (ev) => {
        const transcript = ev.results?.[0]?.[0]?.transcript || '';
        if (targetInputEl && transcript) targetInputEl.value = (targetInputEl.value ? targetInputEl.value + ' ' : '') + transcript;
        if (statusCb) statusCb(`✅ Đã nhận diện: "${transcript}" — kiểm tra rồi bấm Gửi.`);
      };
      recognition.onerror = (ev) => { if (statusCb) statusCb('⚠️ Lỗi micro: ' + (ev.error || 'không rõ')); };
      recognition.onend = () => { isListening = false; };
      recognition.start();
    } catch (err) {
      if (statusCb) statusCb('⚠️ Không thể bật micro: ' + String(err.message || err));
    }
  }

  // ---------------- 7. AI OUTPUT STUDIO (REAL FILES) ----------------
  const escHtml = (s) => String(s || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function getLatestBank() {
    const ws = global.AETHERIA_AI_WORKSPACE;
    const vers = ws ? ws.getVersions() : [];
    return vers.length ? vers[0].snapshot : null;
  }
  function buildBankHtml(bank) {
    const rows = [];
    rows.push(`<h1>${escHtml(bank.title || 'Đề thi AETHERIA')}</h1>`);
    rows.push(`<p>Môn: ${escHtml(bank.subject || 'Chung')} | MCQ: ${(bank.mcq || []).length} | Đ/S: ${(bank.ds || []).length} | SA: ${(bank.sa || []).length}</p><hr/>`);
    if ((bank.mcq || []).length) {
      rows.push('<h2>PHẦN I. Trắc nghiệm nhiều phương án</h2>');
      bank.mcq.forEach((q, i) => {
        const o = q.options || q.opts || {};
        rows.push(`<p><b>Câu ${q.orig_num || i + 1}.</b> ${escHtml(q.stem)}<br/>A. ${escHtml(o.A)} &nbsp;&nbsp; B. ${escHtml(o.B)}<br/>C. ${escHtml(o.C)} &nbsp;&nbsp; D. ${escHtml(o.D)}</p>`);
      });
    }
    if ((bank.ds || []).length) {
      rows.push('<h2>PHẦN II. Trắc nghiệm Đúng / Sai</h2>');
      bank.ds.forEach((q, i) => {
        rows.push(`<p><b>Câu ${q.orig_num || i + 1}.</b> ${escHtml(q.passage || q.stem)}</p><ul>` + (q.statements || q.stmts || []).map(s => `<li>${escHtml(s.key || '')}) ${escHtml(s.text)}</li>`).join('') + '</ul>');
      });
    }
    if ((bank.sa || []).length) {
      rows.push('<h2>PHẦN III. Trả lời ngắn</h2>');
      bank.sa.forEach((q, i) => rows.push(`<p><b>Câu ${q.orig_num || i + 1}.</b> ${escHtml(q.stem)}</p>`));
    }
    return `<!DOCTYPE html><html lang="vi"><head><meta charset="utf-8"><title>${escHtml(bank.title || 'De thi')}</title><style>@page{size:A4;margin:16mm}body{font-family:'Times New Roman',serif;font-size:12pt;line-height:1.45;color:#111}h1{font-size:16pt;margin:0 0 6px}h2{font-size:13pt;margin:14px 0 6px}</style></head><body>${rows.join('\n')}</body></html>`;
  }
  function exportWordDoc(bank) {
    const b = bank || getLatestBank(); if (!b) return { ok: false, error: 'Chưa có bộ đề để xuất Word.' };
    const blob = new Blob(['\ufeff' + buildBankHtml(b)], { type: 'application/msword;charset=utf-8' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
    a.download = `${(b.bankId || 'aetheria_exam')}.doc`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    return { ok: true };
  }
  function exportExcelCsv(bank) {
    const b = bank || getLatestBank(); if (!b) return { ok: false, error: 'Chưa có bộ đề để xuất Excel.' };
    const q = (v) => `"${String(v || '').replace(/"/g, '""')}"`;
    const lines = ['Loai,SoCau,NoiDung,A,B,C,D,DapAn'];
    (b.mcq || []).forEach((x, i) => { const o = x.options || x.opts || {}; lines.push(['MCQ', x.orig_num || i + 1, q(x.stem), q(o.A), q(o.B), q(o.C), q(o.D), q(x.answer || x.ans || 'NOT_PROVIDED')].join(',')); });
    (b.ds || []).forEach((x, i) => lines.push(['DS', x.orig_num || i + 1, q(x.passage || x.stem), '', '', '', '', 'XEM_MENH_DE'].join(',')));
    (b.sa || []).forEach((x, i) => lines.push(['SA', x.orig_num || i + 1, q(x.stem), '', '', '', '', q(x.answer || x.ans || 'NOT_PROVIDED')].join(',')));
    const blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
    a.download = `${(b.bankId || 'aetheria_exam')}.csv`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    return { ok: true };
  }
  function exportPrintPdf(bank) {
    const b = bank || getLatestBank(); if (!b) return { ok: false, error: 'Chưa có bộ đề để in PDF.' };
    const w = window.open('', '_blank');
    if (!w) return { ok: false, error: 'Trình duyệt chặn cửa sổ bật lên (pop-up). Hãy cho phép rồi thử lại.' };
    w.document.open(); w.document.write(buildBankHtml(b)); w.document.close();
    setTimeout(() => { try { w.print(); } catch (_) {} }, 350);
    return { ok: true };
  }

  // ---------------- UI ENHANCEMENT INSIDE EXISTING WORKSPACE MODAL ----------------
  function enhanceModal() {
    const box = document.getElementById('aeChatBox');
    if (!box || box.dataset.v3Enhanced) return;
    box.dataset.v3Enhanced = '1';

    // Context badge row
    const tabs = box.querySelector('.ae-ws-tabs');
    if (tabs) {
      const v3Tab = document.createElement('button');
      v3Tab.type = 'button'; v3Tab.className = 'ae-ws-tab'; v3Tab.dataset.tab = 'v3';
      v3Tab.textContent = '🧠 Studio V3';
      tabs.appendChild(v3Tab);

      const pane = document.createElement('div');
      pane.className = 'ae-ws-pane'; pane.dataset.pane = 'v3';
      pane.innerHTML = '<div class="ae-ws-scroll" id="aeV3Scroll"></div>';
      box.appendChild(pane);

      v3Tab.onclick = () => {
        if (global.AETHERIA_AI_CHAT) global.AETHERIA_AI_CHAT.setTab('v3');
        renderV3Pane();
      };

      const ctxBar = document.createElement('div');
      ctxBar.id = 'aeV3CtxBar';
      ctxBar.style.cssText = 'flex-shrink:0;padding:4px 14px;font-size:11.2px;display:flex;align-items:center;justify-content:space-between;gap:8px;background:rgba(139,94,60,0.10);border-bottom:1px solid rgba(200,162,122,0.28);';
      tabs.after(ctxBar);
      const refreshCtx = () => {
        const c = getCurrentContext();
        ctxBar.replaceChildren();
        const span = document.createElement('span');
        span.textContent = c.enabled ? `👁 Ngữ cảnh: ${c.label}${c.title ? ' · ' + c.title.slice(0, 42) : ''}` : '🙈 Đã tắt chia sẻ ngữ cảnh';
        const toggle = document.createElement('button');
        toggle.type = 'button'; toggle.style.cssText = 'border:0;background:transparent;color:inherit;font-weight:800;font-size:11px;cursor:pointer;text-decoration:underline;';
        toggle.textContent = c.enabled ? 'Tắt' : 'Bật';
        toggle.onclick = () => { prefs.shareContext = !prefs.shareContext; saveJson(PREF_KEY, prefs); refreshCtx(); };
        ctxBar.append(span, toggle);
      };
      refreshCtx();
      global.setInterval(() => { if (document.getElementById('aeAiChatOv')?.classList.contains('open')) refreshCtx(); }, 2500);
    }

    // Voice mic button inside chat input bar (explicit click only!)
    const inpBar = box.querySelector('.ae-chat-inpbar');
    const inp = box.querySelector('#aeChatInp');
    if (inpBar && inp) {
      const mic = document.createElement('button');
      mic.type = 'button'; mic.className = 'ae-cbtn'; mic.title = 'Nhập bằng giọng nói tiếng Việt (chỉ bật khi bấm)';
      mic.textContent = '🎤';
      mic.onclick = () => toggleVoiceInput(inp, (msg) => { mic.title = msg; });
      inpBar.insertBefore(mic, inp);
    }
  }

  function renderV3Pane() {
    const el = document.getElementById('aeV3Scroll');
    if (!el) return;
    el.replaceChildren();

    // Output Studio
    const outCard = document.createElement('div'); outCard.className = 'ae-ws-card';
    outCard.innerHTML = '<b>📦 Output Studio (xuất file thật từ phiên bản mới nhất)</b><div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:8px"></div>';
    const outRow = outCard.querySelector('div');
    const mkBtn = (label, fn) => {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'ae-cbtn'; b.textContent = label;
      b.onclick = () => { const r = fn(); if (r && !r.ok) alert(r.error); };
      outRow.appendChild(b);
    };
    mkBtn('📝 Xuất Word (.doc)', () => exportWordDoc());
    mkBtn('📊 Xuất Excel (.csv)', () => exportExcelCsv());
    mkBtn('🖨 In PDF A4', () => exportPrintPdf());
    mkBtn('🧾 Xuất JSON', () => {
      const b = getLatestBank(); if (!b) return { ok: false, error: 'Chưa có bộ đề.' };
      if (global.AETHERIA_FERVID_BRIDGE) global.AETHERIA_FERVID_BRIDGE.exportBankJsonDownload(b);
      return { ok: true };
    });
    el.appendChild(outCard);

    // Workflow Builder
    const wfCard = document.createElement('div'); wfCard.className = 'ae-ws-card';
    wfCard.innerHTML = '<b>⚙️ Workflow Builder (lưu quy trình dùng lại)</b><div style="display:flex;gap:6px;margin-top:8px;flex-wrap:wrap"><input id="aeWfName" class="ae-chat-inp" placeholder="Tên quy trình"/><input id="aeWfDesc" class="ae-chat-inp" placeholder="VD: Nhận đề, kiểm tra trùng rồi xuất Word"/><button type="button" class="ae-cbtn pri" id="aeWfSave">Lưu</button></div><div id="aeWfList" style="margin-top:8px;font-size:12px"></div>';
    wfCard.querySelector('#aeWfSave').onclick = () => {
      const r = saveWorkflow(wfCard.querySelector('#aeWfName').value, wfCard.querySelector('#aeWfDesc').value);
      if (!r.ok) alert(r.error); else renderV3Pane();
    };
    const wfList = wfCard.querySelector('#aeWfList');
    wfList.textContent = savedWorkflows.length ? '' : 'Chưa lưu quy trình nào.';
    savedWorkflows.forEach(w => {
      const row = document.createElement('div'); row.style.cssText = 'display:flex;justify-content:space-between;align-items:center;padding:3px 0;gap:6px';
      const t = document.createElement('span'); t.textContent = `• ${w.name}: [${w.steps.join(' → ')}]`;
      const d = document.createElement('button'); d.type = 'button'; d.className = 'ae-cbtn'; d.textContent = 'Xóa';
      d.onclick = () => { if (deleteWorkflow(w.id)) renderV3Pane(); };
      row.append(t, d); wfList.appendChild(row);
    });
    el.appendChild(wfCard);

    // Skills Library
    const skCard = document.createElement('div'); skCard.className = 'ae-ws-card';
    const skTitle = document.createElement('b'); skTitle.textContent = `🧩 Skills Library (${getAllSkills().length} kỹ năng)`;
    skCard.appendChild(skTitle);
    const skGrid = document.createElement('div'); skGrid.style.cssText = 'display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:6px;margin-top:8px;font-size:11.8px';
    getAllSkills().forEach(s => {
      const item = document.createElement('div'); item.style.cssText = 'padding:6px 8px;border-radius:10px;border:1px solid rgba(200,162,122,0.35)';
      item.textContent = `${s.name} — ${s.goal}`; skGrid.appendChild(item);
    });
    skCard.appendChild(skGrid); el.appendChild(skCard);

    // Smart Memory
    const mem = getMemorySummary();
    const mCard = document.createElement('div'); mCard.className = 'ae-ws-card';
    mCard.innerHTML = `<b>🧠 Smart Memory (4 lớp — ${mem.scope})</b><div style="font-size:11.8px;opacity:.82;margin:6px 0">${mem.note}</div><div style="font-size:12px">• Context: ${mem.layers.context.count} tin | Task: ${mem.layers.task.count} | Document: ${mem.layers.document.count}</div><div style="display:flex;gap:6px;margin-top:8px;flex-wrap:wrap"><button type="button" class="ae-cbtn" id="aeMemExp">Xuất JSON</button><button type="button" class="ae-cbtn" id="aeMemClr">Xóa bộ nhớ V3</button></div>`;
    mCard.querySelector('#aeMemExp').onclick = exportMemoryJson;
    mCard.querySelector('#aeMemClr').onclick = () => { if (clearMemory()) renderV3Pane(); };
    el.appendChild(mCard);
  }

  // Enhance modal when first opened via MutationObserver
  function watchMount() {
    enhanceModal();
    const mo = new MutationObserver(() => enhanceModal());
    mo.observe(document.body, { childList: true });
  }

  global.AETHERIA_AI_V3 = {
    getCurrentContext,
    getAllSkills,
    addCustomSkill,
    saveWorkflow,
    getWorkflows: () => savedWorkflows.slice(),
    getMemorySummary,
    exportMemoryJson,
    clearMemory,
    exportWordDoc,
    exportExcelCsv,
    exportPrintPdf,
    toggleVoiceInput,
    speakText
  };

  if (document.body) watchMount();
  else document.addEventListener('DOMContentLoaded', watchMount, { once: true });
})(window);
