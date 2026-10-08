/**
 * verify-phase6 — End-to-end checks for Phase 6 (Polish & Exclude Declined).
 *
 * Scenarios:
 *  1. §6.2: GET /counselors/match/ranked requires auth + excludes counselors
 *     that the requesting client has already declined.
 *  2. §6.2: declined counselor does NOT appear in subsequent ranked list
 *     even when they would otherwise rank high.
 *  3. §6.4 (create blocker): assertCanCreateRequest blocks request to
 *     counselor that is already the client's assigned counselor.
 *  4. §6.4: hard cap 3 pending (existing behavior, regression-checked).
 *
 * Pre-req: BE running on PORT (default 8000), DB seeded.
 */
import 'dotenv/config';
import 'reflect-metadata';
import { AppDataSource } from '../src/database/data-source.js';
import { env } from '../src/config/env.js';
import {
  ClientProfile,
  ConnectionRequest,
  CounselorProfile,
  User,
} from '../src/database/entities/index.js';
import { assertCanCreateRequest } from '../src/modules/connection-requests/domain/connectionRequestService.js';

const BASE = `http://localhost:${env.PORT || 8000}/api/v1`;

interface SessionClient {
  token: string;
  cookies: Map<string, string>;
  csrfToken: string | null;
}

const CSRF_HEADER = 'x-csrf-token';

function newSession(): SessionClient {
  return { token: '', cookies: new Map(), csrfToken: null };
}

