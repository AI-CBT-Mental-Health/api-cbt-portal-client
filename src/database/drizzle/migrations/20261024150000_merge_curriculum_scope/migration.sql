-- Phase E — Gop 2 he khoa hoc ve 1 bang `treatment_curricula`.
--
-- Muc dich:
--   1. Bo bang `curriculum_templates` — du lieu chuyen thanh `treatment_curricula`
--      voi `scope='global'` (kho chung do admin soan).
--   2. Gop cac cot marketing (`price`, `level`, `outcomes`, `image`, `featured`,
--      `subtitle`, `price_label`, `original_price`, `category`, `duration_label`,
--      `certificate`, `marketing_counselor_id`) vao `treatment_curricula` de
--      landing page doc tu cung 1 bang.
--
-- Ly do gop:
--   - `treatment_curricula` (lam sang) va `courses` (marketing) la 2 he du
--     song song khong lien quan — moi he la 1 vong doi rieng.
--   - Bay ghi "kho chung / kho cua toi" da duoc gop bang cot `scope`
--     (`global` / `personal`) trong `treatment_curricula`.
--   - Landing page can `price`/`image`/`outcomes` de hien thi; gop vao mot bang
--     giup admin chi quan ly 1 noi.
--
-- Cot moi:
--   - `is_listing` — danh dau khoa hoc "landing" (marketing) de phan biet voi
--     khoa hoc lam sang. `scope='global'` + `is_listing=0` la kho chung lam
--     sang; `scope='global'` + `is_listing=1` la chuong trinh landing page.
--   - `CK_tc_price` — gia khong am.
--
-- Luu y khi apply: `--> statement-breakpoint` la directive cua Drizzle, KHONG
-- phai cua sqlcmd. Khi chay qua `sqlcmd` phai convert sang `GO` (noi dung file
-- duoc ghi de doc qua `docker cp` + `sqlcmd -f 65001` de giu dung UTF-8).

--------------------------------------------------------------------------------
-- 1. Them cac cot marketing vao `treatment_curricula`.
--------------------------------------------------------------------------------
ALTER TABLE [treatment_curricula] ADD [subtitle] NVARCHAR(500) NULL;
--> statement-breakpoint
ALTER TABLE [treatment_curricula] ADD [image] NVARCHAR(500) NULL;
--> statement-breakpoint
ALTER TABLE [treatment_curricula] ADD [image_public_id] NVARCHAR(200) NULL;
--> statement-breakpoint
ALTER TABLE [treatment_curricula] ADD [price] INT NOT NULL CONSTRAINT [DF_tc_price] DEFAULT 0;
--> statement-breakpoint
ALTER TABLE [treatment_curricula] ADD [price_label] NVARCHAR(100) NULL;
--> statement-breakpoint
ALTER TABLE [treatment_curricula] ADD [original_price] NVARCHAR(100) NULL;
--> statement-breakpoint
ALTER TABLE [treatment_curricula] ADD [category] NVARCHAR(100) NULL;
--> statement-breakpoint
ALTER TABLE [treatment_curricula] ADD [level] NVARCHAR(100) NULL;
--> statement-breakpoint
ALTER TABLE [treatment_curricula] ADD [duration_label] NVARCHAR(100) NULL;
--> statement-breakpoint
ALTER TABLE [treatment_curricula] ADD [outcomes] NTEXT NULL;
--> statement-breakpoint
ALTER TABLE [treatment_curricula] ADD [certificate] BIT NOT NULL CONSTRAINT [DF_tc_certificate] DEFAULT 0;
--> statement-breakpoint
ALTER TABLE [treatment_curricula] ADD [featured] BIT NOT NULL CONSTRAINT [DF_tc_featured] DEFAULT 0;
--> statement-breakpoint
ALTER TABLE [treatment_curricula] ADD [marketing_counselor_id] NVARCHAR(64) NULL;
--> statement-breakpoint
ALTER TABLE [treatment_curricula] ADD [is_listing] BIT NOT NULL CONSTRAINT [DF_tc_is_listing] DEFAULT 0;
--> statement-breakpoint
ALTER TABLE [treatment_curricula] ADD CONSTRAINT [CK_tc_price] CHECK ([price]>=(0));
--> statement-breakpoint

--------------------------------------------------------------------------------
-- 2. Chuyen du lieu `curriculum_templates` -> `treatment_curricula` (scope=global).
--
-- Mapping:
--   curriculum_templates.name           -> treatment_curricula.title
--   curriculum_templates.description    -> treatment_curricula.summary
--   curriculum_templates.short_title    -> treatment_curricula.short_title
--   curriculum_templates.session_count  -> treatment_curricula.session_count
--   curriculum_templates.session_duration_min -> session_duration_min
--   curriculum_templates.techniques     -> treatment_curricula.techniques (JSON)
--   curriculum_templates.target_*       -> treatment_curricula.target_* (JSON)
--   curriculum_templates.source         -> treatment_curricula.source
--
-- `is_listing=0` — day la kho chung lam sang (bac si clone ve kho cua minh).
--------------------------------------------------------------------------------
INSERT INTO [treatment_curricula] (
    [id], [created_at], [updated_at], [title], [short_title], [summary],
    [target_specialty], [min_severity], [max_severity], [population_suitability],
    [session_count], [session_duration_min], [format], [techniques], [source],
    [template_id], [author_counselor_id], [scope], [is_listing],
    [price], [certificate], [featured]
)
SELECT
    [id], GETDATE(), GETDATE(), [name], [short_title], [description],
    [target_specialty], [min_severity], [max_severity], [population_suitability],
    [session_count], [session_duration_min], 'video', [techniques], [source],
    NULL, NULL, 'global', 0,
    0, 0, 0
