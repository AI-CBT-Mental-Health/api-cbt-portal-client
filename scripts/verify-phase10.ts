/**
 * @file verify-phase10.ts — E2E test cho retention + right-to-delete.
 *
 * Coverage:
 * 1. Seed chat_messages cu (>7 nam) → run retention → check archive.chat_messages co rows.
 * 2. Seed notification_logs cu (>1 nam) → run retention → check bi purge.
 * 3. Tao user → requestDeletion → confirmDeletion → completeDeletion → PII anonymized.
 * 4. Verify audit_logs KHONG bi xoa (van con sau khi retention).
 */

import 'dotenv/config'
import { AppDataSource } from '../src/database/data-source.js'
import { logger } from '../src/core/logger/logger.js'
import { ChatMessage } from '../src/database/entities/ChatMessage.js'
import { ChatThread } from '../src/database/entities/ChatThread.js'
import { NotificationLog } from '../src/database/entities/NotificationLog.js'
import { User } from '../src/database/entities/User.js'
import { DeletionRequest } from '../src/database/entities/DeletionRequest.js'
import { runRetentionNow } from '../src/modules/retention/application/retentionCron.js'
import { DeletionService } from '../src/modules/account/domain/deletionService.js'

logger.level = 'silent'

function assert(cond: unknown, msg: string): void {
  if (!cond) {
    console.error(`❌ FAIL: ${msg}`)
    process.exit(1)
  }
  console.log(`✅ ${msg}`)
}

async function cleanupTestData(): Promise<void> {
  // Xoa test data theo title prefix
  await AppDataSource.query("DELETE FROM chat_messages WHERE id LIKE 'phase10-%'")
  await AppDataSource.query("DELETE FROM chat_threads WHERE id LIKE 'phase10-%'")
  await AppDataSource.query("DELETE FROM notification_logs WHERE id LIKE 'phase10-%'")
  await AppSourcequerySafe()
  await AppDataSource.query("DELETE FROM users WHERE email LIKE 'phase10-verify-%'")
  await AppDataSource.query("DELETE FROM deletion_requests WHERE user_id IN (SELECT id FROM users WHERE email LIKE 'phase10-verify-%')")
  // Clear archive
  await AppDataSource.query("DELETE FROM archive.chat_messages WHERE original_id LIKE 'phase10-%'")
  await AppDataSource.query("DELETE FROM archive.notification_logs WHERE original_id LIKE 'phase10-%'")
}

async function AppSourcequerySafe(): Promise<void> {
  // Reserved cho query phu neu can
}

