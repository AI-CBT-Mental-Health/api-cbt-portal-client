import { afterEach, describe, expect, it, vi } from 'vitest';

async function loadConfig(overrides: Record<string, string>) {
  for (const [key, value] of Object.entries({
    NODE_ENV: 'test', VILAO_API_KEY: 'sk-test-only',
    VILAO_MANAGEMENT_TOKEN: 'pat-test-only', ...overrides,
  })) vi.stubEnv(key, value);
  vi.resetModules();
  try {
    const { env } = await import('../../src/config/env.js');
    return { error: '', inferenceUrl: env.VILAO_API_URL };
  } catch (error) {
    return { error: error instanceof Error ? error.message : 'Unknown configuration error', inferenceUrl: '' };
  }
}

afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });

describe('ViLao environment validation', () => {
  it('provides an inference test key when CI has no env file', async () => {
    vi.stubEnv('VILAO_API_KEY', undefined);
    vi.doMock('node:fs', () => ({ existsSync: () => false }));
    vi.resetModules();
    try {
      await import('../setup/env.js');
      expect(process.env.VILAO_API_KEY === 'sk-test-only').toBe(true);
      const result = await import('../../src/config/env.js');
      expect(result.env.VILAO_API_KEY === 'sk-test-only').toBe(true);
    } finally {
      vi.doUnmock('node:fs');
    }
  });

  it.each([
    ['VILAO_API_KEY', 'sk-'], ['VILAO_API_KEY', 'sk-test whitespace'],
    ['VILAO_API_KEY', 'pat-wrong-kind'], ['VILAO_MANAGEMENT_TOKEN', 'pat-'],
    ['VILAO_MANAGEMENT_TOKEN', 'pat-test whitespace'], ['VILAO_MANAGEMENT_TOKEN', 'sk-wrong-kind'],
  ])('rejects malformed %s', async (key, value) => {
    expect((await loadConfig({ [key]: value })).error).toContain(key);
  });

  it.each(['VILAO_API_KEY', 'VILAO_MANAGEMENT_TOKEN'])('rejects production placeholders in %s', async (key) => {
    expect((await loadConfig({ NODE_ENV: 'production', [key]: 'placeholder-test-only' })).error).toContain(key);
  });

  it.each(['VILAO_API_URL', 'VILAO_MANAGEMENT_URL'])('rejects insecure production %s', async (key) => {
    expect((await loadConfig({ NODE_ENV: 'production', [key]: 'http://gateway.example/v1' })).error).toContain(key);
  });

  it.each(['VILAO_API_URL', 'VILAO_MANAGEMENT_URL'])('rejects URL credentials in %s', async (key) => {
    expect((await loadConfig({ [key]: 'https://user:password@gateway.example/v1' })).error).toContain(key);
  });

  it('allows a local HTTP inference gateway in development', async () => {
    const result = await loadConfig({ VILAO_API_URL: 'http://localhost:8080/v1' });
    expect(result.error).toBe('');
    expect(result.inferenceUrl).toBe('http://localhost:8080/v1');
  });
});
