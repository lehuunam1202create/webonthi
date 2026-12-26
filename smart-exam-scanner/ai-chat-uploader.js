/* AETHERIA — AI CHAT & NEXT-GEN AI WORKSPACE UI (Warm Mocha Luxury)
 * Reuses AETHERIA_SCANNER_CORE, AETHERIA_SCANNER_PARSER, AETHERIA_FERVID_BRIDGE,
 * AETHERIA_OPEN_WORKSPACE, and AETHERIA_AI_WORKSPACE.
 * NO mandatory login for Chat/Upload. Admin-only gate for Observability. NO API keys in client.
 */
(function (global) {
  'use strict';
  if (global.AETHERIA_AI_CHAT) return;

  const CFG_KEY = 'aetheria_ai_chat_cfg_v1';
  const DRAFT_KEY = 'aetheria_ai_chat_draft_v1';
  const MAX_UPLOAD_BYTES = 35 * 1024 * 1024;
  const BLOCKED_EXT_RE = /\.(html|htm|svg|js|mjs|cjs|exe|bat|cmd|ps1|sh|php)$/i;

  let cfg = { gatewayUrl: '' };
  try { cfg = Object.assign(cfg, JSON.parse(localStorage.getItem(CFG_KEY) || '{}')); } catch (_) {}

  let messages = [
    { role: 'ai', text: 'Xin chào! Bạn có thể đính kèm **nhiều file đề** cùng lúc (PDF, DOCX, XLSX, TXT, CSV, JSON, ảnh) hoặc giao nhiệm vụ tự nhiên:\n• "Đọc các file này và hợp nhất thành 1 bộ đề"\n• "Kiểm tra câu nào thiếu đáp án"\n• "Chuyển thành ngân hàng câu hỏi"\n• "Lưu bộ đề vào ngân hàng đề chung"' }
  ];
  let attachedFiles = [];
  let currentParsed = null;
  let currentBank = null;
  let activeTab = 'chat';

  function isSafeGatewayUrl(raw) {
    if (!raw) return true;
    try {
      const u = new URL(String(raw));
      if (u.protocol === 'https:') return true;
      if (u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1')) return true;
      return false;
    } catch (_) {
      return false;
    }
  }

  function saveDraft() {
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify({ messages: messages.slice(-40), bank: currentBank, at: Date.now() }));
    } catch (_) {}
  }

  function injectStyles() {
    if (document.getElementById('aeAiChatCss')) return;
    const st = document.createElement('style');
    st.id = 'aeAiChatCss';
    st.textContent = `
      .ae-chat-launch {
        display: inline-flex; align-items: center; gap: 5px;
        padding: 5px 12px; border-radius: 999px; border: 1px solid #C8A27A;
        background: linear-gradient(135deg, #5C3D2E, #8B5E3C);
        color: #FFF8F0 !important; font-size: 12px; font-weight: 800;
        white-space: nowrap; cursor: pointer; flex-shrink: 0;
      }
      .ae-chat-ov {
        position: fixed; inset: 0; z-index: 540; display: none;
        align-items: center; justify-content: center; padding: 14px;
        background: rgba(24, 17, 13, 0.72);
        font-family: var(--font-sans, 'Be Vietnam Pro', system-ui, sans-serif);
      }
      .ae-chat-ov.open { display: flex; }
      .ae-chat-box {
        width: min(860px, 100%); height: min(90vh, 790px);
        display: flex; flex-direction: column; overflow: hidden;
        border-radius: 22px; border: 1.5px solid #C8A27A;
        background: #FAF6F2; color: #3A2B22;
        box-shadow: 0 20px 52px rgba(20, 12, 8, 0.42);
      }
      body:not(.light-mode) .ae-chat-box { background: #1F1916; color: #F5ECE3; border-color: rgba(200, 162, 122, 0.45); }
      .ae-chat-head {
        flex-shrink: 0; display: flex; align-items: center; justify-content: space-between; gap: 8px;
        padding: 12px 16px; background: #2E231D; color: #F5ECE3;
        border-bottom: 1px solid rgba(200, 162, 122, 0.35);
      }
      .ae-ws-tabs {
        flex-shrink: 0; display: flex; gap: 4px; overflow-x: auto;
        padding: 6px 12px; background: #EFE4D8; border-bottom: 1px solid #DFCEBC;
      }
      body:not(.light-mode) .ae-ws-tabs { background: #271F1B; border-bottom-color: #463830; }
      .ae-ws-tab {
        padding: 5px 11px; border-radius: 999px; border: 1px solid transparent;
        background: transparent; color: inherit; font-size: 12px; font-weight: 800;
        cursor: pointer; white-space: nowrap; opacity: 0.78;
      }
      .ae-ws-tab.on { opacity: 1; background: #8B5E3C; color: #FFF8F0; border-color: #C8A27A; }
      .ae-ws-pane { flex: 1 1 0%; min-height: 0; display: none; flex-direction: column; overflow: hidden; }
      .ae-ws-pane.on { display: flex; }
      .ae-ws-scroll { flex: 1 1 0%; min-height: 0; overflow-y: auto; padding: 14px 16px; display: flex; flex-direction: column; gap: 10px; }
      .ae-ws-card {
        padding: 11px 13px; border-radius: 14px; border: 1px solid #E5D6C8;
        background: #FFFFFF; color: #3A2B22; font-size: 12.8px; line-height: 1.5;
      }
      body:not(.light-mode) .ae-ws-card { background: #2C231E; color: #F5ECE3; border-color: #463830; }
      .ae-msg {
        max-width: 88%; padding: 10px 13px; border-radius: 14px;
        font-size: 13.2px; line-height: 1.55; white-space: pre-wrap;
      }
      .ae-msg.ai { align-self: flex-start; background: #FFFFFF; color: #3A2B22; border: 1px solid #E5D6C8; border-bottom-left-radius: 4px; }
      body:not(.light-mode) .ae-msg.ai { background: #2C231E; color: #F5ECE3; border-color: #463830; }
      .ae-msg.user { align-self: flex-end; background: linear-gradient(135deg, #6F4B37, #8B5E3C); color: #FFF8F0; border-bottom-right-radius: 4px; }
      .ae-chat-attach {
        flex-shrink: 0; padding: 6px 14px; font-size: 12px; display: none;
        align-items: center; justify-content: space-between; gap: 8px;
        background: #EFE4D8; color: #3A2B22; border-top: 1px solid #E0CEBC;
      }
      body:not(.light-mode) .ae-chat-attach { background: #29201B; color: #F5ECE3; border-top-color: #463830; }
      .ae-chat-attach.show { display: flex; }
      .ae-chat-inpbar {
        flex-shrink: 0; display: flex; align-items: center; gap: 7px;
        padding: 10px 12px; background: #FFFFFF; border-top: 1px solid #E5D6C8;
      }
      body:not(.light-mode) .ae-chat-inpbar { background: #261E1A; border-top-color: #463830; }
      .ae-chat-inp {
        flex: 1; padding: 9px 12px; border-radius: 12px;
        border: 1px solid #D8C4B2; background: #FAF6F2; color: #3A2B22; font-size: 13.2px;
      }
      body:not(.light-mode) .ae-chat-inp { background: #1A1411; color: #F5ECE3; border-color: #4D3D33; }
      .ae-cbtn {
        height: 34px; padding: 0 11px; border-radius: 10px; border: 1px solid #C8A27A;
        background: transparent; color: inherit; font-weight: 800; font-size: 12px; cursor: pointer;
        display: inline-flex; align-items: center; gap: 4px; white-space: nowrap;
      }
      .ae-cbtn.pri { background: #8B5E3C; border-color: #8B5E3C; color: #FFF8F0; }
      .ae-chat-box.drag { outline: 3px dashed #C8A27A; outline-offset: -6px; }
      .ae-step { font-size: 12px; padding: 2px 0; display: flex; justify-content: space-between; gap: 8px; }
    `;
    document.head.appendChild(st);
  }

  function addMsg(role, text) {
    messages.push({ role, text });
    saveDraft();
    renderMessages();
  }

  function renderMessages() {
    const el = document.getElementById('aeChatMsgs');
    if (!el) return;
    el.replaceChildren();
    messages.forEach(m => {
      const d = document.createElement('div');
      d.className = 'ae-msg ' + (m.role === 'user' ? 'user' : 'ai');
      d.textContent = m.text;
      el.appendChild(d);
    });
    el.scrollTop = el.scrollHeight;
  }

  function renderAttachBar() {
    const bar = document.getElementById('aeChatAttach');
    if (!bar) return;
    bar.classList.toggle('show', attachedFiles.length > 0);
    if (attachedFiles.length > 0) {
      const kb = Math.max(1, Math.round(attachedFiles.reduce((s, f) => s + f.size, 0) / 1024));
      bar.querySelector('#aeAttachLbl').textContent = attachedFiles.length === 1
        ? `📎 ${attachedFiles[0].name} (${kb} KB)`
        : `📎 ${attachedFiles.length} file (${kb} KB): ${attachedFiles.map(f => f.name).slice(0, 3).join(', ')}`;
    }
  }

  function setTab(name) {
    activeTab = name;
    document.querySelectorAll('#aeAiChatOv .ae-ws-tab').forEach(b => b.classList.toggle('on', b.dataset.tab === name));
    document.querySelectorAll('#aeAiChatOv .ae-ws-pane').forEach(p => p.classList.toggle('on', p.dataset.pane === name));
    if (name === 'tasks') renderTasksPane();
    if (name === 'kb') renderKbPane(document.getElementById('aeKbSearch')?.value || '');
    if (name === 'versions') renderVersionsPane();
    if (name === 'obs') renderObsPane();
  }

  function renderTasksPane() {
    const el = document.getElementById('aeTasksList');
    const ws = global.AETHERIA_AI_WORKSPACE;
    if (!el || !ws) return;
    el.replaceChildren();
    const list = ws.getTasks();
    if (!list.length) {
      const empty = document.createElement('div'); empty.className = 'ae-ws-card';
      empty.textContent = 'Chưa có tác vụ nào. Đính kèm 1 hoặc nhiều file ở tab Chat để Agent tự lập kế hoạch & chạy.';
      el.appendChild(empty); return;
    }
    list.forEach(t => {
      const card = document.createElement('div'); card.className = 'ae-ws-card';
      const head = document.createElement('div'); head.style.cssText = 'display:flex;justify-content:space-between;gap:8px;font-weight:800;margin-bottom:6px';
      const title = document.createElement('span'); title.textContent = `${t.goal}`;
      const badge = document.createElement('span'); badge.textContent = t.status.toUpperCase();
      head.append(title, badge); card.appendChild(head);
      (t.steps || []).forEach(s => {
        const row = document.createElement('div'); row.className = 'ae-step';
        const icon = s.status === 'done' ? '✅' : s.status === 'running' ? '⏳' : s.status === 'error' ? '❌' : '▫️';
        const l = document.createElement('span'); l.textContent = `${icon} ${s.label}`;
        const r = document.createElement('span'); r.style.opacity = '0.72'; r.textContent = s.detail || s.status;
        row.append(l, r); card.appendChild(row);
      });
      if (t.resultSummary) {
        const sum = document.createElement('div'); sum.style.cssText = 'margin-top:6px;opacity:0.85;font-size:12px';
        sum.textContent = t.resultSummary; card.appendChild(sum);
      }
      if (t.status === 'running' || t.status === 'paused') {
        const bar = document.createElement('div'); bar.style.cssText = 'display:flex;gap:6px;margin-top:8px';
        const pBtn = document.createElement('button'); pBtn.className = 'ae-cbtn';
        pBtn.textContent = t.status === 'paused' ? 'Tiếp tục' : 'Tạm dừng';
        pBtn.onclick = () => t.status === 'paused' ? ws.resumeActive() : ws.pauseActive();
        const cBtn = document.createElement('button'); cBtn.className = 'ae-cbtn';
        cBtn.textContent = 'Hủy'; cBtn.onclick = () => ws.cancelActive();
        bar.append(pBtn, cBtn); card.appendChild(bar);
      }
      el.appendChild(card);
    });
  }

  function renderKbPane(query) {
    const el = document.getElementById('aeKbList');
    const ws = global.AETHERIA_AI_WORKSPACE;
    if (!el || !ws) return;
    el.replaceChildren();
    const hits = ws.searchKnowledgeBase(query);
    if (!hits.length) {
      const c = document.createElement('div'); c.className = 'ae-ws-card';
      c.textContent = 'Chưa có dữ liệu khớp trong kho đề phiên hiện tại.'; el.appendChild(c); return;
    }
    hits.forEach(h => {
      const c = document.createElement('div'); c.className = 'ae-ws-card';
      const title = document.createElement('div'); title.style.fontWeight = '800';
      title.textContent = `📘 ${h.title} (${h.subject} · ${h.count} câu)`; c.appendChild(title);
      (h.hits || []).forEach(it => {
        const row = document.createElement('div'); row.style.cssText = 'font-size:12px;margin-top:4px;opacity:0.86';
        row.textContent = `• [${it.kind.toUpperCase()} ${it.num}] ${it.text}`; c.appendChild(row);
      });
      el.appendChild(c);
    });
  }

  function renderVersionsPane() {
    const el = document.getElementById('aeVerList');
    const ws = global.AETHERIA_AI_WORKSPACE;
    if (!el || !ws) return;
    el.replaceChildren();
    const list = ws.getVersions();
    if (!list.length) {
      const c = document.createElement('div'); c.className = 'ae-ws-card';
      c.textContent = 'Chưa có phiên bản nào được lưu.'; el.appendChild(c); return;
    }
    list.forEach((v, idx) => {
      const c = document.createElement('div'); c.className = 'ae-ws-card';
      const top = document.createElement('div'); top.style.cssText = 'display:flex;justify-content:space-between;gap:8px;font-weight:800';
      const lbl = document.createElement('span'); lbl.textContent = `v${v.versionNum} · ${v.title} (${v.checksum})`;
      const btn = document.createElement('button'); btn.className = 'ae-cbtn'; btn.textContent = 'Khôi phục';
      btn.onclick = () => {
        const snap = ws.restoreVersion(v.versionId);
        if (snap) { currentBank = snap; saveDraft(); addMsg('ai', `↩️ Đã khôi phục phiên bản v${v.versionNum} (${v.counts.mcq} MCQ, ${v.counts.ds} Đ/S, ${v.counts.sa} SA).`); setTab('chat'); }
      };
      top.append(lbl, btn); c.appendChild(top);
      const sub = document.createElement('div'); sub.style.cssText = 'font-size:12px;opacity:0.78;margin-top:4px';
      let extra = '';
      if (list[idx + 1]) {
        const d = ws.diffVersions(list[idx + 1].versionId, v.versionId);
        if (d) extra = ` | So với ${d.fromLabel}: +${d.added} / -${d.removed}`;
      }
      sub.textContent = `${v.reason} · MCQ:${v.counts.mcq} ĐS:${v.counts.ds} SA:${v.counts.sa}${extra}`;
      c.appendChild(sub); el.appendChild(c);
    });
  }

  async function renderObsPane() {
    const el = document.getElementById('aeObsBody');
    const ws = global.AETHERIA_AI_WORKSPACE;
    if (!el || !ws) return;
    el.textContent = 'Đang kiểm tra quyền Quản trị viên...';
    const snap = await ws.getObservabilitySnapshot(cfg.gatewayUrl);
    el.replaceChildren();
    const card = document.createElement('div'); card.className = 'ae-ws-card';
    if (!snap.ok && snap.denied) {
      card.textContent = '🔒 ' + snap.reason;
      el.appendChild(card); return;
    }
    card.textContent = [
      `Gemini Gateway: ${snap.geminiGateway.ok ? 'ONLINE' : 'OFFLINE / chưa cấu hình'}`,
      `Firebase Session: ${snap.firebaseSession.mode}`,
      `Tác vụ đang chạy: ${snap.activeTasks} | Tổng lượt: ${snap.totalRuns}`,
      `Thời gian TB: ${snap.avgMs} ms | Tỷ lệ lỗi: ${snap.errorRate}%`
    ].join('\n');
    card.style.whiteSpace = 'pre-wrap';
    el.appendChild(card);
  }

  async function handleUserPrompt(rawText) {
    const prompt = String(rawText || '').trim();
    if (!prompt && !attachedFiles.length) return;
    const label = (attachedFiles.length ? `[📎 ${attachedFiles.map(f => f.name).join(', ')}] ` : '') + prompt;
    addMsg('user', label.trim());
    const low = prompt.toLowerCase();

    // 1. Multi-file autonomous batch run via AETHERIA_AI_WORKSPACE
    if (attachedFiles.length && global.AETHERIA_AI_WORKSPACE) {
      const files = attachedFiles.slice();
      attachedFiles = []; renderAttachBar();
      addMsg('ai', `🤖 Đã lập kế hoạch tự động cho ${files.length} file. Chuyển sang tab "📋 Tác vụ" để theo dõi trực tiếp (có Tạm dừng/Hủy).`);
      const res = await global.AETHERIA_AI_WORKSPACE.runBatchTask(files, prompt || 'Tách & kiểm định bộ đề', { gatewayUrl: cfg.gatewayUrl });
      if (res.bank) { currentBank = res.bank; saveDraft(); }
      addMsg('ai', res.ok ? `✅ ${res.task.resultSummary}` : `⚠️ ${res.error}`);
      return;
    }

    // 2. Check missing answers
    if (/thi[ếe]u\s*đ[áa]p\s*[áa]n|ch[ưw]a\s*c[óo]\s*đ[áa]p\s*[áa]n/.test(low)) {
      if (!currentBank || !global.AETHERIA_AI_WORKSPACE) { addMsg('ai', 'Hãy đính kèm file đề trước để mình kiểm tra đáp án.'); return; }
      const qc = global.AETHERIA_AI_WORKSPACE.runQualityControl(currentBank);
      addMsg('ai', qc.missingAnswers.length ? `⚠️ Có ${qc.missingAnswers.length} câu chưa có đáp án xác minh (không tự bịa): ${qc.missingAnswers.join(', ')}.` : '✅ Tất cả câu hỏi đều đã có đáp án.');
      return;
    }

    // 3. Export FERVID JSON
    if (/ng[âa]n\s*h[àa]ng|json|xu[ấa]t/.test(low) && !/chung|c[ôo]ng\s*khai|l[ưu]u/.test(low)) {
      if (!currentBank || !global.AETHERIA_FERVID_BRIDGE) { addMsg('ai', 'Chưa có bộ đề nào để xuất JSON.'); return; }
      global.AETHERIA_FERVID_BRIDGE.exportBankJsonDownload(currentBank);
      addMsg('ai', `📦 Đã xuất JSON chuẩn FERVID cho "${currentBank.title}" (${currentBank.mcq.length} MCQ, ${currentBank.ds.length} Đ/S, ${currentBank.sa.length} SA).`);
      return;
    }

    // 4. Community Auto-Publish
    if (/l[ưu]u|c[ôo]ng\s*khai|chung|publish|chia\s*s[ẻe]/.test(low)) {
      if (!currentBank || !global.AETHERIA_OPEN_WORKSPACE) { addMsg('ai', 'Chưa có bộ đề hợp lệ để xuất bản.'); return; }
      const pub = await global.AETHERIA_OPEN_WORKSPACE.publishToCommunity(currentBank, 'Người dùng AETHERIA');
      addMsg('ai', pub.ok
        ? (pub.channel === 'firestore_community' ? `🎉 Đã xuất bản công khai (ID: ${pub.bankId}).` : `✅ Đã lưu cục bộ hợp lệ (ID: ${pub.bankId}). ${pub.note || ''}`)
        : `⚠️ Giữ ở bản riêng tư: ${pub.validation ? pub.validation.errors.join('; ') : pub.error}`);
      return;
    }

    // 5. Knowledge Base local query or Gemini Gateway
    if (global.AETHERIA_AI_WORKSPACE) {
      const kbHits = global.AETHERIA_AI_WORKSPACE.searchKnowledgeBase(prompt);
      if (kbHits.length && !cfg.gatewayUrl) {
        addMsg('ai', `📚 Tìm thấy ${kbHits.length} bộ đề khớp trong kho phiên hiện tại: ` + kbHits.map(h => `"${h.title}" (${h.count} câu)`).join(', ') + '. Mở tab "📚 Kho đề" để xem chi tiết.');
        return;
      }
    }
    if (!cfg.gatewayUrl) {
      addMsg('ai', 'ℹ️ Yêu cầu hiểu ngữ nghĩa nâng cao cần kết nối backend SERVER 03 (`gemini-gateway.js`) qua nút `⚙`.');
      return;
    }
    const qCheck = global.AETHERIA_OPEN_WORKSPACE ? global.AETHERIA_OPEN_WORKSPACE.checkAndConsumeAiQuota() : { ok: true };
    if (!qCheck.ok) { addMsg('ai', '⚠️ ' + qCheck.reason); return; }
    try {
      const resp = await fetch(cfg.gatewayUrl.replace(/\/$/, '') + '/api/gemini/extract-questions', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ textSlice: prompt, subjectHint: 'auto' })
      });
      const data = await resp.json();
      if (!resp.ok || !data.ok) throw new Error(data.error || ('HTTP ' + resp.status));
      addMsg('ai', `✅ Gemini Gateway phản hồi: nhận diện ${data.data?.questions?.length || 0} câu (còn ${qCheck.remaining ?? '?'} lượt hôm nay).`);
    } catch (err) {
      addMsg('ai', '❌ Lỗi kết nối Gemini Gateway: ' + String(err.message || err));
    }
  }

  function ensureOv() {
    let ov = document.getElementById('aeAiChatOv');
    if (ov) return ov;
    injectStyles();
    ov = document.createElement('div');
    ov.id = 'aeAiChatOv'; ov.className = 'ae-chat-ov';
    ov.innerHTML =
      '<div class="ae-chat-box" id="aeChatBox">' +
      '  <div class="ae-chat-head">' +
      '    <div><b style="font-size:14.5px;color:#E8C69A">✨ AETHERIA AI Workspace</b><div style="font-size:11px;opacity:.76">Warm Mocha Luxury · Tự lập kế hoạch · Đa tài liệu · Phiên bản &amp; Hoàn tác</div></div>' +
      '    <div style="display:flex;gap:6px"><button type="button" class="ae-cbtn" id="aeChatCfg" title="Cấu hình URL Gemini Gateway (HTTPS)">⚙</button><button type="button" class="ae-cbtn" id="aeChatClose">✕</button></div>' +
      '  </div>' +
      '  <div class="ae-ws-tabs">' +
      '    <button type="button" class="ae-ws-tab on" data-tab="chat">💬 Chat</button>' +
      '    <button type="button" class="ae-ws-tab" data-tab="tasks">📋 Tác vụ</button>' +
      '    <button type="button" class="ae-ws-tab" data-tab="kb">📚 Kho đề</button>' +
      '    <button type="button" class="ae-ws-tab" data-tab="versions">🕒 Phiên bản</button>' +
      '    <button type="button" class="ae-ws-tab" data-tab="obs">📡 Giám sát</button>' +
      '  </div>' +
      '  <div class="ae-ws-pane on" data-pane="chat">' +
      '    <div class="ae-ws-scroll" id="aeChatMsgs"></div>' +
      '    <div class="ae-chat-attach" id="aeChatAttach"><span id="aeAttachLbl"></span><button type="button" id="aeAttachRm" style="border:0;background:transparent;cursor:pointer;font-weight:900">✕</button></div>' +
      '    <div class="ae-chat-inpbar">' +
      '      <label class="ae-cbtn" style="cursor:pointer" title="Đính kèm nhiều file PDF/DOCX/XLSX/TXT/CSV/JSON/ảnh">📎<input type="file" id="aeChatFile" multiple accept=".pdf,.docx,.doc,.xlsx,.xls,.csv,.txt,.md,.json,.jpg,.jpeg,.png,.webp" style="display:none"/></label>' +
      '      <input type="text" class="ae-chat-inp" id="aeChatInp" placeholder="Giao nhiệm vụ hoặc đính kèm nhiều file đề..." />' +
      '      <button type="button" class="ae-cbtn pri" id="aeChatSend">Gửi</button>' +
      '    </div>' +
      '  </div>' +
      '  <div class="ae-ws-pane" data-pane="tasks"><div class="ae-ws-scroll" id="aeTasksList"></div></div>' +
      '  <div class="ae-ws-pane" data-pane="kb"><div style="padding:10px 14px 0"><input type="text" id="aeKbSearch" class="ae-chat-inp" style="width:100%" placeholder="Tìm theo môn, chủ đề, từ khóa..." /></div><div class="ae-ws-scroll" id="aeKbList"></div></div>' +
      '  <div class="ae-ws-pane" data-pane="versions"><div class="ae-ws-scroll" id="aeVerList"></div></div>' +
      '  <div class="ae-ws-pane" data-pane="obs"><div class="ae-ws-scroll" id="aeObsBody"></div></div>' +
      '</div>';
    document.body.appendChild(ov);

    ov.querySelectorAll('.ae-ws-tab').forEach(b => { b.onclick = () => setTab(b.dataset.tab); });
    ov.querySelector('#aeKbSearch').oninput = (e) => renderKbPane(e.target.value);
    ov.querySelector('#aeChatClose').onclick = () => ov.classList.remove('open');
    ov.onclick = (e) => { if (e.target === ov) ov.classList.remove('open'); };
    ov.querySelector('#aeChatCfg').onclick = () => {
      const u = prompt('URL backend SERVER 03 (chỉ HTTPS hoặc localhost khi test, để trống = local-only):', cfg.gatewayUrl || '');
      if (u === null) return;
      const trimmed = u.trim();
      if (!isSafeGatewayUrl(trimmed)) { addMsg('ai', '⚠️ URL không hợp lệ. Chỉ chấp nhận https:// (hoặc http://localhost khi dev).'); return; }
      cfg.gatewayUrl = trimmed;
      try { localStorage.setItem(CFG_KEY, JSON.stringify(cfg)); } catch (_) {}
      addMsg('ai', cfg.gatewayUrl ? `✅ Đã lưu Gemini Gateway: ${cfg.gatewayUrl}` : '🔒 Đang ở chế độ Local-only.');
    };

    const addFiles = (fileList) => {
      Array.from(fileList || []).forEach(f => {
        if (BLOCKED_EXT_RE.test(f.name) || f.size > MAX_UPLOAD_BYTES) return;
        if (!attachedFiles.some(x => x.name === f.name && x.size === f.size)) attachedFiles.push(f);
      });
      renderAttachBar();
    };
    const fi = ov.querySelector('#aeChatFile');
    fi.onchange = (e) => { addFiles(e.target.files); fi.value = ''; };
    ov.querySelector('#aeAttachRm').onclick = () => { attachedFiles = []; renderAttachBar(); };

    const box = ov.querySelector('#aeChatBox');
    box.ondragover = (e) => { e.preventDefault(); box.classList.add('drag'); };
    box.ondragleave = () => box.classList.remove('drag');
    box.ondrop = (e) => { e.preventDefault(); box.classList.remove('drag'); addFiles(e.dataTransfer.files); };

    const inp = ov.querySelector('#aeChatInp');
    const send = () => { const v = inp.value; inp.value = ''; handleUserPrompt(v); };
    ov.querySelector('#aeChatSend').onclick = send;
    inp.onkeydown = (e) => { if (e.key === 'Enter') send(); };

    if (global.AETHERIA_AI_WORKSPACE) {
      global.AETHERIA_AI_WORKSPACE.subscribe(() => {
        if (activeTab === 'tasks') renderTasksPane();
        if (activeTab === 'versions') renderVersionsPane();
      });
    }
    renderMessages();
    return ov;
  }

  function mount() {
    injectStyles();
    const right = document.querySelector('.topbar-right');
    if (!right || document.getElementById('aeAiChatLaunch')) return;
    const b = document.createElement('button');
    b.id = 'aeAiChatLaunch'; b.type = 'button'; b.className = 'ae-chat-launch';
    b.textContent = '✨ AI Workspace';
    b.title = 'Mở AETHERIA AI Workspace (Warm Mocha Luxury)';
    b.onclick = () => ensureOv().classList.add('open');
    right.insertBefore(b, right.firstChild);
  }

  global.AETHERIA_AI_CHAT = {
    open: () => ensureOv().classList.add('open'),
    setTab,
    sendPrompt: handleUserPrompt,
    getState: () => ({ messages: messages.slice(), hasBank: !!currentBank, attachedCount: attachedFiles.length })
  };

  if (document.body) mount();
  else document.addEventListener('DOMContentLoaded', mount, { once: true });
})(window);
