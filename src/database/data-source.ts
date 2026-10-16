import { DataSource } from 'typeorm';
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

  migrations: [],  // rỗng - sẽ tự generate
  migrationsTableName: 'migrations',
});

export default AppDataSource;