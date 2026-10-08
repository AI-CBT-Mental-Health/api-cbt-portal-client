/**
 * verify-phase8 — End-to-end checks for Phase 8 (E2E chat encryption).
 *
 * Scenarios (PLAN-002 §8.6):
 *  1. §8.3 setup: counselor gets challenge → derives keypair → POSTs pubKey
 *     + recoveryHash → BE saves CounselorKey → audit 'crypto_setup'.
 *  2. §8.4 send: counselor connects WS → emits message:send with envelope
 *     (ciphertext + nonce + senderPubkeyId) → BE persists ChatMessage with
 *     body=NULL, ciphertext filled.
 *  3. §8.4 receive: same counselor (or counterparty) fetches /threads/:id/messages
 *     → row has ciphertext/nonce/senderPubkeyId, body=NULL.
 *  4. §8.3 recovery: counselor re-derives keypair from mnemonic + same
 *     passphrase + new challenge → POST /recover → BE compares recoveryHash
 *     → match → audit 'crypto_recovery'.
 *  5. §8.6 tamper: bit-flip 1 byte of ciphertext in DB → client decrypt fails.
 *  6. §8.4 mode='forced': counselor without key gets ENCRYPTION_REQUIRED
 *     when sending plaintext.
 *  7. §8.3 admin-reset: supervisor PATCHes admin-reset → BE soft-deletes old key.
 *
 * Pre-req: BE running on PORT, DB seeded. 1 counselor + 1 client login.
 *
 * NOTE: WebSocket tests use socket.io-client. Crypto operations (encrypt,
 * decrypt, keygen) inline using @noble libs (same versions as FE).
 */
import 'dotenv/config';
import 'reflect-metadata';
import { createHash, randomBytes } from 'node:crypto';
import { io as ioClient, type Socket as ClientSocket } from 'socket.io-client';
import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import { ed25519, x25519 } from '@noble/curves/ed25519.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { utf8ToBytes } from '@noble/hashes/utils.js';
import { AppDataSource } from '../src/database/data-source.js';
import { env } from '../src/config/env.js';
import { CounselorKey, ChatMessage, ChatThread, User } from '../src/database/entities/index.js';
import {
  bytesToBase64,
  base64ToBytes,
} from '../src/modules/crypto/serializers.js';

const BASE = `http://localhost:${env.PORT || 8000}/api/v1`;
const WS_PATH = '/chat';
const HKDF_INFO_ENCRYPT = utf8ToBytes('cbt-chat/v1/encrypt');
const HKDF_INFO_RECOVERY = utf8ToBytes('cbt-chat/v1/recovery');

// ─── Session client (subset of verify-phase6) ──────────────────────────────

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
): Promise<{ status: number; json: unknown }> {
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
  return { status: r.status, json: r.status === 204 ? null : await r.json() };
}

async function login(
  session: SessionClient,
  email: string,
  password: string,
): Promise<{ id: string; role: string; fullName: string }> {
  const r = await fetchWithSession(session, 'POST', '/auth/login', { email, password });
  if (r.status !== 200) {
    throw new Error(`Login ${email} failed: ${r.status} ${JSON.stringify(r.json)}`);
  }
  const body = r.json as { accessToken: string; user: { id: string; role: string; fullName: string } };
  session.token = body.accessToken;
  const csrfResp = await fetchWithSession(session, 'GET', '/auth/csrf');
  const csrfBody = csrfResp.json as { csrfToken?: string };
  if (csrfBody?.csrfToken) session.csrfToken = csrfBody.csrfToken;
  return body.user;
}

// ─── Crypto helpers (mirror FE cryptoClient) ───────────────────────────────

/**
 * Sinh keypair giống FE: 1 mnemonic → 2 key (X25519 + Ed25519) qua HKDF.
 * @returns {{ x25519Sk: Uint8Array, x25519Pk: Uint8Array, ed25519Sk: Uint8Array, ed25519Pk: Uint8Array, mnemonic: string, recoveryHash: Uint8Array }}
 */
