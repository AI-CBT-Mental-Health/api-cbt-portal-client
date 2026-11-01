import { sql } from 'drizzle-orm';
import { getDbSync, closeDb } from '../../src/database/db.js';
import { rawRows } from '../../src/database/drizzle/index.js';
const db = getDbSync();
const r = await db.execute(sql.raw(`SELECT s.name AS sch, t.name AS tbl, SUM(p.rows) AS cnt FROM sys.tables t JOIN sys.schemas s ON s.schema_id=t.schema_id JOIN sys.partitions p ON p.object_id=t.object_id AND p.index_id IN (0,1) GROUP BY s.name, t.name ORDER BY s.name, t.name`));
const rows = rawRows<{sch:string;tbl:string;cnt:number}>(r);
for (const x of rows) console.log(x.sch.padEnd(8), x.tbl.padEnd(32), x.cnt);
console.log('TOTAL TABLES', rows.length, 'EMPTY', rows.filter(x=>Number(x.cnt)===0).length);
await closeDb();
