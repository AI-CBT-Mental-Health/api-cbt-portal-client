/**
 * CORS wiring — HTTP (Express) va WebSocket (Socket.IO) phai dung CHUNG mot
 * danh sach origin resolve tu `src/config/cors.ts`.
 *
 * ## Bối cảnh
 *
 * Vite dev server chay o `http://localhost:5173` hoac `http://127.0.0.1:5173`.
 * Hai origin nay KHAC NHAU theo RFC 6454 (khac host, giong port) — browser gui
 * `Origin` header theo host nguoi dung go. Whitelist chi mot trong hai se lam
 * FE bi chan CORS "ngau nhien" tuy cach trinh duyet resolve host.
 *
 * ## Socket wildcard regression guard
 *
 * `cors` package so sanh CHUOI CHINH XAC khi `origin` la array — `'*'` ben
 * trong array KHONG bao gio match. Socket.IO forward `cors` options cho
 * Engine.IO, Engine.IO dung chinh `cors` package. Nen neu socket nhan
 * `origin: string[]`:
 * - wildcard `*` bi bo qua (moi origin deu bi chan),
 * - khong khop duoc logic function cua Express.
 *
 * Tests keep the existing socket wildcard restriction while checking both
 * explicitly allowed development loopback origins.
 *
 * Chạy: npx vitest run tests/unit/config/corsWiring.test.ts
 */
import { describe, expect, it, vi } from 'vitest';
import type express from 'express';
import request from 'supertest';
import cors from 'cors';
import type * as configEnv from '../../../src/config/env.js';

const mocks = vi.hoisted(() => ({
  socketOptions: null as null | { cors?: unknown },
  /** Origins ma `config/env.js` export — test gia de de mo rong kich thuoc. */
  envCorsOrigins: ['http://localhost:5173', 'http://127.0.0.1:5173'] as string[],
}));

vi.mock('../../../src/config/env.js', async (importOriginal) => {
  const actual = await importOriginal<typeof configEnv>();
  return {
    ...actual,
    get corsOrigins() {
      return mocks.envCorsOrigins;
    },
  };
});

vi.mock('socket.io', () => ({
  Server: class {
    constructor(_httpServer: unknown, options: { cors?: unknown }) {
      mocks.socketOptions = options;
    }
    use = vi.fn();
    on() {}
    to() {
      return { emit: vi.fn() };
    }
  },
}));
vi.mock('../../../src/modules/chat/infrastructure/presenceStore.js', () => ({
  markOnline: vi.fn(),
  markOffline: vi.fn(),
  getPresence: vi.fn(),
  PRESENCE_HEARTBEAT_MS: 30_000,
}));
vi.mock('../../../src/modules/chat/infrastructure/chatRateLimit.js', () => ({
  chatRateLimitMiddleware: vi.fn(),
}));
vi.mock('../../../src/modules/crypto/domain/cryptoKeyService.js', () => ({
  CryptoKeyService: class {},
}));
vi.mock('../../../src/modules/crypto/application/messageKeyService.js', () => ({
  MessageKeyService: class {},
}));
vi.mock('../../../src/modules/session-room/application/sessionCallService.js', () => ({
  trackSessionCall: vi.fn(),
}));
vi.mock('../../../src/modules/chat/infrastructure/chatMessageSend.js', () => ({
  handleMessageSend: vi.fn(),
  serializeMessage: vi.fn(),
}));

import { createChatSocket } from '../../../src/modules/chat/infrastructure/chatSocket.js';
import { createApp } from '../../../src/app.js';
import { resolveCorsOrigins } from '../../../src/config/cors.js';
import type { Db } from '../../../src/database/db.js';
import type { ChatService } from '../../../src/modules/chat/domain/chatService.js';
import type { Server } from 'node:http';

/**
 * Chay middleware `cors` that voi mot `Origin` gia dinh va tra ve header
 * `Access-Control-Allow-Origin` (undefined neu bi chan).
 *
 * Dung cho CA Express (app.ts) va Socket.IO (chatSocket.ts) vi ca hai cung
 * forward `cors` options cho cung mot package.
 */
