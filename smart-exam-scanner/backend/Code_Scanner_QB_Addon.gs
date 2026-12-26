/**
 * AETHERIA Smart Exam Scanner 10,000 — Google Apps Script Addon
 * Add these functions alongside your existing Code_QB_Manager.gs doPost(e) router.
 * Secrets stay inside PropertiesService.getScriptProperties() — never in client HTML.
 */

function scanner_getDriveFileMeta(fileId) {
  if (!fileId) return { ok: false, error: 'Missing fileId' };
  try {
    var f = DriveApp.getFileById(String(fileId));
    return {
      ok: true,
      fileId: f.getId(),
      name: f.getName(),
      mimeType: f.getMimeType(),
      size: f.getSize(),
      updatedAt: f.getLastUpdated().toISOString()
    };
  } catch (err) {
    return { ok: false, error: String(err) };
  }
}

function scanner_exportDriveFileAsPdfBase64(fileId) {
  if (!fileId) return { ok: false, error: 'Missing fileId' };
  try {
    var f = DriveApp.getFileById(String(fileId));
    var mime = f.getMimeType();
    var blob = (mime === 'application/pdf') ? f.getBlob() : f.getAs('application/pdf');
    return {
      ok: true,
      name: f.getName(),
      mimeType: blob.getContentType(),
      size: blob.getBytes().length,
      base64: Utilities.base64Encode(blob.getBytes())
    };
  } catch (err) {
    return { ok: false, error: String(err) };
  }
}
