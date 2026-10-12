import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { env, isProduction } from '../config/env.js';
import { logger } from '../core/logger/logger.js';
import { ENTITIES } from './entities/index.js';
import { InitialSchema1700000000000 } from './migrations/1700000000000-InitialSchema.js';
import { AddProposedStatusToTherapySessions1746800000000 } from './migrations/1746800000000-AddProposedStatusToTherapySessions.js';
import { MakeQuizQuestionQuizIdNullable } from './migrations/1770000000000-MakeQuizQuestionQuizIdNullable.js';
import { CreateConnectionRequests } from './migrations/1739000000000-CreateConnectionRequests.js';
import { AddRaceGroupToConnectionRequests1750000001000 } from './migrations/1750000001000-AddRaceGroupToConnectionRequests.js';
import { CreateCounselorKeysTable1750000002000 } from './migrations/1750000002000-CreateCounselorKeysTable.js';
import { CreateChatTables1750000000000 as CreateChatTables } from './migrations/1750000000000-CreateChatTables.js';
import { CreateNotificationTables1750000003000 as CreateNotificationTables } from './migrations/1750000003000-CreateNotificationTables.js';
import { CreateRetentionAndArchiveSchema1780000000000 as CreateRetentionAndArchiveSchema } from './migrations/1780000000000-CreateRetentionAndArchiveSchema.js';
import { CreateChatSystemEventsTable1780000000000 as CreateChatSystemEventsTable } from './migrations/1780000000000-CreateChatSystemEventsTable.js';
import { AddImagePublicId1781000000000 } from './migrations/1781000000000-AddImagePublicId.js';
import { AddTerminateFieldsToConnectionRequests1790000000000 } from './migrations/1790000000000-AddTerminateFieldsToConnectionRequests.js';
import { BackfillArticleImageByCategory1800000000000 } from './migrations/1800000000000-BackfillArticleImageByCategory.js';
import { AddTypeToPartners1810000000000 } from './migrations/1810000000000-AddTypeToPartners.js';
import { BackfillCourseImageByCategory1820000000000 } from './migrations/1820000000000-BackfillCourseImageByCategory.js';
import { FixConnectionRequestSchema1830000000000 } from './migrations/1830000000000-FixConnectionRequestSchema.js';
import { FixNotificationAndDeletionSchema1840000000000 } from './migrations/1840000000000-FixNotificationAndDeletionSchema.js';
import { FixNotificationLogsSchema1840000001000 } from './migrations/1840000001000-FixNotificationLogsSchema.js';
import { FixNotificationSchemaLengths1840000002000 } from './migrations/1840000002000-FixNotificationSchemaLengths.js';
import { SnakeNamingStrategy } from './naming-strategy.js';

/**
 * DataSource duy nhat cua toan ung dung.
 *
 * QUY TAC QUAN TRONG:
 * - `synchronize: false` TUYET DOI. Schema chi duoc tao qua migration.
 *   Bat synchronize se khien mat du lieu lam sang khi entity doi.
 * - TypeORM khong doc env `TYPEORM_*` tu dong — moi cau hinh phai explicit.
 * - `null` trong `where` se THROW trong TypeORM 1.x — dung `IsNull()`.
 */
export const AppDataSource = new DataSource({
  type: 'mssql',
  host: env.DB_HOST,
  port: env.DB_PORT,
  username: env.DB_USER,
  password: env.DB_PASSWORD,
  database: env.DB_NAME,

  // Bat hoat dong trong moi truong. Phai chay `npm run migration:run`.
  synchronize: false,
  migrationsRun: false,

  logging: env.DB_LOGGING ? ['query', 'error', 'warn'] : ['error'],

  entities: [...ENTITIES],

  namingStrategy: new SnakeNamingStrategy(),

  options: {
    encrypt: !isProduction,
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

  // Migration phai khai bao TRUOC `initialize()`. TypeORM 1.x chi build
  // `dataSource.migrations` mot lan trong `initialize()` tu `options.migrations`
  // — goi `setOptions({ migrations })` sau do se bi bo qua (CLI migration
  // da gap loi nay: `applied: 0` ma schema khong tao gi).
  migrations: [
    InitialSchema1700000000000,
    MakeQuizQuestionQuizIdNullable,
    CreateConnectionRequests,
    AddProposedStatusToTherapySessions1746800000000,
    AddRaceGroupToConnectionRequests1750000001000,
    CreateCounselorKeysTable1750000002000,
    CreateChatTables,
    CreateNotificationTables,
    CreateRetentionAndArchiveSchema,
    CreateChatSystemEventsTable,
    AddImagePublicId1781000000000,
    AddTerminateFieldsToConnectionRequests1790000000000,
    BackfillArticleImageByCategory1800000000000,
    AddTypeToPartners1810000000000,
    BackfillCourseImageByCategory1820000000000,
    FixConnectionRequestSchema1830000000000,
    FixNotificationAndDeletionSchema1840000000000,
    FixNotificationLogsSchema1840000001000,
    FixNotificationSchemaLengths1840000002000,
  ],
  migrationsTableName: 'migrations',
});

/** Khoi tao DataSource. Dung mot lan duy nhat khi server start. */
export async function initializeDataSource(): Promise<DataSource> {
  if (AppDataSource.isInitialized) {
    return AppDataSource;
  }
  await AppDataSource.initialize();
  logger.info({ entities: ENTITIES.length }, 'Database connected');
  return AppDataSource;
}

/** Dong ket noi. Dung trong shutdown handler. */
export async function closeDataSource(): Promise<void> {
  if (AppDataSource.isInitialized) {
    await AppDataSource.destroy();
    logger.info('Database connection closed');
  }
}

export default AppDataSource;
