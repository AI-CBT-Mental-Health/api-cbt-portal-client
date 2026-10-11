/**
 * llmClient — test fetch wrapper, retry logic, cost estimation.
 *
 * Mock `fetch` để không gọi provider thật trong test.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  VilaoError,
  chatCompletion,
  estimateCostVnd,
  extractContent,
  tryParseJson,
} from '../../../src/modules/ai/domain/llmClient.js';
import { env as envModule } from '../../../src/config/env.js';

const REAL_FETCH = global.fetch;

function mockFetchOnce(status: number, body: unknown) {
  global.fetch = vi.fn(() =>
    Promise.resolve({
      ok: status >= 200 && status < 300,
      status,
      json: () => Promise.resolve(body),
    }),
  ) as unknown as typeof fetch;
}

function mockFetchSeq(responses: Array<{ status: number; body: unknown }>) {
  let i = 0;
  global.fetch = vi.fn(() => {
    const r = responses[i] ?? responses[responses.length - 1]!;
    i += 1;
    return Promise.resolve({
      ok: r.status >= 200 && r.status < 300,
      status: r.status,
      json: () => Promise.resolve(r.body),
    });
  }) as unknown as typeof fetch;
}

afterEach(() => {
  global.fetch = REAL_FETCH;
  vi.restoreAllMocks();
});

describe('estimateCostVnd', () => {
  it('áp dụng minimum 15₫ cho request rất ngắn', () => {
    expect(estimateCostVnd(1, 1)).toBe(15);
  });

  it('tính đúng cho 1M tokens input/output', () => {
    // 1M input × 160₫ + 1M output × 320₫ = 480₫
    expect(estimateCostVnd(1_000_000, 1_000_000)).toBe(480);
  });

  it('tính tỷ lệ tuyến tính', () => {
    // 10k input + 5k output = 1.6 + 1.6 = 3.2 (dưới minimum)
    expect(estimateCostVnd(10_000, 5_000)).toBe(15);
  });
});

describe('extractContent', () => {
  it('trích content từ response hợp lệ', () => {
    expect(
      extractContent({
        id: 'x',
        object: 'chat.completion',
        created: 0,
        model: 'kimi-k3',
        choices: [
          { index: 0, finish_reason: 'stop', message: { role: 'assistant', content: 'Xin chào' } },
        ],
        usage: { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 },
      }),
    ).toBe('Xin chào');
  });

  it('throw VilaoError khi content rỗng', () => {
    expect(() =>
      extractContent({
        id: 'x',
        object: 'chat.completion',
        created: 0,
        model: 'kimi-k3',
        choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: '' } }],
        usage: { prompt_tokens: 5, completion_tokens: 0, total_tokens: 5 },
      }),
    ).toThrow(VilaoError);
  });
});

describe('tryParseJson', () => {
  it('parse JSON hợp lệ', () => {
    expect(tryParseJson<{ a: number }>('{"a":1}')).toEqual({ a: 1 });
  });

  it('trả null khi JSON sai', () => {
    expect(tryParseJson('not json')).toBeNull();
  });
});

describe('chatCompletion', () => {
  it('gọi fetch với Bearer token + model mặc định', async () => {
    mockFetchOnce(200, {
      id: 'cmpl-1',
      object: 'chat.completion',
      created: 1,
      model: 'kimi-k3',
      choices: [
        { index: 0, finish_reason: 'stop', message: { role: 'assistant', content: 'ok' } },
      ],
      usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
    });

    const res = await chatCompletion(
      [{ role: 'user', content: 'hi' }],
      { skipRedaction: true },
    );

    expect(res.choices[0]!.message.content).toBe('ok');
    expect(res.model).toBe('kimi-k3');
    expect(global.fetch).toHaveBeenCalledWith(
      `${envModule.VILAO_API_URL.replace(/\/+$/, '')}/chat/completions`,
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          Authorization: `Bearer ${envModule.VILAO_API_KEY}`,
        }),
      }),
    );
  });

  it('retry khi gặp 429', async () => {
    mockFetchSeq([
      { status: 429, body: { error: { code: 'rate_limit', message: 'too fast' } } },
      {
        status: 200,
        body: {
          id: 'cmpl-2',
          object: 'chat.completion',
          created: 1,
          model: 'kimi-k3',
          choices: [
            { index: 0, finish_reason: 'stop', message: { role: 'assistant', content: 'ok' } },
          ],
          usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
        },
      },
    ]);

    const res = await chatCompletion([{ role: 'user', content: 'hi' }], { skipRedaction: true });
    expect(res.choices[0]!.message.content).toBe('ok');
    expect(global.fetch).toHaveBeenCalledTimes(2);
  });

  it('fail ngay khi 4xx không phải 429 (vd auth)', async () => {
    mockFetchOnce(401, { error: { code: 'auth/invalid-token', message: 'bad token' } });
    await expect(
      chatCompletion([{ role: 'user', content: 'hi' }], { skipRedaction: true }),
    ).rejects.toThrow(VilaoError);
  });
});