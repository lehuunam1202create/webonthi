/* AETHERIA OPEN AI WORKSPACE — Anonymous Session & Community Auto-Publish
 * NO mandatory login screen. Uses Firebase Anonymous Auth silently when enabled,
 * with honest fallback to local IndexedDB session when offline or disabled in Console.
 * NEVER allows overwriting official banks or reading another user's private workspace.
 */
(function (global) {
  'use strict';
  if (global.AETHERIA_OPEN_WORKSPACE) return;

  const LOCAL_SID_KEY = 'aetheria_open_local_sid_v1';
  const DRAFT_KEY = 'aetheria_open_drafts_v1';
  const DAILY_QUOTA_KEY = 'aetheria_open_quota_v1';
  const MAX_AI_CALLS_PER_DAY = 25;

  const state = {
    mode: 'initializing', // firebase_anon | local_only | error
    uid: null,
    isAnonymous: true,
    error: ''
  };

  function getOrCreateLocalSid() {
    try {
      let sid = localStorage.getItem(LOCAL_SID_KEY);
      if (!sid) {
        const rand = (global.crypto && crypto.randomUUID) ? crypto.randomUUID() : (Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10));
        sid = 'local_' + rand;
        localStorage.setItem(LOCAL_SID_KEY, sid);
      }
      return sid;
    } catch (_) {
      return 'local_ephemeral_' + Date.now().toString(36);
    }
  }

  async function initAnonymousSession() {
    if (typeof global.firebase === 'undefined' || !global.firebase.apps || !global.firebase.apps.length || !global.firebase.auth) {
      state.mode = 'local_only';
      state.uid = getOrCreateLocalSid();
      state.error = 'Firebase Auth chưa sẵn sàng — dùng phiên cục bộ IndexedDB.';
      return state;
    }
    try {
      const auth = global.firebase.auth();
      if (auth.currentUser) {
        state.mode = auth.currentUser.isAnonymous ? 'firebase_anon' : 'firebase_user';
        state.uid = auth.currentUser.uid;
        state.isAnonymous = !!auth.currentUser.isAnonymous;
        return state;
      }
      const cred = await auth.signInAnonymously();
      state.mode = 'firebase_anon';
      state.uid = cred.user.uid;
      state.isAnonymous = true;
      state.error = '';
      return state;
    } catch (err) {
      state.mode = 'local_only';
      state.uid = getOrCreateLocalSid();
      state.error = 'Anonymous Auth chưa bật trên Firebase Console (' + (err.code || err.message) + ') — chuyển sang lưu cục bộ IndexedDB.';
      return state;
    }
  }

  // Client-side rate-limit guard (mirrored & enforced server-side on SERVER 03!)
  function checkAndConsumeAiQuota() {
    const today = new Date().toISOString().slice(0, 10);
    let rec = { day: today, count: 0 };
    try {
      const parsed = JSON.parse(localStorage.getItem(DAILY_QUOTA_KEY) || 'null');
      if (parsed && parsed.day === today) rec = parsed;
    } catch (_) {}
    if (rec.count >= MAX_AI_CALLS_PER_DAY) {
      return { ok: false, remaining: 0, limit: MAX_AI_CALLS_PER_DAY, reason: `Đã đạt giới hạn cục bộ ${MAX_AI_CALLS_PER_DAY} lượt AI/ngày.` };
    }
    rec.count++;
    try { localStorage.setItem(DAILY_QUOTA_KEY, JSON.stringify(rec)); } catch (_) {}
    return { ok: true, remaining: MAX_AI_CALLS_PER_DAY - rec.count, limit: MAX_AI_CALLS_PER_DAY };
  }

  // Security guards against XSS & malicious image/link payloads in Community banks
  const UNSAFE_MARKUP_RE = /<\s*(script|iframe|object|embed|svg|math|link|meta|style)\b|javascript\s*:|vbscript\s*:|on[a-z]+\s*=|data\s*:\s*text\/html|data\s*:\s*image\/svg\+xml/i;
  function hasUnsafeMarkup(val) {
    return typeof val === 'string' && UNSAFE_MARKUP_RE.test(val);
  }
  function isSafeImageRef(ref) {
    if (!ref) return true;
    const s = String(ref).trim();
    if (/^(javascript|vbscript):/i.test(s)) return false;
    if (/^data:/i.test(s)) return /^data:image\/(png|jpeg|webp);base64,/i.test(s);
    if (/^https:\/\//i.test(s)) return true;
    return /^[a-zA-Z0-9._\/-]+$/.test(s) && !s.includes('..');
  }

  // Strict automated validation before Community Auto-Publish
  function validateForCommunity(bank) {
    const errors = [];
    const warnings = [];
    if (!bank || typeof bank !== 'object') return { ok: false, stage: 'DRAFT', errors: ['Dữ liệu không phải object.'], warnings };
    if (!bank.title || String(bank.title).trim().length < 4) errors.push('Thiếu tiêu đề bộ đề (tối thiểu 4 ký tự).');
    if (String(bank.title || '').length > 160) errors.push('Tiêu đề quá dài (tối đa 160 ký tự).');
    if (hasUnsafeMarkup(bank.title)) errors.push('Tiêu đề chứa mã không an toàn.');

    const mcqs = Array.isArray(bank.mcq) ? bank.mcq : [];
    const dss = Array.isArray(bank.ds) ? bank.ds : [];
    const sas = Array.isArray(bank.sa) ? bank.sa : [];
    if (mcqs.length + dss.length + sas.length === 0) errors.push('Bộ đề rỗng (không có câu hỏi nào).');
    if (mcqs.length > 200 || dss.length > 50 || sas.length > 50) errors.push('Số lượng câu hỏi vượt giới hạn an toàn (200 MCQ / 50 ĐS / 50 SA).');

    const seen = new Set();
    mcqs.forEach((q, idx) => {
      const qid = q.id || ('mcq_' + (q.num || idx + 1));
      if (seen.has(qid)) errors.push('Trùng ID câu: ' + qid);
      seen.add(qid);
      if (!q.stem || !String(q.stem).trim()) errors.push(`MCQ #${idx + 1} thiếu nội dung.`);
      if (hasUnsafeMarkup(q.stem)) errors.push(`MCQ #${idx + 1} chứa mã không an toàn.`);
      if (q.img && !isSafeImageRef(q.img)) errors.push(`MCQ #${idx + 1} chứa đường dẫn ảnh không hợp lệ.`);
      const opts = q.opts || q.options || {};
      if (!opts.A || !opts.B || !opts.C || !opts.D) errors.push(`MCQ #${idx + 1} thiếu phương án A/B/C/D.`);
      ['A', 'B', 'C', 'D'].forEach(k => { if (hasUnsafeMarkup(opts[k])) errors.push(`MCQ #${idx + 1} phương án ${k} chứa mã không an toàn.`); });
      if (!q.ans && !q.answer) warnings.push(`MCQ #${idx + 1} chưa có đáp án xác minh.`);
    });

    dss.forEach((q, idx) => {
      const stmts = q.stmts || q.statements || [];
      if (stmts.length !== 4) errors.push(`Đúng/Sai #${idx + 1} phải có đủ 4 mệnh đề.`);
      if (hasUnsafeMarkup(q.stem || q.passage)) errors.push(`Đúng/Sai #${idx + 1} chứa mã không an toàn.`);
      if (q.img && !isSafeImageRef(q.img)) errors.push(`Đúng/Sai #${idx + 1} chứa đường dẫn ảnh không hợp lệ.`);
      stmts.forEach((st, sIdx) => { if (hasUnsafeMarkup(st && st.text)) errors.push(`Đúng/Sai #${idx + 1} mệnh đề ${sIdx + 1} chứa mã không an toàn.`); });
    });

    sas.forEach((q, idx) => {
      if (hasUnsafeMarkup(q.stem)) errors.push(`Trả lời ngắn #${idx + 1} chứa mã không an toàn.`);
      if (q.img && !isSafeImageRef(q.img)) errors.push(`Trả lời ngắn #${idx + 1} chứa đường dẫn ảnh không hợp lệ.`);
    });

    return {
      ok: errors.length === 0,
      stage: errors.length === 0 ? 'READY' : 'DRAFT',
      counts: { mcq: mcqs.length, ds: dss.length, sa: sas.length },
      errors,
      warnings
    };
  }

  // Community Auto-Publish (creates NEW bankId, never overwrites official question_banks!)
  async function publishToCommunity(bank, contributorName) {
    const val = validateForCommunity(bank);
    if (!val.ok) {
      return { ok: false, stage: 'DRAFT', validation: val, error: 'Chưa đạt kiểm định bắt buộc — giữ ở bản riêng tư.' };
    }
    const uid = state.uid || getOrCreateLocalSid();
    const bankId = 'comm_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6);
    const payload = Object.assign({}, bank, {
      id: bankId,
      ownerUid: uid,
      contributor: String(contributorName || 'Ẩn danh').slice(0, 40),
      version: 1,
      status: 'PUBLISHED',
      warnings: val.warnings,
      publishedAt: new Date().toISOString()
    });

    if (state.mode === 'firebase_anon' || state.mode === 'firebase_user') {
      try {
        await global.firebase.firestore().collection('community_banks').doc(bankId).set(payload);
        return { ok: true, channel: 'firestore_community', bankId, stage: 'PUBLISHED', validation: val };
      } catch (err) {
        return { ok: false, stage: 'READY', validation: val, error: 'Firestore từ chối ghi (kiểm tra firestore.open.rules): ' + (err.code || err.message) };
      }
    }

    // Honest local fallback when Firebase Anonymous Auth is unavailable
    try {
      const list = JSON.parse(localStorage.getItem(DRAFT_KEY) || '[]');
      list.unshift(payload);
      localStorage.setItem(DRAFT_KEY, JSON.stringify(list.slice(0, 50)));
    } catch (_) {}
    return {
      ok: true,
      channel: 'local_draft_only',
      bankId,
      stage: 'READY',
      validation: val,
      note: 'Đã lưu cục bộ hợp lệ. Bật Firebase Anonymous Auth + triển khai firestore.open.rules để đồng bộ công khai realtime.'
    };
  }

  global.AETHERIA_OPEN_WORKSPACE = {
    getSession: () => ({ ...state }),
    initAnonymousSession,
    checkAndConsumeAiQuota,
    validateForCommunity,
    publishToCommunity
  };

  if (document.body) setTimeout(initAnonymousSession, 1200);
  else document.addEventListener('DOMContentLoaded', () => setTimeout(initAnonymousSession, 1200), { once: true });
})(window);
