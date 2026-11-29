# Đánh giá Bảo mật Tích hợp AI

## Phạm vi đánh giá
- `api-cbt-portal-client/src/modules/ai/` — toàn bộ module (BE)
- `cbt-portal-client/src/core/ai/aiClient.js` — wrapper FE
- `cbt-portal-client/src/features/ai/data/useAi.js` — TanStack hooks
- Điểm tích hợp: `ClientChatPage`, `TherapistSessionRoomPage`, `ClientCounselorsPage`, `SubmissionInbox`

> **Cập nhật 2026-11-29:** `QuizBuilder` và capability `quiz_gen` đã bị gỡ
> cùng hệ thống quiz (bài tập chuyển sang mô hình nộp tệp). Phần còn lại của
> đánh giá này vẫn còn hiệu lực.

## An toàn Sức khỏe Tâm thần ✓
- Phát hiện khủng hoảng chạy 3 lớp (defense-in-depth):
  1. **FE keyword detector** (tức thì) — `cbt-portal-client/src/features/chat/domain/crisisDetector.js`
  2. **BE audit endpoint** — `POST /crisis/detect` → `crisisDetector.ts`
  3. **LLM semantic classifier** — `POST /ai/crisis/detect` (kimi-k3)
- Kết quả LLM chỉ NÂNG CẤP mức độ nghiêm trọng (không bao giờ hạ xuống), giữ baseline từ keyword detector.
- Card hotline luôn hiển thị cho mức độ `medium`/`high`.

## Che thông tin cá nhân (PII Redaction) ✓
- Mọi prompt được làm sạch trong `llmClient.ts:chatCompletion()` trước khi gửi đến provider.
- Pattern bao gồm: email, SĐT Việt Nam (`+84`/0xxx), CCCD/CMND, URL, các họ tiếng Việt phổ biến.
- `redaction.test.ts` (14 test) xác minh pattern và tính idempotent.
- **Khoảng trống**: Danh sách họ chỉ bao gồm 13 họ phổ biến — các họ hiếm sẽ lọt qua. Đánh đổi hợp lý giữa tính hữu dụng và mức độ nghiêm ngặt.

## Quản lý Bí mật ✓
- `VILAO_API_KEY` chỉ có trong BE `.env` (KHÔNG BAO GIỜ ở FE).
- FE gọi qua proxy `/api/v1/ai/*` — không để lộ key.
- `.env.example` chỉ hiển thị placeholder; key thật chỉ có trong `.env`.

## Giới hạn Tần suất (Rate Limiting) ✓
- Tất cả route AI dùng `clinicalLimiter` (30 req/15phút) — giống các endpoint lâm sàng khác.
- Lệnh gọi AI còn được bảo vệ thêm bằng `chargeOrThrow()` chống lại `AI_MONTHLY_BUDGET_VND`.
- Vượt ngân sách → 429 (RATE_LIMITED).

## Ghi log Kiểm toán (Audit Logging) ✓
- Chỉ metadata: `model`, `tokensIn`, `tokensOut`, `costVnd`, `monthVnd`, `userId`.
- **Không log raw text** ở bất kỳ đâu (đã xác minh bằng grep).
- Theo dõi chi phí trong bộ nhớ + reset theo tháng.

## CSRF / Phân quyền ✓
- Mọi route AI được mount dưới `csrfProtection` (xác minh trong `routes/index.ts`).
- `requireAuth` + `roleGuard` được áp dụng:
  - `crisis_detect`, `chat_analyze`, `thought_record`, `matching`: cả 4 role
  - `soap_note`: chỉ nhân viên y tế (therapist/supervisor/admin)
  - ~~`quiz_gen`~~: đã gỡ cùng hệ thống quiz (2026-11-29)
  - `GET /ai/status`: chỉ nhân viên y tế (dữ liệu chi phí không được lộ cho khách hàng)

## Kiểm tra Đầu vào ✓
- Mọi body request đều đi qua schema Zod `.strict()`.
- Output LLM đi qua validator Zod `.strict()` — field bất ngờ nào cũng fail khi parse → fallback về null.
- Bộ test (`validators.test.ts`) bao gồm kiểm tra tính strict của schema.

## Làm sạch Đầu ra ✓
- `content` từ response LLM chỉ được dùng cho:
  - Parse JSON (đã validate bằng Zod)
  - Lưu trữ: không lưu (chỉ metadata trong audit/cost)
  - Trả về client: field `result`, không phải raw `content`

## Chế độ Lỗi ✓
- Lỗi mạng/timeout/5xx → caller nhận `null` → fallback về logic cục bộ tất định.
- Schema parse fail → `null` (ghi log warning, không bao giờ throw cho user).
- Vượt ngân sách → 429 cho user (lỗi rate limit).

## Rủi ro: Race condition
- Bộ theo dõi chi phí là state trong bộ nhớ module. Nếu process restart giữa tháng, bộ đếm sẽ reset.
- Giảm thiểu: budget tính trên mỗi process; chấp nhận được cho single-instance. Với triển khai HA, dùng Redis.

## Rủi ro: LLM hallucination trong phát hiện khủng hoảng
- LLM có thể phân loại sai, đặc biệt với biểu hiện ẩn dụ/mỉa mai tiếng Việt.
- Giảm thiểu: Kết quả LLM chỉ NÂNG CẤP, không bao giờ HẠ XUỐNG. Keyword detector là nguồn sự thật.

## Khuyến nghị
1. **Production**: chuyển bộ theo dõi chi phí sang Redis (multi-instance).
2. **Production**: rotate `VILAO_API_KEY` nếu lịch sử commit có lộ key thật.
3. **Tương lai**: thêm vector store cho RAG trên `articles` + `handouts` (Phase 6 FAQ).
4. **Tương lai**: rate-limit theo từng user ngoài global (hiện tại 30 req/15phút tổng).
5. **Tương lai**: log `countRedactions` vào audit (biết khi nào prompt chứa PII, mà không lưu nội dung).

## Kết luận
**An toàn để triển khai** với các lưu ý trên. Không có vấn đề nghiêm trọng nào.