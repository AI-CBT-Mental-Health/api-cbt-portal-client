ALTER TABLE [dbo].[users] ADD [legacy_user_id] nvarchar(64);
--> statement-breakpoint
SET XACT_ABORT ON;
BEGIN TRY
BEGIN TRANSACTION;
CREATE TABLE #UserMap (old_id nvarchar(64) COLLATE DATABASE_DEFAULT PRIMARY KEY, new_id nvarchar(64) COLLATE DATABASE_DEFAULT NOT NULL UNIQUE);
INSERT #UserMap(old_id,new_id)
SELECT id,
 LOWER('019b76da-a800-7' + SUBSTRING(h,14,3) + '-' +
 SUBSTRING('89ab', (CONVERT(int, CONVERT(varbinary(1), SUBSTRING(h,17,2),2)) / 16) % 4 + 1,1) + SUBSTRING(h,18,3) + '-' + SUBSTRING(h,21,12))
FROM dbo.users
CROSS APPLY (SELECT CONVERT(varchar(64),HASHBYTES('SHA2_256',CONVERT(varchar(200),'cbt:user:v7:'+id)),2) AS h) hash
WHERE NOT (LEN(id)=36 AND SUBSTRING(id,15,1)='7' AND SUBSTRING(id,20,1) IN ('8','9','a','b') AND TRY_CONVERT(uniqueidentifier,id) IS NOT NULL);

-- Preserve original authenticated-data identity for local encrypted key vaults.
UPDATE u SET legacy_user_id=m.old_id FROM dbo.users u JOIN #UserMap m ON u.id=m.old_id;

-- Discover every constraint touching a changed textual column, including references
-- to non-user entities whose IDs contain a legacy user ID.
CREATE TABLE #Constraints (schema_name sysname, table_name sysname, constraint_name sysname, was_disabled bit, was_untrusted bit);
INSERT #Constraints SELECT OBJECT_SCHEMA_NAME(parent_object_id), OBJECT_NAME(parent_object_id), name,is_disabled,is_not_trusted FROM sys.foreign_keys;
DECLARE @schema sysname,@table sysname,@constraint sysname,@disabled bit,@untrusted bit,@sql nvarchar(max);
DECLARE constraints_off CURSOR LOCAL FAST_FORWARD FOR SELECT schema_name,table_name,constraint_name FROM #Constraints WHERE was_disabled=0;
OPEN constraints_off;
FETCH NEXT FROM constraints_off INTO @schema,@table,@constraint;
WHILE @@FETCH_STATUS=0 BEGIN
 SET @sql=N'ALTER TABLE '+QUOTENAME(@schema)+'.'+QUOTENAME(@table)+' NOCHECK CONSTRAINT '+QUOTENAME(@constraint);
 EXEC sp_executesql @sql;
 FETCH NEXT FROM constraints_off INTO @schema,@table,@constraint;
END
CLOSE constraints_off; DEALLOCATE constraints_off;

-- Match exact scalar IDs, quoted JSON IDs and user IDs inside persisted routes.
-- Legacy archive column deliberately stays unchanged; encrypted bytes stay unchanged.
DECLARE @column sysname,@old nvarchar(64),@new nvarchar(64);
DECLARE columns_to_update CURSOR LOCAL FAST_FORWARD FOR
SELECT s.name,t.name,c.name FROM sys.tables t JOIN sys.schemas s ON s.schema_id=t.schema_id JOIN sys.columns c ON c.object_id=t.object_id JOIN sys.types ty ON ty.user_type_id=c.user_type_id
WHERE t.is_ms_shipped=0 AND s.name='dbo' AND ty.name IN ('nvarchar','varchar','ntext','text') AND c.is_computed=0 AND c.name<>'legacy_user_id';
OPEN columns_to_update;
FETCH NEXT FROM columns_to_update INTO @schema,@table,@column;
WHILE @@FETCH_STATUS=0 BEGIN
 SET @sql=N'UPDATE t SET '+QUOTENAME(@column)+'=m.new_id FROM '+QUOTENAME(@schema)+'.'+QUOTENAME(@table)+' t JOIN #UserMap m ON CONVERT(nvarchar(max),t.'+QUOTENAME(@column)+')=m.old_id';
 EXEC sp_executesql @sql;
 DECLARE mappings CURSOR LOCAL FAST_FORWARD FOR SELECT old_id,new_id FROM #UserMap;
 OPEN mappings; FETCH NEXT FROM mappings INTO @old,@new;
 WHILE @@FETCH_STATUS=0 BEGIN
 SET @sql=N'UPDATE '+QUOTENAME(@schema)+'.'+QUOTENAME(@table)+' SET '+QUOTENAME(@column)+'=REPLACE(REPLACE(REPLACE(CONVERT(nvarchar(max),'+QUOTENAME(@column)+'),N''"''+@old+N''"'',N''"''+@new+N''"''),N''/''+@old+N''/'',N''/''+@new+N''/''),N''/''+@old+N''"'',N''/''+@new+N''"'') WHERE CONVERT(nvarchar(max),'+QUOTENAME(@column)+') LIKE N''%''+@old+N''%''';
 EXEC sp_executesql @sql,N'@old nvarchar(64),@new nvarchar(64)',@old,@new;
 IF @column='id' OR RIGHT(@column,3)='_id' OR @column IN ('action_url','target_url') BEGIN
 SET @sql=N'UPDATE '+QUOTENAME(@schema)+'.'+QUOTENAME(@table)+' SET '+QUOTENAME(@column)+'=REPLACE(CONVERT(nvarchar(max),'+QUOTENAME(@column)+'),@old,@new) WHERE CONVERT(nvarchar(max),'+QUOTENAME(@column)+') LIKE N''%''+@old+N''%''';
 EXEC sp_executesql @sql,N'@old nvarchar(64),@new nvarchar(64)',@old,@new;
 END
 FETCH NEXT FROM mappings INTO @old,@new;
 END
 CLOSE mappings; DEALLOCATE mappings;
 FETCH NEXT FROM columns_to_update INTO @schema,@table,@column;
END
CLOSE columns_to_update; DEALLOCATE columns_to_update;

DECLARE constraints_on CURSOR LOCAL FAST_FORWARD FOR SELECT schema_name,table_name,constraint_name,was_untrusted FROM #Constraints WHERE was_disabled=0;
OPEN constraints_on; FETCH NEXT FROM constraints_on INTO @schema,@table,@constraint,@untrusted;
WHILE @@FETCH_STATUS=0 BEGIN
 SET @sql=N'ALTER TABLE '+QUOTENAME(@schema)+'.'+QUOTENAME(@table)+CASE WHEN @untrusted=0 THEN N' WITH CHECK CHECK CONSTRAINT ' ELSE N' CHECK CONSTRAINT ' END+QUOTENAME(@constraint);
 EXEC sp_executesql @sql;
 FETCH NEXT FROM constraints_on INTO @schema,@table,@constraint,@untrusted;
END
CLOSE constraints_on; DEALLOCATE constraints_on;
IF EXISTS(SELECT 1 FROM dbo.users WHERE LEN(id)<>36 OR SUBSTRING(id,15,1)<>'7' OR SUBSTRING(id,20,1) NOT IN ('8','9','a','b') OR TRY_CONVERT(uniqueidentifier,id) IS NULL)
 THROW 51000,'User UUID v7 migration verification failed',1;
DROP TABLE #Constraints;
DROP TABLE #UserMap;
COMMIT;
END TRY
BEGIN CATCH
IF @@TRANCOUNT>0 ROLLBACK;
THROW;
END CATCH;
