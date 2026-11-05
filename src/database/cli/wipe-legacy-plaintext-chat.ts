/**
 * chat:wipe-plaintext — xoá plaintext lịch sử chat legacy trong thread `care`.
 *
 * ## Bối cảnh
 *
 * Chat đang chuyển sang mã hoá E2E bắt buộc cho luồng client <-> bác sĩ
 * (`kind = 'care'`). Lịch sử demo cũ vẫn còn plaintext (`chat_messages.body`
 * NOT NULL) → nếu hiển thị lại sẽ vỡ luồng mã hoá (client không giải mã được
 * plaintext trong khi server bắt buộc envelope).
 *
 * Quyết định sản phẩm: **WIPE** plaintext legacy của thread `care`
 * (không hiển thị, không mã hoá lại). Thread `supervision` giữ nguyên hiện trạng.
 *
 * ## An toàn
 *
 * - **DRY-RUN MẶC ĐỊNH.** Không có `--apply` → chỉ in tóm tắt, KHÔNG ghi DB.
 * - `--apply` yêu cầu operator gõ đúng chữ `WIPE` trên **TTY thật**.
 *   Piping (`echo n |`) → abort, không đổi gì.
 * - KHÔNG chạy tự động: chỉ chạy khi operator gõ lệnh.
 * - Không bao giờ in nội dung tin nhắn (chỉ id + timestamp).
 *
 * Lệnh:
 * ```
 * npm run chat:wipe-plaintext                      # dry-run
 * npm run chat:wipe-plaintext -- --apply           # xoá (cần xác nhận TTY)
 * npm run chat:wipe-plaintext -- --thread <id>     # giới hạn 1 thread
 * ```
 */
import 'dotenv/config';
import { createInterface } from 'node:readline/promises';
import { sql, type SQL } from 'drizzle-orm';
import { closeDb, getDbSync, type Db } from '../db.js';
import { rawRows, rowsAffected } from '../drizzle/index.js';
import { logger } from '../../core/logger/logger.js';
import { env } from '../../config/env.js';
import { DrizzleAuditService } from '../../modules/audit/application/DrizzleAuditService.js';

/** Chữ xác nhận duy nhất được chấp nhận (phải khớp CHÍNH XÁC). */
export const CONFIRMATION_WORD = 'WIPE';

/** Số message id gần đây tối đa được in ra (không in nội dung). */
export const RECENT_PREVIEW_LIMIT = 5;

/** Thread kind bị ảnh hưởng bởi script này. */
export const TARGET_KIND = 'care';

/** 1 thread trong phạm vi xoá (kèm số liệu đếm theo thread). */
export interface WipeThreadRow {
  threadId: string;
  /** Số message còn plaintext (`body IS NOT NULL`). */
  messagesWithBody: number;
  /** Số message đã mã hoá (`ciphertext IS NOT NULL`). */
  encryptedMessages: number;
  /** Message mới nhất của thread (id + timestamp) — KHÔNG có nội dung. */
  recent: { id: string; createdAt: string }[];
}

/** Tóm tắt dùng để in ra console (và để test). */
export interface WipeSummary {
  /** Số thread `care` có ít nhất 1 message plaintext (bị ảnh hưởng). */
  threads: number;
  /** Tổng số thread `care` trong phạm vi (kể cả thread đã sạch). */
  threadsInScope: number;
  /** Số message có `body IS NOT NULL` sẽ bị xoá. */
  messagesWithBody: number;
  /** Số message đã mã hoá (không bị đụng tới). */
  encryptedMessages: number;
  /** Tối đa 5 message id + timestamp gần nhất (không có nội dung). */
  recent: { id: string; createdAt: string }[];
}

/**
 * Kiểm tra chuỗi xác nhận.
 *
 * CHẤP NHẬN duy nhất khi khớp CHÍNH XÁC `WIPE` — không trim, không
 * phân biệt hoa thường. `''`, `'wipe'`, `'WIPE '`, `'YES'` đều bị từ chối.
 */
