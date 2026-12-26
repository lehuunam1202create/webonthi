/**
 * AETHERIA Smart Exam Scanner 10,000 — Hardened Backend OCR Connectors
 *
 * SECURITY:
 * - Store ALL API keys in environment variables / Secret Manager ONLY.
 * - Strict CORS Origin allowlist (never `*`).
 * - Per-IP rate limiting + data URL MIME & size validation (blocks SVG/HTML/SSRF).
 * - AbortController timeout on upstream OCR requests.
 * - Safe generic error messages (never leaks keys, tokens, or stack traces).
 *
 * Required env vars (only set the engines you enable):
 *   MATHPIX_APP_ID, MATHPIX_APP_KEY
 *   DOCAI_PROJECT_ID, DOCAI_LOCATION, DOCAI_PROCESSOR_ID, DOCAI_ACCESS_TOKEN
 *   ALLOWED_ORIGINS=https://lehuunam1202create.github.io
 */
const express = require('express');
const router = express.Router();

const MAX_DATA_URL_BYTES = 12 * 1024 * 1024; // ~12 MB encoded image cap
const UPSTREAM_TIMEOUT_MS = 20000;
const ALLOWED_IMG_DATA_RE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=\s]+$/;

const ipBuckets = new Map();
function checkIpLimit(ip, limit, windowMs) {
  const now = Date.now();
  const list = (ipBuckets.get(ip) || []).filter(ts => now - ts < windowMs);
  if (list.length >= limit) {
    ipBuckets.set(ip, list);
    return false;
  }
  list.push(now);
  ipBuckets.set(ip, list);
  return true;
}

function getAllowedOrigins() {
  const raw = process.env.ALLOWED_ORIGINS || process.env.ALLOWED_ORIGIN || 'https://lehuunam1202create.github.io';
  return raw.split(',').map(s => s.trim()).filter(Boolean);
}

router.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Cache-Control', 'no-store');

  const origin = req.headers.origin;
  const allowed = getAllowedOrigins();
  if (origin) {
    if (!allowed.includes(origin)) {
      return res.status(403).json({ ok: false, error: 'Origin not allowed.' });
    }
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Firebase-AppCheck');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  if (req.method === 'OPTIONS') return res.sendStatus(204);

  const clientIp = String(req.headers['x-forwarded-for'] || req.ip || 'unknown').split(',')[0].trim();
  if (!checkIpLimit(clientIp, 20, 60 * 1000)) {
    return res.status(429).json({ ok: false, error: 'Quá giới hạn yêu cầu OCR.' });
  }
  next();
});

function validateImageDataUrl(imageDataUrl) {
  if (typeof imageDataUrl !== 'string') return { ok: false, error: 'Thiếu dữ liệu ảnh.' };
  if (imageDataUrl.length > MAX_DATA_URL_BYTES) return { ok: false, error: 'Ảnh vượt quá giới hạn dung lượng.' };
  if (!ALLOWED_IMG_DATA_RE.test(imageDataUrl)) {
    return { ok: false, error: 'Chỉ chấp nhận data URL ảnh PNG, JPEG hoặc WEBP.' };
  }
  return { ok: true };
}

// ENGINE B: Mathpix v3 Text/Formula OCR (LaTeX / MathML / Markdown / SMILES)
router.post('/api/ocr/mathpix', async (req, res) => {
  try {
    const appId = process.env.MATHPIX_APP_ID;
    const appKey = process.env.MATHPIX_APP_KEY;
    if (!appId || !appKey) {
      return res.status(503).json({ ok: false, error: 'Mathpix chưa được cấu hình trên backend.' });
    }
    const { imageDataUrl } = req.body || {};
    const valid = validateImageDataUrl(imageDataUrl);
    if (!valid.ok) return res.status(400).json({ ok: false, error: valid.error });

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), UPSTREAM_TIMEOUT_MS);
    let resp;
    try {
      resp = await fetch('https://api.mathpix.com/v3/text', {
        method: 'POST',
        signal: ctrl.signal,
        headers: {
          app_id: appId,
          app_key: appKey,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          src: imageDataUrl,
          formats: ['text', 'latex_styled'],
          data_options: { include_asciimath: true, include_latex: true, include_smiles: true }
        })
      });
    } finally {
      clearTimeout(timer);
    }

    if (!resp.ok) {
      return res.status(resp.status >= 400 && resp.status < 500 ? resp.status : 502).json({
        ok: false,
        error: 'Mathpix OCR tạm thời không phản hồi hợp lệ.'
      });
    }
    const data = await resp.json();
    return res.json({
      ok: true,
      engine: 'mathpix',
      text: data.text || '',
      latex: data.latex_styled || '',
      confidence: typeof data.confidence === 'number' ? data.confidence : null,
      warnings: []
    });
  } catch (err) {
    const isTimeout = err && err.name === 'AbortError';
    return res.status(isTimeout ? 504 : 500).json({
      ok: false,
      error: isTimeout ? 'Quá thời gian xử lý OCR.' : 'Lỗi nội bộ OCR.'
    });
  }
});

// ENGINE C: Google Document AI Layout Parser
router.post('/api/ocr/docai', async (req, res) => {
  try {
    const projectId = process.env.DOCAI_PROJECT_ID;
    const location = String(process.env.DOCAI_LOCATION || 'us').replace(/[^a-z0-9-]/gi, '');
    const processorId = process.env.DOCAI_PROCESSOR_ID;
    const accessToken = process.env.DOCAI_ACCESS_TOKEN; // Prefer Workload Identity in production
    if (!projectId || !processorId || !accessToken) {
      return res.status(503).json({ ok: false, error: 'Google Document AI chưa được cấu hình trên backend.' });
    }
    const { imageDataUrl, mimeType } = req.body || {};
    const valid = validateImageDataUrl(imageDataUrl);
    if (!valid.ok) return res.status(400).json({ ok: false, error: valid.error });

    const safeMime = ['image/png', 'image/jpeg', 'image/webp'].includes(mimeType) ? mimeType : 'image/png';
    const base64Content = imageDataUrl.replace(/^data:[^;]+;base64,/, '');
    const endpoint = `https://${location}-documentai.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/locations/${encodeURIComponent(location)}/processors/${encodeURIComponent(processorId)}:process`;

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), UPSTREAM_TIMEOUT_MS);
    let resp;
    try {
      resp = await fetch(endpoint, {
        method: 'POST',
        signal: ctrl.signal,
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          rawDocument: { content: base64Content, mimeType: safeMime }
        })
      });
    } finally {
      clearTimeout(timer);
    }

    if (!resp.ok) {
      return res.status(resp.status >= 400 && resp.status < 500 ? resp.status : 502).json({
        ok: false,
        error: 'Document AI tạm thời không phản hồi hợp lệ.'
      });
    }
    const data = await resp.json();
    const doc = data.document || {};
    return res.json({
      ok: true,
      engine: 'google_docai',
      text: doc.text || '',
      pages: (doc.pages || []).length,
      confidence: null,
      warnings: []
    });
  } catch (err) {
    const isTimeout = err && err.name === 'AbortError';
    return res.status(isTimeout ? 504 : 500).json({
      ok: false,
      error: isTimeout ? 'Quá thời gian xử lý OCR.' : 'Lỗi nội bộ OCR.'
    });
  }
});

module.exports = router;
