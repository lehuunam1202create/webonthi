# AETHERIA SMART EXAM SCANNER 10,000

Module quét đề thi, Multi-Engine OCR Router, Visual Verification Workspace và **Original Paper Exam Mode (Desktop 37:63 / Mobile 2 tab)** — tách biệt hoàn toàn, không viết lại FERVID, không thay đổi quy tắc chấm điểm hiện có.

## Hướng dẫn cài đặt & Backup (Bắt buộc)
1. **Backup `index.html` gốc trước khi gắn loader**:
   ```powershell
   Copy-Item "C:\Users\DELL\Downloads\index.html" "C:\Users\DELL\Downloads\index.backup.pre-scanner.html" -Force
   ```
2. Đặt thư mục `smart-exam-scanner/` cạnh `index.html` (hoặc trên GitHub Pages).
3. Dán nội dung của [index-loader-snippet.html](index-loader-snippet.html) ngay trước `</body>` của `index.html`.
4. (Tùy chọn) Cấu hình biến môi trường backend trong `backend/ocr-connectors.js` nếu muốn bật **Mathpix v3** hoặc **Google Document AI Layout Parser** (`MATHPIX_APP_ID`, `MATHPIX_APP_KEY`, `DOCAI_PROJECT_ID`, `DOCAI_PROCESSOR_ID`, `DOCAI_ACCESS_TOKEN`). **Tuyệt đối không** dán API key vào HTML/JS phía trình duyệt.
5. Chạy [tests/scanner-test-suite.html](tests/scanner-test-suite.html) trên trình duyệt để xác minh các unit test.

## Sử dụng nhanh
1. Nhấn nút **📸 Exam Scanner** trên thanh `.topbar-right`.
2. Tab **1. Nhập đề**: Kéo thả PDF/TXT/ảnh hoặc dán link Google Drive/Docs/Sheets/Slides.
3. Tab **2. Pipeline & OCR Router**: Theo dõi engine được chọn cho từng trang (`pdfjs_text`, `mathpix`, `google_docai`, `tesseract_local`), tỷ lệ cache hit và trạng thái confidence.
4. Tab **3. Kiểm duyệt trực quan**: Màn hình chia đôi — bấm vào từng câu để nhảy tới đúng trang nguồn + highlight bbox, duyệt câu trước khi xuất bản.
5. Tab **4. Original Paper Exam**:
   - Desktop mặc định: **LEFT 37% Phiếu trả lời / RIGHT 63% Đề thi A4 gốc** (tùy chỉnh `35:65`, `40:60`, `45:55`, lưu theo thiết bị).
   - Mobile: 2 tab **ĐÁP ÁN** / **ĐỀ THI GỐC** giữ nguyên đáp án và trang đang đọc.
6. Tab **5. Duyệt & Xuất FERVID**: Xuất JSON chuẩn `RAW_DATA` / `manifest.json` sau khi Admin duyệt (không tự ghi đè dữ liệu đang thi của FERVID).

## Rollback
Xóa khối `<!-- AETHERIA_SMART_SCANNER_START --> ... <!-- AETHERIA_SMART_SCANNER_END -->` khỏi `index.html` hoặc khôi phục từ `index.backup.pre-scanner.html`.

## Giới hạn kỹ thuật trung thực
- Môi trường hiện tại không chạy được lệnh shell (`Access is denied.`), nên tệp `c:\Users\DELL\Downloads\index.html` được giữ nguyên an toàn; các file module được bàn giao đầy đủ tại `C:\Users\DELL\.gemini\antigravity\scratch\aetheria\smart-exam-scanner\`.
- Trích xuất nhị phân sâu cho `.docx/.pptx/.xlsx` hoặc OCR ảnh chất lượng cao cần nạp thêm thư viện (`PDF.js`, `Tesseract.js`) hoặc bật backend connector (`Mathpix` / `Google Document AI`).
- Không tự bịa đáp án, công thức hoặc cấu trúc sinh học khi dữ liệu gốc thiếu/mờ.
