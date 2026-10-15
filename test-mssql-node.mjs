// Test connect MSSQL tu host bang mssql Node driver (cung thu vien voi TypeORM)
import sql from 'mssql';
import 'dotenv/config';

const cfg = {
  server: 'localhost',
  port: 1437,
  user: 'sa',
  password: process.env.DB_PASSWORD,
  database: 'master',
  options: {
    encrypt: false,
    trustServerCertificate: true,
  },
};

console.log('Config:', { ...cfg, password: `[${cfg.password?.length} chars]` });

try {
  const pool = await sql.connect(cfg);
  console.log('Connected!');
  const r = await pool.request().query('SELECT @@VERSION as v');
  console.log('Result:', r.recordset[0]);
  await pool.close();
} catch (e) {
  console.error('Error:', e.message);
  console.error('Code:', e.code);
}
