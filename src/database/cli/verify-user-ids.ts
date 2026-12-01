import { sql } from 'drizzle-orm';
import { closeDb, getDb } from '../db.js';
import { rawRows } from '../drizzle/mssqlResult.js';

const db = await getDb();
try {
  const result = await db.execute(
    sql.raw(`
DECLARE @sql nvarchar(max)=N'';
SELECT @sql=@sql+N'SELECT N'''+s.name+N'.'+t.name+N'.'+c.name+N''' AS location,COUNT_BIG(*) AS legacy_references FROM '+QUOTENAME(s.name)+N'.'+QUOTENAME(t.name)+N' t WHERE EXISTS(SELECT 1 FROM dbo.users u WHERE u.legacy_user_id IS NOT NULL AND CHARINDEX(u.legacy_user_id,CONVERT(nvarchar(max),t.'+QUOTENAME(c.name)+N'))>0) HAVING COUNT_BIG(*)>0 UNION ALL '
FROM sys.tables t JOIN sys.schemas s ON s.schema_id=t.schema_id JOIN sys.columns c ON c.object_id=t.object_id JOIN sys.types ty ON ty.user_type_id=c.user_type_id
WHERE s.name='dbo' AND ty.name IN ('nvarchar','varchar','ntext','text') AND c.name<>'legacy_user_id';
SET @sql=LEFT(@sql,LEN(@sql)-10);
EXEC sp_executesql @sql;
`),
  );
  console.log(JSON.stringify(rawRows(result), null, 2));
} finally {
  await closeDb();
}
