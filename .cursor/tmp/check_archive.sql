SET NOCOUNT ON;
SELECT s.name + '.' + t.name AS tbl
FROM sys.tables t
JOIN sys.schemas s ON t.schema_id = s.schema_id
WHERE s.name = 'archive'
ORDER BY 1;