import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../src/config/env.js', () => ({ env: {
  VILAO_MANAGEMENT_URL: 'https://vilao.ai/api/v2',
  VILAO_MANAGEMENT_TOKEN: 'pat-management-test-only',
  VILAO_API_KEY: 'sk-inference-test-only',
} }));

const fetchMock = vi.fn();
vi.stubGlobal('fetch', fetchMock);

const { vilaoManagementClient } = await import('../../../src/modules/ai/infrastructure/vilaoManagementClient.js');

afterEach(() => fetchMock.mockReset());

describe('vilaoManagementClient', () => {
  it('rejects a failed envelope even when HTTP status is 200', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ success: false, data: [], error: { code: 'auth/invalid-token' } })));
    await expect(vilaoManagementClient.getKeys()).rejects.toMatchObject({ status: 502, code: 'auth/invalid-token' });
  });

  it.each([null, [], 'invalid', 42])('rejects invalid successful JSON body %s', async (body) => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify(body)));
    await expect(vilaoManagementClient.getKeys()).rejects.toMatchObject({ status: 502, code: 'invalid-response' });
  });

  it('handles a JSON null error body without a TypeError', async () => {
    fetchMock.mockResolvedValue(new Response('null', { status: 401 }));
    await expect(vilaoManagementClient.getKeys()).rejects.toMatchObject({ status: 401 });
  });
  it('discards upstream messages and unrecognized error codes', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ error: {
      message: 'Rejected Bearer pat-management-test-only', code: 'pat-management-test-only',
    } }), { status: 403 }));
    await expect(vilaoManagementClient.getKeys()).rejects.toMatchObject({
      message: 'ViLao management API error 403', status: 403, code: undefined,
    });
  });

  it('normalizes transport errors without keeping their cause', async () => {
    fetchMock.mockRejectedValue(new Error('Request headers: Bearer pat-management-test-only'));
    const error = await vilaoManagementClient.getBalance().catch((error: unknown) => error);
    expect(error).toMatchObject({ message: 'ViLao management request failed', status: 502 });
    expect(error).not.toHaveProperty('cause');
  });

  it('calls v2 balance with the PAT and unwraps data', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ data: { balance: 48215 } }), { status: 200 }));

    await expect(vilaoManagementClient.getBalance()).resolves.toEqual({ balance: 48215 });
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/account/balance'),
      expect.objectContaining({ redirect: 'error', headers: expect.objectContaining({ Authorization: 'Bearer pat-management-test-only' }) }),
    );
  });

  it('preserves API error code and status', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ error: { code: 'auth/invalid-token', message: 'invalid' } }), { status: 401 }));

    await expect(vilaoManagementClient.getModels()).rejects.toMatchObject({ status: 401, code: 'auth/invalid-token' });
  });

  it('creates a deposit request with the documented amount body', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ data: { transaction_id: 'deposit-1', status: 'pending' } })));
    await expect(vilaoManagementClient.createTopup(100000)).resolves.toMatchObject({ transaction_id: 'deposit-1' });
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('/wallet/topup'), expect.objectContaining({ method: 'POST', body: JSON.stringify({ amount: 100000 }) }));
  });

  it('reads deposit status and encodes identifiers', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ data: { status: 'paid' } })));
    await vilaoManagementClient.getTopup('a/b');
    expect(fetchMock.mock.calls[0]?.[0]).toContain('/wallet/topup/a%2Fb');
  });

  it('reads and creates model subscriptions for a consumer key', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ data: [] })));
    await vilaoManagementClient.getSubscriptions('key-1');
    expect(fetchMock.mock.calls[0]?.[0]).toContain('/llm/keys/key-1/subscriptions');
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ success: true })));
    await expect(vilaoManagementClient.subscribe('key-1', { provider_id: 'provider-1', model_id: 'model-1', alias: 'my-model' })).resolves.toBeUndefined();
  });

  it('encodes usage query values', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ data: [] }), { status: 200 }));

    await vilaoManagementClient.getUsage({ days: 7, page_token: 'a b' });
    expect(fetchMock.mock.calls[0]?.[0]).toContain('/llm/usage?days=7&page_token=a+b');
  });

  it('preserves usage cursor and total count', async () => {
    const result = { data: [{ id: 'usage-1' }], total_count: 85, next_page_token: 'next' };
    fetchMock.mockResolvedValue(new Response(JSON.stringify(result), { status: 200 }));
    await expect(vilaoManagementClient.getUsage()).resolves.toEqual(result);
  });

  it('fetches wallet transactions with supported filters', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ data: [] }), { status: 200 }));

    await vilaoManagementClient.getTransactions({ page: 2, page_size: 20, status: 'paid' });
    expect(fetchMock.mock.calls[0]?.[0]).toContain('/wallet/transactions?page=2&page_size=20&status=paid');
  });
});
