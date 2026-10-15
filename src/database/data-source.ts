import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { join } from 'node:path';
import { env } from '../config/env.js';
import { ENTITIES } from './entities/index.js';
import { SnakeNamingStrategy } from './naming-strategy.js';

/**
 * DataSource dung cho TypeORM CLI (migration:generate, migration:run,
 * migration:revert). File nay chi export mot bien `AppDataSource` duy nhat
 * de CLI co the load qua `-d src/database/data-source.ts`.
 *
 * Runtime code (server.ts, workers) nen import tu `./database.ts` de co
 * initializeDataSource() + closeDataSource().
 *
 * QUY TAC QUAN TRONG:
 * - `synchronize: false` TUYET DOI. Schema chi duoc tao qua migration.
 * - TypeORM khong doc env `TYPEORM_*` tu dong — moi cau hinh phai explicit.
 * - `null` trong `where` se THROW trong TypeORM 1.x — dung `IsNull()`.
 */
const AppDataSource = new DataSource({
  type: 'mssql',
  host: env.DB_HOST,
  port: env.DB_PORT,
  username: env.DB_USER,
  password: env.DB_PASSWORD,
  database: env.DB_NAME,

  synchronize: false,
  migrationsRun: false,
  logging: env.DB_LOGGING ? ['query', 'error', 'warn'] : ['error'],

  entities: [...ENTITIES],
  namingStrategy: new SnakeNamingStrategy(),

  options: {
    encrypt: false,
    trustServerCertificate: true,
    enableArithAbort: true,
  },

  extra: {
    pool: {
      max: 20,
      min: 0,
      idleTimeoutMillis: 30000,
    },
  },

  // Migration files (relative den thu muc nay). Se duoc TypeORM CLI
  // tu dong nap theo `glob` khi run.
  migrations: [join(import.meta.dirname, 'migrations', '*.ts')],
  migrationsTableName: 'migrations',
});

export default AppDataSource;
