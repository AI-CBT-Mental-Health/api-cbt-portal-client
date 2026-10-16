// scripts/typeorm-cli.mjs
// Wrapper chay TypeORM CLI voi tsx (ESM-friendly).
// Usage:
//   node scripts/typeorm-cli.mjs migration:generate src/database/migrations/Foo
//   node scripts/typeorm-cli.mjs migration:run
//   node scripts/typeorm-cli.mjs migration:revert
//
// Ly do ton tai: typeorm-ts-node-esm can ts-node, nhung project chi co
// tsx. Wrapper nay goi truc tiep @typeorm/cli thong qua tsx loader.

import { spawn } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const apiRoot = path.resolve(__dirname, '..');

const args = process.argv.slice(2);
if (args.length === 0) {
  console.error('Usage: node scripts/typeorm-cli.mjs <typeorm-command> [args...]');
  process.exit(1);
}

// Env tu docker/.env
const envPath = path.join(apiRoot, 'docker', '.env');
if (fs.existsSync(envPath)) {
  // Parse CRLF-tolerant, chi set neu chua co (uu tien env process).
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m) {
      const key = m[1];
      const val = m[2].replace(/^["']|["']$/g, '');
      if (!process.env[key]) process.env[key] = val;
    }
  }
}
// Map MSSQL_SA_PASSWORD -> DB_PASSWORD (docker-compose cung lam the).
if (process.env.MSSQL_SA_PASSWORD && !process.env.DB_PASSWORD) {
  process.env.DB_PASSWORD = process.env.MSSQL_SA_PASSWORD;
}
// COOKIE_SECURE / COOKIE_SAME_SITE: schema validation can fail neu khong parse
// duoc. Force-inject khi chua co.
if (!process.env.COOKIE_SECURE) process.env.COOKIE_SECURE = 'false';
if (!process.env.COOKIE_SAME_SITE) process.env.COOKIE_SAME_SITE = 'lax';
if (!process.env.DB_HOST) process.env.DB_HOST = 'localhost';
if (!process.env.DB_PORT) process.env.DB_PORT = '1437';
if (!process.env.DB_USER) process.env.DB_USER = 'sa';
if (!process.env.DB_NAME) process.env.DB_NAME = 'cbt_portal';
// Sanitize CRLF trailing cua env (docker/.env co the bi Windows CRLF).
for (const k of Object.keys(process.env)) {
  if (typeof process.env[k] === 'string' && process.env[k].includes('\r')) {
    process.env[k] = process.env[k].replace(/\r/g, '');
  }
}

// TypeORM CLI cua @typeorm/cli: goi qua tsx de ESM compile.
const typeormBin = path.join(apiRoot, 'node_modules', 'typeorm', 'cli.js');
if (!fs.existsSync(typeormBin)) {
  console.error('Cannot find typeorm cli at', typeormBin);
  process.exit(1);
}

// tsx se load typeorm CLI qua Node ESM.
// Trong WSL, npm symlink k co .cmd. Goi truc tiep qua Node de tranh
// shell resolution issue.
const useShell = process.platform === 'win32';
const tsxEntry = path.join(apiRoot, 'node_modules', 'tsx', 'dist', 'cli.mjs');
if (!fs.existsSync(tsxEntry)) {
  console.error('Cannot find tsx entry at', tsxEntry);
  process.exit(1);
}
const nodeBin = process.execPath; // node hien tai dang chay
const child = spawn(
  nodeBin,
  [tsxEntry, typeormBin, '-d', 'src/database/data-source.ts', ...args],
  { stdio: 'inherit', env: process.env, cwd: apiRoot },
);
child.on('exit', (code) => process.exit(code ?? 1));
