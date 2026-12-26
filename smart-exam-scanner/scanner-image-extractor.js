/* AETHERIA Smart Exam Scanner 10,000 — Original Image Extraction & Smart Crop Engine
 * Distinguishes: embedded_original | page_render | smart_crop | vector_region
 * Preserves original resolution, links every asset to docId/page/bbox/questionId/sourceHash.
 */
(function (global) {
  'use strict';
  if (global.AETHERIA_IMAGE_EXTRACTOR) return;

  const ASSET_TYPES = {
    EMBEDDED_ORIGINAL: 'embedded_original',
    PAGE_RENDER: 'page_render',
    SMART_CROP: 'smart_crop',
    VECTOR_REGION: 'vector_region'
  };

  async function buildAssetRecord({ docId, pageNumber, bbox, questionId, dataUrl, type, width, height, mime, label }) {
    const core = global.AETHERIA_SCANNER_CORE;
    const base64 = String(dataUrl || '').split(',')[1] || '';
    const binStr = base64 ? atob(base64) : '';
    const u8 = new Uint8Array(binStr.length);
    for (let i = 0; i < binStr.length; i++) u8[i] = binStr.charCodeAt(i);
    const sourceHash = await core.computeSha256(u8.buffer);
    const assetId = 'ast_' + sourceHash.slice(0, 14) + '_p' + (pageNumber || 0);

    const record = {
      assetId,
      docId: docId || 'unknown',
      pageNumber: Number(pageNumber) || 1,
      bbox: bbox || { x: 0, y: 0, w: width || 0, h: height || 0 },
      questionId: questionId || null,
      type: type || ASSET_TYPES.SMART_CROP,
      mime: mime || 'image/png',
      width: Number(width) || 0,
      height: Number(height) || 0,
      sourceHash,
      label: label || '',
      dataUrl,
      createdAt: Date.now()
    };

    await core.idbPut('assets', record);
    return record;
  }

  // Crop a region cleanly from a Canvas or Image element at exact target resolution (lossless PNG)
  async function cropRegionToPng({ sourceEl, rect, scale = 1, docId, pageNumber, questionId, label }) {
    const sx = Math.max(0, Math.round(rect.x));
    const sy = Math.max(0, Math.round(rect.y));
    const sw = Math.max(1, Math.round(rect.w));
    const sh = Math.max(1, Math.round(rect.h));

    const canvas = document.createElement('canvas');
    canvas.width = Math.round(sw * scale);
    canvas.height = Math.round(sh * scale);
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(sourceEl, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);

    const dataUrl = canvas.toDataURL('image/png');
    return buildAssetRecord({
      docId, pageNumber,
      bbox: { x: sx, y: sy, w: sw, h: sh },
      questionId, dataUrl,
      type: scale > 1 ? ASSET_TYPES.VECTOR_REGION : ASSET_TYPES.SMART_CROP,
      width: canvas.width, height: canvas.height,
      mime: 'image/png', label
    });
  }

  // Extract embedded image XObjects from a PDF.js page (without re-compressing/screenshotting)
  async function extractEmbeddedImagesFromPdfPage(pdfPage, pdfjsLib, { docId, pageNumber }) {
    const results = [];
    if (!pdfPage || !pdfjsLib || !pdfjsLib.OPS) return results;
    try {
      const opList = await pdfPage.getOperatorList();
      const paintOps = new Set([pdfjsLib.OPS.paintImageXObject, pdfjsLib.OPS.paintInlineImageXObject]);
      for (let i = 0; i < opList.fnArray.length; i++) {
        if (!paintOps.has(opList.fnArray[i])) continue;
        const imgName = opList.argsArray[i][0];
        let imgObj = null;
        if (typeof imgName === 'string' && pdfPage.objs && pdfPage.objs.has(imgName)) {
          imgObj = pdfPage.objs.get(imgName);
        } else if (imgName && imgName.data && imgName.width && imgName.height) {
          imgObj = imgName;
        }
        if (!imgObj || !imgObj.width || !imgObj.height || !imgObj.data) continue;

        const c = document.createElement('canvas');
        c.width = imgObj.width;
        c.height = imgObj.height;
        const ctx = c.getContext('2d');
        const imgData = ctx.createImageData(imgObj.width, imgObj.height);
        const src = imgObj.data;
        const dst = imgData.data;

        if (src.length === imgObj.width * imgObj.height * 4) {
          dst.set(src);
        } else if (src.length === imgObj.width * imgObj.height * 3) {
          for (let p = 0, q = 0; p < src.length; p += 3, q += 4) {
            dst[q] = src[p]; dst[q + 1] = src[p + 1]; dst[q + 2] = src[p + 2]; dst[q + 3] = 255;
          }
        } else {
          continue;
        }
        ctx.putImageData(imgData, 0, 0);
        const rec = await buildAssetRecord({
          docId, pageNumber,
          bbox: { x: 0, y: 0, w: imgObj.width, h: imgObj.height },
          dataUrl: c.toDataURL('image/png'),
          type: ASSET_TYPES.EMBEDDED_ORIGINAL,
          width: imgObj.width, height: imgObj.height,
          mime: 'image/png',
          label: `Embedded p${pageNumber} #${results.length + 1}`
        });
        results.push(rec);
      }
    } catch (_) { /* Fallback handled cleanly by caller via Smart Crop */ }
    return results;
  }

  function downloadAssetPng(asset) {
    if (!asset || !asset.dataUrl) return;
    const a = document.createElement('a');
    a.href = asset.dataUrl;
    a.download = `${asset.assetId || 'aetheria_asset'}.png`;
    a.click();
  }

  // Undo stack for interactive Smart Crop sessions
  function createCropHistory() {
    const stack = [];
    return {
      push: (item) => stack.push(item),
      undo: () => stack.pop() || null,
      list: () => stack.slice(),
      clear: () => { stack.length = 0; }
    };
  }

  global.AETHERIA_IMAGE_EXTRACTOR = {
    ASSET_TYPES,
    buildAssetRecord,
    cropRegionToPng,
    extractEmbeddedImagesFromPdfPage,
    downloadAssetPng,
    createCropHistory
  };
})(window);
