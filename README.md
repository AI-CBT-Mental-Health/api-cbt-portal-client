# api-cbt-portal-client (MIND Backend API)

> Backend API cho hệ thống **MIND** — nền tảng trị liệu nhận thức hành vi
> (CBT) kết nối tham vấn viên với thân chủ, hỗ trợ điều trị trầm cảm
> cho người Việt.

Service Node.js + Express 5, dùng **MS SQL Server** làm database chính
và **Redis** làm cache. Cung cấp REST API + Socket.IO realtime cho SPA
`../cbt-portal-client`.

## Mục lục

- [Stack & phiên bản](#stack--phiên-bản)
- [Yêu cầu môi trường](#yêu-cầu-môi-trường)
- [Cấu trúc thư mục](#cấu-trúc-thư-mục)
- [Khởi động nhanh (đề xuất)](#khởi-động-nhanh-đề-xuất)
  - [A. Chỉ chạy infra (MSSQL + Redis) bằng Docker — BE chạy trực tiếp trên host](#a-chỉ-chạy-infra-mssql--redis-bằng-docker--be-chạy-trực-tiếp-trên-host)
  - [B. Chạy tất cả trên host (không Docker)](#b-chạy-tất-cả-trên-host-không-docker)
- [Biến môi trường](#biến-môi-trường)
- [Database & migration](#database--migration)
- [Seed dữ liệu](#seed-dữ-liệu)
- [Scripts tiện ích](#scripts-tiện-ích)
- [Cron jobs & background](#cron-jobs--background)
- [Test](#test)
- [API & WebSocket](#api--websocket)
- [Troubleshooting](#troubleshooting)

---

## Stack & phiên bản

| Hạng mục | Công nghệ | Phiên bản (xem `package.json`) |
| --- | --- | --- |
| Runtime | Node.js | `>= 22.0.0` (xem `engines.node`) |
| Ngôn ngữ | TypeScript | `6.0.3` (strict + `noUncheckedIndexedAccess`) |
| HTTP framework | Express | `5.2.1` |
| ORM | TypeORM | `1.1.1` (`synchronize: false` — chỉ migration) |
| Database | MS SQL Server | 2022 Express (image `mcr.microsoft.com/mssql/server:2022-latest`) |
| Cache | Redis | `7-alpine` |
| Realtime | Socket.IO | `^4.8.1` (mount tại `/chat`) |
| Validation | Zod | `4.6.5` (cả schema entity lẫn env) |
| Logging | Pino + pino-http + pino-pretty | `10.x` / `11.x` / `13.x` |
| Security | helmet, cors, csrf-csrf, express-rate-limit | — |
| Email | nodemailer | `^10.0.16` |
| Web Push | web-push | `^3.6.7` |
| Upload | multer + Cloudinary SDK | `^2.4.0` / `^2.11.0` |
| Background job | node-cron (in-process) | race-timeout / reminder / retention / deletion |
| Test | Vitest + Supertest | `5.0.3` / `7.3.1` |
| TS executor | tsx | `4.23.15` |

> **Môi trường dev chính**: Windows 10/11 + WSL Ubuntu 22+ + Docker Desktop
> (WSL integration bật). Tất cả lệnh trong tài liệu này giả định bạn mở
> PowerShell trên Windows; với lệnh cần bash/WSL sẽ ghi rõ `wsl -e bash -c`.
> Xem rule `.cursor/rules/sql-server-sqlcmd.mdc` và `ps-tools.mdc` để biết
> cách dùng `sqlcmd` qua WSL và pattern CLI tương ứng.

---

## Yêu cầu môi trường

| Tool | Phiên bản | Kiểm tra |
| --- | --- | --- |
| **Node.js** | 22.x trở lên (xem `engines.node`) | `node --version` |
| **npm** | 10.x+ (đi kèm Node 22) | `npm --version` |
| **Docker Desktop** (bật WSL integration) | 4.x+ | `docker --version` |
| **sqlcmd** (tuỳ chọn, để debug ngoài Docker) | 18+ | `sqlcmd -?` (cài sẵn trên Windows) |
| **WSL Ubuntu** (khuyến nghị cho E2E test) | 22.04+ | `wsl -l -v` |

Khuyến nghị: dùng Docker cho **MSSQL + Redis** (chạy trong container,
mount volume). **API chạy trực tiếp trên host** qua `npm run dev` để
tận dụng hot-reload của `tsx watch` và debug dễ hơn từ IDE.

---

## Cấu trúc thư mục

```
api-cbt-portal-client/
├── src/
│   ├── server.ts                       # Bootstrap: dotenv → DataSource → Express → Socket.io → Cron
│   ├── app.ts                          # Express app: middleware chain + v1 router
│   ├── config/
│   │   └── env.ts                      # Zod schema validate env (fail-fast lúc startup)
│   ├── core/
│   │   ├── logger/                     # Pino instance + redact rules
│   │   ├── http/                       # rate-limit, logging, error handler
│   │   ├── errors/                     # AppError + ERROR_CODES
│   │   └── cache/                      # Redis client + budget tracking
│   ├── database/
│   │   ├── data-source.ts              # TypeORM DataSource duy nhất (glob migrations)
│   │   ├── database.ts                 # Instance AppDataSource dùng runtime
│   │   ├── entities/                   # 50 entity — match schema MSSQL
│   │   ├── migrations/                 # Migration TypeORM (auto-load qua glob)
│   │   ├── seeds/run-seeds.ts          # Seed JSON mock từ FE + 4 tài khoản demo
│   │   ├── naming-strategy.ts          # SnakeNamingStrategy
│   │   ├── utils/                      # relationRef, helpers
│   │   └── cli/                        # CLI scripts (xem scripts dưới)
│   ├── modules/                        # 27 module — mỗi module = domain + application + infrastructure + presentation
│   │   ├── auth/                       # Login / register / cookie session / CSRF
│   │   ├── matching/                   # AI therapist matching (PHQ-9 scoring)
│   │   ├── connection-requests/        # Race-request flow + cron timeout
│   │   ├── chat/                       # Socket.io realtime + persistence (E2E crypto)
│   │   ├── session-room/               # REST + WS cho phòng trị liệu
│   │   ├── notifications/              # In-app + email + web-push + reminder cron
│   │   ├── crypto/                     # E2E chat key exchange (Phase 8)
│   │   ├── retention/                  # Cron retention + archive (Phase 10)
│   │   ├── account/                    # Account deletion cron (Phase 10)
│   │   ├── audit/                      # Audit log
│   │   ├── dashboard/                  # Role-based dashboard metrics
│   │   ├── ai/                         # AI chat / Vilao LLM proxy
│   │   ├── uploads/                    # Cloudinary media upload
│   │   ├── handouts, treatment, exercises, ... (xem danh sách đầy đủ trong `src/modules/`)
│   ├── routes/index.ts                 # Gom 23 router → /api/v1/*
│   ├── types/                          # Shared TypeScript types
│   └── docs/openapi.ts                 # Spec OpenAPI phục vụ Swagger UI
│
├── tests/                              # Vitest unit + integration test
│   ├── unit/                           # Pure-function test, không cần DB
│   ├── integration/                    # Supertest + ioredis-mock, dùng MSSQL thật
│   └── setup/env.ts                    # Load .env.test trước khi run test
│
├── scripts/                            # CLI tool chạy độc lập (one-shot maintenance)
│   ├── gen-vapid.ts                    # Sinh cặp VAPID key (Phase 9)
│   ├── reset-db.ts                     # Reset DB ngoài Docker
│   ├── check-enums.mjs                 # So sánh enum TS vs enum DB
│   ├── check-sql-comments.mjs          # Audit comment SQL
│   ├── check-cascade-paths.ts          # Audit cascade FK
│   ├── check-constraint-names.ts       # Đối chiếu tên ràng buộc DB vs code
│   ├── check-reserved-words.ts         # Phát hiện cột dùng từ khoá SQL
│   ├── check-migration.ts              # Audit migration so với schema
│   ├── mark-migrations-applied.ts      # Đánh dấu migration là đã apply (khi cần skip)
│   ├── drop-orphaned-connection-requests.ts  # Cleanup FK treo
│   ├── apply-phase4-migration.ts       # One-shot apply migration Phase 4
│   ├── fix-fk-cascade.mjs              # Vá cascade FK một lần
│   ├── setup-env.sh                    # Helper sinh .env.development nhanh
│   └── ...                             # (debug-, demo-, show-, count-, find-)
│
├── docker/
│   ├── docker-compose.infra.yml        # Stack INFRA: mssql + redis (KHÔNG có API container)
│   └── .env.fresh.example              # Template cho docker/.env.fresh
│
├── .env.development.example            # Template — copy thành .env.development
├── .env.development                    # Bí mật thật (gitignored)
├── eslint.config.js
├── prettierrc.json
├── tsconfig.json
├── tsconfig.build.json
└── vitest.config.ts
```

> **Lưu ý về `docker-compose.infra.yml`**: stack này chỉ chứa `mssql` + `redis`.
> Không có `api` service. Lý do: dev cycle của API cần `tsx watch` (hot reload)
> và IDE debugger gắn trực tiếp vào process Node — không thể làm điều đó
> với container. Khi deploy production thì `Dockerfile` (nếu có) build image
> riêng cho API và chạy bằng `node dist/server.js`.

---

## Khởi động nhanh (đề xuất)

### A. Chỉ chạy infra (MSSQL + Redis) bằng Docker — BE chạy trực tiếp trên host

Đây là cách khuyến nghị cho dev local. Ưu điểm: hot-reload từ `tsx watch`,
debug từ IDE không cần Docker-in-Docker, dùng lại MSSQL container cho cả
BE và integration test.

#### Bước 1 — Chuẩn bị file env cho Docker infra

```powershell
# Copy template (chỉ làm lần đầu)
Copy-Item D:\Sources\ai-cbt-mental-health\api-cbt-portal-client\docker\.env.fresh.example `
          D:\Sources\ai-cbt-mental-health\api-cbt-portal-client\docker\.env.fresh
```

Mở `docker/.env.fresh` và đặt 2 giá trị:

- `MSSQL_SA_PASSWORD` — mật khẩu mạnh, **không chứa `#` hay `$`** (dotenv
  sẽ cắt `#` thành comment, kết nối fail).
- `REDIS_PASSWORD` — mật khẩu Redis, >= 32 ký tự.

Mặc định host port: **MSSQL `1434` → container `1433`**, **Redis `6380` →
container `6379`** (cố ý tránh xung đột với SQL Server Express / Redis
native trên Windows).

#### Bước 2 — Khởi động MSSQL + Redis

```powershell
docker compose -f D:\Sources\ai-cbt-mental-health\api-cbt-portal-client\docker\docker-compose.infra.yml up -d
docker ps
```

Lần đầu mất 1-2 phút để pull images. Đợi tới khi cả `cbt-mssql` và
`mind-redis` chuyển sang `healthy` / `Up`. MSSQL thường mất 30-60s mới
thật sự sẵn sàng auth sau lần cold-start đầu tiên.

#### Bước 3 — Chuẩn bị file env cho BE

```powershell
# Copy template (chỉ làm lần đầu)
Copy-Item D:\Sources\ai-cbt-mental-health\api-cbt-portal-client\.env.development.example `
          D:\Sources\ai-cbt-mental-health\api-cbt-portal-client\.env.development
```

Mở `.env.development` và sửa các biến sau cho khớp với `docker/.env.fresh`:

- `DB_HOST=localhost` (vì BE chạy ngoài Docker, dùng host port 1434).
- `DB_PORT=1434` (host port mapping).
- `DB_USER=sa`
- `DB_PASSWORD=<giá trị MSSQL_SA_PASSWORD vừa đặt ở bước 1>`
- `REDIS_URL=redis://:REDIS_PASSWORD@localhost:6380` — lưu ý khi Redis có
  AUTH, format là `redis://:<password>@host:port`.
- `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `CSRF_SECRET`,
  `KEY_SERVER_SECRET` — sinh bằng `openssl rand -hex 32` (xem chi tiết
  trong [Biến môi trường](#biến-môi-trường)).
- `CORS_ORIGINS=http://localhost:5173,http://localhost:5174` (Vite FE mặc
  định chạy ở `5173`).

#### Bước 4 — Cài dependency, migration, seed

```powershell
cd D:\Sources\ai-cbt-mental-health\api-cbt-portal-client

npm ci                                 # cài từ lockfile

# Lần đầu cần tạo DB trước (MSSQL không tự tạo database)
# Inject password từ .env.development vào biến shell (KHÔNG log ra terminal)
Get-Content .env.development | ForEach-Object {
  if ($_ -match '^DB_PASSWORD=(.+)$') { $env:__DB_PWD = $matches[1] }
}
sqlcmd -S localhost,1434 -U sa -P "$env:__DB_PWD" -C -Q "CREATE DATABASE cbt_portal"
Remove-Item Env:__DB_PWD -ErrorAction SilentlyContinue

npm run migration:run                  # apply migration
npm run seed                           # nạp dữ liệu demo (idempotent)
```

#### Bước 5 — Chạy dev server

```powershell
npm run dev
# tsx watch — auto-restart khi sửa file .ts
# API:    http://localhost:3000/api/v1
# Health: http://localhost:3000/api/v1/health
# Docs:   http://localhost:3000/api/docs
# WS:     ws://localhost:3000/chat
```

> Lệnh `npm run dev` đã setup `tsx watch --env-file=.env.development` nên
> không cần load env thủ công. Sửa bất kỳ file `.ts` nào → tsx tự restart.

#### Bước 6 — Tắt / dọn stack

```powershell
# Tắt container (giữ volume MSSQL/Redis)
docker compose -f docker/docker-compose.infra.yml stop

# Tắt + xoá container (giữ volume)
docker compose -f docker/docker-compose.infra.yml down

# Tắt + xoá container + xoá volume (reset sạch — DATA MẤT)
docker compose -f docker/docker-compose.infra.yml down -v
```

---

### B. Chạy tất cả trên host (không Docker)

Chỉ dành cho debug. Cần cài sẵn:

- **MSSQL** SQL Server 2019/2022 Express, mở cổng `1433` hoặc cổng khác
  (cập nhật `DB_PORT` cho khớp), đặt password cho `sa`.
- **Redis** Windows: dùng Memurai hoặc cài WSL rồi
  `sudo apt install redis-server`. Cổng khuyến nghị `6380`.

Sau đó làm theo Bước 3, 4, 5 ở trên (bỏ qua Bước 1, 2).

---

## Biến môi trường

Tất cả biến được validate bằng Zod schema tại `src/config/env.ts`. Thiếu
hoặc không hợp lệ → **fail ngay lúc startup** (in chi tiết từng lỗi,
exit code `1`). File `.env.development.example` chứa toàn bộ placeholder
+ comment hướng dẫn sinh secret.

### Quy tắc chung

- **Bắt buộc khác nhau**: `JWT_ACCESS_SECRET` ≠ `JWT_REFRESH_SECRET` ≠
  `CSRF_SECRET` (ở production, env schema `superRefine` reject nếu trùng).
- **Độ dài tối thiểu**: hầu hết secret yêu cầu `>= 32` ký tự (validate
  bằng `z.string().min(32, ...)`).
- **Production guard**: ở `NODE_ENV=production`, env schema reject mọi
  giá trị chứa `thay_bang` / `placeholder` / `change` (xem
  `superRefine` cuối file `env.ts`).
- **Cookie**: nếu `COOKIE_SAME_SITE=none` mà `COOKIE_SECURE=false` →
  fail ngay (browser sẽ chặn cookie non-secure → triệu chứng khó debug
  là "login xong nhưng request sau 401").

### Sinh secret

Mở **PowerShell** (mọi tool có sẵn trên Windows), KHÔNG cần WSL:

```powershell
# Khuyến nghị cho production (96 hex char)
openssl rand -hex 48

# Tối thiểu đạt yêu cầu (64 hex char)
openssl rand -hex 32

# Base64 tương đương
openssl rand -base64 32

# Nếu không có openssl, dùng Node
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"

# DB_PASSWORD riêng (>= 16 ký tự, alphabet an toàn, tránh # và $):
openssl rand -base64 24

# VAPID keys (cặp public + private, sinh cùng lúc):
#   npm run gen-vapid KHÔNG có trong package.json — dùng CLI của web-push:
npx web-push generate-vapid-keys
```

> **Cảnh báo**: secret tạo ra ghi thẳng vào `.env.development` (gitignored),
> **không** log ra terminal, **không** commit, **không** paste vào chat.

### Bảng biến — nhóm `Server`

| Biến | Mặc định | Mô tả |
| --- | --- | --- |
| `NODE_ENV` | `development` | `development` / `test` / `production` |
| `PORT` | `3000` | Cổng HTTP |
| `API_PREFIX` | `/api/v1` | Prefix mọi route v1 |
| `CORS_ORIGINS` | `http://localhost:5173` | Danh sách origin, phân cách dấu phẩy |

### Nhóm `Database`

> **`DB_PASSWORD` KHÔNG chứa `#` hoặc `$`** (dotenv cắt `#` thành
> comment). MSSQL cũng từ chối password trùng tên đăng nhập (vd `Sa123!`).

| Biến | Mặc định | Mô tả |
| --- | --- | --- |
| `DB_HOST` | `localhost` | Trong container BE đặt = `mssql`. Ngoài Docker để `localhost` |
| `DB_PORT` | `1433` | Khi dùng docker-compose.infra.yml: `1434` (host port) |
| `DB_USER` | `sa` | – |
| `DB_PASSWORD` | – | **Bắt buộc**. Không chứa `#` / `$` |
| `DB_NAME` | `cbt_portal` | Tên database. Tự tạo qua `CREATE DATABASE` ở bước setup |
| `DB_LOGGING` | `false` | Bật log SQL query (verbose) |
| `DB_HOST_DOCKER` | `mssql` | Service name trong docker network (chỉ dùng khi BE chạy trong Docker) |

### Nhóm `Auth` (JWT + cookie + CSRF)

| Biến | Mặc định | Mô tả |
| --- | --- | --- |
| `JWT_ACCESS_SECRET` | – | **Bắt buộc** >= 32 ký tự |
| `JWT_ACCESS_EXPIRES_IN` | `15m` | – |
| `JWT_REFRESH_SECRET` | – | **Bắt buộc** >= 32, ở production phải khác `JWT_ACCESS_SECRET` |
| `JWT_REFRESH_EXPIRES_IN` | `7d` | – |
| `BCRYPT_ROUNDS` | `10` | 4-15, càng cao càng chậm |
| `CSRF_SECRET` | – | **Bắt buộc** >= 32, phải khác 2 secret JWT |
| `COOKIE_SECURE` | `false` | **BẮT BUỘC `true` ở production** |
| `COOKIE_SAME_SITE` | `lax` | `lax` (dev) / `strict` / `none` (chỉ khi `COOKIE_SECURE=true`) |
| `COOKIE_DOMAIN` | (rỗng) | Chỉ khi FE/BE khác subdomain |

### Nhóm `Security & Rate-limit`

| Biến | Mặc định | Mô tả |
| --- | --- | --- |
| `MAX_LOGIN_ATTEMPTS` | `5` | Khoá tài khoản sau N lần login sai |
| `LOCK_DURATION_MINUTES` | `15` | – |
| `RATE_LIMIT_WINDOW_MINUTES` | `15` | – |
| `RATE_LIMIT_MAX` | `100` | Tổng request/IP/window |
| `AUTH_RATE_LIMIT_MAX` | `10` | Áp dụng riêng cho `/auth/*` |
| `CLINICAL_RATE_LIMIT_MAX` | `30` | Áp dụng cho endpoint lâm sàng |

### Nhóm `Seed`

| Biến | Mặc định | Mô tả |
| --- | --- | --- |
| `SEED_DEMO_PASSWORD` | `123456` | Mật khẩu chung cho 4 tài khoản demo |

### Nhóm `AI / Vilao LLM`

| Biến | Mặc định | Mô tả |
| --- | --- | --- |
| `VILAO_API_KEY` | `placeholder-dev-key` | Bearer từ Vilao console (dạng `pat-xxx...`) |
| `VILAO_API_URL` | `https://api.vilao.ai/v1` | OpenAI-compatible base URL |
| `VILAO_MODEL` | `kimi-k3` | Model mặc định |
| `AI_MONTHLY_BUDGET_VND` | `5_000_000` | Ngân sách/tháng. `0` = unlimited |

### Nhóm `E2E chat (Phase 8)`

| Biến | Mặc định | Mô tả |
| --- | --- | --- |
| `CHAT_ENCRYPTION_MODE` | `opportunistic` | `off` / `opportunistic` / `forced` |
| `KEY_SERVER_SECRET` | – | **Bắt buộc** >= 32 byte, dùng cho HMAC ký challenge + audit. **KHÔNG** dùng để derive user key (chỉ counselor giữ private key) |

### Nhóm `Notifications (Phase 9)`

> Gmail `SMTP_PASS` phải là **App Password** (16 ký tự), tạo tại
> <https://myaccount.google.com/apppasswords> (cần bật 2FA trước).
> **VAPID keys** sinh cùng lúc bằng
> `npx web-push generate-vapid-keys`. Cặp public/private PHẢI khớp.

| Biến | Mặc định | Mô tả |
| --- | --- | --- |
| `SMTP_HOST` | `smtp.gmail.com` | – |
| `SMTP_PORT` | `587` | – |
| `SMTP_USER` / `SMTP_PASS` | – | Gmail: user + App Password |
| `SMTP_FROM` | – | Địa chỉ gửi |
| `SMTP_FROM_NAME` | `MIND` | Tên hiển thị |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | – | Sinh bằng `npx web-push generate-vapid-keys` |
| `VAPID_SUBJECT` | `mailto:admin@cbt.vn` | – |

### Nhóm `Cloudinary`

| Biến | Mặc định | Mô tả |
| --- | --- | --- |
| `CLOUDINARY_CLOUD_NAME` | `placeholder-cloud` | Từ dashboard Cloudinary |
| `CLOUDINARY_API_KEY` | `placeholder-key` | – |
| `CLOUDINARY_API_SECRET` | `placeholder-secret` | – |
| `CLOUDINARY_UPLOAD_FOLDER` | `mind-portal` | Folder gốc mọi upload |

### Nhóm `Redis`

| Biến | Mặc định | Mô tả |
| --- | --- | --- |
| `REDIS_URL` | `redis://localhost:6380` | Trong Docker network: `redis://redis:6379`. Có AUTH: `redis://:<password>@host:port` |
| `REDIS_ENABLED` | `true` | `false` = tắt cache (debug) |
| `REDIS_DEFAULT_TTL_SECONDS` | `300` | TTL mặc định |
| `REDIS_MONTHLY_BUDGET_VND` | `500_000` | `0` = unlimited |
| `REDIS_INSTANCE_COUNT` | `1` | 1 cho standalone, 3/6 cho Sentinel/Cluster |

---

## Database & migration

### Tạo database lần đầu

MSSQL không tự tạo database (chỉ tự tạo schema qua TypeORM migration).
Lần đầu phải `CREATE DATABASE` thủ công qua `sqlcmd` (KHÔNG mở SSMS /
Azure Data Studio / DBeaver — theo rule `sql-server-sqlcmd.mdc`):

```powershell
# Inject password từ .env.development vào shell (không log giá trị)
Get-Content D:\Sources\ai-cbt-mental-health\api-cbt-portal-client\.env.development |
  ForEach-Object { if ($_ -match '^DB_PASSWORD=(.+)$') { $env:__DB_PWD = $matches[1] } }

sqlcmd -S localhost,1434 -U sa -P "$env:__DB_PWD" -C -Q "CREATE DATABASE cbt_portal"
Remove-Item Env:__DB_PWD -ErrorAction SilentlyContinue
```

> `-C` (TrustServerCertificate) cần thiết khi container chưa có TLS cert.

### Chạy migration

```powershell
cd D:\Sources\ai-cbt-mental-health\api-cbt-portal-client

# Áp dụng tất cả migration chưa apply
npm run migration:run
```

Script `src/database/cli/run-migrations.ts`:

1. `AppDataSource.initialize()`.
2. `dataSource.runMigrations({ transaction: 'all' })` — chạy theo thứ tự
   timestamp.
3. Log danh sách migration đã apply + cảnh báo nếu còn pending.

### Revert migration

```powershell
# Revert file migration MỚI NHẤT đã apply
npm run migration:revert
```

> TypeORM 1.x **không** hỗ trợ revert nhiều file một lúc. Muốn xoá sạch
> → dùng `db:reset`.

### Tạo migration mới từ diff entities ↔ DB

Khi thêm/sửa entity, dùng wrapper `src/database/cli/generate-migration.ts`
đã inject `tsx/esm` cho TypeORM CLI (fix lỗi ESM resolve `.js` → `.ts`):

```powershell
npm run migration:generate -- TenMigrationMoi
# Ví dụ:
npm run migration:generate -- AddUserAvatarColumn
# → tạo file: src/database/migrations/<timestamp>-AddUserAvatarColumn.ts
```

### Tạo migration rỗng (chỉ skeleton)

```powershell
npm run migration:create
# → TypeORM CLI tạo file rỗng với up()/down() mặc định
```

### Auto-load migration

`data-source.ts` dùng glob `migrations/*.{ts,js}` để auto-load mọi file
trong folder. Chỉ cần `npm run migration:generate TenMoi` → file mới tự
động được pick up, **không cần sửa `data-source.ts`**.

### Force re-run migration (advanced)

Khi cần chạy lại migration đã apply (vd sửa logic bên trong nhưng TypeORM
skip vì mark là applied):

```powershell
# Xoá row trong bảng `migrations` để TypeORM apply lại
tsx --env-file=.env.development src/database/cli/force-rerun-migration.ts <MigrationName>
```

Mặc định hard-code tên migration `BackfillCourseImageByCategory1820000000000`.
Truyền tên khác làm argv[2] nếu cần.

---

## Seed dữ liệu

`src/database/seeds/run-seeds.ts` đọc 20 file JSON từ FE
(`../cbt-portal-client/public/_legacy/data/` hoặc fallback `public/data/`)
rồi nạp vào DB, kèm 4 tài khoản demo.

```powershell
npm run seed
```

Đặc điểm:

- **Idempotent** — dùng `upsert` theo PK, chạy lại nhiều lần an toàn.
- **Tự chuẩn hoá FK** — `IdResolver` map `mockId → dbId` để xử lý JSON
  mock không nhất quán (vd `c-001` / `client-001` / `counselor-1`).
- **Không chạy ở production** — script throw error ngay nếu
  `NODE_ENV=production`.

### 4 tài khoản demo (mật khẩu chung = `SEED_DEMO_PASSWORD`)

| Email | Vai trò |
| --- | --- |
| `demo.client@cbt.vn` | client |
| `demo.therapist@cbt.vn` | therapist |
| `demo.supervisor@cbt.vn` | supervisor |
| `demo.admin@cbt.vn` | admin |

### Reset toàn bộ & reseed (dev only)

```powershell
npm run db:reset
```

Script `src/database/cli/db-reset.ts`:

1. Tắt FK check trên toàn bộ table (qua `sp_MSforeachtable`).
2. `DELETE FROM` tất cả bảng.
3. Bật lại FK check.
4. Spawn `npm run seed` để nạp lại dữ liệu.

> **Cảnh báo**: lệnh này xoá TOÀN BỘ dữ liệu. **Tuyệt đối không chạy
> trên production**.

### Vá nhanh dữ liệu partners (one-shot)

```powershell
npm run db:fix-partners
```

Đọc lại `partners.json` từ FE và vá các row đang có `logo` chứa label
tiếng Việt (bug seed cũ) → set `logo=NULL`, `url=<URL parse được>`.
File `src/database/cli/fix-partners-data.ts` chỉ là vá tạm, seed chính
đã sửa cho lần `db:reset` kế tiếp.

---

## Scripts tiện ích

### Trong `package.json`

| Lệnh | Mục đích |
| --- | --- |
| `npm run dev` | `tsx watch` auto-restart khi sửa `.ts` |
| `npm run dev:debug` | Như trên + `AI_DEBUG=1` (verbose cho AI chat use-case) |
| `npm run build` | `tsc -p tsconfig.build.json` → `dist/` |
| `npm start` | Chạy production từ `dist/server.js` (cũng dùng `--env-file=.env.development`) |
| `npm run migration:run` | Apply toàn bộ migration chưa apply |
| `npm run migration:revert` | Revert migration mới nhất |
| `npm run migration:generate` | Tạo migration từ diff entities ↔ DB (cú pháp: `-- TenFile`) |
| `npm run migration:create` | Tạo migration rỗng (skeleton) |
| `npm run seed` | Nạp dữ liệu demo từ JSON |
| `npm run db:reset` | Xoá sạch + reseed (DEV ONLY) |
| `npm run db:fix-partners` | Vá `logo`/`url` cho bảng `partners` (one-shot) |
| `npm test` | Vitest 1 lần (CI mode) |
| `npm run test:watch` | Watch mode (TDD) |
| `npm run test:coverage` | Có coverage (ngưỡng 80% trên domain/core/config) |
| `npm run lint` | ESLint |
| `npm run lint:fix` | ESLint với `--fix` |
| `npm run typecheck` | `tsc --noEmit` (không build) |
| `npm run check:enums` | So sánh enum TS vs enum trong DB |
| `npm run check:sql` | Audit comment SQL |
| `npm run format` / `format:check` | Prettier |

### Trong `scripts/`

| Script | Mục đích |
| --- | --- |
| `gen-vapid.ts` | Sinh cặp VAPID key (chạy qua `tsx`, không có npm script) |
| `reset-db.ts` | Reset DB ngoài Docker (tương tự `db:reset` nhưng cho môi trường không Docker) |
| `check-cascade-paths.ts` | Audit cascade FK |
| `check-constraint-names.ts` | Đối chiếu tên ràng buộc DB vs code |
| `check-reserved-words.ts` | Phát hiện cột dùng từ khoá SQL |
| `check-migration.ts` | Audit migration so với schema hiện tại |
| `mark-migrations-applied.ts` | Đánh dấu migration là đã apply (khi cần skip) |
| `drop-orphaned-connection-requests.ts` | Cleanup FK treo |
| `apply-phase4-migration.ts` | One-shot apply migration Phase 4 |
| `fix-fk-cascade.mjs` | Vá cascade FK một lần |
| `setup-env.sh` | Helper sinh `.env.development` nhanh |
| `debug-migration.ts`, `debug-qb.mjs`, `debug-history.mjs`, `debug-profile.ts`, `inspect-db.ts` | Debug TypeORM QueryBuilder / schema |
| `demo-list-alerts.ts`, `demo-mark-declined.ts`, `reset-demo-data.ts` | Demo thao tác trên dữ liệu seed |
| `check-syntax.cjs`, `count-braces.cjs`, `find-unbalanced.cjs`, `bisect-paths.cjs`, `show-node.cjs`, `net-per-line.cjs`, `trace-depth.cjs` | Công cụ debug cú pháp / đo lường code |
| `typeorm-cli.mjs` | Wrapper `typeorm` CLI với tsx loader inject sẵn |
| `test-fe-integration.mjs` | Smoke test FE↔BE integration |

---

## Cron jobs & background

`src/server.ts` khởi động 4 cron in-process lúc boot (tắt tự động khi
nhận `SIGTERM` / `SIGINT`):

| Cron | Module | Mục đích |
| --- | --- | --- |
| `raceTimeoutCron` | `connection-requests/application` | Tự động huỷ race request quá hạn |
| `reminderCron` | `notifications/application` | Đẩy reminder cho session sắp tới (in-app + email + web-push) |
| `retentionCron` | `retention/application` | Archive dữ liệu cũ (Phase 10) |
| `deletionCron` | `account/application` | Xoá account đã đánh dấu xoá sau grace period (Phase 10) |

Ngoài ra `core/cache/index.js` có `startPeriodicLog()` — log 1 dòng
JSON/giờ gồm `hitRate`, `vndSpentMonth`, `opCountMonth` để monitoring
tool (Datadog/Loki) scrape từ log stream.

---

## Test

```powershell
npm test               # 1 lần (CI mode)
npm run test:watch     # watch mode cho TDD
npm run test:coverage  # có coverage report
```

Cấu hình `vitest.config.ts`:

- `setupFiles: ['tests/setup/env.ts']` — load `.env.test` trước khi run.
- `maxWorkers: 1` — integration test dùng chung DB, phải chạy serial.
- Coverage threshold **80%** trên `src/modules/*/domain/`, `src/core/`,
  `src/config/`.

### Test tích hợp cần MSSQL thật

`tests/integration/` chạy Supertest + ioredis-mock nhưng vẫn cần MSSQL
đang chạy (qua docker-compose.infra.yml). Test dùng `.env.test` (nếu có)
hoặc fallback `.env`. **Khuyến nghị** trỏ `DB_NAME` ở `.env.test` vào
DB riêng (vd `cbt_portal_test`) để không ảnh hưởng dữ liệu dev.

### E2E end-to-end (Playwright)

E2E test thuộc FE repo: xem `../cbt-portal-client/tests/e2e-full-flow/`
(bộ full-flow có globalSetup reset DB qua `sqlcmd`).

---

## API & WebSocket

### Public endpoints

| Method | Path | Mô tả |
| --- | --- | --- |
| `GET` | `/api/v1/health` | Liveness — không auth |
| `GET` | `/api/v1/health/ready` | Readiness — kiểm tra DB + Redis (503 nếu DB down) |
| `GET` | `/api/docs` | Swagger UI (HTML) |
| `GET` | `/api/docs.json` | OpenAPI spec (JSON) |
| `WS` | `/chat` | Socket.IO realtime chat |

### Resource endpoints (mount tại `/api/v1`)

23 router, mỗi resource 1 module — xem chi tiết tại Swagger UI:

`auth`, `content`, `content-admin`, `counselors`, `clients`,
`curricula`, `schedule`, `quizzes`, `crisis`, `alerts`, `dashboard`,
`audit`, `admins`, `exercises`, `ai`, `sessions`, `connection-requests`,
`chat`, `crypto`, `notifications`, `account`, `uploads`, `handout-catalog`.

### Middleware chain (thứ tự rất quan trọng — xem `src/app.ts`)

1. **`helmet`** — header security (CSP tắt để Swagger UI inline được).
2. **`cors`** — check `CORS_ORIGINS` whitelist, `credentials: true`,
   expose `RateLimit` / `RateLimit-Policy` header.
3. **`compression`** — gzip response.
4. **`cookieParser`** — đọc session cookie.
5. **`express.json({ limit: '2mb' })` + `urlencoded({ limit: '2mb' })`** —
   giới hạn payload.
6. **`pinoHttp`** — log request (đã redact password/token trong
   `core/logger/logger.ts`).
7. **`generalLimiter`** — rate limit chung (100 req/15min/IP).
8. **Fetch Metadata check** — chặn CSRF cơ bản qua header
   `Sec-Fetch-Site`.
9. **`/api/v1` router** — trong đó có `csrfProtection` (double-submit
   cookie, bỏ qua safe methods).
10. **`notFoundHandler`** → **`errorHandler`** — chuẩn hoá response lỗi.

Auth flow chi tiết xem `src/docs/openapi.ts` + Swagger UI.

---

## Troubleshooting

### `Login failed for user 'sa'`

- `DB_PASSWORD` trong `.env.development` không khớp `MSSQL_SA_PASSWORD`
  trong `docker/.env.fresh`. Hai file phải đồng bộ.
- Mật khẩu chứa `#` hoặc `$` → dotenv cắt sai. Đổi sang ký tự khác.
- Container `cbt-mssql` chưa healthy — đợi thêm 30-60s rồi retry.

### `Cấu hình môi trường không hợp lệ:` (fail-fast lúc startup)

`src/config/env.ts` in chi tiết từng biến lỗi. Sửa `.env.development`
rồi restart. Nhớ:

- Tất cả secret phải `>= 32` ký tự.
- Ở production: KHÔNG được dùng giá trị chứa `thay_bang` / `placeholder`.

### Migration bị skip im lặng

`data-source.ts` dùng glob `migrations/*.{ts,js}` nên TypeORM tự load.
Kiểm tra:

- Tên file đúng format `<timestamp>-TenMoi.ts` chưa?
- File có export class implement `MigrationInterface` không?
- File mới chưa pick up → restart `tsx` (auto-restart khi đổi file,
  nhưng nếu glob cache → restart tay).

### WebSocket không kết nối

- `CORS_ORIGINS` đã chứa origin của FE chưa?
- Vite proxy của FE (`cbt-portal-client/vite.config.js`) phải có proxy
  `/chat` + `ws: true` → `http://localhost:3000`.

### Redis `disconnected` trong `/api/v1/health/ready`

- Container `mind-redis` chưa healthy.
- Nếu dùng ngoài Docker: kiểm tra `REDIS_URL` đúng cổng (mặc định
  `6380`).
- Lỗi này **không block request** — Redis là best-effort cache, DB là
  source of truth. `/health/ready` chỉ trả 503 nếu DB down.

### Port 1433 bị chiếm trên Windows

SQL Server Express cài local thường nghe 1433. `docker-compose.infra.yml`
map host port **`1434` → container `1433`** (xem `MSSQL_HOST_PORT`).
Khi BE chạy ngoài Docker, kết nối qua `localhost,1434`.

### `npm install` chạy chậm

WSL có thể mount chậm qua `/mnt/d`. Nếu dev trên WSL: copy
`node_modules` ra WSL home. Nếu dev trên Windows (khuyến nghị với
`tsx watch`): không gặp vấn đề này.

---

## Tài liệu liên quan

- [`src/docs/openapi.ts`](./src/docs/openapi.ts) — OpenAPI spec (Swagger).
- [`../cbt-portal-client/README.md`](../cbt-portal-client/README.md) —
  Frontend SPA.
- [`../cbt-portal-client/tests/e2e-full-flow/README.md`](../cbt-portal-client/tests/e2e-full-flow/README.md)
  — E2E full-flow test (dùng BE này).
- `.cursor/rules/sql-server-sqlcmd.mdc` — rule bắt buộc dùng `sqlcmd`
  cho mọi thao tác MSSQL.
- `.cursor/rules/ps-tools.mdc` — rule dùng CLI tool trên PowerShell.