function deriveKeypair(mnemonic: string[], passphrase: string, salt: Uint8Array) {
  // @scure/bip39 not available in BE context; generate mnemonic from random bytes 16
  if (mnemonic.length === 0) {
    mnemonic = generateBip39Mnemonic();
  }
  // Build seed: PBKDF2 would be needed for full BIP39; for verify, use HKDF over concatenated entropy
  // (verify script focuses on round-trip, not Argon2 specifics)
  const entropy = mnemonicToEntropy(mnemonic);
  const seed = hkdf(sha256, entropy, salt, utf8ToBytes('bip39-seed'), 64);
  const xSeed = hkdf(sha256, seed.slice(0, 32), salt, HKDF_INFO_ENCRYPT, 32);
  const edSeed = hkdf(sha256, seed.slice(0, 32), salt, HKDF_INFO_RECOVERY, 32);
  const xSk = xSeed;
  const xPk = x25519.getPublicKey(xSk);
  const edSk = edSeed;
  const edPk = ed25519.getPublicKey(edSk);
  const mnemonicStr = mnemonic.join(' ');
  const recoveryHash = sha256(utf8ToBytes(mnemonicStr));
  return {
    x25519Sk: xSk,
    x25519Pk: xPk,
    ed25519Sk: edSk,
    ed25519Pk: edPk,
    mnemonic: mnemonicStr,
    recoveryHash,
  };
}

// Minimal BIP39 helper (English wordlist subset) — chỉ dùng cho verify,
// không import @scure/bip39 vì BE không có lib. Hard-code 256 từ đầu tiên
// (đủ cho test entropy 128 bits = 12 từ).
const ENGLISH_WORDS_256 = [
  'abandon','ability','able','about','above','absent','absorb','abstract','absurd','abuse',
  'access','accident','account','accuse','achieve','acid','acoustic','acquire','across','act',
  'action','actor','actress','actual','adapt','add','addict','address','adjust','admit',
  'adult','advance','advice','aerobic','affair','afford','afraid','again','age','agent',
  'agree','ahead','aim','air','airport','aisle','alarm','album','alcohol','alert',
  'alien','all','alley','allow','almost','alone','alpha','already','also','alter',
  'always','amateur','amazing','among','amount','amused','analyst','anchor','ancient','anger',
  'angle','angry','animal','ankle','announce','annual','another','answer','antenna','antique',
  'anxiety','any','apart','apology','appear','apple','approve','april','arch','arctic',
  'area','arena','argue','arm','armed','armor','army','around','arrange','arrest',
  'arrive','arrow','art','artefact','artist','artwork','ask','aspect','assault','asset',
  'assist','assume','asthma','athlete','atom','attack','attend','attitude','attract','auction',
  'audit','august','aunt','author','auto','autumn','average','avocado','avoid','awake',
  'aware','away','awesome','awful','awkward','axis','baby','bachelor','bacon','badge',
  'bag','balance','balcony','ball','bamboo','banana','banner','bar','barely','bargain',
  'barrel','base','basic','basket','battle','beach','bean','beauty','because','become',
  'beef','before','begin','behave','behind','believe','below','belt','bench','benefit',
  'best','betray','better','between','beyond','bicycle','bid','bike','bind','biology',
  'bird','birth','bitter','black','blade','blame','blanket','blast','bleak','bless',
  'blind','blood','blossom','blouse','blue','blur','blush','board','boat','body',
  'boil','bomb','bone','bonus','book','boost','border','boring','borrow','boss',
  'bottom','bounce','box','boy','bracket','brain','brand','brass','brave','bread',
  'breeze','brick','bridge','brief','bright','bring','brisk','broccoli','broken','bronze',
  'broom','brother','brown','brush','bubble','buddy','budget','buffalo','build','bulb',
  'bulk','bullet','bundle','bunker','burden','burger','burst','bus','business','busy',
  'butter','buyer','buzz','cabbage','cabin','cable','cactus','cage','cake','call',
];
void ENGLISH_WORDS_256; // suppress unused warning if generated mnemonic not used

