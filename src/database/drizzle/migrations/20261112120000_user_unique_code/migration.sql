-- Mã định danh toàn cục (kiểu handle TikTok `@onoais`) + biệt danh BẮT BUỘC.
--
-- ## Vì sao cần cả hai
--
-- | Khái niệm | Cột | Ví dụ | Ràng buộc |
-- | --- | --- | --- | --- |
-- | Biệt danh (tên hiển thị) | `users.nickname` | `Bông` | KHÔNG unique — hai người có thể trùng |
-- | Mã định danh | `users.unique_code` | `@bong-7x3k` | UNIQUE toàn hệ thống, mọi vai trò chung không gian |
--
-- Tên pháp lý KHÔNG bao giờ hiển thị cho bên đối diện (client ↔ therapist).
-- Trước đây nơi nào cần gọi tên người khác (lịch hẹn, giao bài tập, xem
-- thông tin) chỉ hiện `Họ + ***` → không phân biệt được hai người trùng họ.
-- Nay hiện `Biệt danh (@mã)` — vừa thân thiện vừa định danh duy nhất.
--
-- `nickname` đã có sẵn từ migration `20261105120000_user_nickname` (nullable).
-- Migration này: thêm `unique_code`, backfill cả hai cột, rồi ép NOT NULL.
--
-- ## Thứ tự thao tác (quan trọng)
--
-- 1. Thêm cột `unique_code` nullable trước (không thể NOT NULL khi còn dòng cũ).
-- 2. Backfill `nickname` cho dòng cũ (bỏ HỌ — lấy tên + tên đệm).
-- 3. Backfill `unique_code` — sinh từ `NEWID()` cắt 12 ký tự, không trùng.
-- 4. Mới ép NOT NULL + tạo UNIQUE index.
--
-- Backfill `nickname`: lấy phần tên + tên đệm (bỏ HỌ — thành phần đầu).
-- "Nguyễn Minh Anh" → "Minh Anh"; tên 1 từ → giữ nguyên. Cắt còn 100 ký tự
-- cho khớp độ dài cột. Tên pháp lý chỉ dùng ở đây, lúc backfill — user có
-- thể đổi biệt danh ngay sau đó qua `PATCH /account/profile`.
ALTER TABLE [users] ADD [unique_code] nvarchar(32) NULL;--> statement-breakpoint
UPDATE [users]
SET [nickname] = CASE
        WHEN LTRIM(RTRIM([full_name])) = '' THEN
            -- Tên pháp lý rỗng → không có gì để bóc; dùng mã làm biệt danh.
            CONCAT('@', RIGHT(CONVERT(nvarchar(36), NEWID()), 12))
        WHEN CHARINDEX(' ', [full_name]) = 0 THEN LEFT([full_name], 100)
        ELSE LEFT(
            SUBSTRING(
                [full_name],
                CHARINDEX(' ', [full_name]) + 1,
                LEN([full_name]) - CHARINDEX(' ', [full_name])
            ),
            100
        )
    END
WHERE [nickname] IS NULL OR LTRIM(RTRIM([nickname])) = '';--> statement-breakpoint
-- Mã định danh: 12 ký tự hex từ `NEWID()` — xác suất trùng không đáng kể.
-- Dùng `NEWID()` (không phải `NEWSEQUENTIALID`) để tránh lộ thứ tự chèn.
UPDATE [users]
SET [unique_code] = CONCAT('@', RIGHT(CONVERT(nvarchar(36), NEWID()), 12))
WHERE [unique_code] IS NULL OR LTRIM(RTRIM([unique_code])) = '';--> statement-breakpoint
ALTER TABLE [users] ALTER COLUMN [nickname] nvarchar(100) NOT NULL;--> statement-breakpoint
ALTER TABLE [users] ALTER COLUMN [unique_code] nvarchar(32) NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX [IDX_users_unique_code] ON [users] ([unique_code]);--> statement-breakpoint
ALTER TABLE [users] ADD CONSTRAINT [UQ_users_unique_code] UNIQUE ([unique_code]);
