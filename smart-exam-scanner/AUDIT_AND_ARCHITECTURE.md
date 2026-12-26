# Audit Source & Architecture — AETHERIA Smart Exam Scanner 10,000

## 1. Source Audit (`c:\Users\DELL\Downloads\index.html`, 19.768 dòng, build `AETHERIA-r20M`)

### Thành phần giữ nguyên tuyệt đối (Zero-Rewrite Boundary)
- **Dữ liệu gốc**: `RAW_DATA` (`mcq`, `ds`), `MCQ_MAP`, `DS_MAP`, `LESSONS`, `LEVELS`.
- **State & Storage core**:
  - `localStorage`: `ls12_obsidian_aurora_v2` (`STORAGE_KEY`), fallback `ls12_hki_premium_v1` (`LEGACY_KEY`), `ls12_github_gas_api_url_v1`.
  - `IndexedDB`: `ObsidianAuroraHistory12DB` / `stateStore` (key `main`).
- **FERVID & Phòng thi hiện tại**:
  - `AETHERIA_R5M_RUNTIME` (`#r5mHubOv`, `#fv5Ov`, `calcScores()`, `finalizeSubmit()`, `aetheria_r5m_exam_history_v1`, `aetheria_r5m_draft_v1_<id>`).
  - `AETHERIA_FERVID_PRO_V2` (`window.AETHERIA_FERVID_PRO`, `#fp2Ov`, `AetheriaFervidProDB`, `scoreAttempt()`, `buildAttemptSnapshot()`).
  - `AETHERIA_EN2026_BOTH` (`#en26Ov`), `AETHERIA_EN2027_REAL` (`openNinhBinh2027Exam`), `AETHERIA_R10M_PRO` (`#fv10EnOv`).
- **Sync & Admin hiện tại**:
  - Google Apps Script RPC (`runGas`, `DEFAULT_GAS_API_URL`), `QB_API_URL` (`callQbApi` trong `AETHERIA_QB_MANAGER`), `window.AETHERIA_FIREBASE` (`published/site_config`, custom claims role), `window.AETHERIA_LIVE_QB` (`question_banks`).
- **UI Hooks tái sử dụng**:
  - Mount button vào `.topbar-right` (`#sesLaunchBtn`).
  - Toast notification qua `showToast()` nếu sẵn sàng.
  - Design tokens Obsidian Aurora (`--oa-*`, `body.light-mode`).

## 2. Backup & Rollback Protocol
Do môi trường hiện tại không cấp quyền chạy lệnh shell (`Access is denied.`), tệp gốc `c:\Users\DELL\Downloads\index.html` **được giữ nguyên 100%, không bị chỉnh sửa trực tiếp**.
Trước khi gắn loader snippet vào `index.html`, hãy tạo bản sao lưu thủ công:
```powershell
Copy-Item "C:\Users\DELL\Downloads\index.html" "C:\Users\DELL\Downloads\index.backup.pre-scanner.html" -Force
```
Rollback khi cần: chỉ cần xóa khối `<!-- AETHERIA_SMART_SCANNER_START --> ... <!-- AETHERIA_SMART_SCANNER_END -->` hoặc khôi phục từ `index.backup.pre-scanner.html`.

## 3. Cấu trúc module độc lập (`smart-exam-scanner/`)
| Tệp | Vai trò |
|---|---|
| `scanner-core.js` | File signature/MIME preflight, Google Drive parser, SHA-256, IndexedDB cache, pipeline runner |
| `scanner-ocr-router.js` | Multi-engine OCR Router (PDF.js / Mathpix proxy / DocAI proxy / Tesseract.js local) + confidence/warnings |
| `scanner-image-extractor.js` | Phân biệt ảnh nhúng gốc, page render, smart crop, vector region; hash & liên kết asset |
| `scanner-parser.js` | Tách câu hỏi theo môn (EN/BIO/PHYS/CHEM/MATH), giữ ngữ cảnh/bảng/mệnh đề Đ-S/đáp án cuối đề |
| `scanner-fervid-bridge.js` | Ánh xạ sang schema `RAW_DATA` / FERVID (không tạo renderer trùng, không sửa quy tắc chấm) |
| `scanner-styles.css` | Giao diện Obsidian Aurora + Original Paper Exam Mode (Desktop `37:63`, Tablet adaptive, Mobile 2 tab) |
| `scanner-ui.js` | Workspace 5 tab + Visual Verification Split-Pane + Original Paper Exam Mode |
| `backend/ocr-connectors.js` | Backend proxy mẫu cho Mathpix, Google Document AI, Google Drive (API keys chỉ nằm ở backend) |
| `backend/Code_Scanner_QB_Addon.gs` | Apps Script addon cho metadata Drive & draft/publish manifest |
| `tests/scanner-test-suite.html` | Bộ test ground-truth, đo CER/WER/formula/image/latency |
| `index-loader-snippet.html` | Đoạn mã nhúng nhẹ vào cuối `<body>` của `index.html` |

## 4. Lưu ý bảo mật & tính trung thực kỹ thuật
- Không lưu API key (Mathpix / Google Document AI / GitHub / Drive service account) ở frontend.
- Không gọi Gemini/API ngoài cho tác vụ local-first (SHA-256, MIME check, page count, text layer, thumbnail, crop, duplicate check).
- Không tự bịa đáp án, công thức hoặc cấu trúc sinh học khi OCR thiếu/mờ; luôn giữ bản gốc cạnh bản trích xuất và gắn trạng thái cảnh báo (`NEEDS_REVIEW`, `LOW_CONFIDENCE`, `EXTRACTION_FAILED`).
