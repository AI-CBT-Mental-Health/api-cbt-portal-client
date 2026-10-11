# api-cbt-portal-client (MIND Backend API)

> Backend API cho hệ thống **MIND** — nền tảng trị liệu nhận thức hành vi (CBT) kết nối tham vấn viên với thân chủ, hỗ trợ điều trị trầm cảm cho người Việt.

Service Node.js/Express cung cấp REST + WebSocket, dùng MS SQL Server làm database chính và Redis làm cache. Service này được mount bởi SPA `cbt-portal-client` ở `../cbt-portal-client`.

## Mục lục

- [Stack & phiên bản](#stack--phiên-bản)
- [Yêu cầu môi trường](#yêu-cầu-môi-trường)
- [Cấu trúc thư mục](#cấu-trúc-thư-mục)
- [Khởi động nhanh với Docker Compose](#khởi-động-nhanh-với-docker-compose)
- [Khởi động thủ công (không Docker)](#khởi-động-thủ-công-không-docker)
- [Biến môi trường](#biến-môi-trường)
- [Database & migration](#database--migration)
- [Seed dữ liệu](#seed-dữ-liệu)
- [Scripts tiện ích](#scripts-tiện-ích)
- [Chạy unit/integration test](#chạy-unitintegration-test)
- [API & WebSocket](#api--websocket)
- [Troubleshooting](#troubleshooting)

---

## Stack & phiên bản

| Hạng mục | Công nghệ | Phiên bản |
| --- | --- | --- |
| Runtime | Node.js | **>= 24** (xem `.nvmrc` ở repo root = `24`) |
| Ngôn ngữ | TypeScript | 6.x (strict + `noUncheckedIndexedAccess`) |
| HTTP framework | Express | 5.2.1 |
| ORM | TypeORM | 1.1.1 (`synchronize: false` — chỉ migration) |
| Database | MS SQL Server | 2022 (Express — Docker image `mcr.microsoft.com/mssql/server:2022-latest`) |
| Cache | Redis | 7-alpine |
| Realtime | Socket.IO | 4.8.x (mount tại `/chat`) |
| Validation | Zod | 4.6.5 (cả schema entity lẫn env) |
| Logging | Pino + pino-http + pino-pretty | 10.x / 11.x / 13.x |
| Security | helmet, cors, csrf-csrf, express-rate-limit | — |
| Background job | node-cron (in-process) | cho race-timeout / reminder / retention / deletion |
| Test | Vitest + Supertest | 5.x |

> **Bắt buộc dùng WSL Ubuntu** (xem rule `wsl-ubuntu-shell.mdc` ở `.cursor/rules/`). Mọi shell command trong tài liệu này giả định bạn đã mở WSL và `cd` vào thư mục gốc của dự án.

---

## Yêu cầu môi trường

Trước khi bắt đầu, đảm bảo máy đã có:

| Tool | Phiên bản tối thiểu | Kiểm tra |
| --- | --- | --- |
| **Node.js** | 24.x | `node --version` (nên dùng `nvm` và `nvm use` ở repo root) |
| **npm** | 11.x (đi kèm Node 24) | `npm --version` |
| **WSL Ubuntu** | 22.04+ | `wsl -l -v` |
| **Docker Desktop** (bật WSL integration) | 4.x+ | `docker --version` (chạy trong WSL) |
| **SQL Server CLI** (tuỳ chọn, để debug ngoài Docker) | 18+ | `sqlcmd -?` (chỉ cần nếu *không* dùng Docker) |

Khuyến nghị: dùng Docker cho cả MSSQL + Redis + API để tránh mất thời gian cài SQL Server trên Windows.

---

## Cấu trúc thư mục

```
api-cbt-portal-client/
├── src/
│   ├── server.ts                    # Bootstrap: dotenv → DataSource → Express → Socket.io → Cron
│   ├── app.ts                       # Express app: middleware chain + v1 router
│   ├── config/
│   │   └── env.ts                   # Zod schema validate env (fail-fast lúc startup)
│   ├── core/
│   │   ├── logger/                  # Pino instance + redact rules
│   │   ├── http/                    # rate-limit, logging, error handler
│   │   ├── errors/                  # AppError + ERROR_CODES
│   │   └── cache/                   # Redis client + budget tracking
│   ├── database/
│   │   ├── data-source.ts           # TypeORM DataSource duy nhất (đăng ký migrations tường minh)
│   │   ├── entities/                # 26+ entity — match schema MSSQL
│   │   ├── migrations/              # 16 migration TypeORM (chạy bằng npm run migration:run)
│   │   ├── seeds/run-seeds.ts       # Seed JSON mock từ FE + 4 tài khoản demo
│   │   ├── cli/
│   │   │   ├── run-migrations.ts    # npm run migration:run
│   │   │   ├── revert-migration.ts  # npm run migration:revert
│   │   │   ├── db-reset.ts          # npm run db:reset (xoá toàn bộ data + reseed)
│   │   │   ├── fix-partners-data.ts # npm run db:fix-partners
│   │   │   ├── verify-migrations.ts # Bị gọi bởi migration:check / migration:run
│   │   │   └── ...
│   │   └── naming-strategy.ts       # SnakeNamingStrategy
│   ├── modules/                     # Mỗi module = domain + infrastructure + presentation
│   │   ├── auth/                    # Login / register / cookie session
│   │   ├── matching/                # AI therapist matching (PHQ-9 scoring)
│   │   ├── connection-requests/     # Race-request flow
│   │   ├── chat/                    # Socket.io realtime + persistence
│   │   ├── session-room/            # REST + WS cho phòng trị liệu
│   │   ├── notifications/           # In-app + email + web-push
│   │   ├── crypto/                  # E2E chat encryption (Phase 8)
│   │   ├── retention/               # Phase 10 — cron retention + archive
│   │   ├── account/                 # Account deletion cron
│   │   └── ... (24 module tổng cộng)
│   ├── routes/index.ts              # Gom tất cả router → /api/v1/*
│   ├── types/                       # Shared TypeScript types
│   └── docs/openapi.ts              # Spec OpenAPI phục vụ Swagger UI
│
├── tests/                           # Vitest unit + integration test
│   ├── unit/                        # Pure-function test, không cần DB
│   ├── integration/                 # Supertest + ioredis-mock, dùng MSSQL thật
│   └── setup/env.ts                 # Load .env.test trước khi run test
│
├── scripts/                         # CLI tool chạy độc lập (one-shot maintenance)
│   ├── check-migrations-registered.ts   # Wrapper CLI cho verify-migrations
│   ├── check-enums.mjs              # So sánh enum TS vs enum DB
│   ├── check-sql-comments.mjs       # Audit comment SQL
│   ├── gen-vapid.ts                 # Sinh cặp VAPID key
│   ├── reset-db.ts                  # Reset DB ngoài Docker
│   └── ...
│
├── docker/
│   ├── docker-compose.yml           # Stack: mssql + api + redis
│   ├── Dockerfile                   # Multi-stage: builder → runtime (node:24-alpine)
│   └── .env                         # Biến môi trường riêng cho compose (gitignored)
│
├── .env.example                     # Template — copy thành .env để dev ngoài Docker
├── .env                             # Bí mật thật (gitignored)
├── eslint.config.js
├── prettierrc.json
├── tsconfig.json
├── tsconfig.build.json
└── vitest.config.ts
```

---

## Khởi động nhanh với Docker Compose

> Đây là cách được khuyến nghị nhất vì một lệnh có cả MSSQL + Redis + API.

### Bước 1 — Chuẩn bị file `.env` cho compose

`docker/.env` là file bí mật (đã bị `.gitignore` loại trừ). Lần đầu tiên, **copy từ `.env.example`** rồi sửa các giá trị mặc định cho phù hợp:

```bash
cd /mnt/d/Sources/ai-cbt-mental-health/api-cbt-portal-client
cp .env.example docker/.env
```

Mở `docker/.env` và đảm bảo:

- `MSSQL_SA_PASSWORD` — đổi sang mật khẩu mạnh, **không chứa `#` hay `$`** (dotenv sẽ cắt `#` làm comment khiến kết nối thất bại).
- `JWT_ACCESS_SECRET` & `JWT_REFRESH_SECRET` — chuỗi hex >= 32 byte. Sinh nhanh:
  ```bash
  node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
  ```
- `CSRF_SECRET` — chuỗi hex khác hai secret trên.
- `KEY_SERVER_SECRET` — chuỗi hex >= 32 byte (Phase 8 — ký HMAC cho E2E chat challenge).
- `CORS_ORIGINS` — nếu FE chạy ở domain khác, thêm vào đây (phân cách dấu phẩy).

### Bước 2 — Khởi động stack

```bash
cd /mnt/d/Sources/ai-cbt-mental-health/api-cbt-portal-client
wsl -e bash -c "cd /mnt/d/Sources/ai-cbt-mental-health/api-cbt-portal-client && docker compose -f docker/docker-compose.yml up -d --build"
```

Lần đầu chạy sẽ tốn 1-3 phút để pull image MSSQL + build API. Sau đó kiểm tra:

```bash
wsl -e bash -c "cd /mnt/d/Sources/ai-cbt-mental-health/api-cbt-portal-client && docker compose -f docker/docker-compose.yml ps"
```

Đợi đến khi `cbt-mssql` chuyển sang `healthy` (healthcheck mất tối đa 45-60s) thì API mới bắt đầu chạy.

### Bước 3 — Chạy migration lần đầu

API container **không tự chạy migration** lúc start. Sau khi MSSQL healthy, chạy thủ công từ host:

```bash
wsl -e bash -c "cd /mnt/d/Sources/ai-cbt-mental-health/api-cbt-portal-client && npm run migration:run"
```

> Script sẽ tự guard `migration:check` — phát hiện nếu có file trong `src/database/migrations/` chưa được đăng ký trong `data-source.ts`.

### Bước 4 — Seed dữ liệu (tuỳ chọn)

```bash
wsl -e bash -c "cd /mnt/d/Sources/ai-cbt-mental-health/api-cbt-portal-client && npm run seed"
```

Lệnh này đọc 20 file JSON từ `../cbt-portal-client/public/_legacy/data/` (hoặc `public/data/` fallback) rồi nạp vào DB, đồng thời tạo 4 tài khoản demo:

| Email | Mật khẩu | Vai trò |
| --- | --- | --- |
| `demo.client@cbt.vn` | `123456` (xem `SEED_DEMO_PASSWORD`) | client |
| `demo.therapist@cbt.vn` | `123456` | therapist |
| `demo.supervisor@cbt.vn` | `123456` | supervisor |
| `demo.admin@cbt.vn` | `123456` | admin |

> **Idempotent**: chạy seed nhiều lần an toàn (dùng `upsert` theo PK).

### Bước 5 — Verify

```bash
# Health (public)
curl http://localhost:8000/api/v1/health

# Health sâu (DB + Redis)
curl http://localhost:8000/api/v1/health/ready

# Swagger UI
xdg-open http://localhost:8000/api/docs     # hoặc mở trực tiếp trên Windows: http://localhost:8000/api/docs
```

### Log & tắt stack

```bash
# Xem log realtime (Ctrl+C để thoát)
wsl -e bash -c "cd /mnt/d/Sources/ai-cbt-mental-health/api-cbt-portal-client && docker compose -f docker/docker-compose.yml logs -f"

# Chỉ log của API
wsl -e bash -c "cd /mnt/d/Sources/ai-cbt-mental-health/api-cbt-portal-client && docker compose -f docker/docker-compose.yml logs -f api"

# Tắt stack (giữ volume)
wsl -e bash -c "cd /mnt/d/Sources/ai-cbt-mental-health/api-cbt-portal-client && docker compose -f docker/docker-compose.yml stop"

# Tắt + xoá container (giữ volume MSSQL/Redis)
wsl -e bash -c "cd /mnt/d/Sources/ai-cbt-mental-health/api-cbt-portal-client && docker compose -f docker/docker-compose.yml down"

# Tắt + xoá container + xoá volume (reset sạch)
wsl -e bash -c "cd /mnt/d/Sources/ai-cbt-mental-health/api-cbt-portal-client && docker compose -f docker/docker-compose.yml down -v"
```

---

## Khởi động thủ công (không Docker)

> Chỉ dành cho debug từ IDE. Cần cài sẵn MSSQL + Redis trên máy.

### Bước 1 — Cài MSSQL & Redis trên host

- **MSSQL**: cài SQL Server 2019/2022 Express, mở cổng `1433`, đặt password cho `sa`. Hoặc cài qua Docker nhưng mount port khác (xem bước Docker ở trên — chỉ cần service `mssql`).
- **Redis** (Windows): dùng Memurai hoặc cài WSL rồi `sudo apt install redis-server`. Cổng khuyến nghị `6380` để tránh xung đột `6379`.

### Bước 2 — Cấu hình `.env`

```bash
cd /mnt/d/Sources/ai-cbt-mental-health/api-cbt-portal-client
cp .env.example .env
```

Sửa các giá trị sau trong `.env`:

- `DB_HOST=localhost` (hoặc `DB_HOST_DOCKER=mssql` nếu MSSQL nằm trong container)
- `DB_PASSWORD=<mật khẩu sa bạn đã đặt>`
- `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `CSRF_SECRET`, `KEY_SERVER_SECRET` — sinh bằng `node -e "..."` như trên.
- `REDIS_URL=redis://localhost:6380` (cổng bạn đã cài).
- `CORS_ORIGINS=http://localhost:5173` (cổng Vite của FE).

### Bước 3 — Cài dependency + migration + seed

```bash
cd /mnt/d/Sources/ai-cbt-mental-health/api-cbt-portal-client

# Cài (CI/ll giống production)
npm ci

# Migration (lần đầu + mỗi lần có migration mới)
npm run migration:run

# Seed dữ liệu demo
npm run seed
```

### Bước 4 — Chạy dev server

```bash
npm run dev                # tsx watch — auto-restart khi sửa .ts
npm run dev:debug          # bật AI_DEBUG=1 (verbose hơn cho AI chat use-case)
```

Server lắng nghe tại `http://localhost:8000`, log ra `pino-pretty` có màu.

---

## Biến môi trường

Tất cả biến được validate bằng Zod schema tại `src/config/env.ts`. **Khởi động BE mà thiếu/không hợp lệ = fail ngay** (in ra danh sách lỗi chi tiết, thoát code 1).

### Tổng hợp cách sinh secret

Mọi secret dưới đây đều yêu cầu **>= 32 ký tự** (`env.ts` validate `.min(32)`). Chạy trong WSL Ubuntu:

```bash
# Khuyến nghị cho production (96 hex char, độ dư thừa cao)
openssl rand -hex 48

# Tối thiểu đạt yêu cầu (64 hex char)
openssl rand -hex 32

# Tương đương openssl rand -hex 32 nhưng encoding base64
openssl rand -base64 32

# Node.js (Windows PowerShell / macOS / không có openssl)
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"

# DB_PASSWORD riêng (>= 16 ký tự, base64 alphabet an toàn, KHÔNG chứa # hoặc $):
openssl rand -base64 24 | tr -d '=+/' | cut -c1-20

# VAPID keys (cặp public + private, PHẢI sinh cùng lúc):
npx web-push generate-vapid-keys
# hoặc:
npm run gen-vapid
```

> Mỗi secret phải là chuỗi **KHÁC NHAU**. Trong production, `env.ts` còn reject giá trị chứa `thay_bang` / `placeholder` / `change-me` (xem `superRefine` trong `src/config/env.ts`).

### Nhóm `Server`

| Biến | Mặc định | Bắt buộc | Mô tả |
| --- | --- | --- | --- |
| `NODE_ENV` | `development` | ✅ | `development` / `test` / `production` |
| `PORT` | `8000` | – | Cổng HTTP |
| `API_PREFIX` | `/api/v1` | – | Prefix toàn bộ route v1 |
| `CORS_ORIGINS` | `http://localhost:5173` | – | Danh sách origin, phân cách dấu phẩy |

### Nhóm `Database`

> **`DB_PASSWORD`** KHÔNG ĐƯỢC chứa `#` hoặc `$` (dotenv cắt `#` thành comment, kết nối sẽ fail). Sinh mật khẩu mạnh ≥ 16 ký tự:
>
> ```bash
> openssl rand -base64 24 | tr -d '=+/' | cut -c1-20
> # hoặc:
> openssl rand -hex 16
> ```
>
> MSSQL Express yêu cầu password KHÔNG trùng tên đăng nhập (vd: tránh `Sa123456!`).

| Biến | Mặc định | Bắt buộc | Mô tả |
| --- | --- | --- | --- |
| `DB_HOST` | `localhost` | ✅ | Host MSSQL. Trong Docker đặt = `mssql` |
| `DB_PORT` | `1433` | – | – |
| `DB_USER` | `sa` | – | – |
| `DB_PASSWORD` | – | ✅ | Mật khẩu `sa`. **Không chứa `#` hay `$`** |
| `DB_NAME` | `cbt_portal` | ✅ | Tên database. Tự tạo nếu chưa có |
| `DB_LOGGING` | `false` | – | Bật log SQL query (verbose) |
| `DB_HOST_DOCKER` | `mssql` | – | Service name trong docker network (chỉ dùng trong Docker) |

### Nhóm `Auth` (JWT + cookie + CSRF)

> **Tất cả secret trong nhóm này sinh bằng `openssl rand -hex 32` (hoặc 48 cho production).** Mỗi secret PHẢI là chuỗi KHÁC NHAU. Xem hướng dẫn đầy đủ trong `.env.example`.

| Biến | Mặc định | Bắt buộc | Mô tả |
| --- | --- | --- | --- |
| `JWT_ACCESS_SECRET` | – | ✅ (>= 32 ký tự) | `openssl rand -hex 32` |
| `JWT_ACCESS_EXPIRES_IN` | `15m` | – | – |
| `JWT_REFRESH_SECRET` | – | ✅ (>= 32, **khác** `JWT_ACCESS_SECRET` ở production) | `openssl rand -hex 32` (lần khác) |
| `JWT_REFRESH_EXPIRES_IN` | `7d` | – | – |
| `BCRYPT_ROUNDS` | `10` | – | 4-15 |
| `CSRF_SECRET` | – | ✅ (>= 32, **khác** 2 secret trên) | `openssl rand -hex 32` (lần khác) |
| `COOKIE_SECURE` | `false` | – | **BẮT BUỘC `true` ở production** |
| `COOKIE_SAME_SITE` | `lax` | – | `lax` (dev) / `strict` / `none` (chỉ khi `COOKIE_SECURE=true`) |
| `COOKIE_DOMAIN` | (rỗng) | – | Chỉ khi FE/BE khác subdomain |

### Nhóm `Security & Rate-limit`

| Biến | Mặc định | Mô tả |
| --- | --- | --- |
| `MAX_LOGIN_ATTEMPTS` | `5` | Khoá tài khoản sau N lần login sai |
| `LOCK_DURATION_MINUTES` | `15` | Thời gian khoá |
| `RATE_LIMIT_WINDOW_MINUTES` | `15` | Cửa sổ rate limit chung |
| `RATE_LIMIT_MAX` | `100` | Số request tối đa / IP / window |
| `AUTH_RATE_LIMIT_MAX` | `30` | Áp dụng cho `/auth/*` |
| `CLINICAL_RATE_LIMIT_MAX` | `30` | Áp dụng cho endpoint lâm-sàng |

### Nhóm `AI / Vilao LLM`

| Biến | Mặc định | Mô tả |
| --- | --- | --- |
| `VILAO_API_KEY` | `placeholder-dev-key` | Bearer token từ console Vilao (dạng `pat-xxx`) |
| `VILAO_API_URL` | `https://api.vilao.ai/v1` | OpenAI-compatible base URL |
| `VILAO_MODEL` | `kimi-k3` | Model mặc định |
| `AI_MONTHLY_BUDGET_VND` | `5000000` | Ngân sách VND/tháng. `0` = unlimited. Vượt = tự chặn. |

### Nhóm `E2E chat (Phase 8)`

> **`KEY_SERVER_SECRET`** sinh bằng `openssl rand -hex 32` hoặc `openssl rand -base64 32`. Xem `.env.example` để biết thêm.

| Biến | Mặc định | Mô tả |
| --- | --- | --- |
| `CHAT_ENCRYPTION_MODE` | `opportunistic` | `off` / `opportunistic` / `forced` |
| `KEY_SERVER_SECRET` | – | Hex >= 32 byte. **KHÔNG dùng để derive user key.** |

### Nhóm `Notifications (Phase 9)`

> **Gmail SMTP_PASS** phải là App Password (16 ký tự), sinh từ <https://myaccount.google.com/apppasswords>.  
> **VAPID keys** sinh cùng lúc bằng `npx web-push generate-vapid-keys` hoặc `npm run gen-vapid`. Cặp public/private PHẢI khớp nhau.

| Biến | Mặc định | Mô tả |
| --- | --- | --- |
| `SMTP_HOST` | `smtp.gmail.com` | – |
| `SMTP_PORT` | `587` | – |
| `SMTP_USER` / `SMTP_PASS` | – | User + App Password (Gmail yêu cầu 2FA + App Password) |
| `SMTP_FROM` | – | Địa chỉ gửi |
| `SMTP_FROM_NAME` | `MIND` | Tên hiển thị |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | – | `npx web-push generate-vapid-keys` hoặc `npm run gen-vapid` |
| `VAPID_SUBJECT` | `mailto:admin@cbt.vn` | – |

### Nhóm `Cloudinary`

> Cloud Name + API Key + API Secret lấy từ dashboard Cloudinary. **KHÔNG commit giá trị thật vào repo.** Chỉ cần `cloud_name` cho FE; `api_key` + `api_secret` chỉ đặt ở BE.

| Biến | Mặc định | Mô tả |
| --- | --- | --- |
| `CLOUDINARY_CLOUD_NAME` | `placeholder-cloud` | Từ dashboard Cloudinary |
| `CLOUDINARY_API_KEY` | `placeholder-key` | – |
| `CLOUDINARY_API_SECRET` | `placeholder-secret` | – |
| `CLOUDINARY_UPLOAD_FOLDER` | `mind-portal` | Folder gốc mọi upload |

### Nhóm `Redis`

| Biến | Mặc định | Mô tả |
| --- | --- | --- |
| `REDIS_URL` | `redis://localhost:6380` | Trong Docker dùng `redis://redis:6379` |
| `REDIS_ENABLED` | `true` | `false` = tắt cache (debug) |
| `REDIS_DEFAULT_TTL_SECONDS` | `300` | TTL mặc định |
| `REDIS_MONTHLY_BUDGET_VND` | `500000` | `0` = unlimited |
| `REDIS_INSTANCE_COUNT` | `1` | 1 cho standalone, 3/6 cho Sentinel/Cluster |

### Nhóm `Seed`

| Biến | Mặc định | Mô tả |
| --- | --- | --- |
| `SEED_DEMO_PASSWORD` | `123456` | Mật khẩu chung cho 4 tài khoản demo |

> **Lưu ý quan trọng**:
> - Toàn bộ giá trị mặc định có chứa `thay_bang` hoặc `placeholder` sẽ **bị reject** khi `NODE_ENV=production` (xem `superRefine` trong `src/config/env.ts`).
> - Khi `NODE_ENV=production`, BE cũng cảnh báo nếu `REDIS_URL` trỏ về `localhost` (thường là chưa sửa compose env).

---

## Database & migration

### Tạo database lần đầu

Nếu dùng Docker: không cần làm gì — `docker-compose.yml` mount volume `mssql-data` và DB `cbt_portal` sẽ được tạo bởi migration lần đầu (TypeORM + MSSQL không tự tạo DB, phải tạo thủ công):

```bash
# Vào MSSQL container và tạo DB
wsl -e bash -c "docker exec -it cbt-mssql /opt/mssql-tools18/bin/sqlcmd -S localhost -U sa -P 'Your_strong!Passw0rd' -C -Q 'CREATE DATABASE cbt_portal'"
```

> Lưu ý MSSQL 2022 bắt buộc `-C` (TrustServerCertificate) khi chưa cấu hình cert.

Nếu chạy ngoài Docker: tạo DB bằng SSMS / Azure Data Studio / `sqlcmd` tương tự.

### Chạy migration

```bash
# Lần đầu + mỗi lần có file mới trong src/database/migrations/
npm run migration:run
```

Script sẽ:

1. Guard trước bằng `migration:check` — phát hiện file migration mới chưa được `import` + đăng ký vào `migrations: [...]` trong `src/database/data-source.ts`. Nếu thiếu → fail ngay (tránh bug schema lệch).
2. `dataSource.runMigrations({ transaction: 'all' })` — apply theo thứ tự timestamp.
3. Log danh sách migration đã apply + cảnh báo nếu còn pending.

### Revert migration

```bash
# Revert file migration MỚI NHẤT đã apply
npm run migration:revert
```

> TypeORM 1.x không hỗ trợ revert nhiều file một lúc — revert từng file một. Dùng `db:reset` nếu muốn xoá sạch.

### Kiểm tra migration đã đăng ký đủ

```bash
npm run migration:check
```

### Tự động generate migration khi sửa entity

> Hiện tại dự án **không dùng** `typeorm migration:generate` (chưa ổn định với TypeORM 1.x). Thay vào đó, tạo migration thủ công:

1. Tạo file `src/database/migrations/<timestamp>-TenMigrations.ts` (timestamp dạng `Date.now()`).
2. Implement class extend `MigrationInterface` với `up()` / `down()`.
3. **Quan trọng**: `import` class đó ở đầu `src/database/data-source.ts` rồi thêm vào mảng `migrations: [...]`.
4. Chạy `npm run migration:check` để xác nhận đăng ký đúng.

---

## Seed dữ liệu

Seed đọc 20 file JSON từ FE (`../cbt-portal-client/public/_legacy/data/` hoặc fallback `public/data/`) rồi nạp vào DB, đồng thời tạo 4 tài khoản demo.

```bash
npm run seed
```

Đặc điểm:

- **Idempotent** — dùng `upsert` theo PK, chạy lại nhiều lần an toàn.
- **Tự chuẩn hoá FK** — `IdResolver` map `mockId → dbId` để xử lý JSON mock không nhất quán giữa `c-001` / `client-001` / `counselor-1`.
- **KHÔNG chạy được ở production** — script throw error ngay nếu `NODE_ENV=production`.

### Reset toàn bộ & reseed (dev only)

```bash
npm run db:reset
```

Lệnh này:

1. Tắt FK check trên toàn bộ table.
2. `DELETE FROM` tất cả các bảng.
3. Bật lại FK check.
4. Tự động gọi `npm run seed`.

> **Cảnh báo**: lệnh này xoá TOÀN BỘ dữ liệu. Tuyệt đối không chạy trên production.

### Sửa nhanh dữ liệu partners

```bash
npm run db:fix-partners
```

---

## Scripts tiện ích

### Trong `package.json`

| Lệnh | Mục đích |
| --- | --- |
| `npm run dev` | Chạy server với `tsx watch` (auto-restart) |
| `npm run dev:debug` | Như trên + bật `AI_DEBUG=1` |
| `npm run build` | Biên dịch TypeScript → `dist/` |
| `npm start` | Chạy production từ `dist/server.js` |
| `npm run migration:run` | Apply toàn bộ migration chưa apply |
| `npm run migration:check` | Kiểm tra file migration đã đăng ký đủ |
| `npm run migration:revert` | Revert migration mới nhất |
| `npm run seed` | Nạp dữ liệu demo từ JSON |
| `npm run db:reset` | Xoá sạch + reseed (DEV ONLY) |
| `npm run db:fix-partners` | Sửa nhanh bảng `partners` |
| `npm test` | Vitest unit + integration |
| `npm run test:watch` | Watch mode |
| `npm run test:coverage` | Có coverage (ngưỡng 80% trên domain/core/config) |
| `npm run lint` | ESLint |
| `npm run lint:fix` | ESLint với `--fix` |
| `npm run typecheck` | `tsc --noEmit` (không build) |
| `npm run check:enums` | So sánh enum TS với enum trong DB |
| `npm run check:sql` | Audit comment SQL |
| `npm run format` / `format:check` | Prettier |

### Trong `scripts/`

| Script | Mục đích |
| --- | --- |
| `gen-vapid.ts` | Sinh cặp VAPID key cho Web Push (Phase 9.2) |
| `reset-db.ts` | Reset DB ngoài Docker |
| `check-cascade-paths.ts` | Audit cascade FK |
| `check-constraint-names.ts` | Đối chiếu tên ràng buộc DB vs code |
| `check-reserved-words.ts` | Phát hiện cột dùng từ khoá SQL |
| `check-syntax.cjs` / `count-braces.cjs` / `find-unbalanced.cjs` | Công cụ debug cú pháp |
| `apply-phase4-migration.ts` | One-shot apply migration Phase 4 |
| `debug-migration.ts` / `debug-qb.mjs` / `debug-history.mjs` / `inspect-db.ts` | Debug TypeORM QueryBuilder |
| `demo-list-alerts.ts` / `demo-mark-declined.ts` / `reset-demo-data.ts` | Demo thao tác trên dữ liệu seed |
| `mark-migrations-applied.ts` | Đánh dấu migration là đã apply (khi cần skip) |
| `drop-orphaned-connection-requests.ts` | Cleanup FK treo |
| `test-fe-integration.mjs` | Smoke test FE↔BE integration |

---

## Chạy unit/integration test

### Test thường

```bash
npm test               # chạy 1 lần (CI mode)
npm run test:watch     # watch mode cho TDD
npm run test:coverage  # có coverage report
```

Vitest config (`vitest.config.ts`) yêu cầu:

- `setupFiles: ['tests/setup/env.ts']` — load `.env.test` trước khi run.
- `maxWorkers: 1` — integration test dùng chung DB nên phải chạy serial.
- Coverage threshold 80% trên `src/modules/*/domain/`, `src/core/`, `src/config/`.

### Test tích hợp cần MSSQL thật

`tests/integration/` chạy Supertest + ioredis-mock nhưng vẫn cần MSSQL đang chạy. Đảm bảo trước khi `npm test`:

```bash
# Nếu dùng Docker, MSSQL đã chạy ở cbt-mssql.
# Nếu không dùng Docker, khởi động DB trước:
sudo systemctl start mssql-server   # hoặc service tương đương trên máy bạn
```

Test dùng `.env.test` (nếu có) hoặc fallback về `.env`. Đảm bảo `DB_NAME` trỏ vào database test riêng (vd `cbt_portal_test`) để không ảnh hưởng dữ liệu dev.

---

## API & WebSocket

| Endpoint | Mô tả |
| --- | --- |
| `GET /api/v1/health` | Liveness — public, không auth |
| `GET /api/v1/health/ready` | Readiness — kiểm tra DB + Redis |
| `GET /api/docs` | Swagger UI (HTML) |
| `GET /api/docs.json` | OpenAPI spec (JSON) |
| `WS /chat` | Socket.IO realtime chat |
| `POST /api/v1/auth/*` | Login, register, refresh, logout |
| `GET/POST/PATCH /api/v1/counselors`, `/clients`, ... | 20+ resource theo module |
| `POST /api/v1/uploads` | Upload media (Cloudinary) |

Tất cả route v1 đều chạy qua:

1. **`helmet`** — header security.
2. **`cors`** — check `CORS_ORIGINS` whitelist.
3. **`cookieParser`** — đọc session cookie.
4. **`express.json`** với limit `2mb`.
5. **`pinoHttp`** — log request (đã redact password, token).
6. **`generalLimiter`** — rate limit chung (100 req/15min/IP).
7. **Fetch Metadata check** — chặn CSRF cơ bản qua header `Sec-Fetch-Site`.
8. **`csrfProtection`** — CSRF token cho non-safe methods.
9. **`errorHandler`** — chuẩn hoá response lỗi.

Auth flow chi tiết xem `docs/openapi.ts` + Swagger UI.

---

## Troubleshooting

### Lỗi `Login failed for user 'sa'`

- `DB_PASSWORD` trong `.env` không khớp với `MSSQL_SA_PASSWORD` trong `docker/.env`. Cả hai phải giống nhau.
- Mật khẩu chứa `#` hoặc `$` → dotenv cắt sai. Đổi sang ký tự khác.
- Container `cbt-mssql` chưa healthy — đợi thêm 30-60s rồi retry.

### `env.PORT is invalid` / fail-fast khi khởi động

`src/config/env.ts` in chi tiết từng biến lỗi. Sửa `.env` rồi restart. Nhớ:

- Tất cả secret phải >= 32 ký tự.
- Ở production: KHÔNG được dùng giá trị có chứa `thay_bang` / `placeholder`.

### Migration bị skip im lặng

- Chắc chắn đã `import` class migration trong `src/database/data-source.ts` và thêm vào mảng `migrations: [...]`.
- Chạy `npm run migration:check` để phát hiện.

### WebSocket không kết nối

- Kiểm tra `corsOrigins` đã chứa origin của FE.
- Vite proxy: xem `vite.config.js` của FE (`cbt-portal-client`), phải có proxy `/chat` + `ws: true` → `http://localhost:8000`.

### Redis `disconnected` trong `/health/ready`

- Container `mind-redis` chưa healthy.
- Nếu dùng ngoài Docker: kiểm tra `REDIS_URL` đúng cổng (mặc định `6380`).
- Lỗi này **không block request** — Redis là best-effort cache, DB là source of truth.

### Port `1433` đã bị chiếm trên Windows

SQL Server Express cài local thường nghe `1433`. `docker-compose.yml` đã map host port `1437` → container `1433` (xem `DB_HOST_PORT`). Khi kết nối từ host vào container, dùng `localhost,1437`. Trong app (chạy trong container) tự động dùng `mssql:1433`.

### `npm install` chậm hoặc lỗi peer deps

WSL có thể mount chậm qua `/mnt/d`. Khuyến nghị copy `node_modules` ra WSL home nếu thấy chậm, hoặc dùng Docker cho cả dev (mount source code vào container).

---

## Tài liệu liên quan

- [docs/openapi.ts](./src/docs/openapi.ts) — OpenAPI spec phục vụ Swagger UI.
- [docs/CHAPTER-06-IMPLEMENTATION.md](../docs/CHAPTER-06-IMPLEMENTATION.md) — Implementation journal (quá trình triển khai từng phase).
- [docs/FE-BE-INTEGRATION-PLAN.md](../docs/FE-BE-INTEGRATION-PLAN.md) — Kế hoạch tích hợp FE↔BE.
- [docs/ADR-001](../docs/ADR-001-patient-counselor-connection.md) & [ADR-002](../docs/ADR-002-anonymous-chat-e2e-notifications.md) — Quyết định kiến trúc.
- [docs/PLAN-001](../docs/PLAN-001-implement-patient-counselor-connection.md) & [PLAN-002](../docs/PLAN-002-anonymous-chat-e2e-notifications.md) — Kế hoạch từng epic.