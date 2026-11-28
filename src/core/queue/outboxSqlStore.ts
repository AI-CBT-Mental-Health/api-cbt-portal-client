import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Db } from '../../database/db.js';
import { rawRows } from '../../database/drizzle/mssqlResult.js';
import type { OutboxEvent, OutboxStore } from './outbox.js';

const CLAIM_LEASE_SECONDS = 300;
const MAX_DISPATCH_ATTEMPTS = 8;

// Worker-only contract: the additive outbox schema must be reviewed before enabling it.
export function createSqlOutboxStore(db: Db): OutboxStore {
  return {
    async claimPending(limit) {
      if (!Number.isInteger(limit) || limit < 1 || limit > 1000) {
        throw new Error('INVALID_OUTBOX_BATCH_SIZE');
      }
      const token = randomUUID();
      const result = await db.transaction(
        (tx) =>
          tx.execute(sql`
        ;WITH pending AS (
          SELECT TOP (${limit}) * FROM outbox_events WITH (UPDLOCK, READPAST, ROWLOCK)
          WHERE (status = 'pending' AND (next_attempt_at IS NULL OR next_attempt_at <= SYSUTCDATETIME()))
             OR (status = 'processing' AND lease_expires_at <= SYSUTCDATETIME())
          ORDER BY created_at, id
        )
        UPDATE pending
        SET status = 'processing', claim_token = ${token},
            lease_expires_at = DATEADD(SECOND, ${CLAIM_LEASE_SECONDS}, SYSUTCDATETIME())
        OUTPUT inserted.id, inserted.event_type AS eventType, inserted.aggregate_id AS aggregateId,
               inserted.attempts, inserted.claim_token AS claimToken
      `),
        { isolationLevel: 'read committed' },
      );
      return rawRows<OutboxEvent>(result);
    },
    async markDispatched(id, claimToken) {
      await db.execute(sql`
        UPDATE outbox_events SET status = 'dispatched', claim_token = NULL, lease_expires_at = NULL
        WHERE id = ${id} AND status = 'processing' AND claim_token = ${claimToken}
      `);
    },
    async recordFailure(id, _error, attempts, claimToken) {
      const delaySeconds = Math.min(3600, 2 ** Math.min(attempts, 10));
      const status = attempts >= MAX_DISPATCH_ATTEMPTS ? 'failed' : 'pending';
      await db.execute(sql`
        UPDATE outbox_events
        SET status = ${status}, attempts = ${attempts},
            next_attempt_at = DATEADD(SECOND, ${delaySeconds}, SYSUTCDATETIME()),
            claim_token = NULL, lease_expires_at = NULL
        WHERE id = ${id} AND status = 'processing' AND claim_token = ${claimToken}
      `);
    },
  };
}