export function assertConfirmation(input: string): boolean {
  return input === CONFIRMATION_WORD;
}

/**
 * Dựng tóm tắt từ các dòng theo thread (hàm thuần — không cần DB/TTY).
 */
export function buildWipeSummary(rows: WipeThreadRow[]): WipeSummary {
  const recent = rows
    .flatMap((row) => row.recent)
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0))
    .slice(0, RECENT_PREVIEW_LIMIT);

  return {
    threads: rows.filter((row) => row.messagesWithBody > 0).length,
    threadsInScope: rows.length,
    messagesWithBody: rows.reduce((sum, row) => sum + row.messagesWithBody, 0),
    encryptedMessages: rows.reduce((sum, row) => sum + row.encryptedMessages, 0),
    recent,
  };
}

/** Kết quả đọc từ DB (row thô của driver mssql). */
interface RawCountRow {
  thread_id: string;
  messages_with_body: number | string;
  encrypted_messages: number | string;
}

interface RawRecentRow {
  id: string;
  thread_id: string;
  created_at: Date | string;
}

/** Chuẩn hoá timestamp về ISO string (driver trả `Date` cho datetime2). */
function toIso(value: Date | string): string {
  if (value instanceof Date) return value.toISOString();
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? String(value) : parsed.toISOString();
}

/** Điều kiện giới hạn theo 1 thread (nếu operator truyền `--thread`). */
function threadFilter(threadId: string | undefined): SQL {
  return threadId ? sql` AND ct.id = ${threadId}` : sql``;
}

/** Đọc số liệu theo thread (chỉ đếm, KHÔNG đọc nội dung tin nhắn). */
async function readThreadCounts(
  db: Db,
  threadId: string | undefined,
): Promise<WipeThreadRow[]> {
  const result = await db.execute(sql`
    SELECT cm.thread_id,
           SUM(CASE WHEN cm.body IS NOT NULL THEN 1 ELSE 0 END) AS messages_with_body,
           SUM(CASE WHEN cm.ciphertext IS NOT NULL THEN 1 ELSE 0 END) AS encrypted_messages
      FROM chat_messages AS cm
      INNER JOIN chat_threads AS ct ON ct.id = cm.thread_id
     WHERE ct.kind = ${TARGET_KIND}
     GROUP BY cm.thread_id
  `);

  const rows = rawRows<RawCountRow>(result).map((row) => ({
    threadId: String(row.thread_id),
    messagesWithBody: Number(row.messages_with_body ?? 0),
    encryptedMessages: Number(row.encrypted_messages ?? 0),
    recent: [],
  }));

  if (threadId) {
    return rows.filter((row) => row.threadId === threadId);
  }
  return rows;
}

/** Đọc tối đa 5 message plaintext gần nhất (id + timestamp, KHÔNG nội dung). */
async function readRecentAffected(
  db: Db,
  threadId: string | undefined,
): Promise<{ id: string; threadId: string; createdAt: string }[]> {
  const result = await db.execute(sql`
    SELECT TOP ${sql.raw(String(RECENT_PREVIEW_LIMIT))} cm.id, cm.thread_id, cm.created_at
      FROM chat_messages AS cm
      INNER JOIN chat_threads AS ct ON ct.id = cm.thread_id
     WHERE ct.kind = ${TARGET_KIND}
       AND cm.body IS NOT NULL
       ${threadFilter(threadId)}
     ORDER BY cm.created_at DESC
  `);

  return rawRows<RawRecentRow>(result).map((row) => ({
    id: String(row.id),
    threadId: String(row.thread_id),
    createdAt: toIso(row.created_at),
  }));
}

/** Gộp số liệu + preview gần nhất thành các dòng theo thread. */
async function collectRows(
  db: Db,
  threadId: string | undefined,
): Promise<WipeThreadRow[]> {
  const rows = await readThreadCounts(db, threadId);
  const recent = await readRecentAffected(db, threadId);

  for (const item of recent) {
    const row = rows.find((r) => r.threadId === item.threadId);
    if (row) row.recent.push({ id: item.id, createdAt: item.createdAt });
  }
  return rows;
}

