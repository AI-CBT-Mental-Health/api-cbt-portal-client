/**
 * Phase 4 verify script — E2E:
 *  1. Login client.
 *  2. Create 2 pending connection requests (để test peer-cancel vẫn hoạt động).
 *  3. Login therapist.
 *  4. Accept 1 request.
 *  5. Verify:
 *     - response.proposedSession !== null
 *     - therapy_sessions row status='proposed' xuất hiện
 *     - connection_requests.sessionId = sessionId đó
 *     - alert type='ai_proposed_session' cho counselor
 *     - peer cancelled audit
 *
 * Usage: node --env-file=.env --import tsx scripts/verify-phase4.ts
 */
import 'dotenv/config';
import { DataSource } from 'typeorm';
import 'reflect-metadata';
import { AppDataSource } from '../src/database/data-source.js';
import { env } from '../src/config/env.js';
import { Alert, ConnectionRequest, TherapySession } from '../src/database/entities/index.js';

const BASE = `http://localhost:${env.PORT || 8000}/api/v1`;

interface SessionClient {
  token: string;
  cookies: Map<string, string>;
  csrfToken: string | null;
}

function newSession(): SessionClient {
  return { token: '', cookies: new Map(), csrfToken: null };
}

function cookieHeader(cookies: Map<string, string>): string {
  return Array.from(cookies.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

function applySetCookie(cookies: Map<string, string>, setCookieValues: string[]): void {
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

function readSetCookieFromRaw(raw: string | null): string[] {
  if (!raw) return [];
  // Có thể có nhiều set-cookie, phân tách bằng ", " trước dấu ; tiếp theo.
  // Cách đơn giản: split theo newline nếu server trả multi-line (không xảy ra với fetch).
  // Hoặc dùng regex an toàn hơn: match mỗi `name=value; ...` đến cookie kế tiếp.
  const out: string[] = [];
  const re = /(^|,)\s*([^,]+?(?:=\s*[^,;]+)?(?:;\s*[^,]+)*)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw)) !== null) {
    const seg = m[2];
    if (!seg) continue;
    const trimmed = seg.trim();
    if (trimmed.includes('=')) out.push(trimmed);
  }
  return out;
}

async function fetchWithSession(
  session: SessionClient,
  method: string,
  path: string,
  body?: unknown,
): Promise<{ status: number; json: unknown; headers: Headers }> {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
  };
  if (session.cookies.size > 0) headers['cookie'] = cookieHeader(session.cookies);
  if (session.csrfToken) headers[CSRF_HEADER] = session.csrfToken;
  if (session.token) headers['authorization'] = `Bearer ${session.token}`;

  const r = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  // capture set-cookie — ưu tiên getSetCookie (Node 18+), fallback parse raw
  let setCookie: string[] = r.headers.getSetCookie?.() ?? [];
  if (setCookie.length === 0) {
    const raw: string | null = r.headers.get('set-cookie');
    setCookie = readSetCookieFromRaw(raw);
  }
  if (setCookie.length > 0) applySetCookie(session.cookies, setCookie);
  return { status: r.status, json: r.status === 204 ? null : await r.json(), headers: r.headers };
}

interface LoginResp {
  accessToken: string;
  user: { id: string; role: string; fullName: string };
}

const CSRF_HEADER = 'x-csrf-token';

async function login(session: SessionClient, email: string, password: string): Promise<LoginResp> {
  // 1. Login trước (cookie access token + refresh token set)
  const r = await fetchWithSession(session, 'POST', '/auth/login', { email, password });
  if (r.status !== 200) {
    throw new Error(`Login ${email} failed: ${r.status} ${JSON.stringify(r.json)}`);
  }
  const body = r.json as LoginResp;
  session.token = body.accessToken;
  // 2. Sau khi có access token, lấy CSRF token. csrf-csrf bind token với
  //    access token (xem cookieAuth.ts) nên phải có access token mới có
  //    CSRF token hợp lệ.
  const csrfResp = await fetchWithSession(session, 'GET', '/auth/csrf');
  const csrfBody = csrfResp.json as { csrfToken?: string };
  if (csrfBody?.csrfToken) session.csrfToken = csrfBody.csrfToken;
  return body;
}

async function api(
  session: SessionClient,
  method: string,
  path: string,
  body?: unknown,
): Promise<unknown> {
  const r = await fetchWithSession(session, method, path, body);
  if (r.status < 200 || r.status >= 300) {
    throw new Error(`${method} ${path} failed: ${r.status} ${JSON.stringify(r.json)}`);
  }
  return r.json;
}

interface AcceptResp {
  request: {
    id: string;
    counselorId: string;
    counselorName: string | null;
    status: string;
    sessionId: string | null;
  };
  peerCancelled: string[];
  proposedSession: {
    sessionId: string;
    startsAt: string;
    durationMin: number;
    matchedProposedAt: boolean;
  } | null;
}

