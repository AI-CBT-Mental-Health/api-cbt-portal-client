-- Only repair known system-generated text, preserving user-authored content.
UPDATE [alerts] SET [title] = N'Cảnh báo khủng hoảng từ nội dung bệnh nhân' WHERE [title] = N'Canh bao khung hoang tu noi dung benh nhan';
--> statement-breakpoint
UPDATE [alerts] SET [title] = N'Cảnh báo khủng hoảng phát hiện trong ghi chú nhân viên' WHERE [title] = N'Canh bao khung hoang phat hien trong ghi chu nhan vien';
--> statement-breakpoint
UPDATE [alerts] SET [description] = REPLACE(REPLACE(REPLACE([description], N'Phat hien ', N'Phát hiện '), N' tu khoa rui ro', N' từ khóa rủi ro'), N', chan noi dung ngay', N', chặn nội dung ngay') WHERE [type] IN ('crisis', 'chat_risk') AND [description] LIKE N'Phat hien [0-9]% tu khoa rui ro%';
--> statement-breakpoint
UPDATE [therapy_sessions] SET [title] = N'Buổi hẹn lần đầu (AI đề xuất)' WHERE [title] = N'Buoi hen lan dau (AI-de xuat)';
