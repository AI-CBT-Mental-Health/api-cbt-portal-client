// Mo phong dung browser that goi /question-bank voi session admin that
import { writeFileSync } from 'node:fs';

const BASE = 'http://localhost:3000/api/v1';
const ORIGIN = 'http://localhost:5173';
const jar = new Map();

async function call(method, path, { body, headers = {} } = {}) {
  const cookies = [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
  const h = {
    'Origin': ORIGIN,
    'Sec-Fetch-Site': 'cross-site',
    'Content-Type': 'application/json',
    ...(cookies ? { 'Cookie': cookies } : {}),
    ...headers,
  };
  const resp = await fetch(`${BASE}${path}`, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
  const sc = resp.headers.get('set-cookie') ?? '';
  for (const c of sc.split(/,\s*(?=[A-Za-z0-9_-]+=)/)) {
    const semi = c.indexOf(';');
    const kv = (semi >= 0 ? c.slice(0, semi) : c).trim();
    const eq = kv.indexOf('=');
    if (eq > 0) jar.set(kv.slice(0, eq).trim(), kv.slice(eq + 1).trim());
  }
  const data = await resp.text();
  return { status: resp.status, data };
}

const csrf = await call('GET', '/auth/csrf');
console.log('csrf status', csrf.status, 'token', JSON.parse(csrf.data).csrfToken);
const csrfToken = JSON.parse(csrf.data).csrfToken;

const login = await call('POST', '/auth/login', { body: { email: 'admin@cbt.vn', password: '123456' }, headers: { 'X-CSRF-Token': csrfToken } });
console.log('login status', login.status);

const me = await call('GET', '/auth/me');
console.log('me status', me.status, 'data:', me.data.slice(0, 200));

const qb = await call('GET', '/question-bank');
console.log('question-bank status', qb.status);
console.log('question-bank data:', qb.data);
