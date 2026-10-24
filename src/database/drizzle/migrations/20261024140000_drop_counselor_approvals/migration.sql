-- Thu hoi bang `counselor_approvals` (Phase D).
--
-- Ly do: bang nay duoc tao de luu trang thai duyet cua counselor nhung
--   (1) 0 dong du lieu da xac nhan,
--   (2) 0 dong code trong project doc/ghi bang nay,
--   (3) `connection_requests` da mang day du thong tin review
--       (`origin`, `reviewed_by`, `reviewed_at`, `review_note`) va la noi
--       duy nhat cua luong duyet cua supervisor.
--
-- Giu lai bang se tao hai noi su that trung lap cho cung mot trang thai,
-- va moi lan them cot lai phai nho dong bo hai noi.

ALTER TABLE [counselor_approvals] DROP CONSTRAINT [CK_ca_status];
--> statement-breakpoint
DROP INDEX [IDX_85ec890d3899ba391d1f916433] ON [counselor_approvals];
--> statement-breakpoint
ALTER TABLE [counselor_approvals] DROP CONSTRAINT [FK_4ae245d74a17d0cba7813505819];
--> statement-breakpoint
DROP TABLE [counselor_approvals];