function runCorsMiddleware(corsOptions: unknown, origin: string): string | undefined {
  const handler = cors(corsOptions as Parameters<typeof cors>[0]);
  const req = { headers: { origin } } as express.Request;
  let allowOrigin: string | undefined;
  const res = {
    getHeader: () => undefined,
    setHeader: (key: string, value: string) => {
      if (key === 'Access-Control-Allow-Origin') allowOrigin = value;
    },
    end: () => res,
  } as unknown as express.Response;
  handler(req, res, () => undefined);
  return allowOrigin;
}

/** Tao `createChatSocket` voi danh sach origin cho truoc va lay options CORS. */
function socketCorsOptions(origins: string[]): { cors?: unknown } {
  createChatSocket({
    httpServer: {} as Server,
    db: {} as Db,
    chatService: {} as ChatService,
    corsOrigins: origins,
  });
  const options = mocks.socketOptions;
  if (!options) throw new Error('Socket.IO server was not constructed');
  return options;
}

describe('Socket.IO CORS — createChatSocket', () => {
  it('cho phep http://localhost:5173', () => {
    const options = socketCorsOptions(['http://localhost:5173']);
    expect(runCorsMiddleware(options.cors, 'http://localhost:5173')).toBe('http://localhost:5173');
  });

  it('cho phep http://127.0.0.1:5173', () => {
    const options = socketCorsOptions(['http://127.0.0.1:5173']);
    expect(runCorsMiddleware(options.cors, 'http://127.0.0.1:5173')).toBe('http://127.0.0.1:5173');
  });

  it('chan origin la', () => {
    const options = socketCorsOptions(['http://localhost:5173']);
    expect(runCorsMiddleware(options.cors, 'https://evil.example.com')).toBeUndefined();
  });

  it('bat buoc gui cookie (credentials) cho socket', () => {
    const options = socketCorsOptions(['http://localhost:5173']) as {
      cors?: { credentials?: boolean };
    };
    expect(options.cors?.credentials).toBe(true);
  });

  it('does not expand a wildcard into credentialed socket access', () => {
    const options = socketCorsOptions(['*']);
    expect(runCorsMiddleware(options.cors, 'https://anything.example.com')).toBeUndefined();
  });
});

describe('Express CORS — createApp', () => {
  it('cho phep ca hai dang host cua Vite dev server', async () => {
    const response = await request(createApp({} as Db))
      .get('/api/docs.json')
      .set('Origin', 'http://localhost:5173');
    expect(response.headers['access-control-allow-origin']).toBe('http://localhost:5173');
  });

  it('khong set CORS header cho origin la', async () => {
    const response = await request(createApp({} as Db))
      .get('/api/docs.json')
      .set('Origin', 'https://evil.example.com');
    expect(response.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('ho tro wildcard khi CORS_ORIGINS chua "*"', async () => {
    mocks.envCorsOrigins = ['*'];
    const response = await request(createApp({} as Db))
      .get('/api/docs.json')
      .set('Origin', 'https://anything.example.com');
    expect(response.headers['access-control-allow-origin']).toBe('https://anything.example.com');
    mocks.envCorsOrigins = ['http://localhost:5173', 'http://127.0.0.1:5173'];
  });
});

describe('HTTP va socket dung chung mot quy tac', () => {
  it('cùng một danh sách origin cho ra cùng kết quả trên HTTP và socket', async () => {
    const origins = resolveCorsOrigins('http://localhost:5174', { isProduction: false });
    const socketOptions = socketCorsOptions(origins);
    const app = createApp({} as Db);

    for (const origin of ['http://localhost:5173', 'http://127.0.0.1:5173']) {
      const socketHeader = runCorsMiddleware(socketOptions.cors, origin);
      const httpResponse = await request(app).get('/api/docs.json').set('Origin', origin);
      expect(socketHeader).toBe(origin);
      expect(httpResponse.headers['access-control-allow-origin']).toBe(origin);
    }
  });
});
