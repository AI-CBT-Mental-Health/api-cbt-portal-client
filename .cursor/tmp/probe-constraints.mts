import { sql } from 'drizzle-orm';
import { getDbSync, closeDb } from '../../src/database/db.js';
import { rawRows } from '../../src/database/drizzle/index.js';
const db = getDbSync();
const r = await db.execute(sql.raw(`SELECT OBJECT_SCHEMA_NAME(parent_object_id)+'.'+OBJECT_NAME(parent_object_id) t, name, definition FROM sys.check_constraints ORDER BY 1`));
for (const x of rawRows<any>(r)) console.log(x.t, x.name, x.definition);
const f = await db.execute(sql.raw(`SELECT OBJECT_NAME(fk.parent_object_id) t, c.name col, OBJECT_NAME(fk.referenced_object_id) ref FROM sys.foreign_keys fk JOIN sys.foreign_key_columns fc ON fc.constraint_object_id=fk.object_id JOIN sys.columns c ON c.object_id=fc.parent_object_id AND c.column_id=fc.parent_column_id ORDER BY 1`));
for (const x of rawRows<any>(f)) console.log('FK', x.t, x.col, '->', x.ref);
await closeDb();
