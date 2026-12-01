DECLARE @old nvarchar(64),@new nvarchar(64);
DECLARE user_routes CURSOR LOCAL FAST_FORWARD FOR SELECT legacy_user_id,id FROM dbo.users WHERE legacy_user_id IS NOT NULL;
OPEN user_routes;
FETCH NEXT FROM user_routes INTO @old,@new;
WHILE @@FETCH_STATUS=0 BEGIN
 UPDATE dbo.notification_logs SET context=REPLACE(CONVERT(nvarchar(max),context),@old,@new) WHERE CHARINDEX(@old,CONVERT(nvarchar(max),context))>0;
 FETCH NEXT FROM user_routes INTO @old,@new;
END
CLOSE user_routes;
DEALLOCATE user_routes;