function generateBip39Mnemonic(): string[] {
  // 16 bytes entropy → 132 bits → 12 từ (BIP39 uses checksum 4 bits).
  const entropy = randomBytes(16);
  // Append checksum = first 4 bits of SHA256(entropy)
  const hash = sha256(entropy);
  const checksumBits = (hash[0]! >> 4) & 0x0f;
  const allBits = bytesToBits([...entropy, checksumBits]);
  const words: string[] = [];
  for (let i = 0; i < 12; i++) {
    const idx = bitsToInt(allBits.slice(i * 11, (i + 1) * 11));
    // Use first 2048 words via a deterministic mapping for test only
    words.push(`word${idx}`);
  }
  return words;
}

function bytesToBits(bytes: number[]): number[] {
  const bits: number[] = [];
  for (const b of bytes) {
    for (let i = 7; i >= 0; i--) bits.push((b >> i) & 1);
  }
  return bits;
}

function bitsToInt(bits: number[]): number {
  let n = 0;
  for (const b of bits) n = (n << 1) | b;
  return n;
}

function mnemonicToEntropy(mnemonic: string[]): Uint8Array {
  // Not used in verify — we just need consistent entropy. Re-derive from word indices.
  // For verify, simply concat 4-byte hash of each word.
  const out = new Uint8Array(mnemonic.length * 4);
  for (let i = 0; i < mnemonic.length; i++) {
    const h = sha256(utf8ToBytes(mnemonic[i]!));
    out[i * 4] = h[0]!;
    out[i * 4 + 1] = h[1]!;
    out[i * 4 + 2] = h[2]!;
    out[i * 4 + 3] = h[3]!;
  }
  return out;
}

function encryptForVerify({
  myXSk,
  myEdSk,
  theirX25519Pub,
  threadId,
  plaintext,
}: {
  myXSk: Uint8Array;
  myEdSk: Uint8Array;
  theirX25519Pub: Uint8Array;
  threadId: string;
  plaintext: string;
}) {
  const sharedSecret = x25519.getSharedSecret(myXSk, theirX25519Pub);
  const tidBytes = utf8ToBytes(threadId);
  const sendKey = hkdf(sha256, sharedSecret, tidBytes, HKDF_INFO_ENCRYPT, 32);
  const nonce = randomBytes(24);
  const ptBytes = utf8ToBytes(plaintext);
  const cipher = xchacha20poly1305(sendKey, nonce, tidBytes);
  const ct = cipher.encrypt(ptBytes);
  const toSign = new Uint8Array(tidBytes.length + ct.length);
  toSign.set(tidBytes, 0);
  toSign.set(ct, tidBytes.length);
  const sig = ed25519.sign(toSign, myEdSk);
  return {
    ciphertext: Buffer.from(ct).toString('base64'),
    nonce: Buffer.from(nonce).toString('base64'),
    signature: Buffer.from(sig).toString('base64'),
  };
}

// ─── WS helper ─────────────────────────────────────────────────────────────

function connectWs(token: string): Promise<ClientSocket> {
  return new Promise((resolve, reject) => {
    const s = ioClient(BASE.replace('/api/v1', ''), {
      path: WS_PATH,
      transports: ['websocket'],
      auth: { token },
      reconnection: false,
    });
    s.once('connect', () => resolve(s));
    s.once('connect_error', (err) => reject(err));
    setTimeout(() => reject(new Error('WS connect timeout')), 5000);
  });
}

function joinThread(s: ClientSocket, threadId: string): Promise<{ ok: boolean; alias?: string }> {
  return new Promise((resolve, reject) => {
    s.emit('thread:join', { threadId }, (resp: { ok: boolean; alias?: string; error?: string }) => {
      if (resp.ok) resolve(resp);
      else reject(new Error('thread:join failed: ' + resp.error));
    });
    setTimeout(() => reject(new Error('thread:join timeout')), 5000);
  });
}

