/**
 * List latest alerts of given type.
 * Usage: tsx scripts/demo-list-alerts.ts [type]
 */
import 'dotenv/config';
import 'reflect-metadata';
import { AppDataSource } from '../src/database/data-source.js';
import { Alert } from '../src/database/entities/Alert.js';

async function main(): Promise<void> {
  const type = process.argv[2];
  const ds = AppDataSource;
  await ds.initialize();
  const qb = ds
    .getRepository(Alert)
    .createQueryBuilder('a')
    .orderBy('a.triggered_at', 'DESC')
    .limit(5);
  if (type) qb.where('a.type = :t', { t: type });
  const rows: Alert[] = await qb.getMany();
  console.log(
    JSON.stringify(
      rows.map((a) => ({
        id: a.id,
        type: a.type,
        clientId: a.clientId,
        counselorId: a.counselorId,
        title: a.title,
        description: a.description?.slice(0, 80),
        status: a.status,
        triggeredAt: a.triggeredAt,
      })),
      null,
      2,
    ),
  );
  await ds.destroy();
}

main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
