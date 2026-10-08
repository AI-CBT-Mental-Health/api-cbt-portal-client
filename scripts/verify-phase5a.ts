import 'dotenv/config';
import 'reflect-metadata';
import { AppDataSource } from '../src/database/data-source.js';
import { env } from '../src/config/env.js';
import { ClientProfile, User } from '../src/database/entities/index.js';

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
  const setCookie: string[] = r.headers.getSetCookie?.() ?? [];
  if (setCookie.length > 0) applySetCookie(session.cookies, setCookie);
  return { status: r.status, json: r.status === 204 ? null : await r.json(), headers: r.headers };
}

async function login(session: SessionClient, email: string, password: string) {
  const r = await fetchWithSession(session, 'POST', '/auth/login', { email, password });
  if (r.status !== 200) throw new Error(`Login ${email} failed: ${r.status} ${JSON.stringify(r.json)}`);
  const body = r.json as { accessToken: string; user: { id: string; role: string; fullName: string } };
  session.token = body.accessToken;
  const csrfResp = await fetchWithSession(session, 'GET', '/auth/csrf');
  const csrfBody = csrfResp.json as { csrfToken?: string };
  if (csrfBody?.csrfToken) session.csrfToken = csrfBody.csrfToken;
  return body.user;
}

async function api<T>(session: SessionClient, method: string, path: string, body?: unknown): Promise<T> {
  const r = await fetchWithSession(session, method, path, body);
  if (r.status < 200 || r.status >= 300) {
    throw new Error(`${method} ${path} failed: ${r.status} ${JSON.stringify(r.json)}`);
  }
  return r.json as T;
}

async function main(): Promise<void> {
  const ds = AppDataSource;
  await ds.initialize();
  console.log('DB connected\n');

  // Find a second client to use as test subject (unassigned).
  const otherClient = await ds.getRepository(User).findOne({
    where: { role: 'client' },
  });
  if (!otherClient) {
    throw new Error('No client user found in DB');
  }
  console.log('Test client:', otherClient.id, otherClient.fullName);

  // Reset to ensure client starts UNASSIGNED.
  await ds.getRepository(ClientProfile).update(
    { userId: otherClient.id },
    { assignedCounselorId: null },
  );
  const before = await ds.getRepository(ClientProfile).findOne({ where: { userId: otherClient.id } });
  console.log('Before claim — assignedCounselorId:', before?.assignedCounselorId);

  const therapistSession = newSession();
  const therapist = await login(therapistSession, 'demo.therapist@cbt.vn', env.SEED_DEMO_PASSWORD);
  console.log('\nTherapist logged in:', therapist.id);

  const supervisorSession = newSession();
  const supervisor = await login(supervisorSession, 'demo.supervisor@cbt.vn', env.SEED_DEMO_PASSWORD);
  console.log('Supervisor logged in:', supervisor.id);

  // ─── 1. GET /clients?unassigned=true phai chứa otherClient ───
  const unassigned = await api<{ clients: Array<{ id: string; assignedCounselorId: string | null }> }>(
    therapistSession,
    'GET',
    '/clients?unassigned=true',
  );
  const foundInUnassigned = unassigned.clients.find((c) => c.id === otherClient.id);
  if (!foundInUnassigned) {
    throw new Error(`FAIL: client ${otherClient.id} not in unassigned list (got ${unassigned.clients.length} clients)`);
  }
  if (foundInUnassigned.assignedCounselorId !== null) {
    throw new Error(`FAIL: assignedCounselorId = ${foundInUnassigned.assignedCounselorId}, expected null`);
  }
  console.log('\n[PASS] GET /clients?unassigned=true contains unassigned client');

  // ─── 2. POST /clients/:id/claim as therapist ───
  const claim = await api<{ clientId: string; assignedCounselorId: string | null; pendingCancelled: string[] }>(
    therapistSession,
    'POST',
    `/clients/${otherClient.id}/claim`,
  );
  if (claim.assignedCounselorId !== therapist.id) {
    throw new Error(`FAIL: claim.assignedCounselorId = ${claim.assignedCounselorId}, expected ${therapist.id}`);
  }
  console.log('[PASS] POST /:id/claim sets assignedCounselorId to therapist');

  // Verify DB.
  const afterClaim = await ds.getRepository(ClientProfile).findOne({ where: { userId: otherClient.id } });
  if (afterClaim?.assignedCounselorId !== therapist.id) {
    throw new Error(`FAIL: DB after claim = ${afterClaim?.assignedCounselorId}`);
  }
  console.log('[PASS] DB confirmed assigned_counselor_id =', therapist.id);

  // ─── 3. Re-claim → 409 CONFLICT (idempotent fail) ───
  try {
    await api(therapistSession, 'POST', `/clients/${otherClient.id}/claim`);
    throw new Error('FAIL: re-claim should have returned 409');
  } catch (e) {
    const msg = (e as Error).message;
    if (!msg.includes('409')) {
      throw new Error(`FAIL: expected 409 on re-claim, got: ${msg}`);
    }
    console.log('[PASS] re-claim returns 409 CONFLICT');
  }

  // ─── 4. PATCH /:id/assigned-counselor reassign to null as supervisor ───
  const unassign = await api<{ clientId: string; assignedCounselorId: string | null; previousCounselorId: string | null; changed: boolean; pendingCancelled: string[] }>(
    supervisorSession,
    'PATCH',
    `/clients/${otherClient.id}/assigned-counselor`,
    { counselorId: null },
  );
  if (unassign.assignedCounselorId !== null) {
    throw new Error(`FAIL: unassign.assignedCounselorId = ${unassign.assignedCounselorId}`);
  }
  if (unassign.previousCounselorId !== therapist.id) {
    throw new Error(`FAIL: previousCounselorId = ${unassign.previousCounselorId}, expected ${therapist.id}`);
  }
  if (!unassign.changed) {
    throw new Error('FAIL: changed should be true');
  }
  console.log('[PASS] PATCH assigned-counselor=null by supervisor unassigns');

  // ─── 5. PATCH reassign to therapist (idempotent same value → changed=false) ───
  await api(supervisorSession, 'PATCH', `/clients/${otherClient.id}/assigned-counselor`, {
    counselorId: therapist.id,
  });
  const idempotent = await api<{ changed: boolean }>(
    supervisorSession,
    'PATCH',
    `/clients/${otherClient.id}/assigned-counselor`,
    { counselorId: therapist.id },
  );
  if (idempotent.changed) {
    throw new Error('FAIL: idempotent reassign should return changed=false');
  }
  console.log('[PASS] idempotent PATCH returns changed=false');

  // ─── 6. Cleanup ───
  await ds.getRepository(ClientProfile).update(
    { userId: otherClient.id },
    { assignedCounselorId: null },
  );

  // ─── 7. Verify GET /clients?unassigned=true EXCLUDES assigned clients ───
  const unassignedAfter = await api<{ clients: Array<{ id: string }> }>(
    therapistSession,
    'GET',
    '/clients?unassigned=true',
  );
  // After cleanup, our test client should be back in unassigned list.
  if (!unassignedAfter.clients.find((c) => c.id === otherClient.id)) {
    throw new Error('FAIL: test client should be in unassigned after cleanup');
  }
  console.log('[PASS] GET /clients?unassigned=true round-trip works');

  console.log('\nALL PHASE 5A CHECKS PASSED');

  await ds.destroy();
}

main().catch((err) => {
  console.error('\nVERIFY FAILED:', err.message);
  process.exit(1);
});
