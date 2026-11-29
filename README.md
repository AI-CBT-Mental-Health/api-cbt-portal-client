# api-cbt-portal-client (MIND Backend API)

> Backend API cho hệ thống **MIND** — nền tảng trị liệu nhận thức hành vi
> (CBT) kết nối tham vấn viên với thân chủ, hỗ trợ điều trị trầm cảm
> cho người Việt.

Service Node.js + Express 5 + TypeScript, dùng **MS SQL Server** làm
database chính và **Redis** làm cache. Cung cấp REST API + Socket.IO
realtime cho SPA [`cbt-portal-client`](https://github.com/ai-cbt-mental-health/cbt-portal-client/blob/develop-v2/README.md)
(repo FE riêng — xem [`docs/REPOSITORY.md`](./docs/REPOSITORY.md)).

## Mục lục

- [Stack & phiên bản](#stack--phiên-bản)
- [Yêu cầu môi trường](#yêu-cầu-môi-trường)
- [Cấu trúc thư mục](#cấu-trúc-thư-mục)
- [Khởi động nhanh (đề xuất)](#khởi-động-nhanh-đề-xuất)
  - [A. Chỉ chạy infra (MSSQL + Redis) bằng Docker — BE chạy trực tiếp trên host](#a-chỉ-chạy-infra-mssql--redis-bằng-docker--be-chạy-trực-tiếp-trên-host)
  - [B. Chạy tất cả trên host (không Docker)](#b-chạy-tất-cả-trên-host-không-docker)
- [Biến môi trường](#biến-môi-trường)
- [Database & migration](#database--migration)
- [Redis: cache, coordination & single-flight](#redis-cache-coordination--single-flight)
- [Seed dữ liệu](#seed-dữ-liệu)
- [Scripts tiện ích](#scripts-tiện-ích)
- [Cron jobs & background](#cron-jobs--background)
- [Test](#test)
- [API & WebSocket](#api--websocket)
  - [Nhóm endpoint bài tập](#nhóm-endpoint-bài-tập-apiv1exercises--mô-hình-nộp-tệp)
- [Troubleshooting](#troubleshooting)

---

## Stack & phiên bản

| Hạng mục | Công nghệ | Phiên bản (xem `package.json`) |
| --- | --- | --- |
| Runtime | Node.js | `>= 22.0.0` (xem `engines.node`) |
| Ngôn ngữ | TypeScript | `6.0.3` (strict + `noUncheckedIndexedAccess`) |
| HTTP framework | Express | `5.2.1` |
| ORM | Drizzle ORM | `1.0.0-rc.5` (driver `mssql`, dialect `mssql`) |
| Database | MS SQL Server | 2022 Express (image `mcr.microsoft.com/mssql/server:2022-latest`) |
| Cache | Redis | `7-alpine` — **2 instance**: cache (chưa đặt policy eviction — xem `docs/AI_REDIS.md`) + coordination (`noeviction` + AOF) |
| Realtime | Socket.IO | `^4.8.1` (mount tại `/chat`) + `@socket.io/redis-adapter` `8.3.0` |
| Validation | Zod | `4.6.5` (cả schema nghiệp vụ lẫn env) |
| Logging | Pino + pino-http + pino-pretty | `10.x` / `11.x` / `13.x` |
| Security | helmet, cors, csrf-csrf, express-rate-limit | – |
| Email | nodemailer | `^10.0.16` |
| Web Push | web-push | `^3.6.7` |
| Upload | multer + Cloudinary SDK | `^2.4.0` / `^2.11.0` |
| Background job | node-cron (in-process) | race-timeout / reminder / retention / deletion |
| Hàng đợi nền | BullMQ | `5.81.6` (queue `cbt-outbox-v1`, chạy trên Redis coordination) |
| Test | Vitest + Supertest | `5.0.3` / `7.3.1` |
| TS executor | tsx | `4.23.15` |
| Migrations | drizzle-kit (`src/database/drizzle/migrations/`) | `1.0.0-rc.5` |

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
│   ├── server.ts                       # Bootstrap: dotenv → Drizzle db → Express → Socket.io → Cron
│   ├── app.ts                          # Express app: middleware chain + v1 router + Swagger
│   ├── config/
│   │   └── env.ts                      # Zod schema validate env (fail-fast lúc startup)
│   ├── core/
│   │   ├── logger/                     # Pino instance + redact rules
│   │   ├── http/                       # rate-limit, logging, Fetch Metadata, error handler
│   │   ├── errors/                     # AppError + ERROR_CODES + notFoundHandler/errorHandler
│   │   ├── cache/                      # Redis client + budget tracking + periodic log
│   │   │   ├── redisClient.ts          # Cache Redis — lớp gọi getRedis()
│   │   │   ├── coordinationRedis.ts    # Redis coordination (noeviction + AOF) — lease/single-flight/queue
│   │   │   ├── cacheService.ts         # cache-aside + write-through invalidation + epoch chống stale
│   │   │   ├── distributedSingleFlight.ts # Lease token + auto-renew + atomic release
│   │   │   ├── distributedLease.ts      # Lease phân tán (cron định kỳ)
│   │   │   └── writeCacheInvalidation.ts
│   │   └── queue/                      # Outbox SQL ↔ BullMQ bridge
│   │       ├── outbox.ts               # Dispatcher (claim → enqueue → mark dispatched)
│   │       ├── outboxSqlStore.ts       # Claim/lease/next_attempt trên outbox_events
│   │       ├── outboxWorker.ts         # BullMQ Worker (queue `cbt-outbox-v1`)
│   │       └── outboxRuntime.ts        # Khởi động worker + handler soap.approved
│   ├── database/
│   │   ├── db.ts                       # Drizzle client (getDb/getDbSync/closeDb/withTx)
│   │   ├── drizzle/                    # schema Drizzle (tables/*, relations.ts, enum-checks.ts)
│   │   ├── drizzle/migrations/         # migration drizzle-kit
│   │   ├── seeds/                      # run-seeds.ts, seed-domain.ts, seed-demo-users.ts (Drizzle)
│   │   └── cli/                        # CLI scripts (db-clear, db-reset, reset-course-images)
│   ├── modules/                        # mỗi module = domain + application + infrastructure + presentation
│   │   ├── auth/                       # Login / register / cookie session / CSRF
│   │   ├── matching/                   # AI therapist matching (PHQ-9 scoring)
│   │   ├── connection-requests/        # Race-request flow + cron timeout
│   │   ├── chat/                       # Socket.io realtime + persistence (E2E crypto)
│   │   ├── session-room/               # REST cho phòng trị liệu
│   │   ├── therapy-sessions/           # CRUD phiên trị liệu (mount /schedule)
│   │   ├── notifications/              # In-app + email + web-push + reminder cron
│   │   ├── crypto/                     # E2E chat key exchange (Phase 8)
│   │   ├── retention/                  # Cron retention + archive (Phase 10)
│   │   ├── account/                    # Account deletion cron (Phase 10)
│   │   ├── audit/                      # Audit log
│   │   ├── dashboard/                  # Role-based dashboard metrics
│   │   ├── ai/                         # AI chat / Vilao LLM proxy + assistant + SOAP draft
│   │   │   ├── domain/                 # llmClient, prompts, assistantPolicy, validators, redaction
│   │   │   ├── application/            # aiService, aiBudget, aiUsageLedger, assistantContext/Service,
│   │   │   │                           #   scheduleDraftService, soapDraftService
│   │   │   └── presentation/           # ai.routes, assistant.routes, soapDraft.routes
│   │   ├── uploads/                    # Cloudinary media upload
│   │   ├── home-videos/                # Video trang chủ (public + admin CRUD)
│   │   ├── handout-catalog/            # Catalog handout cho therapist
│   │   ├── content/, content-admin/, counselors/, clients/
│   │   ├── treatment/, exercises/, crisis/, alerts/
│   │   └── admin/                      # admins + admin/sessions + admin/reports + admin/users
│   ├── routes/index.ts                 # Gom mount point → /api/v1/*
│   ├── types/                          # Shared TypeScript types
│   └── docs/openapi.ts                 # Spec OpenAPI phục vụ Swagger UI
│
├── tests/                              # Vitest unit + integration test
│   ├── unit/                           # Pure-function test, không cần DB
│   ├── integration/                    # Supertest + ioredis-mock, dùng MSSQL thật
│   └── setup/env.ts                    # Load .env.test trước khi run test
│
├── docker/
│   ├── docker-compose.infra.yml        # Stack INFRA: mssql + redis + redis-coordination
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

> **Lưu ý về `docker-compose.infra.yml`**: stack này chứa `mssql` + **2 Redis**
> (`redis` cho cache, `redis-coordination` cho lease/hàng đợi).
> Không có `api` service. Lý do: dev cycle của API cần `tsx watch` (hot reload)
> và IDE debugger gắn trực tiếp vào process Node — không thể làm điều đó
> với container. Khi deploy production thì `Dockerfile` (nếu có) build image
> riêng cho API và chạy bằng `node dist/server.js`.
>
> **Vì sao tách 2 Redis**:
>
> | Instance | Chính sách | Persistence | Dùng cho |
> | --- | --- | --- | --- |
> | `redis` (host `6380`) | **Chưa đặt** — `docker-compose.infra.yml` không truyền `--maxmemory-policy`, nên Redis dùng mặc định `noeviction` | RDB snapshot | Cache nội dung/báo cáo — **ý định** là `allkeys-lru` để eviction an toàn, nhưng cần tự thêm cờ (xem `docs/AI_REDIS.md`) |
> | `redis-coordination` (host `6381`) | `noeviction` | AOF `everysec` | Lease single-flight, claim outbox, BullMQ queue — **không được evict** |
>
> Hai logical database trong **cùng một instance** không tách được chính
> sách eviction, nên phải tách thành 2 container.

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

Mở `docker/.env.fresh` và đặt 3 giá trị:

- `MSSQL_SA_PASSWORD` — mật khẩu mạnh, **không chứa `#` hay `$`** (dotenv
  sẽ cắt `#` thành comment, kết nối fail).
- `REDIS_PASSWORD` — mật khẩu Redis, >= 32 ký tự. **Dùng chung cho cả 2
  instance** `redis` và `redis-coordination` (compose truyền cùng
  `REDIS_PASSWORD` cho `--requirepass`).
- `REDIS_COORDINATION_HOST_PORT` — host port cho instance coordination,
  mặc định `6381` (không trùng `REDIS_HOST_PORT`).

Mặc định host port: **MSSQL `1434` → container `1433`**, **Redis `6380` →
container `6379`**, **Redis coordination `6381` → container `6379`**
(cố ý tránh xung đột với SQL Server Express / Redis native trên Windows).

#### Bước 2 — Khởi động MSSQL + Redis

```powershell
docker compose -f D:\Sources\ai-cbt-mental-health\api-cbt-portal-client\docker\docker-compose.infra.yml up -d
docker ps
```

Lần đầu mất 1-2 phút để pull images. Đợi tới khi `cbt-mssql`,
`mind-redis` và `mind-redis-coordination` chuyển sang `healthy` / `Up`.
MSSQL thường mất 30-60s mới thật sự sẵn sàng auth sau lần cold-start
đầu tiên.

> **Nếu `mind-redis-coordination` không healthy**: kiểm tra
> `docker logs mind-redis-coordination`. Instance này bắt buộc dùng
> `--maxmemory-policy noeviction` + `--appendonly yes`; nếu Redis coordination
> không chạy, các tính năng cần lease (single-flight AI, outbox worker) sẽ
> degrade về trạng thái `unavailable` thay vì trả kết quả sai.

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
- `REDIS_COORDINATION_URL=redis://:REDIS_PASSWORD@localhost:6381` — Redis
  coordination (lease / single-flight / BullMQ). Cùng `REDIS_PASSWORD` với
  `docker/.env.fresh`. Nếu để trống, BE sẽ lấy `REDIS_URL` và đổi sang
  `REDIS_COORDINATION_PORT` (mặc định `6381`).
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

npm run migration:run                  # apply migration (drizzle-kit)
npm run seed                           # nạp dữ liệu demo (idempotent)
```

#### Bước 5 — Chạy dev server

```powershell
npm run dev
# tsx watch --env-file=.env.development — auto-restart khi sửa file .ts
# API:    http://localhost:3000/api/v1
# Health: http://localhost:3000/api/v1/health
# Ready:  http://localhost:3000/api/v1/health/ready
# Docs:   http://localhost:3000/api/docs
# WS:     ws://localhost:3000/chat
```

> Lệnh `npm run dev` đã setup `tsx watch --env-file=.env.development` nên
> không cần load env thủ công. Sửa bất kỳ file `.ts` nào → tsx tự restart.

Để bật verbose log cho AI chat use-case:

```powershell
npm run dev:debug       # = AI_DEBUG=1 tsx watch ...
```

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
- **DB password**: KHÔNG chứa `#` hoặc `$` (dotenv cắt `#` thành comment).
  MSSQL cũng từ chối password trùng tên đăng nhập (vd `Sa123!`).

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

### Bảng biến

| Nhóm | Biến | Mặc định | Mô tả |
| --- | --- | --- | --- |
| Server | `NODE_ENV` | `development` | `development` / `test` / `production` |
| Server | `PORT` | `3000` | Cổng HTTP |
| Server | `API_PREFIX` | `/api/v1` | Prefix mọi route v1 |
| Server | `CORS_ORIGINS` | `http://localhost:5173,http://localhost:5174` | Danh sách origin, phân cách dấu phẩy |
| Database | `DB_HOST` | `localhost` | Trong container BE đặt = `mssql`. Ngoài Docker để `localhost` |
| Database | `DB_PORT` | `1434` | Khi dùng docker-compose.infra.yml: `1434` (host port) |
| Database | `DB_USER` | `sa` | – |
| Database | `DB_PASSWORD` | – | **Bắt buộc**. Không chứa `#` / `$` |
| Database | `DB_NAME` | `cbt_portal` | Tên database. Tự tạo qua `CREATE DATABASE` ở bước setup |
| Database | `DB_LOGGING` | `false` | Bật log SQL query (verbose) |
| Database | `DB_HOST_DOCKER` | `mssql` | Service name trong docker network (chỉ dùng khi BE chạy trong Docker) |
| Auth | `JWT_ACCESS_SECRET` | – | **Bắt buộc** >= 32 ký tự |
| Auth | `JWT_ACCESS_EXPIRES_IN` | `15m` | – |
| Auth | `JWT_REFRESH_SECRET` | – | **Bắt buộc** >= 32, ở production phải khác `JWT_ACCESS_SECRET` |
| Auth | `JWT_REFRESH_EXPIRES_IN` | `7d` | – |
| Auth | `BCRYPT_ROUNDS` | `10` | 4-15, càng cao càng chậm |
| Auth | `CSRF_SECRET` | – | **Bắt buộc** >= 32, phải khác 2 secret JWT |
| Auth | `COOKIE_SECURE` | `false` | **BẮT BUỘC `true` ở production** |
| Auth | `COOKIE_SAME_SITE` | `lax` | `lax` (dev) / `strict` / `none` (chỉ khi `COOKIE_SECURE=true`) |
| Auth | `COOKIE_DOMAIN` | (rỗng) | Chỉ khi FE/BE khác subdomain |
| Security | `MAX_LOGIN_ATTEMPTS` | `5` | Khoá tài khoản sau N lần login sai |
| Security | `LOCK_DURATION_MINUTES` | `15` | – |
| Rate-limit | `RATE_LIMIT_WINDOW_MINUTES` | `15` | Rate-limit **mặc định TẮT**; admin bật tại `/admin/rate-limit`. Các biến dưới là ngưỡng khi limiter được bật |
| Rate-limit | `RATE_LIMIT_MAX` | `100` | Tổng request/IP/window (generalLimiter) |
| Rate-limit | `AUTH_RATE_LIMIT_MAX` | `10` | Áp dụng riêng cho `/auth/*` |
| Rate-limit | `CLINICAL_RATE_LIMIT_MAX` | `30` | Áp dụng cho endpoint lâm sàng |
| Seed | `SEED_DEMO_PASSWORD` | `123456` | Mật khẩu chung cho 4 tài khoản demo |
| AI | `VILAO_API_KEY` | – | Bearer từ Vilao console (dạng `pat-xxx...`) |
| AI | `VILAO_API_URL` | `https://api.vilao.ai/v1` | OpenAI-compatible base URL |
| AI | `VILAO_MODEL` | `kimi-k3` | Model mặc định |
| AI | `AI_MONTHLY_BUDGET_VND` | `5000000` | Ngân sách/tháng. `0` = unlimited. Guard chặn **trước** khi gọi provider |
| AI | `AI_ASSISTANT_ENABLED` | `true` | Cờ bật trợ lý AI theo ngữ cảnh (`/ai/assist`). `false` → mọi request trả `status: 'disabled'` |
| AI | `AI_ASSISTANT_DISABLED_CAPABILITIES` | (rỗng) | Danh sách capability tắt, phân cách bằng dấu phẩy. Xem `AssistantCapabilitySchema` trong `src/modules/ai/domain/assistantPolicy.ts` |
| AI | `AI_ASSISTANT_DISABLED_ROLES` | (rỗng) | Danh sách role tắt (`client,therapist,supervisor,admin`), phân cách bằng dấu phẩy |
| Queue | `OUTBOX_ENABLED` | `false` | Bật BullMQ worker + dispatcher outbox (`soap.approved`). `false` → outbox vẫn ghi vào SQL nhưng không dispatch |
| E2E (Phase 8) | `KEY_SERVER_SECRET` | – | **Bắt buộc** >= 32 byte, dùng cho HMAC ký challenge + audit. **KHÔNG** dùng để derive user key |
| Notification (Phase 9) | `SMTP_HOST` | `smtp.gmail.com` | – |
| Notification | `SMTP_PORT` | `587` | – |
| Notification | `SMTP_USER` / `SMTP_PASS` | – | Gmail: user + App Password (16 ký tự, cần bật 2FA trước) |
| Notification | `SMTP_FROM` | – | Địa chỉ gửi |
| Notification | `SMTP_FROM_NAME` | `MIND` | Tên hiển thị |
| Notification | `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | – | Sinh bằng `npx web-push generate-vapid-keys` |
| Notification | `VAPID_SUBJECT` | `mailto:admin@cbt.vn` | – |
| Cloudinary | `CLOUDINARY_CLOUD_NAME` | – | Từ dashboard Cloudinary |
| Cloudinary | `CLOUDINARY_API_KEY` | – | – |
| Cloudinary | `CLOUDINARY_API_SECRET` | – | – |
| Cloudinary | `CLOUDINARY_UPLOAD_FOLDER` | `mind-portal` | Folder gốc mọi upload |
| Redis | `REDIS_URL` | `redis://localhost:6380` | Trong Docker network: `redis://redis:6379`. Có AUTH: `redis://:<password>@host:port`. Cache — instance chưa đặt policy eviction |
| Redis | `REDIS_ENABLED` | `true` | `false` = tắt cache (debug). Không tắt Redis coordination (lease/outbox vẫn cần) |
| Redis | `REDIS_COORDINATION_URL` | (rỗng) | URL Redis coordination. Rỗng → dựng từ `REDIS_URL` + `REDIS_COORDINATION_PORT`. Instance `noeviction` + AOF |
| Redis | `REDIS_COORDINATION_PORT` | `6381` | Port coordination khi `REDIS_COORDINATION_URL` rỗng |
| Redis | `REDIS_DEFAULT_TTL_SECONDS` | `300` | TTL mặc định cho cache key |
| Redis | `REDIS_MONTHLY_BUDGET_VND` | `500000` | `0` = unlimited |
| Redis | `REDIS_INSTANCE_COUNT` | `1` | 1 cho standalone, 3/6 cho Sentinel/Cluster |
| Redis | `REDIS_HOST_PORT` | `6380` | Host port cho Redis container (tránh 6379) |

---

## Database & migration

### Tạo database lần đầu

MSSQL không tự tạo database (chỉ tự tạo schema qua migration).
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

Lệnh này gọi `drizzle-kit migrate` — đọc `drizzle.config.ts`
(`dialect: 'mssql'`, `out: src/database/drizzle/migrations`) rồi chạy các
file SQL đã generate theo thứ tự, ghi lịch sử vào bảng `__drizzle_migrations`.

> Lưu ý: `drizzle-kit` **không** có lệnh revert tích hợp cho MSSQL. Muốn
> rollback → xoá row tương ứng trong `__drizzle_migrations` rồi chạy lại
> `npm run migration:run`, hoặc dùng `npm run db:reset` để dựng lại DB.

### Tạo migration mới từ diff schema ↔ DB

Khi thêm/sửa bảng trong `src/database/drizzle/tables/*.ts`, chạy:

```powershell
npm run migration:generate
# → tạo file: src/database/drizzle/migrations/0XXX_<ten>.sql + snapshot.json
```

### Kiểm tra tính nhất quán migration

```powershell
npm run migration:check
# → drizzle-kit check: xác nhận snapshot không bị lệch
```

### Auto-load migration

`drizzle-kit` tự đọc toàn bộ file `.sql` trong
`src/database/drizzle/migrations/` theo thứ tự tên. Chỉ cần
`npm run migration:generate` → file mới tự động được pick up, **không
cần sửa config**.

### Bảng AI & outbox

Migration `20261128040820_ai_drafts_outbox` tạo 4 bảng:

| Bảng | Mục đích |
| --- | --- |
| `ai_drafts` | Bản nháp SOAP hiện tại: `version`, `status` (`draft`/`approved`), `generated_content` (bản AI sinh), `content` (bản đã sửa), `approved_by`, `approved_at` |
| `ai_draft_versions` | Lịch sử bất biến mỗi version của một draft |
| `outbox_events` | Event chờ dispatch (claim token + lease + retry) |
| `outbox_receipts` | Bằng chứng event đã xử lý → idempotency bền vững |

Index: `IX_ai_drafts_session (session_id, actor_id)` và
`IX_outbox_pending (status, next_attempt_at)`.

Migration `20261127095657_ai_usage_ledger` tạo `ai_usage_ledger` — sổ sử
dụng AI bền vững trong SQL (reserve trước, đối soát sau, tách chi phí
ước tính vs thực tế).

---

## Redis: cache, coordination & single-flight

Hệ thống dùng **2 instance Redis** với vai trò khác nhau, không dùng chung
một connection pool:

```
┌────────────────────────┐         ┌─────────────────────────────┐
│ Redis CACHE            │         │ Redis COORDINATION          │
│ host :6380             │         │ host :6381                  │
│ chưa đặt policy       │         │ noeviction + AOF everysec   │
│ RDB snapshot           │         │                             │
├────────────────────────┤         ├─────────────────────────────┤
│ getRedis()             │         │ getCoordinationRedis()      │
│ core/cache/redisClient │         │ core/cache/coordinationRedis│
├────────────────────────┤         ├─────────────────────────────┤
│ cache-aside            │         │ • lease single-flight AI    │
│ • content công khai    │         │ • claim outbox (BullMQ)     │
│ • báo cáo / dashboard  │         │ • quota/limiter store       │
│ • kết quả AI (TTL ≤0  │         │ • Socket.IO redis-adapter   │
│   cho dữ liệu nhạy cảm)│         │                             │
└────────────────────────┘         └─────────────────────────────┘
```

**Vì sao tách**: cache thì được eviction bất cứ lúc nào (an toàn vì luôn
đọc lại SQL khi miss). Coordination thì **không được evict** — mất lease
nghĩa là mất tính đúng đắn của cơ chế single-flight. Hai logical database
trong cùng một instance không tách được chính sách eviction, nên compose
tách thành 2 container.

### Cache-aside + write-through invalidation

`src/core/cache/cacheService.ts` cung cấp:

| Hàm | Cơ chế |
| --- | --- |
| `cacheGet(key)` | Đọc 1 key. **Không throw** — Redis lỗi → `{ hit: false }` và caller đọc SQL |
| `cacheSet(key, value, ttl?)` | Ghi kèm TTL (mặc định `REDIS_DEFAULT_TTL_SECONDS`) |
| `cacheInvalidate(pattern)` | `SCAN` + `DEL` theo pattern. Tăng `v1:cache:epoch` trước khi xoá |
| `cachedRead(key, loader, ttl?)` | Cache-aside có **epoch check**: đọc epoch trước khi get, đọc lại sau; nếu epoch đổi (có invalidation xảy ra giữa chừng) → bỏ cache, đọc loader |
| `queryHash(obj)` | SHA-1 base64url 16 ký tự từ JSON đã sort key → cache key ngắn & ổn định |

**Vì sao có epoch**: nếu một loader cũ đang chạy và ghi cache *sau* khi
invalidation đã xoá key, dữ liệu cũ quay lại cache. Cơ chế epoch + Lua
`PUBLISH_IF_CURRENT` đảm bảo chỉ publish khi epoch chưa đổi.

**Ghi sau commit**: `src/core/cache/writeCacheInvalidation.ts` (middleware
`invalidateReportsAfterWrite` trong `src/routes/index.ts`) và các write
handler gọi `cacheInvalidate` **sau khi** transaction đã commit.

### Single-flight phân tán (chống gọi AI trùng)

`src/core/cache/distributedSingleFlight.ts` — dùng cho trợ lý AI để nhiều
request cùng ngữ cảnh **không** gọi provider song song:

| Cơ chế | Chi tiết |
| --- | --- |
| Khóa | `v1:singleflight:<sha256(resource)>` — không chứa prompt hay response |
| Token | `randomUUID()` mỗi lần giành quyền |
| Giành | `SET key token PX leaseMs NX` — mặc định lease 15s, chờ tối đa 60s |
| **Auto-renew** | Timer mỗi `leaseMs / 3` gọi Lua `RENEW` (chỉ extend nếu token vẫn khớp). Mất lease → `AI_SINGLE_FLIGHT_LEASE_LOST` |
| **Atomic release** | Lua `RELEASE` chỉ `DEL` khi token khớp → **không bao giờ xoá lease của người kế nhiệm**, kể cả sau sự cố Redis |
| Kiểm tra sở hữu | `assertOwned()` được truyền vào `work()` — gọi trước khi trả kết quả và trước khi ghi cache |
| Hết thời gian | `AI_SINGLE_FLIGHT_TIMEOUT` — **không** trả kết quả giả thành công |

### Quota / ngân sách AI

Cơ chế budget gồm **2 lớp**, cùng một reservation:

**Lớp 1 — chặn cứng theo tháng (Redis coordination, atomic).**
`src/modules/ai/application/aiBudget.ts` dùng Lua script trên **Redis
coordination** để reserve/settle nguyên tử:

| Bước | Script | Tác động |
| --- | --- | --- |
| Reserve | `RESERVE` | `GET ai:budget:{YYYY-MM}`; nếu `used + amount > limit` → trả `0` → ném `AI_BUDGET_EXCEEDED`. Ngược lại `INCRBY` + tạo token `…:reservation:<uuid>` |
| Settle | `SETTLE` | `INCRBY` phần chênh (`actual - reserved`), `HINCRBY` hash usage (`spent`, `calls`), xoá token |

Key theo tháng UTC, TTL ~62 ngày. Vượt hạn mức → HTTP **429**
(`BudgetExceededError` → `RATE_LIMITED`).

**Lớp 2 — sổ sử dụng bền vững (SQL).**
`src/modules/ai/application/aiUsageLedger.ts` ghi vào `ai_usage_ledger`:

- `reserved_vnd` — số tiền đã reserve trước khi gọi.
- `charged_vnd` — số tiền thực tế sau khi đối soát.
- `estimated` — `1` nghĩa là còn là ước tính (chưa đối soát).
- `status` — `completed` / `failed`.
- Insert idempotent: `WHERE NOT EXISTS (... WITH (UPDLOCK, HOLDLOCK))` trên
  `reservation_id` → replay không tạo dòng trùng.

`GET /ai/status` đọc từ SQL: `costMonthVnd`, `callCount`, `estimatedCalls`
(theo `created_at >= đầu tháng UTC`).

> **Điểm vận hành**: nếu Redis coordination không sẵn sàng, `reserveAiBudget`
> ném `AI_COORDINATION_UNAVAILABLE` → request AI fail (fail-closed), **không**
> bypass quota. Vì vậy Redis coordination là thành phần bắt buộc, không
> phải tuỳ chọn.

### TTL của cache kết quả AI

`callWithSchema` (`src/modules/ai/application/aiService.ts`) cache theo key
`ai:result:v1:<hash>` với hash gồm `feature`, `userId`, **toàn bộ messages**,
`model`, `temperature`, `max_tokens`, `jsonMode`.

| Feature | TTL mặc định |
| --- | --- |
| `crisis_detect`, `soap_note`, `thought_record` | **0** (không cache) |
| Feature khác | 300s |

Ngoài ra còn có **in-flight dedupe trong 1 process** (`AI_IN_FLIGHT`) cho key
có TTL > 0 — chặn gọi trùng khi nhiều request cùng process. Dedupe **qua
nhiều process** dùng `distributedSingleFlight` ở tầng assistant.

> Lưu ý: `assistant` và `schedule_draft` gọi `callWithSchema` với
> `cacheTtl: 0` — không ghi cache AI dùng chung, để tránh lưu prompt/response
> nhạy cảm vào cache dùng chung.

### Đo lường cache

`getCacheStats()` trả về `metricsScope: 'shared' | 'local'` và
`costBasis: 'heuristic'`. Bộ đếm tháng nằm trong Redis
(`v1:metrics:cache:<YYYY-MM>`), fallback về bộ đếm in-process nếu Redis
lỗi. **Chi phí VND là ước tính heuristic** (0.5 VND / 1K ops, 0.05 VND /
delete), không phải hóa đơn nhà cung cấp — không dùng làm số liệu tài
chính.

### Health check

- `GET /api/v1/health/ready` — 503 **chỉ** khi DB down. Redis lỗi chỉ log
  warning (cache là best-effort).
- `GET /api/v1/health/redis` — probe riêng cache: 503 khi Redis thật sự
  down, 200 với `redis: 'disabled'` khi `REDIS_ENABLED=false`. Có
  `latencyMs` để cảnh báo PING chậm.

> **Lưu ý vận hành**: `REDIS_ENABLED=false` chỉ tắt **cache**, **không** tắt
> Redis coordination. Lease/outbox vẫn cần coordination Redis để hoạt
> động đúng.

---

## Seed dữ liệu

`src/database/seeds/run-seeds.ts` đọc 21 file JSON từ
`src/database/seeds/fixtures/data/` (nằm ngay trong repo BE — không đọc
chéo sang repo FE, nên không cần clone 2 repo cạnh nhau) rồi nạp vào DB,
kèm 4 tài khoản demo.

```powershell
npm run seed           # FULL RESET: xoá mọi bảng ứng dụng rồi seed lại
npm run seed:users     # chỉ tạo/đồng bộ 4 tài khoản demo (reset password)
npm run seed:accounts  # đồng bộ 4 tài khoản demo, không đụng bảng khác
```

Đặc điểm:

- **`npm run seed` là full dev reset** — gọi `clearAllTables()` trước khi
  nạp, nên mọi bảng ứng dụng bị xoá sạch rồi tạo lại (idempotent: chạy lại
  luôn ra cùng trạng thái).
- **4 tài khoản demo được đồng bộ trước mọi bước khác** — `ensureDemoUsers()`
  sửa cả email/tên/role của user đã tồn tại, nên các user `seed-*` do
  `seedCounselors`/`seedDomain` tạo ra vẫn đăng nhập được bằng email `demo.*`.
- **Không chạy ở production** — script throw error ngay nếu
  `NODE_ENV=production`.

> **Gỡ hệ thống quiz (2026-11-29, đang triển khai):** các bảng `quizzes`,
> `quiz_questions`, `quiz_assignments` và 2 fixture `question-bank.json` +
> `quiz-assignments.json` sẽ bị gỡ. Khi đó `run-seeds.ts` phải bỏ:
> - import `quizQuestions` + hằng `QUIZ_QUESTION_TYPES`,
> - bước seed "Question bank" (bước 13 trong `run-seeds.ts`),
> - các bảng quiz khỏi `clearAllTables()`.
>
> Bảng `exercise*` (bài tập) là nguồn dữ liệu bài tập duy nhất còn lại — xem
> mục "Nhóm endpoint bài tập" trong phần [API & WebSocket](#api--websocket).

### 4 tài khoản demo (mật khẩu chung = `SEED_DEMO_PASSWORD`)

| Email | Vai trò | Dữ liệu đi kèm |
| --- | --- | --- |
| `demo.client@cbt.vn` | client | `client_profiles` (PHQ-9 17, nặng vừa), intake, safety plan, 3 buổi trị liệu, 3 mood log, PHQ-9/GAD-7, thought record, bài tập, chat với bác sĩ + kênh giám sát |
| `demo.therapist@cbt.vn` | therapist | `counselor_profiles` (chuyên môn, giá, kinh nghiệm), 2 client được giao, 3 buổi trị liệu, cảnh báo chờ xử lý, thread chat |
| `demo.supervisor@cbt.vn` | supervisor | `supervisor_profiles`, 4 quan hệ `supervisor_counselor`, 2 yêu cầu chờ duyệt, 2 cảnh báo triage, kênh chat giám sát |
| `demo.admin@cbt.vn` | admin | `admin_profiles` (Clinical Operations), toàn bộ quyền CMS + dashboard hệ thống |

### Xoá sạch data (KHÔNG reseed)

```powershell
npm run db:clear
```

Script `src/database/cli/db-clear.ts` chỉ xoá toàn bộ data trong 58
bảng, KHÔNG spawn `npm run seed`. Dùng khi muốn test edge case với DB
trống, hoặc tự seed bằng script riêng.

> **Cảnh báo**: lệnh này xoá TOÀN BỘ dữ liệu. **Tuyệt đối không chạy
> trên production**.

### Reset toàn bộ & reseed (dev only)

```powershell
npm run db:reset
```

Script `src/database/cli/db-reset.ts`:

1. Tắt FK check trên toàn bộ table.
2. `DELETE FROM` tất cả bảng.
3. Bật lại FK check.
4. Spawn `npm run seed` để nạp lại dữ liệu.

> **Cảnh báo**: lệnh này xoà TOÀN BỘ dữ liệu. **Tuyệt đối không chạy
> trên production**.

### Reset ảnh khoá học (one-shot)

```powershell
npx tsx --env-file=.env.development src/database/cli/reset-course-images.ts
```

Hoặc nếu script này được wrap thành npm script trong tương lai → sẽ là
`npm run db:reset-course-images`. Hiện chưa có trong `package.json`.

---

## Scripts tiện ích

### Trong `package.json`

| Lệnh | Mục đích |
| --- | --- |
| `npm run dev` | `tsx watch --env-file=.env.development` auto-restart khi sửa `.ts` |
| `npm run dev:debug` | Như trên + `AI_DEBUG=1` (verbose cho AI chat use-case) |
| `npm run build` | `tsc -p tsconfig.build.json` → `dist/` |
| `npm start` | Chạy production từ `dist/server.js` (cũng dùng `--env-file=.env.development`) |
| `npm run migration:run` | Apply toàn bộ migration chưa apply (`drizzle-kit migrate`) |
| `npm run migration:generate` | Tạo migration từ diff schema Drizzle ↔ DB (`drizzle-kit generate`) |
| `npm run migration:check` | Kiểm tra snapshot migration (`drizzle-kit check`) |
| `npm run db:migrate` | Apply migration qua CLI nội bộ (`src/database/cli/migrate.ts`) — không phải `drizzle-kit` |
| `npm run seed` | FULL RESET + nạp dữ liệu demo (4 account + domain data) |
| `npm run seed:run` | Chỉ nạp dữ liệu (không clear) — `src/database/seeds/run-seeds.ts` |
| `npm run seed:users` | Chỉ tạo/đồng bộ 4 tài khoản demo (reset password) |
| `npm run seed:accounts` | Đồng bộ 4 tài khoản demo, không đụng bảng khác |
| `npm run seed:counselors` | Nạp chuyên gia demo |
| `npm run db:clear` | Xoá sạch data, KHÔNG reseed (DEV ONLY) |
| `npm run db:reset` | Xoá sạch + reseed (DEV ONLY) |
| `npm test` | Vitest 1 lần (CI mode) |
| `npm run test:watch` | Watch mode cho TDD |
| `npm run test:coverage` | Có coverage (ngưỡng 80% trên domain/core/config) |
| `npm run lint` | ESLint |
| `npm run lint:fix` | ESLint với `--fix` |
| `npm run typecheck` | `tsc --noEmit` (không build) |
| `npm run format` / `format:check` | Prettier |

### CLI scripts ngoài (không có npm wrapper)

| Lệnh | Mục đích |
| --- | --- |
| `tsx --env-file=.env.development src/database/cli/reset-course-images.ts` | Reset ảnh khoá học (one-shot) |

---

## Cron jobs & background

`src/server.ts` khởi động 3 cron in-process lúc boot (tắt tự động khi
nhận `SIGTERM` / `SIGINT`):

| Cron | Module | Mục đích |
| --- | --- | --- |
| `reminderCron` | `notifications/application` | Đẩy reminder cho session sắp tới (in-app + email + web-push) |
| `retentionCron` | `retention/application` | Archive dữ liệu cũ (Phase 10) |
| `deletionCron` | `account/application` | Xoá account đã đánh dấu xoá sau grace period (Phase 10) |

Ngoài ra `core/cache/index.ts` có `startPeriodicLog()` — log 1 dòng
JSON/giờ gồm `hitRate`, `vndSpentMonth`, `opCountMonth` để monitoring
tool (Datadog/Loki) scrape từ log stream.

### Outbox + BullMQ (SQL outbox → hàng đợi)

Cơ chế **transactional outbox**: ghi event vào SQL **cùng transaction** với
thay đổi nghiệp vụ, sau đó dispatcher đọc SQL và đẩy sang BullMQ. Nhờ vậy
không mất event khi Redis/BullMQ gián đoạn.

| Thành phần | File | Vai trò |
| --- | --- | --- |
| Bảng event | `src/database/drizzle/tables/ai.ts` → `outbox_events` | Event chờ dispatch: `status`, `attempts`, `claim_token`, `lease_expires_at`, `next_attempt_at`, `last_error` |
| Bảng receipt | cùng file → `outbox_receipts` | Bằng chứng event đã xử lý xong (idempotency bền vững) |
| SQL store | `src/core/queue/outboxSqlStore.ts` | Claim event bằng `claim_token` + `lease_expires_at`, đặt `next_attempt_at` cho retry |
| Dispatcher | `src/core/queue/outbox.ts` | Poll mỗi 1s → enqueue vào BullMQ, đánh dấu dispatched |
| Worker | `src/core/queue/outboxWorker.ts` | BullMQ `Worker` trên queue `cbt-outbox-v1`, concurrency 4 |
| Handler | `src/core/queue/outboxRuntime.ts` → `applySoapApproved` | Handler `soap.approved`: kiểm tra quyền lại + ghi audit + receipt trong **1 transaction** `serializable` |
| Runtime | `src/core/queue/outboxRuntime.ts` → `startOutboxRuntime` | Dựng queue + worker + dispatcher; chỉ chạy khi `OUTBOX_ENABLED=true` |

Bật/tắt:

```powershell
# .env.development
OUTBOX_ENABLED=true
```

**Job data chỉ chứa ID, không chứa hồ sơ lâm sàng**: `{ eventId, aggregateId }`.
Worker validate lại `job.id === eventId` và `job.name` phải nằm trong danh
sách handler cho phép (`OUTBOX_EVENT_NOT_ALLOWED` nếu không).

**Chống xử lý trùng**: handler chạy trong transaction `serializable`, kiểm tra
`outbox_receipts` với `WITH (UPDLOCK, HOLDLOCK)` — nếu receipt đã tồn tại
thì return im lặng, không audit lại.

**Job hoàn thành muộn sau khi mất quyền**: `applySoapApproved` kiểm tra lại
tài khoản (`status = 'active'`, `role = 'therapist'`, chưa `deleted_at`) và
quan hệ phụ trách client trước khi áp dụng. Nếu quyền đã bị thu hồi →
ghi receipt và **không** đưa nội dung lâm sàng ra ngoài.

Thứ tự shutdown (trong `shutdown()` của `server.ts`): dừng cron + timer →
đóng socket.io → đóng outbox runtime → đóng Redis cache + Redis
coordination → đóng HTTP server → đóng DB. Có timeout 10s ép
`process.exit(1)` nếu có request treo.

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

> **Giới hạn đã biết**: ngưỡng coverage 80% hiện **chỉ áp dụng** cho
> `domain/`, `core/`, `config/`. Tầng `application/` (nơi chứa phần lớn
> logic AI mới: `assistantService`, `assistantContext`, `soapDraftService`,
> `scheduleDraftService`) **chưa nằm trong ngưỡng**. Vì vậy không thể khẳng
> định toàn bộ mã AI/Redis mới đã đạt 80% — cần mở rộng phạm vi đo riêng.

### Bộ test AI & Redis

| Nhóm | File | Phạm vi |
| --- | --- | --- |
| Assistant | `tests/unit/ai/assistant.routes.test.ts` | Validate body + capability bắt buộc |
| Assistant | `tests/unit/ai/assistantPolicy.test.ts` | Ma trận quyền theo vai trò/capability, TTL theo capability |
| Assistant | `tests/unit/ai/assistantContext.test.ts` | Nạp nguồn theo ngữ cảnh, chặn lệch vai trò |
| Assistant | `tests/unit/ai/assistantService.test.ts` | Status trả về, từ chối output không hợp lệ |
| Lịch | `tests/unit/ai/scheduleDraftService.test.ts` | Đề xuất lịch + từ chối lịch quá khứ |
| Budget | `tests/unit/ai/aiBudget.test.ts` | Reserve/settle nguyên tử |
| Sổ sử dụng | `tests/unit/ai/aiUsageLedger.test.ts`, `tests/integration/aiUsageLedger.test.ts` | Ghi/đọc ledger, idempotent |
| AI service | `tests/unit/ai/aiService.test.ts` | Schema, quota, fallback |
| Single-flight | `tests/integration/distributedSingleFlight.test.ts` | Lease token, atomic release, timeout |
| Coordination | `tests/unit/core/coordinationRedis.test.ts` | Endpoint coordination, reconnect |
| Cache | `tests/unit/core/cacheService.test.ts`, `cacheConcurrency.test.ts`, `cacheService.smoke.ts` | Cache-aside, epoch, dedupe in-flight |
| Cache | `tests/unit/core/publicContentCache.test.ts`, `reportCache.test.ts` | TTL nội dung công khai / báo cáo |
| Invalidation | `tests/unit/core/writeCacheInvalidation.test.ts` | Invalidate sau ghi |
| Redis rate-limit | `tests/unit/core/redisRateLimitStore.test.ts` | Store limiter trên Redis |
| AI + Redis | `tests/integration/aiRedisMechanisms.test.ts` | Cơ chế AI dùng Redis |
| Outbox | `tests/unit/outbox.test.ts`, `outboxSqlStore.test.ts`, `outboxWorker.test.ts` | Dispatcher, claim/lease, worker validation |
| Outbox | `tests/integration/outboxRecovery.test.ts` | Khôi phục khi Redis gián đoạn |
| SOAP + outbox | `tests/integration/soapDraftOutbox.test.ts` | Luồng duyệt SOAP → outbox → receipt |
| Redis cache | `tests/integration/redisCache.test.ts` | Cache + invalidation với Redis thật |
| Socket.IO | `tests/unit/chat-redis-adapter.test.ts` | Redis adapter multi-instance |

> **Còn thiếu / chưa xác minh đầy đủ** (xem [`docs/AI_REDIS.md`](./docs/AI_REDIS.md)):
> test single-flight **qua nhiều tiến trình**, purge cache đầy đủ khi xoá
> tài khoản, đổi phân công trong lúc AI đang chạy, và xung đột lịch đầy đủ.

### Test tích hợp cần MSSQL thật

`tests/integration/` chạy Supertest + ioredis-mock nhưng vẫn cần MSSQL
đang chạy (qua docker-compose.infra.yml). Test dùng `.env.test` (nếu có)
hoặc fallback `.env`. **Khuyến nghị** trỏ `DB_NAME` ở `.env.test` vào
DB riêng (vd `cbt_portal_test`) để không ảnh hưởng dữ liệu dev.

### E2E end-to-end (Playwright)

E2E test thuộc repo FE: xem
[bộ E2E full-flow](https://github.com/ai-cbt-mental-health/cbt-portal-client/blob/develop-v2/tests/e2e-full-flow/README.md)
(có globalSetup reset DB qua `sqlcmd`).

---

## API & WebSocket

### Mount point (route, module)

Tất cả route mount dưới prefix `/api/v1` (xem `src/routes/index.ts`).
Một số module có 2 router tách biệt (public/admin) → tổng mount point
nhiều hơn số module.

> **Số mount point/module không cố định** — đã đổi theo từng lần thêm/bớt
> module. Đọc `src/routes/index.ts` để lấy số chính xác tại thời điểm hiện
> tại.

| Method/Path | Module | Mô tả |
| --- | --- | --- |
| `GET /api/v1/health` | (inline) | Liveness — không auth |
| `GET /api/v1/health/ready` | (inline) | Readiness — kiểm tra DB + Redis (503 nếu DB down) |
| `GET /api/v1/health/redis` | (inline) | Probe riêng cache Redis (503 khi Redis down, 200 khi `REDIS_ENABLED=false`) |
| `GET /api/docs` | (inline) | Swagger UI (HTML) |
| `GET /api/docs.json` | (inline) | OpenAPI spec (JSON) |
| `WS /chat` | `chat/infrastructure/chatSocket.ts` | Socket.IO realtime chat (+ Redis adapter multi-instance) |
| `* /content` | `content` | 11 resource GET public (khoá học, article, FAQ, ...) |
| `* /content-admin` | `content-admin` | Ghi nội dung (Express 5 tách riêng tránh merge) |
| `* /counselors` | `counselors` | – |
| `* /intake` | `intake` | Intake + duyệt của supervisor |
| `* /clients` | `clients` | – |
| `* /curricula` | `treatment` | Mount `/curricula` cho therapist giao chương trình |
| `* /schedule` | `therapy-sessions` | CRUD phiên trị liệu |
| `* /crisis` | `crisis` | – |
| `* /alerts` | `alerts` | – |
| `* /dashboard` | `dashboard` | – |
| `* /audit` | `audit` | – |
| `* /admins` | `admin` | – |
| `* /admin/sessions` | `admin` | Thống kê + danh sách phiên trị liệu (Phase 6) |
| `* /admin/reports` | `admin` | Báo cáo tổng hợp (Phase 6) |
| `* /admin/users` | `admin` | Quản lý user + user detail (Phase 5/6) |
| `* /admin/rate-limit` | `admin` | Bật/tắt limiter runtime |
| `* /exercises` | `exercises` | Bài tập: giao bài, nộp tệp, chấm theo rubric, lịch sử version (xem bảng dưới) |
| `* /ai` | `ai` | 3 router: AI chat/proxy + assistant + SOAP draft (xem bảng dưới) |
| `* /sessions` | `session-room` | REST phòng trị liệu (khác `/schedule`) |
| `* /auth` | `auth` | – |
| `* /connection-requests` | `connection-requests` | Race request flow |
| `* /chat` | `chat` | REST cho chat (kèm WS ở trên) |
| `* /crypto` | `crypto` | E2E chat key exchange (Phase 8) |
| `* /notifications` | `notifications` | – |
| `* /account` | `account` | – |
| `* /uploads` | `uploads` | – |
| `* /handout-catalog` | `handout-catalog` | – |
| `GET /home-videos` | `home-videos` | Public: video trên landing |
| `* /content-admin/home-videos` | `home-videos` | Admin: CRUD video |
| `* /content-admin/courses` | `content-admin` | Admin: CRUD chương trình landing |

### Nhóm endpoint bài tập (`/api/v1/exercises`) — mô hình nộp tệp

Module `exercises` là nguồn sự thật duy nhất cho bài tập sau khi hệ thống
quiz bị gỡ. Tham vấn viên giao bài (tiêu đề + hướng dẫn + hạn nộp), client
tải tệp lên và nộp, tham vấn viên chấm theo rubric, client xem lịch sử các
lần nộp.

| Method/Path | Quyền | Mô tả |
| --- | --- | --- |
| `GET /exercises` | client: chỉ bài của mình · therapist: bài của client được giao | Danh sách bài. Lọc: `?clientId=&status=submitted,graded&limit=` |
| `POST /exercises` | staff | Giao bài: `clientId`, `title`, `description`, `dueDate`, `rubric[]`, `allowLateSubmission`, `sessionId` |
| `POST /exercises/:id/submit` | client | Nộp bài kiểu cũ (`answer` object) |
| `POST /exercises/:id/grade` | staff | Chấm kiểu cũ (`score` + `feedback`) |
| `POST /exercises/:id/files` | client | Tải tệp lên (multipart `file`) |
| `GET /exercises/:id/files/:fileId` | có quyền với bài | Tải tệp — `private, no-store` |
| `GET /exercises/:id/work` | có quyền với bài | Workspace: `rubric` + `files` + `versions` (lịch sử) |
| `PUT /exercises/:id/work/rubric` | therapist (chủ bài) | Sửa rubric — chỉ khi chưa có bài nộp |
| `POST /exercises/:id/work` | client | Nộp bài (tạo version mới) |
| `POST /exercises/:id/work/review` | therapist (chủ bài) | Chấm: `action` = `draft` / `publish` / `revision` |

**Quy tắc nghiệp vụ chính** (xem `src/modules/exercises/domain/submissionPolicy.ts`
và `application/submissionAccess.ts`):

- **Client không thấy bài của người khác.** Route `GET /exercises` ép
  `clientId = req.user.id` cho vai trò `client` và **bỏ qua** `clientId` từ
  query string — nếu không thì client tự chỉ định id người khác và đọc được
  dữ liệu.
- **Therapist chỉ thấy bài của client được giao cho mình** (`counselorScopeId`).
  Supervisor/admin xem toàn bộ.
- **Hạn nộp**: `allowLateSubmission = false` → chặn upload và chặn nộp sau
  `23:59:59` giờ Việt Nam của `dueDate`.
- **Chỉ nộp lại khi được yêu cầu sửa**: `POST /exercises/:id/work` chỉ nhận
  version mới nếu version gần nhất có `review.action = 'revision'`.
- **Optimistic lock khi chấm**: `POST /exercises/:id/work/review` phải gửi
  `version` khớp với version mới nhất — không khớp → `409` "Bài nộp đã thay
  đổi. Vui lòng tải lại."
- **Kết quả đã công bố giữ nguyên**: không sửa review đã `publish`.
- **Rubric không đổi sau khi đã có bài nộp.**
- **Phản hồi phải thuộc tệp của version đang chấm** — `comments[].fileId` phải
  có trong `attachments` của version đó.
- **Kiểm tra định dạng tệp 2 lớp**: mimetype phải nằm trong allowlist
  (pdf, docx, xlsx, pptx, mp4, webm, jpeg, png, txt) **và** `file-type` phải
  khớp với đuôi file — chặn file đổi tên. Giới hạn 50 MB/tệp, 1 tệp/request,
  tối đa 10 tệp/bài.

### Nhóm endpoint AI (`/api/v1/ai`)

Gồm 3 router mount cùng prefix `/ai` — xem `src/modules/ai/presentation/`.

#### 1. AI trực tiếp (`ai.routes.ts`)

| Method/Path | Quyền | Mô tả |
| --- | --- | --- |
| `GET /ai/status` | staff (therapist/supervisor/admin) | Quota + chi phí tháng |
| `POST /ai/crisis/detect` | 4 vai trò | Phân loại crisis ngữ nghĩa. Lỗi → `{ result: null, fallback: 'keyword-only' }` |
| `POST /ai/chat/analyze` | 4 vai trò | Sentiment + distortions + gợi ý đồng cảm |
| `POST /ai/thought-records/coach` | 4 vai trò | Coach thought record (Socratic) |
| `POST /ai/matching/suggest` | 4 vai trò | Chuyên môn/nhóm khách hàng đề xuất từ intake |
| `POST /ai/soap-note/draft` | staff | Soạn SOAP **không lưu** (luồng có version ở `/ai/soap-drafts`) |

> `POST /ai/quiz/generate` đã bị gỡ cùng hệ thống quiz — xem mục
> "Bài tập: mô hình nộp tệp" ở dưới.

> Quota vượt → **429** (`BudgetExceededError` → `RATE_LIMITED`). Lỗi provider
> khác → **200** với `result: null` để tính năng gốc vẫn dùng được.

#### 2. Trợ lý theo ngữ cảnh (`assistant.routes.ts`)

| Method/Path | Quyền | Mô tả |
| --- | --- | --- |
| `POST /ai/assist` | 4 vai trò (theo capability) | Trợ lý AI theo ngữ cảnh. Capability: `overview`, `progress`, `intake`, `lesson`, `worksheet`, `feedback`, `soap`, `article`, `content`, `operations`, `safety`, `conversation` |
| `POST /ai/schedule-draft` | therapist | Yêu cầu lịch bằng tiếng Việt → đề xuất lịch (chưa lưu) |

Response `/ai/assist` có `status` phân biệt rõ các trường hợp:
`disabled` (tắt theo cờ) · `insufficient_data` (chưa đủ nguồn) ·
`quota_exceeded` (hết hạn mức) · `unavailable` (provider lỗi / output bị từ
chối) · `stale` (dữ liệu đổi trong lúc gọi) · `ready` (thành công).
`ready` kèm `sources[]` (id/label/href/updatedAt) và `result.sourceIds` chỉ
chứa id trong danh sách nguồn hợp lệ.

#### 3. Bản nháp SOAP có version (`soapDraft.routes.ts`)

| Method/Path | Quyền | Mô tả |
| --- | --- | --- |
| `GET /ai/soap-drafts?sessionId=` | therapist (chủ phiên) | Danh sách bản nháp của buổi trị liệu |
| `POST /ai/soap-drafts` | therapist (chủ phiên) | Tạo bản nháp từ transcript (version 1) |
| `GET /ai/soap-drafts/:id/history` | therapist (chủ bản nháp) | Lịch sử version |
| `POST /ai/soap-drafts/:id/save` | therapist | Lưu bản sửa (version tăng 1) |
| `POST /ai/soap-drafts/:id/approve` | therapist | Duyệt → ghi `therapy_sessions.notes` + phát event `soap.approved` vào outbox |

Quy tắc bản nháp:

- **Optimistic lock**: request phải gửi `version` hiện tại. Lệch → **422**
  (`VALIDATION_ERROR`, message "Bản nháp đã thay đổi. Hãy tải lại phiên bản mới.").
- **Bản đã duyệt không sửa được** — trừ khi duyệt lại đúng nội dung cũ
  (idempotent).
- **Từ chối bản rỗng**: nội dung SOAP phải có ít nhất một trường chứa chữ
  (`\p{L}`), nếu không → **422** với thông báo tiếng Việt.
- **Người duyệt = người soạn**: `approved_by` ghi actor hiện tại; draft thuộc
  `actor_id` và chỉ chủ phiên của buổi trị liệu mới đọc/sửa được.
- Mỗi lần sửa/duyệt ghi 1 row vào `ai_draft_versions` (lịch sử bất biến).

### Middleware chain (thứ tự rất quan trọng — xem `src/app.ts`)

1. `helmet` (CSP off để Swagger UI inline chạy) + `cors` (whitelist, `credentials: true`, expose `RateLimit` / `RateLimit-Policy`) + `compression`.
2. `cookieParser` (phải trước mọi middleware đọc cookie).
3. `express.json({ limit: '2mb' })` + `urlencoded({ limit: '2mb' })`.
4. `pinoHttp` (KHÔNG log body, đã redact token/password trong `core/logger/logger.ts`).
5. `generalLimiter` (rate limit chung 100 req/15min/IP, chỉ chạy khi admin bật).
6. **Fetch Metadata check** — lớp chặn CSRF rẻ tiền, đọc `Sec-Fetch-Site`: `same-origin` / `same-site` / `none` pass; `cross-site` chỉ pass khi `Origin` thuộc `CORS_ORIGINS`; không có header (curl/test) → pass (CSRF token là lớp bảo vệ thật sự). Áp dụng cho mọi non-safe method.
7. Swagger UI: `GET /api/docs` + `GET /api/docs.json`.
8. **Router v1**: `app.use('/api/v1', createV1Router(db))`. Trong v1 router: `csrfProtection` (double-submit cookie, bỏ qua safe methods) **mount trước tất cả resource router**, sau đó `GET /health` + `GET /health/ready` + `GET /health/redis` + 33 resource router.
9. `notFoundHandler` → `errorHandler` (LUÔN cuối cùng).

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

`drizzle-kit` tự đọc file `.sql` trong `src/database/drizzle/migrations/`.
Kiểm tra:

- Tên file có đúng format `<NNNN>_<ten>.sql` chưa?
- File `.sql` có nằm trong `out` của `drizzle.config.ts` không?
- `npm run migration:check` có báo lỗi snapshot không?
- Row trong bảng `__drizzle_migrations` đã ghi chưa?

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

### AI trả `status: 'unavailable'` liên tục

- **Provider lỗi / timeout** → `unavailable`. Kiểm tra `VILAO_API_KEY`,
  `VILAO_API_URL`, `VILAO_MODEL` và log `Assistant generation failed` (có
  `providerStatus`, `providerCode`).
- **Output bị từ chối** → log `Assistant output rejected` với
  `reason: 'invalid_provider_output'` (provider trả sai schema) hoặc
  `'invalid_sources_or_safety'` (`sourceIds` không thuộc danh sách nguồn
  hợp lệ, hoặc chứa chữ Hán).
- **Redis coordination không sẵn sàng** → `reserveAiBudget` ném
  `AI_COORDINATION_UNAVAILABLE`. Kiểm tra container `mind-redis-coordination`
  và `REDIS_COORDINATION_URL`.
- **Quota hết** → `status: 'quota_exceeded'`; xem `GET /api/v1/ai/status`
  (chỉ staff) và `ai_usage_ledger`.

### `AI_SINGLE_FLIGHT_LEASE_LOST`

Xảy ra khi tiến trình giữ lease mất quyền sở hữu giữa chừng (Redis restart,
mạng chập chờn, hoặc lease hết hạn vì `work()` chạy quá lâu). Hệ thống
**cố ý fail** thay vì trả kết quả có thể đã sai. Cách xử lý:

- Tăng `leaseMs` nếu tác vụ thực sự dài (mặc định 15s).
- Kiểm tra độ trễ mạng tới Redis coordination.
- Log `Assistant coordination failed` với `reason: 'coordination_failed'`.

### `AI_SINGLE_FLIGHT_TIMEOUT`

Request chờ quá `waitMs` (mặc định 60s cho single-flight, assistant dùng
160s) mà chưa có ai ghi cache. Thường do một tiến trình khác đang giữ
lease và chậm. Response trả `status: 'unavailable'` — người dùng thử lại.

### Outbox event không được dispatch

- `OUTBOX_ENABLED` còn là `false` → worker không chạy. Event vẫn nằm trong
  `outbox_events` với `status = 'pending'`.
- Kiểm tra log `Outbox dispatch failed; SQL event retained` (lỗi khi
  đẩy vào BullMQ) và `Outbox worker Redis error`.
- Xem trạng thái event: `status`, `attempts`, `last_error`,
  `next_attempt_at` trong `outbox_events`.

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

- **Repo liên quan**:
  - [Frontend SPA (cbt-portal-client)](https://github.com/ai-cbt-mental-health/cbt-portal-client/blob/develop-v2/README.md)
    → repo này chứa SPA React 19 + Vite, mount 4 layout, kết nối vào BE này.
- **Tài liệu nội bộ repo này**:
  - [`docs/AI_REDIS.md`](./docs/AI_REDIS.md) — chuyên đề AI + Redis toàn hệ
    thống: kiến trúc 2 instance, single-flight, quota, outbox/BullMQ, SOAP
    version/approval, bảng AI, giới hạn chưa xác minh đầy đủ.
  - [`docs/REPOSITORY.md`](./docs/REPOSITORY.md) — cấu trúc mono-repo + quy
    tắc trỏ link giữa 2 repo.
  - [`src/docs/openapi.ts`](./src/docs/openapi.ts) — OpenAPI spec (Swagger).
  - [`docs/vilao.ai/VilaoLLM.md`](./docs/vilao.ai/VilaoLLM.md) — tích hợp
    provider Vilao LLM.
- **Tài liệu ở repo FE**:
  - [AI & Redis — hướng dẫn phía frontend](https://github.com/ai-cbt-mental-health/cbt-portal-client/blob/develop-v2/docs/AI_REDIS.md)
    → bốn vai trò, `ContextAssistant`, `SoapDraftPanel`, `ScheduleAssistant`.
- **E2E test** (nằm ở repo FE):
  - [Bộ E2E full-flow (Playwright)](https://github.com/ai-cbt-mental-health/cbt-portal-client/blob/develop-v2/tests/e2e-full-flow/README.md)
    → dùng BE này + `sqlcmd` qua WSL để reset DB trước mỗi run.
- **Rule workspace** (chỉ có ở local, không push GitHub):
  - `.cursor/rules/sql-server-sqlcmd.mdc` — rule bắt buộc dùng `sqlcmd`
    cho mọi thao tác MSSQL.
  - `.cursor/rules/ps-tools.mdc` — rule dùng CLI tool trên PowerShell.

> **Mỗi sub-folder là 1 repo Git riêng biệt** (xem
> [`docs/REPOSITORY.md`](./docs/REPOSITORY.md) để biết cấu trúc mono-repo
> và cách trỏ link giữa các repo). Vì vậy mọi link tới repo khác dùng
> URL GitHub tuyệt đối, không dùng `../...` (sẽ vỡ trên GitHub UI).