/** In tóm tắt ra console (tiếng Việt, KHÔNG có nội dung tin nhắn). */
function printSummary(summary: WipeSummary, scopeLabel: string, mode: 'DRY-RUN' | 'APPLY') {
  console.log('');
  console.log('=== XOÁ PLAINTEXT CHAT LEGACY (thread `care`) ===');
  console.log(`  Chế độ:        ${mode}`);
  console.log(`  Phạm vi:       ${scopeLabel}`);
  console.log(`  Threads bị ảnh hưởng: ${summary.threads}`);
  console.log(`  Threads trong phạm vi: ${summary.threadsInScope}`);
  console.log(`  Messages còn plaintext (body NOT NULL): ${summary.messagesWithBody}`);
  console.log(`  Messages đã mã hoá (ciphertext NOT NULL): ${summary.encryptedMessages}`);
  console.log(`  ${RECENT_PREVIEW_LIMIT} message gần nhất bị ảnh hưởng (id + timestamp):`);
  if (summary.recent.length === 0) {
    console.log('    (không có)');
  }
  for (const item of summary.recent) {
    console.log(`    - ${item.id}  ${item.createdAt}`);
  }
  console.log('');
}

/** Đọc 1 dòng từ stdin (chỉ dùng khi stdin là TTY). */
async function readConfirmation(): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await rl.question(`Nhập "${CONFIRMATION_WORD}" để xác nhận xoá: `);
  } finally {
    rl.close();
  }
}

/**
 * Xoá plaintext trong thread `care` bằng MỘT statement UPDATE + JOIN.
 *
 * KHÔNG đụng tới: `ciphertext`, `signature`, `nonce`, `sender_pubkey_id`,
 * `read_at`, `chat_system_events`, và mọi thread `supervision`.
 */
async function wipeMessages(db: Db, threadId: string | undefined): Promise<number> {
  const result = await db.execute(sql`
    UPDATE cm
       SET body = NULL,
           updated_at = GETDATE()
      FROM chat_messages AS cm
      INNER JOIN chat_threads AS ct ON ct.id = cm.thread_id
     WHERE cm.body IS NOT NULL
       AND ct.kind = ${TARGET_KIND}
       ${threadFilter(threadId)}
  `);
  return rowsAffected(result);
}

/** Reset counter unread của các thread vừa bị xoá plaintext. */
async function resetUnreadCounters(db: Db, threadIds: string[]): Promise<void> {
  if (threadIds.length === 0) return;
  await db.execute(sql`
    UPDATE chat_threads
       SET client_unread_count = 0,
           counselor_unread_count = 0,
           updated_at = GETDATE()
     WHERE id IN (${sql.join(
       threadIds.map((id) => sql`${id}`),
       ', ',
     )})
  `);
}

/** Ghi 1 dòng audit theo đúng contract `AuditRecorder`. */
async function writeAudit(
  db: Db,
  threads: number,
  messages: number,
  scopeEntityId: string,
): Promise<void> {
  const audit = new DrizzleAuditService(db);
  await audit.record({
    actorId: null,
    action: 'chat_legacy_plaintext_wiped',
    entity: 'chat_thread',
    entityId: scopeEntityId,
    metadata: { threads, messages, scope: TARGET_KIND, actor: 'cli' },
  });
}

function printHelp(): void {
  console.log(`
chat:wipe-plaintext — xoá plaintext chat legacy trong thread \`care\`.

Usage:
  npm run chat:wipe-plaintext [-- --apply] [-- --thread <threadId>]

Flags:
  --apply            Thực sự ghi DB. Bắt buộc nhập đúng "${CONFIRMATION_WORD}" trên TTY.
                     KHÔNG có flag này → dry-run (chỉ in tóm tắt).
  --thread <id>      Chỉ xử lý 1 thread cụ thể (vẫn phải là thread kind='care').
  --help             In hướng dẫn này.

Ghi chú:
  - Thread kind='supervision' KHÔNG bị đụng tới.
  - Không bao giờ in nội dung tin nhắn.
`);
}