async function main(): Promise<void> {
  const ds: DataSource = AppDataSource;
  await ds.initialize();
  console.log('DB connected\n');

  try {
    const clientSession = newSession();
    const therapistSession = newSession();

    // 1. Login client
    const client = await login(clientSession, 'demo.client@cbt.vn', env.SEED_DEMO_PASSWORD);
    console.log('Client logged in:', client.user.id, client.user.fullName);

    // 2. Login therapist
    const therapist = await login(therapistSession, 'demo.therapist@cbt.vn', env.SEED_DEMO_PASSWORD);
    console.log('Therapist logged in:', therapist.user.id, therapist.user.fullName);

    // 3. Create 2 pending requests (cho phase 3 peer-cancel coverage đồng thời)
    const proposedAt = new Date();
    proposedAt.setDate(proposedAt.getDate() + 3); // 3 ngày sau
    proposedAt.setHours(10, 0, 0, 0);

    const r1 = (await api(clientSession, 'POST', '/connection-requests', {
      counselorId: therapist.user.id,
      message: 'Test Phase 4 - request 1 (accept)',
      proposedAt: proposedAt.toISOString(),
    })) as { id: string };
    console.log('\nCreated request 1:', r1.id);

    const r2 = (await api(clientSession, 'POST', '/connection-requests', {
      counselorId: therapist.user.id,
      message: 'Test Phase 4 - request 2 (peer-cancel)',
      proposedAt: null,
    })) as { id: string };
    console.log('Created request 2:', r2.id);

    // 4. Therapist accept r1
    const accept = (await api(
      therapistSession,
      'POST',
      `/connection-requests/${r1.id}/accept`,
    )) as AcceptResp;
    console.log('\n=== ACCEPT RESPONSE ===');
    console.log(JSON.stringify(accept, null, 2));

    // 5. Verify proposedSession
    if (!accept.proposedSession) {
      throw new Error('FAIL: proposedSession null — slot picker không tạo được session');
    }
    console.log('\n[PASS] proposedSession !== null');
    console.log('  sessionId:', accept.proposedSession.sessionId);
    console.log('  startsAt:', accept.proposedSession.startsAt);
    console.log('  matchedProposedAt:', accept.proposedSession.matchedProposedAt);

    // 6. Verify DB
    const session = await ds.getRepository(TherapySession).findOne({
      where: { id: accept.proposedSession.sessionId },
    });
    if (!session) throw new Error('FAIL: session not found in DB');
    if (session.status !== 'proposed') {
      throw new Error(`FAIL: session status = '${session.status}', expected 'proposed'`);
    }
    if (session.counselorId !== therapist.user.id) {
      throw new Error(`FAIL: session.counselorId = ${session.counselorId}`);
    }
    if (session.clientId !== client.user.id) {
      throw new Error(`FAIL: session.clientId = ${session.clientId}`);
    }
    console.log('[PASS] therapy_sessions row exists with status=proposed');

    // 7. Verify connection_request.sessionId
    const updatedReq = await ds.getRepository(ConnectionRequest).findOne({
      where: { id: r1.id },
    });
    if (updatedReq?.sessionId !== accept.proposedSession.sessionId) {
      throw new Error(
        `FAIL: connection_request.sessionId = ${updatedReq?.sessionId}, expected ${accept.proposedSession.sessionId}`,
      );
    }
    console.log('[PASS] connection_requests.sessionId =', updatedReq.sessionId);

    // 8. Verify alert for counselor
    const alert = await ds.getRepository(Alert).findOne({
      where: {
        type: 'ai_proposed_session',
        counselorId: therapist.user.id,
        clientId: client.user.id,
      },
      order: { triggeredAt: 'DESC' },
    });
    if (!alert) throw new Error('FAIL: ai_proposed_session alert not found');
    if (alert.assignedToId !== therapist.user.id) {
      throw new Error('FAIL: alert.assignedToId mismatch');
    }
    console.log('[PASS] ai_proposed_session alert exists for counselor');

    // 9. Verify peer cancelled (Phase 3 coverage vẫn pass)
    if (accept.peerCancelled.length !== 1 || accept.peerCancelled[0] !== r2.id) {
      throw new Error(
        `FAIL: peerCancelled = ${JSON.stringify(accept.peerCancelled)}, expected [${r2.id}]`,
      );
    }
    const peerAfter = await ds.getRepository(ConnectionRequest).findOne({
      where: { id: r2.id },
    });
    if (peerAfter?.status !== 'cancelled') {
      throw new Error(`FAIL: peer request status = ${peerAfter?.status}`);
    }
    console.log('[PASS] peer request 2 cancelled, peerCancelled array correct');

    // 10. Verify GET /schedule/sessions?status=proposed xuất hiện session
    const list = (await api(
      therapistSession,
      'GET',
      '/schedule/sessions?status=proposed',
    )) as { sessions: Array<{ id: string; status: string }> };
    const found = list.sessions.find((s) => s.id === accept.proposedSession!.sessionId);
    if (!found) {
      throw new Error('FAIL: session not returned by GET /schedule/sessions?status=proposed');
    }
    console.log('[PASS] GET /schedule/sessions?status=proposed returns session');

    // 11. Verify status=scheduled KHÔNG trả proposed session (filter chính xác)
    const listScheduled = (await api(
      therapistSession,
      'GET',
      '/schedule/sessions?status=scheduled',
    )) as { sessions: Array<{ id: string; status: string }> };
    const foundInScheduled = listScheduled.sessions.find(
      (s) => s.id === accept.proposedSession!.sessionId,
    );
    if (foundInScheduled) {
      throw new Error('FAIL: proposed session bị trả về trong status=scheduled filter');
    }
    console.log('[PASS] status=scheduled filter KHÔNG leak proposed session');

    // Cleanup
    await ds.getRepository(TherapySession).delete({ id: accept.proposedSession.sessionId });
    await ds.getRepository(ConnectionRequest).delete({ id: r1.id });
    await ds.getRepository(ConnectionRequest).delete({ id: r2.id });
    await ds.getRepository(Alert).delete({ id: alert.id });
    console.log('\nCleanup done. ALL PHASE 4 CHECKS PASSED');
  } finally {
    await ds.destroy();
  }
}

main().catch((err) => {
  console.error('\nVERIFY FAILED:', err.message);
  process.exit(1);
});