FROM [curriculum_templates] WHERE [deleted_at] IS NULL;
--> statement-breakpoint

--------------------------------------------------------------------------------
-- 3. Chuyen du lieu `courses` (marketing) -> `treatment_curricula` (scope=global).
--
-- `courses` KHONG co danh sach buoi chi tiet — chi co so `session_count`.
-- `short_title` cat ngan 255 ky tu de khong tran duong bien `short_title`.
-- `is_listing=1` — day la chuong trinh hien thi tren landing page.
--------------------------------------------------------------------------------
INSERT INTO [treatment_curricula] (
    [id], [created_at], [updated_at], [title], [subtitle], [short_title], [summary],
    [image], [image_public_id], [price], [price_label], [original_price],
    [category], [level], [duration_label], [outcomes], [certificate], [featured],
    [marketing_counselor_id], [is_listing],
    [target_specialty], [min_severity], [max_severity], [population_suitability],
    [session_count], [session_duration_min], [format], [techniques], [source],
    [template_id], [author_counselor_id], [scope]
)
SELECT
    [id], GETDATE(), GETDATE(), [title], [subtitle], LEFT([title], 255), [description],
    [image], [image_public_id], [price], [price_label], [original_price],
    [category], [level], [duration], [outcomes], [certificate], [featured],
    [counselor_id], 1,
    N'[]', 'mild', 'severe', N'[]',
    ISNULL([sessions], 1), 50, 'video', N'[]', N'landing',
    NULL, NULL, 'global'
FROM [courses] WHERE [deleted_at] IS NULL;
--> statement-breakpoint

--------------------------------------------------------------------------------
-- 4. Tao `curriculum_sessions` cho du lieu chuyen tu `curriculum_templates`.
--
-- `curriculum_templates.sessions` la JSON array trong 1 cot ntext nen phai tach
-- bang OPENJSON. Moi phan tu co shape:
--   { number, title, durationMin, objectives: string[], agenda: [{item, minutes}] }
--
-- `objectives`/`agenda` giu dang JSON de giong `curriculum_sessions` (ntext).
--------------------------------------------------------------------------------
INSERT INTO [curriculum_sessions] (
    [id], [created_at], [updated_at], [curriculum_id], [number], [title],
    [duration_min], [objectives], [agenda]
)
SELECT
    CONCAT('cs-', t.[id], '-', s.[number]),
    GETDATE(), GETDATE(),
    t.[id],
    s.[number],
    COALESCE(NULLIF(s.[title], ''), CONCAT('Buoi ', s.[number])),
    COALESCE(s.[durationMin], t.[session_duration_min]),
    ISNULL(s.[objectives], N'[]'),
    ISNULL(s.[agenda], N'[]')
FROM [curriculum_templates] t
CROSS APPLY OPENJSON(ISNULL(t.[sessions], N'[]')) WITH (
    [number] INT '$.number',
    [title] NVARCHAR(500) '$.title',
    [durationMin] INT '$.durationMin',
    [objectives] NVARCHAR(MAX) '$.objectives' AS JSON,
    [agenda] NVARCHAR(MAX) '$.agenda' AS JSON
) s
WHERE t.[deleted_at] IS NULL;
--> statement-breakpoint

--------------------------------------------------------------------------------
-- 5. Tao `curriculum_sessions` cho du lieu chuyen tu `courses` (landing).
--
-- `courses` chi co `session_count` — sinh buoi hoc generic de landing page
-- van co danh sach buoi hien thi duoc. `TOP (...) ROW_NUMBER()` sinh du so
-- 1..N ma khong can recursive CTE (recursive CTE khong cho phep aggregate
-- trong phan de quy).
--------------------------------------------------------------------------------
INSERT INTO [curriculum_sessions] (
    [id], [created_at], [updated_at], [curriculum_id], [number], [title],
    [duration_min], [objectives], [agenda]
)
SELECT
    CONCAT('cs-', c.[id], '-', n.[num]),
    GETDATE(), GETDATE(),
    c.[id],
    n.[num],
    CONCAT('Buoi ', n.[num]),
    50,
    N'[]',
    N'[]'
FROM [courses] c
CROSS APPLY (
    SELECT TOP (ISNULL(c.[sessions], 1)) ROW_NUMBER() OVER (ORDER BY (SELECT NULL)) AS [num]
    FROM sys.all_objects
) n
WHERE c.[deleted_at] IS NULL;
--> statement-breakpoint

--------------------------------------------------------------------------------
-- 6. Xoa bang `curriculum_templates` va `courses`.
--
-- Du lieu da chuyen sang `treatment_curricula` + `curriculum_sessions` o tren.
--------------------------------------------------------------------------------
DROP TABLE [curriculum_templates];
--> statement-breakpoint
DROP TABLE [courses];
