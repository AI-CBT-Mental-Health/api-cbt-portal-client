SET NOCOUNT ON;
SELECT COUNT(*) AS c1 FROM dbo.deletion_requests WHERE scheduled_deletion_at <= '2026-10-23T10:00:00.000Z';
SELECT COUNT(*) AS c2 FROM dbo.deletion_requests WHERE scheduled_deletion_at <= '2026-10-23T10:00:00.000';