/** Parse argv tối giản (không cần thư viện phụ). */
export function parseArgs(argv: string[]): {
  apply: boolean;
  threadId?: string;
  help: boolean;
} {
  const result = { apply: false, help: false, threadId: undefined as string | undefined };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--apply') {
      result.apply = true;
    } else if (arg === '--help' || arg === '-h') {
      result.help = true;
    } else if (arg === '--thread') {
      const value = argv[i + 1];
      if (!value || value.startsWith('--')) {
        throw new Error('--thread cần nhận id của thread');
      }
      result.threadId = value;
      i += 1;
    } else {
      throw new Error(`Tham số không hợp lệ: ${arg}`);
    }
  }
  return result;
}

async function main(): Promise<void> {
  if (env.NODE_ENV === 'production') {
    throw new Error('Từ chối chạy trong môi trường production (NODE_ENV=production)');
  }

  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printHelp();
    return;
  }

  const scopeLabel = args.threadId ? `thread ${args.threadId}` : "toàn bộ thread kind='care'";
  const db = getDbSync();

  // ─── Tóm tắt (luôn in, kể cả khi --apply) ───────────────────────────────
  const rows = await collectRows(db, args.threadId);
  const summary = buildWipeSummary(rows);
  printSummary(summary, scopeLabel, args.apply ? 'APPLY' : 'DRY-RUN');

  if (!args.apply) {
    console.log('DRY-RUN: KHÔNG có ghi nào vào DB.');
    console.log('Thêm --apply để thực sự xoá (sẽ hỏi xác nhận trên TTY).');
    return;
  }

  // ─── Xác nhận bắt buộc ─────────────────────────────────────────────────
  if (!process.stdin.isTTY) {
    console.error(
      'ABORT: stdin không phải TTY nên không thể xác nhận an toàn. KHÔNG có gì thay đổi trong DB.',
    );
    process.exitCode = 1;
    return;
  }

  const answer = await readConfirmation();
  if (!assertConfirmation(answer)) {
    console.error(
      `ABORT: xác nhận không hợp lệ (cần đúng "${CONFIRMATION_WORD}"). KHÔNG có gì thay đổi trong DB.`,
    );
    process.exitCode = 1;
    return;
  }

  // ─── Threads bị ảnh hưởng (chụp TRƯỚC khi UPDATE để reset unread) ──────
  const affectedThreadIds = rows
    .filter((row) => row.messagesWithBody > 0)
    .map((row) => row.threadId);

  const wiped = await wipeMessages(db, args.threadId);
  await resetUnreadCounters(db, affectedThreadIds);
  await writeAudit(db, summary.threads, wiped, args.threadId ?? 'all-care-threads');

  console.log('');
  console.log('=== ĐÃ XOÁ PLAINTEXT CHAT LEGACY (thread `care`) ===');
  console.log(`  Threads bị ảnh hưởng: ${summary.threads}`);
  console.log(`  Messages đã xoá:      ${wiped}`);
  console.log(`  Unread counters:      đã reset về 0 cho ${affectedThreadIds.length} thread`);
  console.log(`  Audit:                chat_legacy_plaintext_wiped`);
  console.log('  Threads `supervision` và các cột mã hoá: KHÔNG thay đổi.');
  console.log('');
}

const isDirectRun = import.meta.url === `file:///${process.argv[1]?.replace(/\\/g, '/')}`;
if (isDirectRun) {
  main()
    .catch((error: unknown) => {
      logger.error({ err: error }, 'chat:wipe-plaintext failed');
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    })
    .finally(() => {
      void closeDb().finally(() => process.exit(process.exitCode ?? 0));
    });
}
