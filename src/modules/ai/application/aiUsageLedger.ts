import { sql } from 'drizzle-orm';
import { getDbSync } from '../../../database/db.js';

export interface AiUsageEntry {
  reservationId: string;
  feature: string;
  userId?: string;
  model?: string;
  reservedVnd: number;
  chargedVnd: number;
  estimated: boolean;
  status: 'completed' | 'failed';
}

export async function readAiUsageSummary(): Promise<{
  costMonthVnd: number;
  callCount: number;
  estimatedCalls: number;
}> {
  const since = new Date();
  since.setUTCDate(1);
  since.setUTCHours(0, 0, 0, 0);
  const result = await getDbSync().execute(sql`
    SELECT COALESCE(SUM(CAST([charged_vnd] AS bigint)), 0) AS [costMonthVnd],
      COUNT(*) AS [callCount],
      COALESCE(SUM(CASE WHEN [estimated] = 1 THEN 1 ELSE 0 END), 0) AS [estimatedCalls]
    FROM [ai_usage_ledger] WHERE [created_at] >= ${since.toISOString()}
  `);
  const row = result.recordset[0];
  return {
    costMonthVnd: Number(row?.costMonthVnd ?? 0),
    callCount: Number(row?.callCount ?? 0),
    estimatedCalls: Number(row?.estimatedCalls ?? 0),
  };
}

export async function writeAiUsage(entry: AiUsageEntry): Promise<void> {
  await getDbSync().execute(sql`
    INSERT INTO [ai_usage_ledger]
      ([reservation_id], [feature], [user_id], [model], [reserved_vnd], [charged_vnd], [estimated], [status])
    SELECT ${entry.reservationId}, ${entry.feature}, ${entry.userId ?? null}, ${entry.model ?? null},
      ${Math.ceil(entry.reservedVnd)}, ${Math.ceil(entry.chargedVnd)}, ${entry.estimated}, ${entry.status}
    WHERE NOT EXISTS (
      SELECT 1 FROM [ai_usage_ledger] WITH (UPDLOCK, HOLDLOCK)
      WHERE [reservation_id] = ${entry.reservationId}
    )
  `);
}
