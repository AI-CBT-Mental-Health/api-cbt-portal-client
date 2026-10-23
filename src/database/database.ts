import 'reflect-metadata';
import type { DataSource } from 'typeorm';
import { logger } from '../core/logger/logger.js';
import AppDataSourceImport from './data-source.js';

// data-source.ts chi export default (de TypeORM CLI 1.x chi nhin thay 1
// export). O day ta wrap thanh named export cho cac module runtime.
export const AppDataSource = AppDataSourceImport;

/** Khoi tao DataSource. Dung mot lan duy nhat khi server start. */
export async function initializeDataSource(): Promise<DataSource> {
  if (AppDataSource.isInitialized) {
    return AppDataSource;
  }
  await AppDataSource.initialize();
  logger.info('Database connected');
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