async function main(): Promise<void> {
  console.log('🧪 Phase 10 verification start\n')

  await AppDataSource.initialize()
  await cleanupTestData()

  // ─── 1. Seed chat_messages cu (8 nam truoc) ────────────────────────────
  const oldDate = new Date(Date.now() - 8 * 365 * 24 * 60 * 60_000) // ~8 nam
  const recentDate = new Date(Date.now() - 1 * 24 * 60 * 60_000) // 1 ngay

  // Tao 5 message cu + 5 message moi
  const threadId = `phase10-thread-${Date.now()}`
  await AppDataSource.query(
    `INSERT INTO chat_threads (id, client_id, counselor_id, client_alias, last_message_at, created_at, updated_at)
     VALUES (@0, 'phase10-client', 'phase10-counselor', '#A47B', NULL, @1, @1)`,
    [threadId, oldDate],
  )
  for (let i = 0; i < 5; i++) {
    await AppDataSource.query(
      `INSERT INTO chat_messages (id, thread_id, sender_id, sender_role, body, created_at, updated_at)
       VALUES (@0, @1, 'phase10-client', 'client', @2, @3, @3)`,
      [`phase10-msg-old-${i}`, threadId, `Old message ${i}`, oldDate],
    )
  }
  for (let i = 0; i < 5; i++) {
    await AppDataSource.query(
      `INSERT INTO chat_messages (id, thread_id, sender_id, sender_role, body, created_at, updated_at)
       VALUES (@0, @1, 'phase10-client', 'client', @2, @3, @3)`,
      [`phase10-msg-new-${i}`, threadId, `New message ${i}`, recentDate],
    )
  }
  console.log('  Seeded 5 old + 5 new chat_messages')

  // ─── 2. Seed notification_logs cu (>1 nam) ────────────────────────────
  for (let i = 0; i < 3; i++) {
    await AppDataSource.query(
      `INSERT INTO notification_logs (id, user_id, event_type, channel, status, created_at, updated_at)
       VALUES (@0, 'phase10-user', 'session_reminder_1h', 'in_app', 'sent', @1, @1)`,
      [`phase10-nl-old-${i}`, oldDate],
    )
  }
  console.log('  Seeded 3 old notification_logs')

  // ─── 3. Run retention ─────────────────────────────────────────────────
  console.log('  Running retention (8 policies)...')
  const results = await runRetentionNow(AppDataSource)
  const chatMsgResult = results.find((r) => r.entity === 'chat_messages')
  const notifResult = results.find((r) => r.entity === 'notification_logs')
  console.log('  Results:', JSON.stringify(results.map((r) => ({ entity: r.entity, action: r.action, count: r.rowCount })), null, 2))

  assert(chatMsgResult !== undefined, 'chat_messages policy executed')
  assert(chatMsgResult!.rowCount === 5, `5 chat_messages archive (got ${chatMsgResult!.rowCount})`)
  assert(notifResult !== undefined, 'notification_logs policy executed')
  assert(notifResult!.rowCount === 3, `3 notification_logs purge (got ${notifResult!.rowCount})`)

  // Verify chat_messages con lai 5 (new)
  const remainingChat = await AppDataSource.getRepository(ChatMessage).count({
    where: { threadId },
  })
  assert(remainingChat === 5, `5 chat_messages con lai trong main table (got ${remainingChat})`)

  // Verify archive.chat_messages co 5
  const archiveCount = await AppDataSource.query(
    `SELECT COUNT(*) AS cnt FROM archive.chat_messages WHERE original_id LIKE 'phase10-msg-old-%'`,
  )
  assert(Number(archiveCount[0].cnt) === 5, `5 chat_messages trong archive (got ${archiveCount[0].cnt})`)

  // Verify notification_logs da bi purge
  const remainingNotif = await AppDataSource.query(
    `SELECT COUNT(*) AS cnt FROM notification_logs WHERE id LIKE 'phase10-nl-%'`,
  )
  assert(Number(remainingNotif[0].cnt) === 0, `0 notification_logs con lai (got ${remainingNotif[0].cnt})`)

  // ─── 4. Right-to-delete flow ───────────────────────────────────────────
  // Tao user de test
  const userRepo = AppDataSource.getRepository(User)
  const testUser = userRepo.create({
    id: `u-phase10-${Date.now()}`,
    email: 'phase10-verify-delete@x.com',
    fullName: 'Phase10 Delete Test',
    phone: '+84909000000',
    role: 'client',
    status: 'active',
    passwordHash: 'placeholder',
  })
  await userRepo.save(testUser)

  const delService = new DeletionService(AppDataSource)

  // Step 1: request
  const req1 = await delService.requestDeletion(testUser.id, 'Test', {
    ipAddress: '127.0.0.1',
    userAgent: 'verify-script',
  })
  assert(req1.requestId !== '', 'DeletionRequest created')
  assert(req1.confirmToken.length === 64, 'Confirm token 64 hex chars')

  // Step 2: confirm (set scheduled ngay = hom nay, de complete co the chay duoc)
  const confirm = await delService.confirmDeletion(req1.confirmToken, { ipAddress: null, userAgent: 'verify' })
  assert(confirm.userId === testUser.id, 'confirm returns correct userId')
  // Force scheduledDeletionAt = now (de complete co the chay trong test)
  await AppDataSource.query(
    `UPDATE deletion_requests SET scheduled_deletion_at = SYSUTCDATETIME() WHERE id = @0`,
    [req1.requestId],
  )

  // Step 3: complete
  await delService.completeDeletion(testUser.id, { ipAddress: null, userAgent: 'verify' })

  // Verify PII da bi anonymize
  const refreshed = await userRepo.findOneByOrFail({ id: testUser.id })
  assert(refreshed.email.startsWith('deleted-'), `email anonymized (got ${refreshed.email})`)
  assert(refreshed.email.endsWith('@removed.local'), 'email ends with @removed.local')
  assert(refreshed.fullName === 'Người dùng đã xoá', 'fullName anonymized')
  assert(refreshed.phone === null, 'phone null')
  assert(refreshed.avatar === null, 'avatar null')
  assert(refreshed.status === 'inactive', 'status=inactive')
  assert(refreshed.deletedAt !== null, 'deletedAt set')

  // Verify DeletionRequest completed
  const completedReq = await AppDataSource.getRepository(DeletionRequest).findOneByOrFail({
    userId: testUser.id,
  })
  assert(completedReq.status === 'completed', 'DeletionRequest status=completed')
  assert(completedReq.completedAt !== null, 'completedAt set')

  // Verify audit_log co row (khong bi xoa)
  const auditRows = await AppDataSource.query(
    `SELECT COUNT(*) AS cnt FROM audit_logs WHERE entity_id = @0 AND action = 'account_deletion_completed'`,
    [testUser.id],
  )
  assert(Number(auditRows[0].cnt) >= 1, `audit_log co row account_deletion_completed (got ${auditRows[0].cnt})`)

  // ─── 5. Cancel flow ───────────────────────────────────────────────────
  const testUser2 = userRepo.create({
    id: `u-phase10-cancel-${Date.now()}`,
    email: 'phase10-verify-cancel@x.com',
    fullName: 'Phase10 Cancel',
    phone: null,
    role: 'client',
    status: 'active',
    passwordHash: 'placeholder',
  })
  await userRepo.save(testUser2)

  const req2 = await delService.requestDeletion(testUser2.id, 'Will cancel', { ipAddress: null, userAgent: null })
  await delService.cancelDeletion(testUser2.id, { ipAddress: null, userAgent: null })

  const cancelledReq = await AppDataSource.getRepository(DeletionRequest).findOneByOrFail({
    userId: testUser2.id,
  })
  assert(cancelledReq.status === 'cancelled', 'Cancel flow: status=cancelled')
  assert(cancelledReq.cancelledAt !== null, 'cancelledAt set')

  // Verify user2 KHONG bi anonymize
  const user2After = await userRepo.findOneByOrFail({ id: testUser2.id })
  assert(user2After.email === 'phase10-verify-cancel@x.com', 'Cancel: email KHONG bi anonymize')
  assert(user2After.status === 'active', 'Cancel: status van active')

  // ─── Cleanup ────────────────────────────────────────────────────────────
  await cleanupTestData()
  await AppDataSource.query(`DELETE FROM users WHERE email LIKE 'phase10-verify-%'`)
  await AppDataSource.destroy()

  console.log('\n🎉 Phase 10 verification PASSED')
  process.exit(0)
}

main().catch((err) => {
  console.error('💥 verification crashed:', err)
  process.exit(1)
})
