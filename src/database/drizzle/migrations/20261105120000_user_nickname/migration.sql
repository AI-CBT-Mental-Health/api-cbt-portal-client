-- Biệt danh (nickname) cho user — nullable, dùng trong hộp chat & danh sách client.
--
-- NULL = chưa đặt → hiển thị tên thật (đã mask) hoặc alias tuỳ vai trò.
-- Trong hộp chat, tên pháp lý KHÔNG bao giờ hiển thị — chỉ biệt danh.
ALTER TABLE [users] ADD [nickname] nvarchar(100);
