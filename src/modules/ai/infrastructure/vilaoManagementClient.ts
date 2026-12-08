import { env } from '../../../config/env.js';

export interface VilaoAccountBalance {
  balance: number;
  withdrawable_balance?: number;
  used_balance?: number;
}

export interface VilaoManagementClient {
  getBalance(): Promise<VilaoAccountBalance>;
  createTopup(amount: number): Promise<unknown>;
  getTopup(id: string): Promise<unknown>;
  getSubscriptions(keyId: string): Promise<unknown>;
  subscribe(keyId: string, body: { provider_id: string; model_id: string; alias: string }): Promise<unknown>;
  unsubscribe(keyId: string, subscriptionId: string): Promise<unknown>;
  getModels(): Promise<unknown>;
  getKeys(): Promise<unknown>;
  getUsage(params?: { page?: number; page_size?: number; days?: number; page_token?: string }): Promise<unknown>;
  getTransactions(params?: { page?: number; page_size?: number; status?: string }): Promise<unknown>;
}

class VilaoManagementError extends Error {
  readonly status: number;
  readonly code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'VilaoManagementError';
    this.status = status;
    this.code = code && [
      'auth/missing-token', 'auth/invalid-token', 'auth/invalid-token-type',
      'auth/insufficient-scope', 'auth/account-banned', 'auth/unavailable',
      'rate-limit/exceeded', 'token/limit-reached', 'invalid-response',
    ].includes(code) ? code : undefined;
  }
}

async function request<T>(path: string, init?: RequestInit, preserveEnvelope = false): Promise<T> {
  const response = await fetch(`${env.VILAO_MANAGEMENT_URL.replace(/\/+$/, '')}${path}`, {
    ...init,
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      Authorization: `Bearer ${env.VILAO_MANAGEMENT_TOKEN}`,
      ...(init?.headers ?? {}),
    },
    signal: AbortSignal.timeout(15_000),
    redirect: 'error',
  }).catch(() => {
    throw new VilaoManagementError('ViLao management request failed', 502);
  });

  const body = (await response.json().catch(() => null)) as {
    data?: T;
    error?: { code?: string; message?: string };
    success?: boolean;
  } | null;

  if (!response.ok || body?.success === false || body?.error) {
    const status = response.ok ? 502 : response.status;
    throw new VilaoManagementError(
      `ViLao management API error ${status}`,
      status,
      body?.error?.code,
    );
  }

  if (body?.success === true && !Object.hasOwn(body, 'data') && init?.method && init.method !== 'GET') {
    return undefined as T;
  }
  if (!body || !Object.hasOwn(body, 'data')) {
    throw new VilaoManagementError('Invalid ViLao management response', 502, 'invalid-response');
  }
  return (preserveEnvelope ? body : body.data) as T;
}

export const vilaoManagementClient: VilaoManagementClient = {
  getBalance: () => request<VilaoAccountBalance>('/account/balance'),
  createTopup: (amount) => request('/wallet/topup', { method: 'POST', body: JSON.stringify({ amount }) }),
  getTopup: (id) => request(`/wallet/topup/${encodeURIComponent(id)}`),
  getSubscriptions: (keyId) => request(`/llm/keys/${encodeURIComponent(keyId)}/subscriptions`),
  subscribe: (keyId, body) => request(`/llm/keys/${encodeURIComponent(keyId)}/subscriptions`, { method: 'POST', body: JSON.stringify(body) }),
  unsubscribe: (keyId, subscriptionId) => request(`/llm/keys/${encodeURIComponent(keyId)}/subscriptions/${encodeURIComponent(subscriptionId)}`, { method: 'DELETE' }),
  getModels: () => request<unknown>('/llm/marketplace/models'),
  getKeys: () => request<unknown>('/llm/keys'),
  getUsage: (params = {}) => {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined) query.set(key, String(value));
    }
    const suffix = query.toString() ? `?${query.toString()}` : '';
    return request<unknown>(`/llm/usage${suffix}`, undefined, true);
  },
  getTransactions: (params = {}) => {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined) query.set(key, String(value));
    }
    const suffix = query.toString() ? `?${query.toString()}` : '';
    return request<unknown>(`/wallet/transactions${suffix}`, undefined, true);
  },
};

export { VilaoManagementError };
