import 'reflect-metadata';
import 'dotenv/config';
import { DataSource } from 'typeorm';
import { env } from '../config/env.js';
import { ENTITIES } from './entities/index.js';
import { SnakeNamingStrategy } from './naming-strategy.js';
import { RefactorRelationHelpersAndEntities1792094511887 } from './migrations/1792094511887-RefactorRelationHelpersAndEntities.js';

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
 * - Moi migration MOI phai:
 *     1) import class o day (dung alias neu ten class dai)
 *     2) add class (hoac alias) vao mang `migrations` ben duoi
 *   `verify-migrations.ts` se fail-fast neu quen.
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

  // Migration files: list TUNG class da import (khong dung glob string).
  // Ly do: `verify-migrations.ts` check class name co trong mang de dam bao
  // khong bi bo sot khi them migration moi. Glob string se pass check nhung
  // runtime co the khong load duoc (TypeORM 1.x + tsx).
  migrations: [RefactorRelationHelpersAndEntities1792094511887],
  migrationsTableName: 'migrations',
});

export default AppDataSource;
