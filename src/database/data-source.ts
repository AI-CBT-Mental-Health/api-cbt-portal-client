import { DataSource } from 'typeorm';
import { resolve } from 'node:path';
import { env } from '../config/env.js';
import { ENTITIES } from './entities/index.js';
import { SnakeNamingStrategy } from './naming-strategy.js';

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
    pool: { max: 20, min: 0, idleTimeoutMillis: 30000 },
  },

  // Glob: TypeORM tu dong load moi file .ts/.js trong folder migrations/.
  // Khi `npm run migration:generate TenMoi` tao file moi, khong can sua
  // data-source.ts — TypeORM tu pick up qua pattern nay.
  migrations: [resolve(import.meta.dirname, 'migrations/*.{ts,js}')],
  migrationsTableName: 'migrations',
});

export default AppDataSource;
