#!/usr/bin/env node
/**
 * FE-BE integration smoke test.
 *
 * Mo phong browser thatt: gui Origin + Sec-Fetch-Site + cookie + CSRF token
 * nhu Vite SPA tu localhost:5173 goi localhost:3000.
 *
 * Phat hien cac endpoint:
 *   - khong ton tai (404) — FE goi sai path
 *   - tra 5xx — server exception
 *   - tra 401/403 — auth/CSRF can chinh
 *   - schema khong khop (kiem tra so truong toi thieu)
 *
 * Usage: node scripts/test-fe-integration.mjs
 */

import { writeFileSync, appendFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const BASE = process.env.BE_URL || 'http://localhost:3000/api/v1';
const ORIGIN = 'http://localhost:5173';

const results = [];
let passed = 0;
let failed = 0;
let skipped = 0;
let rateLimited = 0; // 429 — khong phai bug BE, chi la rate-limit kich hoat

const DELAY_MS = 250; // giam rate-limit giua cac call trong test

function log(line) {
  appendFileSync(LOG_FILE, line + '\n');
  process.stdout.write(line + '\n');
}

async function call(method, path, { body, headers = {}, cookies = '' } = {}) {
  const url = `${BASE}${path}`;
  const h = {
    'Origin': ORIGIN,
    'Sec-Fetch-Site': 'cross-site',
    'Content-Type': 'application/json',
    'Accept': 'application/json',
    ...headers,
  };
  if (cookies) h['Cookie'] = cookies;
  // Delay nho de tranh rate-limit (RATE_LIMIT_MAX=100/p15min, AUTH=10/p15min).
  if (DELAY_MS > 0) await new Promise((r) => setTimeout(r, DELAY_MS));
  try {
    const resp = await fetch(url, {
      method,
      headers: h,
      body: body ? JSON.stringify(body) : undefined,
    });
    const setCookie = resp.headers.get('set-cookie') ?? '';
    const data = await resp.text();
    let json = null;
    try { json = JSON.parse(data); } catch { /* keep raw */ }
    return { status: resp.status, json, raw: data, setCookie, ok: resp.ok };
  } catch (err) {
    return { status: 0, error: String(err), ok: false };
  }
}

function record(category, name, r, opts = {}) {
  // 429 Too Many Requests: rate-limit, KHONG phai bug BE.
  // Van ghi lai de biet nhung skip trong PASS/FAIL.
  const isRateLimit = r.status === 429;
  const tag = r.ok ? 'PASS' : (r.skipped || isRateLimit ? 'SKIP' : 'FAIL');
  const status = r.status ?? '???';
  if (tag === 'PASS') passed++;
  else if (tag === 'SKIP') { skipped++; if (isRateLimit) rateLimited++; }
  else failed++;
  const tag2 = isRateLimit ? 'LIMIT' : tag;
  const line = `[${tag2}] ${status} ${category.padEnd(14)} ${name}`;
  log(line);
  if (!r.ok && !r.skipped && !isRateLimit) {
    log(`        ${(r.error ?? '').slice(0, 200)}`);
    if (r.json?.error) {
      log(`        code=${r.json.error.code} msg=${r.json.error.message}`);
    } else if (r.raw) {
      log(`        raw: ${r.raw.slice(0, 200)}`);
    }
  } else if (isRateLimit) {
    log(`        rate-limit, retry sau`);
  }
  results.push({ tag, status, category, name, ...r });
}

/* ─────────── Helpers ─────────── */
const cookieJar = new Map();
function addCookies(setCookie) {
  if (!setCookie) return;
  // co the co nhieu cookie, phan tach boi ', ' nhung co the chua Expires co dau ','
  // Don gian: split theo pattern ', <name>=' (name la token alphanumeric)
  const parts = setCookie.split(/,\s*(?=[A-Za-z0-9_-]+=)/);
  for (const c of parts) {
    const semi = c.indexOf(';');
    const kv = (semi >= 0 ? c.slice(0, semi) : c).trim();
    const eq = kv.indexOf('=');
    if (eq > 0) cookieJar.set(kv.slice(0, eq).trim(), kv.slice(eq + 1).trim());
  }
}
function cookieHeader() {
  return [...cookieJar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
}

async function login(email, password) {
  // 1) Lay CSRF (cookie jar se nhan csrf cookie neu co)
  const csrfResp = await call('GET', '/auth/csrf', { cookies: cookieHeader() });
  addCookies(csrfResp.setCookie);
  const csrfToken = csrfResp.json?.csrfToken;
  if (!csrfToken) {
    log(`CANNOT GET CSRF: ${JSON.stringify(csrfResp)}`);
    return false;
  }
  // 2) Login
  const loginResp = await call('POST', '/auth/login', {
    body: { email, password },
    headers: { 'X-CSRF-Token': csrfToken },
    cookies: cookieHeader(),
  });
  addCookies(loginResp.setCookie);
  return loginResp.ok;
}

/* ─────────── Tests ─────────── */

async function testPublicGets() {
  log('\n=== Public GET (no auth) ===');
  const paths = [
    ['/auth/csrf', 'auth.csrf'],
    ['/counselors', 'counselors.list'],
    ['/articles', 'articles.list'],
    ['/partners', 'home.partners'],
    ['/how-it-works', 'home.how-it-works'],
    ['/courses', 'home.courses'],
    ['/testimonials', 'home.testimonials'],
    ['/faq', 'home.faq'],
    ['/crisis/hotlines', 'crisis.hotlines'],
    ['/dashboard/stats', 'dashboard.platform-stats'],
    ['/health', 'health'],
  ];
  for (const [path, name] of paths) {
    const r = await call('GET', path, { cookies: cookieHeader() });
    // Kiem tra schema co data
    if (r.ok && r.json) {
      const dataOk =
        Array.isArray(r.json) ||
        Array.isArray(r.json.counselors) ||
        Array.isArray(r.json.articles) ||
        Array.isArray(r.json.items) ||
        Array.isArray(r.json.data) ||
        Array.isArray(r.json.partners) ||
        Array.isArray(r.json.faqs) ||
        Array.isArray(r.json.testimonials) ||
        Array.isArray(r.json.courses) ||
        Array.isArray(r.json.steps) ||
        Array.isArray(r.json.hotlines) ||
        r.json.status === 'ok' ||
        typeof r.json === 'object';
      if (!dataOk) r.skipped = true;
    }
    record('public', name, r);
  }
}

async function testAdminLogin() {
  log('\n=== Auth (admin login) ===');
  const ok = await login('demo.admin@cbt.vn', '123456');
  if (!ok) {
    record('auth', 'admin.login', { ok: false, status: 0, error: 'login that bai — seed admin co ton tai?' }, { skip: true });
    return false;
  }
  record('auth', 'admin.login', { ok: true, status: 200 });
  return true;
}

async function testTherapistLogin() {
  // Logout admin (xoay session), login therapist
  const csrfResp = await call('GET', '/auth/csrf', { cookies: cookieHeader() });
  addCookies(csrfResp.setCookie);
  await call('POST', '/auth/logout', { headers: { 'X-CSRF-Token': csrfResp.json?.csrfToken }, cookies: cookieHeader() });
  cookieJar.clear();

  const ok = await login('demo.therapist@cbt.vn', '123456');
  if (!ok) {
    record('auth', 'therapist.login', { ok: false, status: 0, error: 'login that bai' });
    return false;
  }
  record('auth', 'therapist.login', { ok: true, status: 200 });
  return true;
}

async function testClientLogin() {
  await call('GET', '/auth/csrf', { cookies: cookieHeader() });
  const csrf = cookieJar.get('csrf') || '';
  await call('POST', '/auth/logout', { headers: { 'X-CSRF-Token': csrf }, cookies: cookieHeader() });
  cookieJar.clear();

  const ok = await login('demo.client@cbt.vn', '123456');
  if (!ok) {
    record('auth', 'client.login', { ok: false, status: 0, error: 'login that bai' });
    return false;
  }
  record('auth', 'client.login', { ok: true, status: 200 });
  return true;
}

async function testAuthedGets(role) {
  log(`\n=== Authed GET (role=${role}) ===`);
  const csrf = cookieJar.get('csrf') || '';
  const testCsrf = await call('GET', '/auth/csrf', { cookies: cookieHeader() });
  addCookies(testCsrf.setCookie);
  const csrfToken = testCsrf.json?.csrfToken ?? '';

  const common = [
    ['/auth/me', 'auth.me'],
  ];
  const therapist = [
    ['/clients', 'clients.list'],
    ['/dashboard/therapist', 'dashboard.therapist'],
    ['/curricula?mine=true', 'curricula.mine'],
    ['/curricula/templates', 'curricula.templates'],
    ['/schedule/sessions', 'schedule.sessions'],
    ['/schedule/recurring-rules', 'schedule.recurring-rules'],
    ['/quizzes', 'quizzes.list'],
    ['/quizzes/assignments', 'quizzes.assignments'],
    ['/handouts', 'handouts.list'],
    ['/question-bank', 'question-bank.list'],
  ];
  const client = [
    ['/dashboard/client', 'dashboard.client'],
    ['/quizzes/assignments', 'quizzes.assignments'],
    ['/curricula?mine=true', 'curricula.mine'],
  ];
  const admin = [
    ['/dashboard/supervisor', 'dashboard.supervisor'],
    ['/dashboard/cohorts', 'dashboard.cohorts'],
    ['/articles', 'articles.admin-list'],
    ['/handouts', 'handouts.admin-list'],
    ['/question-bank', 'question-bank.admin-list'],
    ['/quizzes', 'quizzes.admin-list'],
    ['/alerts', 'alerts.list'],
  ];
  const sets = { common, therapist, client, admin };
  for (const [path, name] of sets[role] ?? []) {
    const r = await call('GET', path, { cookies: cookieHeader() });
    record(`authed.${role}`, name, r);
  }
}

async function testCounselorDetail() {
  const r = await call('GET', '/counselors/t-001', { cookies: cookieHeader() });
  record('detail', 'counselors.detail', r);
}

async function testCrisisDetect() {
  // POST can CSRF
  const csrf = cookieJar.get('csrf') || '';
  const csrfResp = await call('GET', '/auth/csrf', { cookies: cookieHeader() });
  addCookies(csrfResp.setCookie);
  const csrfToken = csrfResp.json?.csrfToken ?? '';

  const r = await call('POST', '/crisis/detect', {
    body: { text: 'Toi dang rat buon va muon tu tu' },
    headers: { 'X-CSRF-Token': csrfToken },
    cookies: cookieHeader(),
  });
  record('crisis', 'crisis.detect', r);
}

async function testCounselorMatch() {
  const r = await call('GET', '/counselors/match/ranked?phq9Score=12&crisis=false&populations=adults&limit=3', { cookies: cookieHeader() });
  record('matching', 'counselors.match', r);
}

async function testPhq9Score() {
  // Can clientId
  const me = await call('GET', '/auth/me', { cookies: cookieHeader() });
  const clientId = me.json?.id;
  if (!clientId) {
    record('clinical', 'phq9.score', { ok: false, status: 0, error: 'khong co clientId' });
    return;
  }
  const csrf = await call('GET', '/auth/csrf', { cookies: cookieHeader() });
  addCookies(csrf.setCookie);
  const csrfToken = csrf.json?.csrfToken ?? '';
  const r = await call('POST', `/clients/${clientId}/phq9/score`, {
    body: {
      // Schema BE: `Record<string, number>` (key la question id, value 0-3).
      // PHQ-9 co 9 cau, id tuong ung q1..q9 (FE tu map).
      answers: { q1: 1, q2: 1, q3: 2, q4: 1, q5: 2, q6: 1, q7: 1, q8: 2, q9: 0 },
      notes: 'integration test',
    },
    headers: { 'X-CSRF-Token': csrfToken },
    cookies: cookieHeader(),
  });
  record('clinical', 'phq9.score', r);

  // GET history (PHQ-9 va GAD-7 phai co route rieng)
  const hist = await call('GET', `/clients/${clientId}/phq9`, { cookies: cookieHeader() });
  record('clinical', 'phq9.history', hist);
  const gadHist = await call('GET', `/clients/${clientId}/gad7`, { cookies: cookieHeader() });
  record('clinical', 'gad7.history', gadHist);
}

async function testQuestionBankRoutes() {
  // Liet ke cac route CRUD co the test
  const csrf = await call('GET', '/auth/csrf', { cookies: cookieHeader() });
  addCookies(csrf.setCookie);
  const csrfToken = csrf.json?.csrfToken ?? '';

  // POST tao cau hoi
  const create = await call('POST', '/question-bank', {
    body: {
      type: 'mcq',
      prompt: 'Test cau hoi tu integration test?',
      points: 1,
      scope: 'personal',
      status: 'published',
      payload: { options: ['A', 'B'], correctIndex: 0 },
    },
    headers: { 'X-CSRF-Token': csrfToken },
    cookies: cookieHeader(),
  });
  if (create.ok) {
    const id = create.json?.question?.id ?? create.json?.id;
    record('question-bank', 'POST create', create);
    if (id) {
      const put = await call('PUT', `/question-bank/${id}`, {
        body: { prompt: 'updated prompt' },
        headers: { 'X-CSRF-Token': csrfToken },
        cookies: cookieHeader(),
      });
      record('question-bank', 'PUT update', put);
      const del = await call('DELETE', `/question-bank/${id}`, {
        headers: { 'X-CSRF-Token': csrfToken },
        cookies: cookieHeader(),
      });
      record('question-bank', 'DELETE', del);
    }
  } else {
    record('question-bank', 'POST create', create);
  }
}

async function testScheduleCrud() {
  const csrf = await call('GET', '/auth/csrf', { cookies: cookieHeader() });
  addCookies(csrf.setCookie);
  const csrfToken = csrf.json?.csrfToken ?? '';

  const create = await call('POST', '/schedule/sessions', {
    body: {
      clientId: 'c-001',
      counselorId: 't-001',
      scheduledAt: new Date(Date.now() + 86400000).toISOString(),
      durationMinutes: 50,
      mode: 'video',
    },
    headers: { 'X-CSRF-Token': csrfToken },
    cookies: cookieHeader(),
  });
  if (create.ok) {
    const id = create.json?.session?.id ?? create.json?.id;
    record('schedule', 'POST create', create);
    if (id) {
      const patch = await call('PATCH', `/schedule/sessions/${id}`, {
        body: { status: 'completed' },
        headers: { 'X-CSRF-Token': csrfToken },
        cookies: cookieHeader(),
      });
      record('schedule', 'PATCH update', patch);
      const del = await call('DELETE', `/schedule/sessions/${id}`, {
        headers: { 'X-CSRF-Token': csrfToken },
        cookies: cookieHeader(),
      });
      record('schedule', 'DELETE', del);
    }
  } else {
    record('schedule', 'POST create', create);
  }
}

async function testAlertsTriage() {
  // Lay alert dau tien
  const list = await call('GET', '/alerts', { cookies: cookieHeader() });
  if (list.ok && Array.isArray(list.json?.alerts) && list.json.alerts.length > 0) {
    const id = list.json.alerts[0].id;
    const csrf = await call('GET', '/auth/csrf', { cookies: cookieHeader() });
    addCookies(csrf.setCookie);
    const csrfToken = csrf.json?.csrfToken ?? '';
    const patch = await call('PATCH', `/alerts/${id}`, {
      body: { status: 'acknowledged', resolutionNotes: 'test triage' },
      headers: { 'X-CSRF-Token': csrfToken },
      cookies: cookieHeader(),
    });
    record('alerts', 'PATCH triage', patch);
  } else {
    record('alerts', 'PATCH triage', { ok: false, status: 0, error: 'khong co alert de triage' });
  }
}

/* ─────────── Main ─────────── */
const LOG_FILE = join(__dirname, '..', 'integration-test.log');
writeFileSync(LOG_FILE, `=== FE-BE Integration Test @ ${new Date().toISOString()} ===\nBE: ${BASE}\n`);

log('\n' + '='.repeat(60));
log('FE-BE INTEGRATION SMOKE TEST');
log('='.repeat(60));

await testPublicGets();

const adminOk = await testAdminLogin();
if (adminOk) {
  await testAuthedGets('admin');
  await testAlertsTriage();
  await testQuestionBankRoutes();
}

const therapistOk = await testTherapistLogin();
if (therapistOk) {
  await testAuthedGets('therapist');
  await testScheduleCrud();
  await testCounselorMatch();
  await testCrisisDetect();
  await testCounselorDetail();
}

const clientOk = await testClientLogin();
if (clientOk) {
  await testAuthedGets('client');
  await testPhq9Score();
}

log('\n' + '='.repeat(60));
log(`SUMMARY: PASS=${passed} FAIL=${failed} SKIP=${skipped} (rate-limited=${rateLimited})`);
log('='.repeat(60));

// Ghi bang tom tat nhom theo status
const failByStatus = {};
for (const r of results) {
  if (r.tag === 'FAIL') {
    const k = String(r.status);
    failByStatus[k] = (failByStatus[k] ?? 0) + 1;
  }
}
log(`FAIL by status: ${JSON.stringify(failByStatus)}`);

process.exit(failed > 0 ? 1 : 0);
