/* AETHERIA — Central Document Vault Manager (Zero-Regression Module)
 * Manages lifecycle metadata, reference-checked deletion, SHA-256 checks, and audit log.
 * Never activates paid Firebase billing automatically; never stores Base64 blobs in Firestore.
 */
(function (global) {
  'use strict';
  if (global.AETHERIA_VAULT) return;

  const VAULT_META_KEY = 'aetheria_vault_docs_v1';
  const VAULT_AUDIT_KEY = 'aetheria_vault_audit_v1';
  const LIFECYCLE = ['UPLOAD', 'PRIVATE_STORAGE', 'PROCESSING', 'DRAFT', 'REVIEW', 'APPROVED', 'PUBLISHED'];
  const ALLOWED_MIMES = [
    'application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'image/tiff',
    'text/plain', 'text/csv', 'application/json',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/msword'
  ];
  const MAX_SOURCE_BYTES = 50 * 1024 * 1024;

  const loadJson = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k) || 'null'); return v !== null ? v : d; } catch (_) { return d; } };
  const saveJson = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) {} };

  function logAudit(action, targetId, detail) {
    const logs = loadJson(VAULT_AUDIT_KEY, []);
    logs.unshift({ id: 'aud_' + Date.now(), action, targetId, detail: detail || '', at: new Date().toISOString() });
    saveJson(VAULT_AUDIT_KEY, logs.slice(0, 300));
  }

  function checkStorageStatus() {
    const hasApp = typeof global.firebase !== 'undefined' && Array.isArray(global.firebase.apps) && global.firebase.apps.length > 0;
    const hasStorageSdk = hasApp && typeof global.firebase.storage === 'function';
    return {
      firebaseInitialized: hasApp,
      storageSdkLoaded: hasStorageSdk,
      bucket: (hasApp && global.firebase.app().options && global.firebase.app().options.storageBucket) || 'aetheria-325aa.firebasestorage.app',
      note: hasStorageSdk
        ? 'Firebase Storage SDK đã nạp (cần xác nhận billing & Storage Rules trên Console).'
        : 'Chưa nạp firebase-storage-compat.js — hiện chỉ quản lý metadata/lifecycle cục bộ an toàn.'
    };
  }

  function validateUploadPolicy({ mimeType, sizeBytes }) {
    const errors = [];
    if (!sizeBytes || sizeBytes <= 0) errors.push('File rỗng.');
    if (sizeBytes > MAX_SOURCE_BYTES) errors.push(`Vượt giới hạn dung lượng 50 MB (${(sizeBytes / 1048576).toFixed(1)} MB).`);
    if (mimeType && !ALLOWED_MIMES.includes(mimeType)) errors.push(`Loại MIME chưa nằm trong danh sách cho phép: ${mimeType}`);
    return { ok: errors.length === 0, errors };
  }

  function registerVaultDoc({ docId, fileName, subject, mimeType, sizeBytes, sha256, storagePath }) {
    const list = loadJson(VAULT_META_KEY, []);
    const existing = list.find(d => d.docId === docId);
    const rec = {
      docId,
      fileName: fileName || 'document',
      subject: subject || 'general',
      mimeType: mimeType || 'application/octet-stream',
      sizeBytes: Number(sizeBytes) || 0,
      sha256: sha256 || '',
      storagePath: storagePath || `vault/private/${docId}/${fileName || 'source'}`,
      stage: 'UPLOAD',
      updatedAt: new Date().toISOString()
    };
    if (existing) Object.assign(existing, rec);
    else list.unshift(rec);
    saveJson(VAULT_META_KEY, list.slice(0, 500));
    logAudit('register', docId, `${rec.fileName} (${rec.subject})`);
    return rec;
  }

  function transitionStage(docId, nextStage) {
    if (!LIFECYCLE.includes(nextStage)) throw new Error('Trạng thái vòng đời không hợp lệ: ' + nextStage);
    const list = loadJson(VAULT_META_KEY, []);
    const doc = list.find(d => d.docId === docId);
    if (!doc) return null;
    const prev = doc.stage;
    doc.stage = nextStage;
    doc.updatedAt = new Date().toISOString();
    saveJson(VAULT_META_KEY, list);
    logAudit('stage', docId, `${prev} -> ${nextStage}`);
    return doc;
  }

  // Reference check BEFORE deleting any original document or image asset
  function canDeleteDocument(docId, publishedBanks) {
    const refs = (publishedBanks || []).filter(b => b && b.sourceDocument && b.sourceDocument.docId === docId).map(b => b.bankId || b.title);
    return {
      allowed: refs.length === 0,
      referencedBy: refs,
      reason: refs.length
        ? `Không thể xóa nguồn vì đang được tham chiếu bởi ${refs.length} ngân hàng đề đã xuất bản: ${refs.join(', ')}.`
        : 'An toàn để xóa tài liệu gốc (không ảnh hưởng đề đã xuất bản).'
    };
  }

  function canDeleteAsset(assetId, publishedBanks) {
    const refs = [];
    (publishedBanks || []).forEach(b => {
      const hit = (b && b.assetLinks || []).some(l => l.assetId === assetId);
      if (hit) refs.push(b.bankId || b.title);
    });
    return {
      allowed: refs.length === 0,
      referencedBy: refs,
      reason: refs.length ? `Ảnh đang được sử dụng bởi: ${refs.join(', ')}` : 'Ảnh không còn tham chiếu, có thể xóa.'
    };
  }

  function getUsageSummary() {
    const list = loadJson(VAULT_META_KEY, []);
    const totalBytes = list.reduce((s, d) => s + (Number(d.sizeBytes) || 0), 0);
    return { count: list.length, totalMB: +(totalBytes / 1048576).toFixed(2), docs: list };
  }

  global.AETHERIA_VAULT = {
    LIFECYCLE,
    MAX_SOURCE_BYTES,
    checkStorageStatus,
    validateUploadPolicy,
    registerVaultDoc,
    transitionStage,
    canDeleteDocument,
    canDeleteAsset,
    getUsageSummary,
    getAuditLog: () => loadJson(VAULT_AUDIT_KEY, [])
  };
})(window);
