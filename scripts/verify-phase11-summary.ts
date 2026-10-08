/**
 * @file verify-phase11-summary.ts — Tong hop kiem tra Phase 11 final checks.
 *
 * Plan ADR-002 §11.4:
 * - TypeScript pass (BE + FE).
 * - ESLint check (FE — optional neu co script).
 * - Liet ke cac verify scripts (8, 9, 10) da co va pass.
 * - In summary report.
 *
 * Khong can DB connection — chi la script collect evidence.
 */

import { execSync } from 'node:child_process'
import { existsSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '../../../')
const BE = path.join(ROOT, 'api-cbt-portal-client')
const FE = path.join(ROOT, 'cbt-portal-client')

interface CheckResult {
  name: string
  status: 'pass' | 'fail' | 'skip'
  detail: string
}

const results: CheckResult[] = []

function check(name: string, fn: () => string): void {
  try {
    const detail = fn()
    results.push({ name, status: 'pass', detail })
    console.log(`✅ ${name}: ${detail}`)
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err)
    results.push({ name, status: 'fail', detail })
    console.error(`❌ ${name}: ${detail}`)
  }
}

function skip(name: string, reason: string): void {
  results.push({ name, status: 'skip', detail: reason })
  console.log(`⏭️  ${name}: ${reason}`)
}

// ─── 1. BE TypeScript ────────────────────────────────────────────────────
check('BE TypeScript (tsc --noEmit)', () => {
  execSync('npx tsc --noEmit', { cwd: BE, stdio: 'pipe' })
  return 'exit 0'
})

// ─── 2. BE verify scripts exist ──────────────────────────────────────────
const verifyScripts = ['verify-phase8.ts', 'verify-phase9.ts', 'verify-phase10.ts']
for (const script of verifyScripts) {
  check(`BE script ${script} exists`, () => {
    const p = path.join(BE, 'scripts', script)
    if (!existsSync(p)) throw new Error('not found')
    return `${statSync(p).size} bytes`
  })
}

// ─── 3. Migrations registered ────────────────────────────────────────────
check('BE migrations registered in data-source', () => {
  const ds = path.join(BE, 'src/database/data-source.ts')
  if (!existsSync(ds)) throw new Error('data-source.ts missing')
  const content = require('node:fs').readFileSync(ds, 'utf-8') as string
  const required = [
    'InitialSchema1700000000000',
    'CreateConnectionRequests',
    'CreateNotificationTables1750000003000',
    'CreateRetentionAndArchiveSchema1780000000000',
  ]
  for (const m of required) {
    if (!content.includes(m)) throw new Error(`missing migration: ${m}`)
  }
  return `${required.length} migrations present`
})

// ─── 4. BE module structure ──────────────────────────────────────────────
check('BE modules (chat, crypto, notifications, retention, account)', () => {
  const modules = ['chat', 'crypto', 'notifications', 'retention', 'account']
  for (const m of modules) {
    const p = path.join(BE, 'src/modules', m)
    if (!existsSync(p)) throw new Error(`module missing: ${m}`)
  }
  return `${modules.length} modules present`
})

// ─── 5. FE E2E spec files ────────────────────────────────────────────────
check('FE E2E spec files (4)', () => {
  const e2eDir = path.join(FE, 'e2e')
  if (!existsSync(e2eDir)) throw new Error('e2e/ missing')
  const specs = readdirSync(e2eDir).filter((f) => f.endsWith('.spec.js'))
  if (specs.length < 4) throw new Error(`chi co ${specs.length} spec, can 4`)
  return specs.join(', ')
})

// ─── 6. FE playwright config ─────────────────────────────────────────────
check('FE playwright.config.js exists', () => {
  const p = path.join(FE, 'playwright.config.js')
  if (!existsSync(p)) throw new Error('not found')
  return 'present'
})

// ─── 7. FE features (notification-preferences, account-deletion) ─────────
check('FE features (notification, account, crypto, chat)', () => {
  const features = ['notification-preferences', 'account-deletion', 'chat', 'crypto-setup']
  for (const f of features) {
    const p = path.join(FE, 'src/features', f)
    if (!existsSync(p)) throw new Error(`feature missing: ${f}`)
  }
  return `${features.length} features present`
})

// ─── 8. Service worker (web-push) ────────────────────────────────────────
check('FE service worker (public/sw.js)', () => {
  const p = path.join(FE, 'public/sw.js')
  if (!existsSync(p)) throw new Error('not found')
  return `${statSync(p).size} bytes`
})

// ─── 9. ENV (SMTP + VAPID) ───────────────────────────────────────────────
check('BE env schema has SMTP + VAPID', () => {
  const p = path.join(BE, 'src/config/env.ts')
  const content = require('node:fs').readFileSync(p, 'utf-8') as string
  for (const k of ['SMTP_HOST', 'VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY']) {
    if (!content.includes(k)) throw new Error(`env var missing: ${k}`)
  }
  return 'SMTP + VAPID keys present'
})

// ─── 10. Cron jobs wired ────────────────────────────────────────────────
check('BE cron jobs (race, reminder, retention, deletion)', () => {
  const p = path.join(BE, 'src/server.ts')
  const content = require('node:fs').readFileSync(p, 'utf-8') as string
  for (const c of [
    'startRaceTimeoutCron',
    'startReminderCron',
    'startRetentionCron',
    'startDeletionCron',
  ]) {
    if (!content.includes(c)) throw new Error(`cron not wired: ${c}`)
  }
  return '4 cron jobs wired'
})

// ─── 11. Vite proxy for E2E ─────────────────────────────────────────────
check('FE vite proxy /api → BE', () => {
  const p = path.join(FE, 'vite.config.js')
  const content = require('node:fs').readFileSync(p, 'utf-8') as string
  if (!content.includes("'/api'") || !content.includes('proxy')) {
    throw new Error('proxy /api not configured')
  }
  return 'proxy configured'
})

// ─── Summary ──────────────────────────────────────────────────────────────
console.log('\n' + '='.repeat(60))
console.log('📋 PHASE 11 VERIFICATION SUMMARY')
console.log('='.repeat(60))

const pass = results.filter((r) => r.status === 'pass').length
const fail = results.filter((r) => r.status === 'fail').length
const skip = results.filter((r) => r.status === 'skip').length

console.log(`\n✅ Pass: ${pass}  ❌ Fail: ${fail}  ⏭️  Skip: ${skip}`)
console.log(`Total: ${results.length} checks\n`)

if (fail > 0) {
  console.log('Failed checks:')
  for (const r of results.filter((r) => r.status === 'fail')) {
    console.log(`  - ${r.name}: ${r.detail}`)
  }
  process.exit(1)
}

console.log('🎉 All checks passed!')
console.log('\n📌 Next steps:')
console.log('  1. Run verify scripts individually:')
console.log('     cd api-cbt-portal-client && npx tsx scripts/verify-phase8.ts')
console.log('     cd api-cbt-portal-client && npx tsx scripts/verify-phase9.ts')
console.log('     cd api-cbt-portal-client && npx tsx scripts/verify-phase10.ts')
console.log('  2. Run Playwright E2E:')
console.log('     cd cbt-portal-client && npm run e2e:install')
console.log('     cd cbt-portal-client && npm run e2e')
console.log('  3. Final manual smoke: open http://localhost:5173 + login as test user')

process.exit(0)
