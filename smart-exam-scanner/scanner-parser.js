/* AETHERIA Smart Exam Scanner 10,000 — Question Structure Reconstruction Parser
 * Supports: English (reading/cloze/MCQ), Biology, Physics, Chemistry, Math, and VN THPT Phần I/II/III.
 * NEVER fabricates missing answers or silently alters source text.
 */
(function (global) {
  'use strict';
  if (global.AETHERIA_SCANNER_PARSER) return;

  function detectDocumentMetadata(fullText, fileName) {
    const t = String(fullText || '');
    const fn = String(fileName || '');
    let subject = 'general';
    const hay = (t.slice(0, 2000) + ' ' + fn).toLowerCase();
    if (/tiếng anh|english|reading passage|mark the letter a, b, c/.test(hay)) subject = 'english';
    else if (/sinh học|sinh 12|di truyền|phả hệ|nhiễm sắc thể|allele/.test(hay)) subject = 'biology';
    else if (/vật lí|vật lý|lí 12|mạch điện|dao động|sóng cơ/.test(hay)) subject = 'physics';
    else if (/hóa học|hóa 12|phương trình phản ứng|mol|ion|este/.test(hay)) subject = 'chemistry';
    else if (/toán học|toán 12|tích phân|đạo hàm|hàm số|nguyên hàm|ma trận/.test(hay)) subject = 'math';
    else if (/lịch sử|sử 12|cách mạng tháng tám|kháng chiến/.test(hay)) subject = 'history';

    const codeM = t.match(/M[ãa]\s*đ[ềê]\s*[:\-]?\s*([A-Z0-9]{2,8})/i);
    const timeM = t.match(/(\d{1,3})\s*(?:ph[úu]t|minutes)/i);
    const gradeM = t.match(/(?:l[ớo]p|kh[ốo]i|THPT)\s*(\d{2})/i);
    const firstLine = t.split(/\r?\n/).map(s => s.trim()).find(s => s.length >= 6 && s.length <= 120) || fn;

    return {
      title: firstLine,
      subject,
      grade: gradeM ? gradeM[1] : '12',
      examCode: codeM ? codeM[1] : '',
      durationMin: timeM ? Number(timeM[1]) : 50
    };
  }

  // Extract trailing answer key table if present (NEVER invents missing answers)
  function extractAnswerKeyTable(fullText) {
    const keyMap = {};
    const m = String(fullText || '').match(/(?:BẢNG\s+ĐÁP\s+ÁN|ĐÁP\s+ÁN|ANSWER\s+KEY)[\s\S]*$/i);
    if (!m) return keyMap;
    const tail = m[0];
    const pairs = tail.matchAll(/(?:Câu\s*)?(\d{1,3})\s*[:.\-\s]\s*([ABCD])(?=\s|$|,|;)/gi);
    for (const p of pairs) {
      keyMap[Number(p[1])] = p[2].toUpperCase();
    }
    return keyMap;
  }

  // Split text into sections (Phần I / Phần II / Phần III / Tự luận)
  function detectPart(line) {
    if (/^\s*PH[ẦA]N\s+(?:I\b|1\b)/i.test(line)) return 'I';
    if (/^\s*PH[ẦA]N\s+(?:II\b|2\b)/i.test(line) || /Đ[ÚU]NG\s*[/–\-]\s*SAI/i.test(line)) return 'II';
    if (/^\s*PH[ẦA]N\s+(?:III\b|3\b)/i.test(line) || /TR[ẢA]\s+L[ỜO]I\s+NG[ẮA]N/i.test(line)) return 'III';
    if (/^\s*T[ỰU]\s+LU[ẬA]N/i.test(line)) return 'ESSAY';
    return null;
  }

  // Filter out standalone page numbers so they aren't confused with question numbers
  function isStandalonePageNumber(line) {
    return /^\s*(?:Trang|Page)\s+\d+(?:\s*\/\s*\d+)?\s*$/i.test(line) || /^\s*[-–—]?\s*\d{1,3}\s*[-–—]?\s*$/.test(line);
  }

  function parsePagesToQuestions(pages, opts) {
    const o = opts || {};
    const docId = o.docId || ('doc_' + Date.now());
    const combinedText = (pages || []).map(p => p.text || '').join('\n\n');
    const meta = detectDocumentMetadata(combinedText, o.fileName);
    if (o.subject && o.subject !== 'auto') meta.subject = o.subject;
    const answerKey = extractAnswerKeyTable(combinedText);

    const questions = [];
    const passages = [];
    let currentPart = 'I';
    let currentPassage = null;
    let curQ = null;
    let prevQNum = 0;

    function flushQuestion() {
      if (!curQ) return;
      // Attach trailing answer key if question has no inline answer
      if (!curQ.answer && answerKey[curQ.orig_num]) {
        curQ.answer = answerKey[curQ.orig_num];
        curQ.answerSource = 'answer_key_table';
      }
      // Validate completeness without mutating source text
      const warnings = curQ.warnings.slice();
      if (curQ.part === 'I') {
        const missing = ['A', 'B', 'C', 'D'].filter(k => !curQ.options[k] || !curQ.options[k].trim());
        if (missing.length) warnings.push('Thiếu phương án: ' + missing.join(', '));
        if (!curQ.answer) warnings.push('Chưa nhận dạng được đáp án — để trống, cần Admin xác minh.');
      } else if (curQ.part === 'II') {
        if (curQ.statements.length !== 4) warnings.push(`Câu Đúng/Sai hiện có ${curQ.statements.length}/4 mệnh đề.`);
      }
      if (prevQNum > 0 && curQ.orig_num !== prevQNum + 1 && curQ.orig_num !== 1) {
        warnings.push(`Số câu không liên tục (${prevQNum} → ${curQ.orig_num}).`);
      }
      prevQNum = curQ.orig_num;
      curQ.warnings = warnings;
      curQ.status = warnings.some(w => /Thiếu phương án/.test(w))
        ? 'LOW_CONFIDENCE'
        : (warnings.length ? 'NEEDS_REVIEW' : (curQ.confidence >= 0.88 ? 'HIGH_CONFIDENCE' : 'NEEDS_REVIEW'));
      questions.push(curQ);
      curQ = null;
    }

    (pages || []).forEach((page) => {
      const lines = String(page.text || '').split(/\r?\n/);
      let rawReadingBuf = [];

      lines.forEach((rawLine) => {
        const line = rawLine.trim();
        if (!line || isStandalonePageNumber(line)) return;

        // Stop before trailing answer key block
        if (/^(?:BẢNG\s+ĐÁP\s+ÁN|ĐÁP\s+ÁN\s+ĐỀ|ANSWER\s+KEY)\b/i.test(line)) {
          flushQuestion();
          return;
        }

        const pSwitch = detectPart(line);
        if (pSwitch) {
          flushQuestion();
          currentPart = pSwitch;
          return;
        }

        // Shared English reading passage cue
        if (/^Read the following (?:passage|leaflet|advertisement|announcement)/i.test(line)) {
          flushQuestion();
          const pid = 'P' + (passages.length + 1);
          currentPassage = { id: pid, pageNumber: page.pageNumber, text: line };
          passages.push(currentPassage);
          rawReadingBuf = [line];
          return;
        }

        // Question start (avoid matching numbers inside formulas like "1 + 2 = 3")
        const qMatch = line.match(/^(?:C[âa]u|Question)\s+(\d{1,3})\s*[.:)]\s*(.*)$/i);
        if (qMatch) {
          flushQuestion();
          if (currentPassage && rawReadingBuf.length > 1) {
            currentPassage.text = rawReadingBuf.join('\n');
            rawReadingBuf = [];
          }
          const num = Number(qMatch[1]);
          curQ = {
            id: `${docId}_P${currentPart}_Q${num}_${questions.length + 1}`,
            part: currentPart,
            type: currentPart === 'II' ? 'II' : (currentPart === 'III' ? 'III' : (currentPart === 'ESSAY' ? 'ESSAY' : 'I')),
            orig_num: num,
            subject: meta.subject,
            stem: qMatch[2].trim(),
            options: {},
            statements: [],
            passageId: currentPassage ? currentPassage.id : null,
            passage: currentPassage ? currentPassage.text : '',
            answer: '',
            answerSource: '',
            exp: null,
            assetRefs: [],
            sourceRef: {
              docId,
              pageNumber: page.pageNumber,
              bbox: page.defaultBbox || { x: 0.05, y: 0.08, w: 0.9, h: 0.16 }
            },
            ocrEngine: page.engine || 'pdfjs_text',
            engineVersion: page.engineVersion || '1.0',
            confidence: typeof page.confidence === 'number' ? page.confidence : 0.75,
            warnings: Array.isArray(page.warnings) ? page.warnings.slice(0, 3) : [],
            status: 'NEEDS_REVIEW'
          };
          return;
        }

        // Inside a reading passage before next question
        if (!curQ && currentPassage && rawReadingBuf.length) {
          rawReadingBuf.push(line);
          currentPassage.text = rawReadingBuf.join('\n');
          return;
        }

        if (!curQ) return;

        // Inline answer
        const ansInline = line.match(/^(?:Đ[áa]p\s*[áa]n|Answer|Ch[ọo]n)\s*[:\-]\s*([ABCD])\b/i);
        if (ansInline) {
          curQ.answer = ansInline[1].toUpperCase();
          curQ.answerSource = 'inline';
          return;
        }

        // Part II statements: a) b) c) d)
        if (curQ.part === 'II') {
          const sm = line.match(/^([abcd])\s*[).]\s*(.+)$/i);
          if (sm) {
            curQ.statements.push({ key: sm[1].toLowerCase(), text: sm[2].trim(), answer: null, exp: '' });
            return;
          }
        }

        // Part I options (handle single-line "A. ... B. ..." or multi-line "A. ...")
        const multiOpt = line.match(/(?:^|\s)([ABCD])[.)]\s+/g);
        if (curQ.part === 'I' && multiOpt && multiOpt.length >= 2) {
          const parts = line.split(/(?=(?:^|\s)[ABCD][.)]\s+)/);
          parts.forEach(seg => {
            const m = seg.trim().match(/^([ABCD])[.)]\s+([\s\S]+)$/);
            if (m) curQ.options[m[1].toUpperCase()] = m[2].trim();
          });
          return;
        }
        const optMatch = line.match(/^([ABCD])[.)]\s+([\s\S]+)$/);
        if (curQ.part === 'I' && optMatch) {
          curQ.options[optMatch[1].toUpperCase()] = optMatch[2].trim();
          return;
        }

        // Continuation of stem or last option
        const optKeys = Object.keys(curQ.options);
        if (optKeys.length > 0) {
          const last = optKeys[optKeys.length - 1];
          curQ.options[last] += ' ' + line;
        } else {
          curQ.stem = (curQ.stem ? curQ.stem + '\n' : '') + line;
        }
      });
    });
    flushQuestion();

    return {
      docId,
      meta,
      passages,
      questions,
      answerKeyDetected: Object.keys(answerKey).length,
      summary: {
        total: questions.length,
        high: questions.filter(q => q.status === 'HIGH_CONFIDENCE').length,
        review: questions.filter(q => q.status === 'NEEDS_REVIEW').length,
        low: questions.filter(q => q.status === 'LOW_CONFIDENCE').length,
        failed: questions.filter(q => q.status === 'EXTRACTION_FAILED').length
      }
    };
  }

  global.AETHERIA_SCANNER_PARSER = {
    detectDocumentMetadata,
    extractAnswerKeyTable,
    parsePagesToQuestions
  };
})(window);
