SET NOCOUNT ON;
SELECT COUNT(*) AS policies FROM dbo.data_retention_policies;
SELECT id, name, timestamp FROM dbo.migrations ORDER BY timestamp;
