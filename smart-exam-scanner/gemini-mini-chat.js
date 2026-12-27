/* AETHERIA — FLOATING GEMINI MINI-CHAT (Realistic & Zero-Fake)
 * NOTE (Browser Security): gemini.google.com blocks embedding inside <iframe> via X-Frame-Options/CSP.
 * Real working solution:
 *   1. Sleek floating mini-chat bubble (bottom-right) that opens/docks cleanly on any device.
 *   2. Opens each device's own REAL Gemini Web account in a compact side popup window (no login theft, no API key needed).
 *   3. 1-click "Tạo lệnh bốc tách chuẩn FERVID" -> copies strict JSON prompt for PDF/Word/images -> opens Gemini Web.
 *   4. Paste Gemini's JSON reply back -> validates structure & XSS safety -> saves PERMANENTLY on THIS device
 *      in IndexedDB (`AetheriaMiniGeminiVaultDB`, survives browser restart) and opens directly in FERVID / Đúng-Sai!
 *   5. Zero manual index.html re-upload required!
 */
(function (global) {
  'use strict';
  if (global.AETHERIA_GEMINI_MINI) return;

  const IDB_NAME = 'AetheriaMiniGeminiVaultDB';
  const IDB_STORE = 'banks';
  const CHAT_LOG_KEY = 'aetheria_mini_gemini_log_v1';

  const PROMPT_TEMPLATE = (titleHint, subjectHint) => [
    'Hãy đọc kỹ tài liệu tôi đính kèm (PDF/Word/ảnh) và bốc tách TOÀN BỘ câu hỏi thành JSON chuẩn sau (chỉ trả về JSON hợp lệ, không giải thích thừa):',
    '{',
    `  "title": "${titleHint || 'Đề thi mới'}",`,
    `  "subject": "${subjectHint || 'general'}",`,
    '  "durationMin": 50,',
    '  "mcq": [{ "num": 1, "stem": "...", "options": { "A": "...", "B": "...", "C": "...", "D": "..." }, "answer": "A", "img": "" }],',
    '  "ds": [{ "num": 1, "stem": "...", "statements": [{ "key": "a", "text": "...", "answer": true }, { "key": "b", "text": "...", "answer": false }, { "key": "c", "text": "...", "answer": true }, { "key": "d", "text": "...", "answer": false }], "img": "" }],',
    '  "sa": [{ "num": 1, "stem": "...", "answer": "...", "img": "" }]',
    '}',
    'YÊU CẦU BẮT BUỘC:',
    '- Không bỏ sót câu, không trộn/chồng chéo phương án giữa các câu.',
    '- Giữ nguyên công thức Toán/Lý/Hóa, chỉ số trên/dưới, đơn vị SI.',
    '- Nếu tài liệu KHÔNG có đáp án: để "answer": "" (tuyệt đối không tự bịa).',
    '- Câu nào có hình vẽ/đồ thị/bảng: ghi chú vị trí trang vào trường "stem" (ví dụ "[Hình trang 2]").'
  ].join('\n');

  let log = [];
  try { log = JSON.parse(localStorage.getItem(CHAT_LOG_KEY) || '[]'); } catch (_) {}
  if (!log.length) {
    log = [
      { role: 'ai', text: 'Xin chào. Tôi kết nối trực tiếp với tài khoản Gemini trên trình duyệt của thiết bị này (không lưu mật khẩu, không cần sửa file index.html).\n\nCách dùng nhanh 3 bước:\n1. Bấm "Mở Gemini Web" (tự copy sẵn lệnh bốc tách chuẩn FERVID).\n2. Thả file PDF/Word/ảnh vào cửa sổ Gemini vừa mở → copy đoạn JSON Gemini trả về.\n3. Dán vào ô dưới đây → bấm "Lưu lên Web". Đề được lưu vĩnh viễn trên thiết bị này!' }
    ];
  }

  let savedBanks = [];
  let popupRef = null;

  // ---------------- IndexedDB Permanent Device Vault ----------------
  function openVault() {
    return new Promise((resolve) => {
      if (typeof indexedDB === 'undefined') return resolve(null);
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) db.createObjectStore(IDB_STORE, { keyPath: 'id' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    });
  }
  async function vaultPut(bank) {
    const db = await openVault(); if (!db) return false;
    return new Promise((res) => {
      try {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).put(bank);
        tx.oncomplete = () => res(true);
        tx.onerror = () => res(false);
      } catch (_) { res(false); }
    });
  }
  async function vaultAll() {
    const db = await openVault(); if (!db) return [];
    return new Promise((res) => {
      try {
        const tx = db.transaction(IDB_STORE, 'readonly');
        const r = tx.objectStore(IDB_STORE).getAll();
        r.onsuccess = () => res((r.result || []).sort((a, b) => String(b.savedAt || '').localeCompare(String(a.savedAt || ''))));
        r.onerror = () => res([]);
      } catch (_) { res([]); }
    });
  }
  async function vaultDel(id) {
    const db = await openVault(); if (!db) return false;
    return new Promise((res) => {
      try {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).delete(id);
        tx.oncomplete = () => res(true);
        tx.onerror = () => res(false);
      } catch (_) { res(false); }
    });
  }

  function saveLog() {
    try { localStorage.setItem(CHAT_LOG_KEY, JSON.stringify(log.slice(-30))); } catch (_) {}
  }
  function pushMsg(role, text) {
    log.push({ role, text });
    saveLog();
    renderMsgs();
  }

  function extractJsonBlock(raw) {
    let s = String(raw || '').trim();
    const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fence) s = fence[1].trim();

    const tryParse = (txt) => {
      try { return JSON.parse(txt); } catch (_) {}
      // Repair common copy-paste glitches: trailing commas before } or ]
      const repaired = txt.replace(/,\s*([}\]])/g, '$1');
      return JSON.parse(repaired);
    };

    const objStart = s.indexOf('{'), objEnd = s.lastIndexOf('}');
    const arrStart = s.indexOf('['), arrEnd = s.lastIndexOf(']');
    if (objStart !== -1 && objEnd > objStart && (arrStart === -1 || objStart < arrStart)) {
      return tryParse(s.slice(objStart, objEnd + 1));
    }
    if (arrStart !== -1 && arrEnd > arrStart) {
      const arr = tryParse(s.slice(arrStart, arrEnd + 1));
      return { title: 'Đề từ Gemini JSON', subject: 'general', mcq: arr, ds: [], sa: [] };
    }
    throw new Error('Không tìm thấy khối JSON hợp lệ ({ ... } hoặc [ ... ]).');
  }

  function normalizeBank(rawObj) {
    // Unwrap nested wrappers like { data: {...} }, { exam: {...} }, { result: {...} }
    const obj = (rawObj && (rawObj.mcq || rawObj.ds || rawObj.sa || rawObj.questions || rawObj.phan1 || rawObj.part1 || rawObj.multipleChoice))
      ? rawObj
      : (rawObj && (rawObj.data || rawObj.exam || rawObj.result || rawObj.bank || rawObj)) || {};

    let mcqs = obj.mcq || obj.phan1 || obj.part1 || obj.multipleChoice || obj.multiple_choice || obj.tracNghiem || [];
    let dss = obj.ds || obj.phan2 || obj.part2 || obj.trueFalse || obj.true_false || obj.dungSai || [];
    let sas = obj.sa || obj.phan3 || obj.part3 || obj.shortAnswer || obj.short_answer || obj.traLoiNgan || [];

    // Support unified `questions` / `items` / `cauHoi` arrays (auto-split by type/shape!)
    const generic = obj.questions || obj.items || obj.cauHoi || obj.cau_hoi || [];
    if (Array.isArray(generic) && generic.length && !mcqs.length && !dss.length && !sas.length) {
      mcqs = []; dss = []; sas = [];
      generic.forEach(q => {
        if (!q || typeof q !== 'object') return;
        const tp = String(q.type || q.part || q.kind || '').toUpperCase();
        if (Array.isArray(q.statements || q.stmts || q.menhDe) || tp === 'DS' || tp === 'II' || tp.includes('TRUE') || tp.includes('DUNG')) {
          dss.push(q);
        } else if (tp === 'SA' || tp === 'III' || tp.includes('SHORT') || tp.includes('NGAN') || (!q.options && !q.opts && !q.choices && !q.A)) {
          sas.push(q);
        } else {
          mcqs.push(q);
        }
      });
    }
    if (!Array.isArray(mcqs)) mcqs = [];
    if (!Array.isArray(dss)) dss = [];
    if (!Array.isArray(sas)) sas = [];

    const normOpts = (q) => {
      const o = q.options || q.opts || q.choices || q.answers || q.luaChon || null;
      if (Array.isArray(o)) {
        return { A: String(o[0] || ''), B: String(o[1] || ''), C: String(o[2] || ''), D: String(o[3] || '') };
      }
      if (o && typeof o === 'object') {
        return {
          A: String(o.A ?? o.a ?? ''),
          B: String(o.B ?? o.b ?? ''),
          C: String(o.C ?? o.c ?? ''),
          D: String(o.D ?? o.d ?? '')
        };
      }
      return { A: String(q.A || ''), B: String(q.B || ''), C: String(q.C || ''), D: String(q.D || '') };
    };

    const normStem = (q) => String(q.stem || q.question || q.content || q.noiDung || q.passage || q.text || '').trim();
    const normAnsBool = (v) => {
      if (typeof v === 'boolean') return v;
      const s = String(v || '').trim().toLowerCase();
      if (['true', 'đ', 'd', 'đúng', 'dung', 't', '1'].includes(s)) return true;
      if (['false', 's', 'sai', 'f', '0'].includes(s)) return false;
      return null;
    };

    return {
      id: 'mgem_' + Date.now().toString(36),
      title: String(obj.title || obj.name || obj.tenDe || 'Đề từ Gemini Web').trim().slice(0, 140),
      subject: String(obj.subject || obj.mon || 'general').trim().slice(0, 40),
      durationMin: Number(obj.durationMin || obj.duration || 50) > 0 ? Number(obj.durationMin || obj.duration || 50) : 50,
      mcq: mcqs.map((q, i) => ({
        id: q.id || ('m' + (i + 1)),
        orig_num: q.orig_num || q.num || q.number || (i + 1),
        stem: normStem(q),
        options: normOpts(q),
        answer: String(q.answer || q.ans || q.dapAn || '').toUpperCase().slice(0, 1),
        img: String(q.img || q.image || '')
      })),
      ds: dss.map((q, i) => ({
        id: q.id || ('d' + (i + 1)),
        orig_num: q.orig_num || q.num || q.number || (i + 1),
        stem: normStem(q),
        statements: (q.statements || q.stmts || q.menhDe || []).map((st, j) => ({
          key: st.key || st.id || ['a', 'b', 'c', 'd'][j] || String(j + 1),
          text: String(st.text || st.content || st.noiDung || ''),
          answer: normAnsBool(st.answer ?? st.ans ?? st.dapAn)
        })),
        img: String(q.img || q.image || '')
      })),
      sa: sas.map((q, i) => ({
        id: q.id || ('s' + (i + 1)),
        orig_num: q.orig_num || q.num || q.number || (i + 1),
        stem: normStem(q),
        ans: String(q.ans ?? q.answer ?? q.dapAn ?? ''),
        img: String(q.img || q.image || '')
      })),
      savedAt: new Date().toISOString()
    };
  }

  function openGeminiPopup(titleHint, subjectHint) {
    const promptText = PROMPT_TEMPLATE(titleHint, subjectHint);
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(promptText).catch(() => {});
    }
    const w = 440, h = Math.min(760, screen.availHeight - 60);
    const left = Math.max(0, screen.availWidth - w - 20);
    const top = 30;
    try {
      if (popupRef && !popupRef.closed) {
        popupRef.focus();
      } else {
        popupRef = window.open(
          'https://gemini.google.com/app',
          'aetheria_gemini_mini',
          `width=${w},height=${h},left=${left},top=${top},resizable=yes,scrollbars=yes`
        );
      }
      pushMsg('ai', '✅ Đã copy sẵn lệnh bốc tách chuẩn FERVID và mở Gemini Web thu nhỏ bên phải.\nBạn hãy dán lệnh (Ctrl+V), đính kèm file PDF/Word/ảnh rồi copy JSON kết quả quay lại đây.');
    } catch (_) {
      pushMsg('ai', 'Trình duyệt chặn cửa sổ bật lên — mở thủ công https://gemini.google.com/app và dán lệnh đã copy sẵn.');
    }
  }

  function launchBankInFervid(bank) {
    if (global.AETHERIA_LIVE_QB && typeof global.AETHERIA_LIVE_QB.openLiveBank === 'function') {
      const payload = Object.assign({}, bank, {
        mcq: bank.mcq.map(q => Object.assign({}, q, { opts: q.options })),
        ds: bank.ds.map(q => Object.assign({}, q, { stmts: q.statements })),
        sa: bank.sa.map(q => Object.assign({}, q))
      });
      if (typeof global.aeRunCountdown321 === 'function') {
        global.aeRunCountdown321(bank.title, () => global.AETHERIA_LIVE_QB.openLiveBank(payload));
      } else {
        global.AETHERIA_LIVE_QB.openLiveBank(payload);
      }
      return;
    }
    if (global.AETHERIA_AI_WORKSPACE) global.AETHERIA_AI_WORKSPACE.saveVersion(bank, 'Nạp từ Gemini Mini-Chat');
    pushMsg('ai', `ℹ️ Đã lưu "${bank.title}". Hiện bộ chạy FERVID Live chưa sẵn sàng trên trang này.`);
  }

  // ---------------- Minimal Realistic Floating UI ----------------
  function injectCss() {
    if (document.getElementById('aeMiniGemCss')) return;
    const st = document.createElement('style');
    st.id = 'aeMiniGemCss';
    st.textContent = `
      .ae-mg-fab {
        position: fixed; right: 18px; bottom: 78px; z-index: 520;
        width: 48px; height: 48px; border-radius: 50%; border: 1.5px solid rgba(255,255,255,0.45);
        background: linear-gradient(135deg, #1E3A8A, #4F46E5 55%, #0EA5E9);
        color: #FFFFFF; cursor: pointer; display: flex; align-items: center; justify-content: center;
        box-shadow: 0 8px 24px rgba(15, 23, 42, 0.34); transition: transform 140ms ease;
      }
      .ae-mg-fab:hover { transform: scale(1.06); }
      .ae-mg-panel {
        position: fixed; right: 18px; bottom: 136px; z-index: 530;
        width: min(370px, calc(100vw - 28px)); height: min(540px, calc(100vh - 165px));
        display: none; flex-direction: column; overflow: hidden;
        border-radius: 18px; border: 1px solid #CBD5E1;
        background: #FFFFFF; color: #0F172A;
        box-shadow: 0 18px 46px rgba(15, 23, 42, 0.28);
        font-family: var(--font-sans, 'Be Vietnam Pro', system-ui, sans-serif);
      }
      body:not(.light-mode) .ae-mg-panel {
        background: #131722; color: #E2E8F0; border-color: #2D3748;
      }
      .ae-mg-panel.open { display: flex; }
      .ae-mg-head {
        flex-shrink: 0; padding: 11px 14px; display: flex; align-items: center; justify-content: space-between;
        background: #0F172A; color: #F8FAFC; border-bottom: 1px solid #1E293B;
      }
      .ae-mg-msgs {
        flex: 1 1 0%; min-height: 0; overflow-y: auto; padding: 10px 12px;
        display: flex; flex-direction: column; gap: 8px; font-size: 12.6px; line-height: 1.5;
      }
      .ae-mg-b { max-width: 92%; padding: 8px 11px; border-radius: 12px; white-space: pre-wrap; word-break: break-word; }
      .ae-mg-b.ai { align-self: flex-start; background: #F1F5F9; color: #0F172A; border: 1px solid #E2E8F0; }
      body:not(.light-mode) .ae-mg-b.ai { background: #1E293B; color: #E2E8F0; border-color: #334155; }
      .ae-mg-b.user { align-self: flex-end; background: #2563EB; color: #FFFFFF; }
      .ae-mg-vault {
        flex-shrink: 0; max-height: 110px; overflow-y: auto; padding: 6px 10px;
        border-top: 1px solid #E2E8F0; background: #F8FAFC; font-size: 11.8px;
      }
      body:not(.light-mode) .ae-mg-vault { background: #0F141F; border-top-color: #1E293B; }
      .ae-mg-vrow { display: flex; align-items: center; justify-content: space-between; gap: 6px; padding: 3px 0; }
      .ae-mg-actions {
        flex-shrink: 0; display: flex; gap: 6px; padding: 8px 10px;
        border-top: 1px solid #E2E8F0; flex-wrap: wrap;
      }
      body:not(.light-mode) .ae-mg-actions { border-top-color: #1E293B; }
      .ae-mg-btn {
        padding: 6px 10px; border-radius: 9px; border: 1px solid #CBD5E1; background: transparent;
        color: inherit; font-size: 11.8px; font-weight: 700; cursor: pointer; white-space: nowrap;
      }
      .ae-mg-btn.pri { background: #2563EB; border-color: #2563EB; color: #FFFFFF; }
      .ae-mg-btn.ok { background: #059669; border-color: #059669; color: #FFFFFF; }
      .ae-mg-inp {
        width: calc(100% - 20px); margin: 0 10px 10px; height: 58px; resize: none;
        padding: 7px 10px; border-radius: 10px; border: 1px solid #CBD5E1;
        background: #F8FAFC; color: #0F172A; font-size: 12px; font-family: ui-monospace, Consolas, monospace;
      }
      body:not(.light-mode) .ae-mg-inp { background: #0B0F19; color: #E2E8F0; border-color: #334155; }
      /* Hide floating bubble inside full exam overlays so it never blocks answers */
      body.ae-in-exam .ae-mg-fab, body.ae-in-exam .ae-mg-panel { display: none !important; }
    `;
    document.head.appendChild(st);
  }

  function renderMsgs() {
    const el = document.getElementById('aeMgMsgs');
    if (!el) return;
    el.replaceChildren();
    log.forEach(m => {
      const d = document.createElement('div');
      d.className = 'ae-mg-b ' + (m.role === 'user' ? 'user' : 'ai');
      d.textContent = m.text;
      el.appendChild(d);
    });
    el.scrollTop = el.scrollHeight;
  }

  async function renderVault() {
    savedBanks = await vaultAll();
    const el = document.getElementById('aeMgVault');
    if (!el) return;
    el.replaceChildren();
    if (!savedBanks.length) {
      el.textContent = 'Kho thiết bị (lưu vĩnh viễn): chưa có đề nào.';
      return;
    }
    savedBanks.slice(0, 8).forEach(b => {
      const row = document.createElement('div'); row.className = 'ae-mg-vrow';
      const lbl = document.createElement('span');
      lbl.style.cssText = 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;';
      lbl.textContent = `📘 ${b.title} (${b.mcq.length}·${b.ds.length}·${b.sa.length})`;
      const play = document.createElement('button'); play.type = 'button'; play.className = 'ae-mg-btn ok'; play.textContent = 'Thi';
      play.onclick = () => launchBankInFervid(b);
      const del = document.createElement('button'); del.type = 'button'; del.className = 'ae-mg-btn'; del.textContent = '✕';
      del.onclick = async () => { if (confirm(`Xóa "${b.title}" khỏi thiết bị này?`)) { await vaultDel(b.id); renderVault(); } };
      row.append(lbl, play, del);
      el.appendChild(row);
    });
  }

  function mount() {
    if (document.getElementById('aeMgFab')) return;
    injectCss();

    const fab = document.createElement('button');
    fab.id = 'aeMgFab'; fab.type = 'button'; fab.className = 'ae-mg-fab';
    fab.title = 'Chat Gemini Mini — Kết nối Gemini Web & nạp đề không cần sửa index.html';
    fab.innerHTML = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/><path d="M12 7v4"/><path d="M10 9h4"/></svg>';

    const panel = document.createElement('div');
    panel.id = 'aeMgPanel'; panel.className = 'ae-mg-panel';
    panel.innerHTML =
      '<div class="ae-mg-head">' +
      '  <div><div style="font-weight:800;font-size:13px">Gemini Mini-Chat</div><div style="font-size:10.5px;opacity:.75">Tài khoản trên thiết bị · Lưu vĩnh viễn IndexedDB</div></div>' +
      '  <button type="button" id="aeMgClose" style="border:0;background:transparent;color:#F8FAFC;font-size:16px;cursor:pointer">✕</button>' +
      '</div>' +
      '<div class="ae-mg-msgs" id="aeMgMsgs"></div>' +
      '<div class="ae-mg-vault" id="aeMgVault"></div>' +
      '<div class="ae-mg-actions">' +
      '  <label class="ae-mg-btn" style="cursor:pointer;display:inline-flex;align-items:center;gap:4px" title="Chọn file .json đề thi">+ JSON<input type="file" id="aeMgFile" accept=".json,application/json" style="display:none"/></label>' +
      '  <button type="button" class="ae-mg-btn pri" id="aeMgOpenGem">↗ Mở Gemini Web</button>' +
      '  <button type="button" class="ae-mg-btn" id="aeMgCopyPrompt">📋 Copy lệnh</button>' +
      '  <button type="button" class="ae-mg-btn ok" id="aeMgSaveJson">⚡ Lưu lên Web</button>' +
      '</div>' +
      '<textarea id="aeMgInp" class="ae-mg-inp" placeholder="Bấm + JSON hoặc dán JSON đề thi Gemini trả về vào đây..."></textarea>';

    document.body.append(fab, panel);
    fab.onclick = () => { panel.classList.toggle('open'); if (panel.classList.contains('open')) { renderMsgs(); renderVault(); } };
    panel.querySelector('#aeMgClose').onclick = () => panel.classList.remove('open');
    panel.querySelector('#aeMgOpenGem').onclick = () => openGeminiPopup();
    panel.querySelector('#aeMgCopyPrompt').onclick = () => {
      if (navigator.clipboard) navigator.clipboard.writeText(PROMPT_TEMPLATE('', '')).catch(() => {});
      pushMsg('ai', '📋 Đã copy lệnh bốc tách chuẩn FERVID (MCQ, Đúng/Sai, Trả lời ngắn).');
    };

    const loadJsonFile = async (f) => {
      if (!f) return;
      if (!/\.json$/i.test(f.name)) { pushMsg('ai', '⚠️ Chỉ nhận file .json ở nút + JSON.'); return; }
      try {
        const txt = await f.text();
        panel.querySelector('#aeMgInp').value = txt;
        const parsed = extractJsonBlock(txt);
        const count = (parsed.mcq?.length || 0) + (parsed.ds?.length || 0) + (parsed.sa?.length || 0);
        pushMsg('ai', `📂 Đã nạp file "${f.name}" (${count} câu). Bấm "⚡ Lưu lên Web" để lưu vĩnh viễn vào BÀI HỌC & FERVID!`);
      } catch (err) {
        pushMsg('ai', '❌ File JSON lỗi: ' + String(err.message || err));
      }
    };
    const fi = panel.querySelector('#aeMgFile');
    fi.onchange = (e) => { loadJsonFile(e.target.files && e.target.files[0]); fi.value = ''; };
    panel.ondragover = (e) => { e.preventDefault(); panel.style.outline = '2px dashed #2563EB'; };
    panel.ondragleave = () => { panel.style.outline = ''; };
    panel.ondrop = (e) => { e.preventDefault(); panel.style.outline = ''; if (e.dataTransfer.files[0]) loadJsonFile(e.dataTransfer.files[0]); };
    panel.querySelector('#aeMgSaveJson').onclick = async () => {
      const inp = panel.querySelector('#aeMgInp');
      const raw = inp.value.trim();
      if (!raw) { pushMsg('ai', '⚠️ Hãy dán đoạn JSON mà Gemini trả về vào ô bên dưới trước.'); return; }
      try {
        const parsed = extractJsonBlock(raw);
        const bank = normalizeBank(parsed);
        if (global.AETHERIA_OPEN_WORKSPACE) {
          const val = global.AETHERIA_OPEN_WORKSPACE.validateForCommunity(bank);
          if (!val.ok) {
            pushMsg('ai', '⚠️ Dữ liệu chưa đạt kiểm tra an toàn:\n• ' + val.errors.join('\n• '));
            return;
          }
        }
        await vaultPut(bank);
        if (global.AETHERIA_AI_WORKSPACE) global.AETHERIA_AI_WORKSPACE.saveVersion(bank, 'Lưu từ Gemini Mini-Chat');
        inp.value = '';
        await renderVault();
        await syncSavedBanksToWeb();
        pushMsg('user', `[Đã nạp "${bank.title}"]`);
        pushMsg('ai', `✅ Đã lưu vĩnh viễn trên thiết bị & đưa vào BÀI HỌC + FERVID!\n• ${bank.mcq.length} MCQ · ${bank.ds.length} Đúng/Sai · ${bank.sa.length} SA\nBấm nút "Thi" ngay bên dưới hoặc chọn trong danh sách BÀI HỌC!`);
      } catch (err) {
        pushMsg('ai', '❌ JSON chưa hợp lệ: ' + String(err.message || err));
      }
    };

    renderMsgs();
    renderVault();
    syncSavedBanksToWeb();
    document.addEventListener('click', (e) => {
      if (e.target && e.target.closest && e.target.closest('#sidebarNav, #r5mNavBtn, #r5mTabs .r5m-tab, .mobile-menu-btn')) {
        setTimeout(syncSavedBanksToWeb, 200);
      }
    }, true);
  }

  // Inject permanently-saved IndexedDB banks into BOTH: BÀI HỌC list (Screenshot 1) AND FERVID (#r5mBody)
  async function syncSavedBanksToWeb() {
    const banks = await vaultAll();
    if (!banks.length) return;
    // 1) BÀI HỌC targets (#sidebarNav + floating BÀI HỌC dock)
    const targets = [];
    const sb = document.getElementById('sidebarNav');
    if (sb) targets.push(sb);
    document.querySelectorAll('div, aside, nav').forEach(el => {
      if (el.id === 'sidebarNav' || targets.includes(el)) return;
      const ft = (el.firstElementChild && el.firstElementChild.textContent || '').trim();
      if (/^B[ÀA]I\s*H[ỌO]C\b/i.test(ft) && el.children.length >= 2 && el.children.length <= 45) targets.push(el);
    });
    targets.forEach(container => {
      banks.forEach(b => {
        if (container.querySelector('[data-ae-mg="' + b.id + '"]')) return;
        const btn = document.createElement('button');
        btn.type = 'button'; btn.setAttribute('data-ae-mg', b.id);
        btn.style.cssText = 'display:flex;align-items:center;gap:6px;width:100%;text-align:left;padding:8px 10px;margin-top:4px;border-radius:11px;border:1px solid rgba(37,99,235,0.28);background:rgba(37,99,235,0.08);color:inherit;font-size:12px;font-weight:700;cursor:pointer;line-height:1.3;';
        btn.textContent = `⚡ ${b.title.slice(0, 30)}`;
        btn.title = `${b.title} (${b.mcq.length} MCQ · ${b.ds.length} Đ/S · ${b.sa.length} SA)`;
        btn.onclick = (e) => { e.preventDefault(); e.stopPropagation(); launchBankInFervid(b); };
        container.appendChild(btn);
      });
    });
    // 2) FERVID Hub (#r5mBody)
    const body = document.getElementById('r5mBody');
    const tab = document.querySelector('#r5mTabs .r5m-tab.active');
    if (body && tab && tab.textContent.includes('Làm trắc nghiệm')) {
      let box = document.getElementById('aeMiniGemFervidBox');
      if (!box) {
        box = document.createElement('div'); box.id = 'aeMiniGemFervidBox';
        box.style.cssText = 'display:grid;gap:8px;margin-bottom:10px';
        body.insertBefore(box, body.firstChild);
      }
      box.replaceChildren();
      banks.forEach(b => {
        const card = document.createElement('div');
        card.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;padding:11px 14px;border-radius:14px;background:#fff;color:#0F172A;border:1px solid #CBD5E1;border-left:4px solid #2563EB';
        const info = document.createElement('div');
        const t = document.createElement('b'); t.style.fontSize = '13px'; t.textContent = `⚡ ${b.title}`;
        const s = document.createElement('div'); s.style.cssText = 'font-size:11.2px;color:#475569';
        s.textContent = `Đã lưu trên thiết bị · ${b.mcq.length} MCQ · ${b.ds.length} Đ/S · ${b.sa.length} SA`;
        info.append(t, s);
        const go = document.createElement('button'); go.type = 'button';
        go.style.cssText = 'padding:6px 13px;border-radius:9px;border:0;background:#2563EB;color:#fff;font-weight:800;font-size:12px;cursor:pointer';
        go.textContent = '▶ Làm ngay';
        go.onclick = () => launchBankInFervid(b);
        card.append(info, go); box.appendChild(card);
      });
    }
  }

  global.AETHERIA_GEMINI_MINI = {
    open: () => { const p = document.getElementById('aeMgPanel'); if (p) { p.classList.add('open'); renderMsgs(); renderVault(); } },
    openGeminiPopup,
    getSavedBanks: vaultAll
  };

  if (document.body) mount();
  else document.addEventListener('DOMContentLoaded', mount, { once: true });
})(window);