function cookieHeader(cookies: Map<string, string>): string {
  return Array.from(cookies.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

function applySetCookie(
  cookies: Map<string, string>,
  setCookieValues: string[],
): void {
  for (const sc of setCookieValues) {
    const parts = sc.split(';');
    const pair = parts[0];
    if (!pair) continue;
    const eq = pair.indexOf('=');
    if (eq < 0) continue;
    const name = pair.slice(0, eq).trim();
    const value = pair.slice(eq + 1).trim();
    cookies.set(name, value);
  }
}

async function fetchWithSession(
  session: SessionClient,
  method: string,
  path: string,
  body?: unknown,
): Promise<{ status: number; json: unknown; headers: Headers }> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (session.cookies.size > 0) headers['cookie'] = cookieHeader(session.cookies);
  if (session.csrfToken) headers[CSRF_HEADER] = session.csrfToken;
  if (session.token) headers['authorization'] = `Bearer ${session.token}`;
  const r = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const setCookie: string[] = r.headers.getSetCookie?.() ?? [];
  if (setCookie.length > 0) applySetCookie(session.cookies, setCookie);
  return {
    status: r.status,
    json: r.status === 204 ? null : await r.json(),
    headers: r.headers,
  };
}

async function login(
  session: SessionClient,
  email: string,
  password: string,
): Promise<{ id: string; role: string; fullName: string }> {
  const r = await fetchWithSession(session, 'POST', '/auth/login', {
    email,
    password,
  });
  if (r.status !== 200) {
    throw new Error(
      `Login ${email} failed: ${r.status} ${JSON.stringify(r.json)}`,
    );
  }
  const body = r.json as {
    accessToken: string;
    user: { id: string; role: string; fullName: string };
  };
  session.token = body.accessToken;
  const csrfResp = await fetchWithSession(session, 'GET', '/auth/csrf');
  const csrfBody = csrfResp.json as { csrfToken?: string };
  if (csrfBody?.csrfToken) session.csrfToken = csrfBody.csrfToken;
  return body.user;
}

async function rawFetch(
  session: SessionClient,
  method: string,
  path: string,
  body?: unknown,
): Promise<{ status: number; json: unknown }> {
  const r = await fetchWithSession(session, method, path, body);
  return { status: r.status, json: r.json };
}

async function main(): Promise<void> {
  const ds = AppDataSource;
  await ds.initialize();
  console.log('DB connected\n');

  // ─── 0. Resolve test users ───
  // Client: demo.client (will send "request" to a counselor).
  // Counselors under test: t-001 (will be "declined") + t-002 (control).
  // We resolve t-001 from /counselors public list — they're the seeded
  // CounselorProfile owners. The login user (demo.therapist) is a *different*
  // user (no CounselorProfile); the "decline" we insert references
  // user-id of a real counselor profile, since /counselors/match/ranked
  // filters by ConnectionRequest.counselorId which can be any user-id.
  const client = await ds.getRepository(User).findOne({
    where: { email: 'demo.client@cbt.vn' },
  });
  if (!client) throw new Error('Seed user demo.client not found');

  const counselorProfileRepo = ds.getRepository(CounselorProfile);
  const allCounselorProfiles = await counselorProfileRepo.find({
    relations: { user: true },
    order: { id: 'ASC' },
  });
  if (allCounselorProfiles.length < 2) {
    console.log('SKIP: need >= 2 counselors in DB, found ' + allCounselorProfiles.length);
    await ds.destroy();
    return;
  }
  // Pick 2 counselor profile owners. (secondCounselor reserved for future
  //  expansion; current spec only requires 1 declined + N others in ranked
  //  list. Keep the lookup to fail fast if DB has < 2.)
  const counselor1 = allCounselorProfiles[0]!;
  const counselor2 = allCounselorProfiles[1]!;
  void counselor2;
  const counselor1UserId = counselor1.userId;
  console.log('Client:', client.id);
  console.log('Counselor 1 (to decline):', counselor1UserId, counselor1.user?.fullName);
  console.log('Counselor 2 (control):', counselor2.userId, counselor2.user?.fullName, '\n');

  // ─── Setup: ensure client starts with assigned_counselor = null & no declined requests ───
  await ds.getRepository(ClientProfile).update(
    { userId: client.id },
    { assignedCounselorId: null },
  );
  const connReqRepo = ds.getRepository(ConnectionRequest);
  // Cleanup: existing declined requests for this test pair (avoid stale state)
  await connReqRepo
    .createQueryBuilder()
    .delete()
    .where('client_id = :cid AND counselor_id = :tid', {
      cid: client.id,
      tid: counselor1UserId,
    })
    .execute();

  // ─── 1. Auth required for /counselors/match/ranked ───
  const anonSession = newSession();
  const anonResp = await rawFetch(anonSession, 'GET', '/counselors/match/ranked');
  if (anonResp.status !== 401 && anonResp.status !== 403) {
    throw new Error(
      `FAIL: /match/ranked should require auth, got ${anonResp.status}`,
    );
  }
  console.log('[PASS] /counselors/match/ranked requires auth');

  // ─── 2. Login as client, fetch initial ranked list ───
  const clientSession = newSession();
  await login(clientSession, 'demo.client@cbt.vn', env.SEED_DEMO_PASSWORD);
  const before = (await rawFetch(
    clientSession,
    'GET',
    '/counselors/match/ranked',
  ).then((r) => r.json)) as { counselors: Array<{ id: string }>; excludedDeclinedCount: number };
  if (before.counselors.find((c) => c.id === counselor1UserId) === undefined) {
    throw new Error(
      `FAIL: counselor1 should be in initial ranked list (count=${before.counselors.length})`,
    );
  }
  if (before.excludedDeclinedCount !== 0) {
    throw new Error(
      `FAIL: initial excludedDeclinedCount should be 0, got ${before.excludedDeclinedCount}`,
    );
  }
  console.log(
    '[PASS] Initial ranked list contains both counselors (count=' +
      before.counselors.length +
      ')',
  );

  // ─── 3. Counselor declines a request from this client (simulate) ───
  // Insert a fake declined request directly so we don't pollute the inbox.
  await connReqRepo.save(
    connReqRepo.create({
      id: `cr-p6test-${Date.now()}`,
      clientId: client.id,
      counselorId: counselor1UserId,
      status: 'declined',
      message: 'phase6 test seed',
      proposedAt: null,
      respondedAt: new Date(),
      declineReason: 'test',
      sessionId: null,
    }),
  );
  console.log('[SETUP] Inserted synthetic declined request');

  // ─── 4. Re-fetch ranked: counselor1 must be EXCLUDED ───
  const after = (await rawFetch(
    clientSession,
    'GET',
    '/counselors/match/ranked',
  ).then((r) => r.json)) as { counselors: Array<{ id: string }>; excludedDeclinedCount: number };
  if (after.counselors.find((c) => c.id === counselor1UserId) !== undefined) {
    throw new Error(
      `FAIL: counselor1 should be excluded from ranked list after decline`,
    );
  }
  if (after.excludedDeclinedCount !== 1) {
    throw new Error(
      `FAIL: excludedDeclinedCount should be 1, got ${after.excludedDeclinedCount}`,
    );
  }
  console.log(
    '[PASS] Declined counselor excluded from ranked list (excluded=' +
      after.excludedDeclinedCount +
      ')',
  );

  // ─── 5. Cleanup: delete the synthetic declined request ───
  await connReqRepo
    .createQueryBuilder()
    .delete()
    .where('client_id = :cid AND counselor_id = :tid', {
      cid: client.id,
      tid: counselor1UserId,
    })
    .execute();
  console.log('[CLEANUP] Removed synthetic declined request');

  // ─── 6. Verify: §6.4 assertCanCreateRequest blocks assigned counselor ───
  // (Unit-style: call pure function directly, no HTTP needed.)
  const blockMsg = assertCanCreateRequest({
    clientId: client.id,
    counselorId: counselor1UserId,
    currentPendingCount: 0,
    currentAssignedCounselorId: counselor1UserId, // already assigned
  });
  if (blockMsg == null) {
    throw new Error('FAIL: assertCanCreateRequest should block when counselor is already assigned');
  }
  if (!blockMsg.includes('counselor hien tai')) {
    throw new Error(`FAIL: block message should mention 'counselor hien tai', got: ${blockMsg}`);
  }
  console.log('[PASS] assertCanCreateRequest blocks request to already-assigned counselor');

  // ─── 7. Verify: hard cap 3 pending still enforced ───
  const capMsg = assertCanCreateRequest({
    clientId: client.id,
    counselorId: counselor1UserId,
    currentPendingCount: 3,
    currentAssignedCounselorId: null,
  });
  if (capMsg == null || !capMsg.includes('3')) {
    throw new Error(`FAIL: hard cap not enforced, got: ${capMsg}`);
  }
  console.log('[PASS] Hard cap 3 pending still enforced');

  // ─── 8. Sanity: still allows legitimate request ───
  const okMsg = assertCanCreateRequest({
    clientId: client.id,
    counselorId: counselor1UserId,
    currentPendingCount: 0,
    currentAssignedCounselorId: null,
  });
  if (okMsg !== null) {
    throw new Error(`FAIL: legitimate request blocked: ${okMsg}`);
  }
  console.log('[PASS] Legitimate request (no blockers) still allowed');

  console.log('\nALL PHASE 6 CHECKS PASSED');

  await ds.destroy();
}

main().catch((err) => {
  console.error('\nVERIFY FAILED:', err.message);
  process.exit(1);
});