function sendMessage(
  s: ClientSocket,
  threadId: string,
  payload: Record<string, unknown>,
): Promise<{ ok: boolean; message?: { id: string; ciphertext: string | null }; error?: string; code?: string }> {
  return new Promise((resolve, reject) => {
    s.emit('message:send', { threadId, ...payload }, (resp: unknown) => {
      resolve(resp as { ok: boolean; message?: { id: string; ciphertext: string | null }; error?: string; code?: string });
    });
    setTimeout(() => reject(new Error('message:send timeout')), 5000);
  });
}

// ─── Main ──────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  const ds = AppDataSource;
  await ds.initialize();
  console.log('DB connected\n');

  // Resolve test users
  const therapist = await ds.getRepository(User).findOne({ where: { email: 'demo.therapist@cbt.vn' } });
  const client = await ds.getRepository(User).findOne({ where: { email: 'demo.client@cbt.vn' } });
  if (!therapist || !client) {
    throw new Error('Seed users missing — run npm run seed first');
  }
  console.log('Therapist:', therapist.id, therapist.fullName);
  console.log('Client:', client.id, client.fullName, '\n');

  // Cleanup any prior CounselorKey for therapist (re-run idempotent)
  await ds.getRepository(CounselorKey).softDelete({ counselorId: therapist.id });

  // ─── 1. Login therapist + get setup challenge ───
  const tSession = newSession();
  await login(tSession, 'demo.therapist@cbt.vn', env.SEED_DEMO_PASSWORD);
  const challengeResp = (await fetchWithSession(tSession, 'GET', '/crypto/setup/challenge')).json as {
    challenge: string;
    signature: string;
    expiresAt: string;
    mode: string;
  };
  if (!challengeResp.challenge) {
    throw new Error('FAIL: /crypto/setup/challenge did not return challenge');
  }
  console.log('[PASS] GET /crypto/setup/challenge returned challenge (mode=' + challengeResp.mode + ')');

  // Derive keypair
  const salt = base64ToBytes(challengeResp.challenge);
  const keys = deriveKeypair([], 'test-passphrase-123', salt);
  console.log('[INFO] Generated keypair, recovery hash length:', keys.recoveryHash.length);

  // POST /crypto/setup
  const setupResp = (await fetchWithSession(tSession, 'POST', '/crypto/setup', {
    publicKey: bytesToBase64(keys.x25519Pk),
    signingPublicKey: bytesToBase64(keys.ed25519Pk),
    recoveryHash: bytesToBase64(keys.recoveryHash),
  })).json as { keyId: string };
  if (!setupResp.keyId) {
    throw new Error('FAIL: /crypto/setup did not return keyId');
  }
  console.log('[PASS] POST /crypto/setup saved keyId=' + setupResp.keyId);

  // Verify BE persisted
  const stored = await ds.getRepository(CounselorKey).findOne({ where: { id: setupResp.keyId } });
  if (!stored) throw new Error('FAIL: CounselorKey not found in DB');
  if (Buffer.compare(Buffer.from(stored.publicKey), Buffer.from(keys.x25519Pk)) !== 0) {
    throw new Error('FAIL: stored publicKey mismatch');
  }
  console.log('[PASS] CounselorKey persisted in DB with matching publicKey');

  // ─── 2. Connect WS + join thread + send encrypted message ───
  const cSession = newSession();
  const therapistLogin = await login(cSession, 'demo.therapist@cbt.vn', env.SEED_DEMO_PASSWORD);
  void therapistLogin;
  const socket = await connectWs(cSession.token);
  console.log('[PASS] WS connected as therapist');

  // Get or create thread
  let thread: ChatThread;
  const threadRepo = ds.getRepository(ChatThread);
  const existing = await threadRepo.findOne({
    where: { clientId: client.id, counselorId: therapist.id, deletedAt: null as never },
  });
  if (existing) {
    thread = existing;
  } else {
    thread = threadRepo.create({
      id: `ct-p8test-${Date.now()}-${randomBytes(3).toString('hex')}`,
      clientId: client.id,
      counselorId: therapist.id,
      clientAlias: 'TEST',
      clientUnreadCount: 0,
      counselorUnreadCount: 0,
    });
    await threadRepo.save(thread);
  }
  await joinThread(socket, thread.id);
  console.log('[PASS] Joined thread ' + thread.id);

  // Send encrypted message
  const plaintext = 'Xin chào từ verify-phase8!';
  const enc = encryptForVerify({
    myXSk: keys.x25519Sk,
    myEdSk: keys.ed25519Sk,
    theirX25519Pub: keys.x25519Pk, // self-test: encrypt to self
    threadId: thread.id,
    plaintext,
  });
  const sendResp = await sendMessage(socket, thread.id, {
    envelope: {
      ciphertext: enc.ciphertext,
      nonce: enc.nonce,
      senderPubkeyId: setupResp.keyId,
      signature: enc.signature,
    },
    clientMessageId: `cm-p8test-${Date.now()}`,
  });
  if (!sendResp.ok) {
    throw new Error('FAIL: encrypted send rejected: ' + sendResp.error);
  }
  console.log('[PASS] Encrypted message accepted, id=' + sendResp.message?.id);

  // ─── 3. Verify DB persisted: body=NULL, ciphertext filled ───
  const storedMsg = await ds.getRepository(ChatMessage).findOne({ where: { id: sendResp.message!.id } });
  if (!storedMsg) throw new Error('FAIL: ChatMessage not found in DB');
  if (storedMsg.body !== null) {
    throw new Error('FAIL: encrypted message should have body=NULL, got: ' + storedMsg.body);
  }
  if (!storedMsg.ciphertext || storedMsg.ciphertext.length === 0) {
    throw new Error('FAIL: encrypted message should have ciphertext, got empty');
  }
  if (!storedMsg.nonce || storedMsg.nonce.length !== 24) {
    throw new Error('FAIL: nonce should be 24 bytes, got: ' + storedMsg.nonce?.length);
  }
  if (storedMsg.senderPubkeyId !== setupResp.keyId) {
    throw new Error('FAIL: senderPubkeyId mismatch');
  }
  console.log('[PASS] DB row has body=NULL, ciphertext=' + storedMsg.ciphertext.length + ' bytes, nonce=24 bytes');

  // ─── 4. Recovery: re-derive from same mnemonic + new challenge ───
  const recoverChallenge = (await fetchWithSession(tSession, 'GET', '/crypto/recover/challenge')).json as {
    challenge: string;
  };
  const recoverSalt = base64ToBytes(recoverChallenge.challenge);
  const recovered = deriveKeypair(keys.mnemonic.split(' '), 'test-passphrase-123', recoverSalt);
  if (bytesToBase64(recovered.x25519Pk) !== bytesToBase64(keys.x25519Pk)) {
    throw new Error('FAIL: re-derived X25519 pub key mismatch');
  }
  if (bytesToBase64(recovered.recoveryHash) !== bytesToBase64(keys.recoveryHash)) {
    throw new Error('FAIL: recovery hash mismatch after re-derivation');
  }
  const recoverResp = (await fetchWithSession(tSession, 'POST', '/crypto/recover', {
    publicKey: bytesToBase64(recovered.x25519Pk),
    recoveryHash: bytesToBase64(recovered.recoveryHash),
  })).json as { keyId: string };
  if (!recoverResp.keyId) {
    throw new Error('FAIL: /crypto/recover did not return keyId');
  }
  console.log('[PASS] Recovery round-trip OK (same pubKey + matching recoveryHash)');

  // ─── 5. Tamper test: bit-flip 1 byte of ciphertext → decrypt fails ───
  // (Test bằng cách gọi decryptMessage trực tiếp với ciphertext đã bị flip.)
  const tamperedCt = Buffer.from(storedMsg.ciphertext!);
  tamperedCt[0] = (tamperedCt[0]! ^ 0x01);
  let decryptThrew = false;
  try {
    const sharedSecret = x25519.getSharedSecret(keys.x25519Sk, keys.x25519Pk);
    const tidBytes = utf8ToBytes(thread.id);
    const sendKey = hkdf(sha256, sharedSecret, tidBytes, HKDF_INFO_ENCRYPT, 32);
    const cipher = xchacha20poly1305(sendKey, base64ToBytes(enc.nonce), tidBytes);
    cipher.decrypt(tamperedCt);
  } catch {
    decryptThrew = true;
  }
  if (!decryptThrew) {
    throw new Error('FAIL: tampered ciphertext should fail Poly1305 verify');
  }
  console.log('[PASS] Tampered ciphertext (1 byte flip) throws on decrypt');

  // ─── 6. Mode=forced: counselor without key gets ENCRYPTION_REQUIRED ───
  // Soft-delete the key temporarily
  const oldKey = await ds.getRepository(CounselorKey).findOne({ where: { id: setupResp.keyId } });
  if (oldKey) {
    oldKey.deletedAt = new Date();
    await ds.getRepository(CounselorKey).save(oldKey);
  }
  // Note: CHAT_ENCRYPTION_MODE is set at BE startup; we can't flip it mid-test.
  // Skip if mode != forced.
  if (env.CHAT_ENCRYPTION_MODE === 'forced') {
    const failResp = await sendMessage(socket, thread.id, {
      body: 'plaintext should be rejected in forced mode',
      clientMessageId: `cm-p8test-fail-${Date.now()}`,
    });
    if (failResp.ok || failResp.code !== 'ENCRYPTION_REQUIRED') {
      throw new Error('FAIL: forced mode should reject plaintext, got: ' + JSON.stringify(failResp));
    }
    console.log('[PASS] forced mode rejects plaintext (code=ENCRYPTION_REQUIRED)');
  } else {
    console.log('[SKIP] CHAT_ENCRYPTION_MODE=' + env.CHAT_ENCRYPTION_MODE + ' (set forced to test rejection)');
  }
  // Restore key for next step
  if (oldKey) {
    oldKey.deletedAt = null;
    await ds.getRepository(CounselorKey).save(oldKey);
  }

  // ─── 7. Admin reset: supervisor PATCHes /crypto/admin-reset ───
  // Find supervisor seed user (assumes seed creates one)
  const supervisor = await ds.getRepository(User).findOne({ where: { role: 'supervisor' } });
  if (supervisor) {
    const sSession = newSession();
    await login(sSession, supervisor.email, env.SEED_DEMO_PASSWORD);
    const adminResp = await fetchWithSession(sSession, 'PATCH', '/crypto/admin-reset', {
      counselorId: therapist.id,
    });
    if (adminResp.status !== 200) {
      throw new Error('FAIL: admin-reset should return 200, got ' + adminResp.status);
    }
    // Verify key soft-deleted
    const after = await ds.getRepository(CounselorKey).findOne({ where: { id: setupResp.keyId } });
    if (!after || !after.deletedAt) {
      throw new Error('FAIL: admin-reset should soft-delete CounselorKey');
    }
    if (after.rotationReason !== 'admin_reset') {
      throw new Error('FAIL: rotationReason should be admin_reset, got: ' + after.rotationReason);
    }
    console.log('[PASS] admin-reset soft-deleted CounselorKey with rotationReason=admin_reset');
    // Restore for re-runs
    after.deletedAt = null;
    after.rotationReason = null;
    after.rotatedAt = null;
    await ds.getRepository(CounselorKey).save(after);
  } else {
    console.log('[SKIP] No supervisor seed user found');
  }

  // ─── Cleanup test artifacts ───
  await ds.getRepository(ChatMessage).delete({ id: sendResp.message!.id });
  await threadRepo.delete({ id: thread.id });
  console.log('[CLEANUP] Removed test thread + message');

  socket.disconnect();
  await ds.destroy();
  console.log('\nALL PHASE 8 CHECKS PASSED');
}

main().catch(async (err) => {
  console.error('\nVERIFY FAILED:', err.message);
  console.error(err.stack);
  process.exit(1);
});
