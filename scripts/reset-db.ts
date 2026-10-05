/**
 * Reset database dev: DROP + CREATE `cbt_portal`.
 *
 * Cần khi migration fail giữa chừng và để lại bảng dở dang
 * (SQL Server 1750 "There is already an object named ...").
 *
 * Dùng: npx tsx scripts/reset-db.ts
 * Cảnh báo: XOA TOAN BO DU LIEU trong DB dev.
 */
import 'dotenv/config';
import { AppDataSource } from '../src/database/data-source.js';

async function main(): Promise<void> {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('KHONG reset database o production');
  }

  const dbName = process.env.DB_NAME ?? 'cbt_portal';
  const ds = await AppDataSource.initialize();

  // ALTER DATABASE phai chay ngoai DB dang reset, nen dung connection rieng.
  const { DataSource } = await import('typeorm');
  const admin = new DataSource({
    type: 'mssql',
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT ?? 1433),
    username: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: 'master',
    options: { encrypt: false, trustServerCertificate: true },
  });
  await admin.initialize();

  console.log(`Xoa database [${dbName}]...`);
  await admin.query(
    `IF DB_ID('${dbName}') IS NOT NULL BEGIN ` +
      `ALTER DATABASE [${dbName}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; ` +
      `DROP DATABASE [${dbName}]; END`,
  );
  await admin.query(`CREATE DATABASE [${dbName}]`);
  console.log(`Da tao lai [${dbName}]. Chay lai: npm run migration:run`);

  await admin.destroy();
  await ds.destroy();
}

main().catch((error: unknown) => {
  console.error('LOI:', error);
  process.exit(1);
});
