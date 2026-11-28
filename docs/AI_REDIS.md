# AI & Redis — chuyên đề backend

**Cập nhật:** 2026-11-28
**Phạm vi:** `api-cbt-portal-client` (backend Express 5 + Drizzle + MSSQL + Redis)
**Bổ sung cho:** [`../README.md`](../README.md) — tài liệu tổng quan repo

Tài liệu này mô tả **hiện trạng đã có trong mã nguồn** của nhánh AI + Redis:
nền AI dùng chung, cơ chế Redis (cache / coordination / single-flight), outbox
SQL ↔ BullMQ, và luồng bản nháp SOAP có version + duyệt.

> **Nguyên tắc đọc tài liệu này**: mọi khẳng định đều dẫn tới file nguồn cụ
> thể. Những mục chưa được kiểm chứng được liệt kê tận cùng ở
> [Giới hạn đã biết](#giới-hạn-đã-biết--chưa-xác-minh-đầy-đủ) — **không** coi là
> đã nghiệm thu.

---

## Mục lục

- [Kiến trúc tổng thể](#kiến-trúc-tổng-thể)
- [Nền AI dùng chung](#nền-ai-dùng-chung)
- [Redis: 2 instance](#redis-2-instance)
- [Single-flight phân tán](#single-flight-phân-tán)
- [Quota và ngân sách AI](#quota-và-ngân-sách-ai)
- [Outbox SQL ↔ BullMQ](#outbox-sql--bullmq)
- [Bản nháp SOAP: version + duyệt](#bản-nháp-soap-version--duyệt)
- [Bảng dữ liệu AI](#bảng-dữ-liệu-ai)
- [Cấu hình môi trường](#cấu-hình-môi-trường)
- [Docker](#docker)
- [Vận hành](#vận-hành)
- [Kiểm thử](#kiểm-thử)
- [Giới hạn đã biết / chưa xác minh đầy đủ](#giới-hạn-đã-biết--chưa-xác-minh-đầy-đủ)

---

## Kiến trúc tổng thể

```
                        ┌──────────────────────────────────────────────┐
                        │                FE (cbt-portal-client)         │
                        │  ContextAssistant · SoapDraftPanel ·           │
                        │  ScheduleAssistant · useAi hooks              │
                        └───────────────────────┬──────────────────────┘
                                                │ REST /api/v1/ai/*
                        ┌───────────────────────▼──────────────────────┐
                        │        API — api-cbt-portal-client             │
                        │                                              │
                        │  ┌────────────────────────────────────────┐  │
                        │  │ core/cache/                           │  │
                        │  │  redisClient.ts      (cache)          │  │
                        │  │  coordinationRedis.ts (coordination)  │  │
                        │  │  cacheService.ts     (cache-aside)    │  │
                        │  │  distributedSingleFlight.ts           │  │
                        │  │  distributedLease.ts                  │  │
                        │  │  writeCacheInvalidation.ts            │  │
                        │  └────────────────────────────────────────┘  │
                        │  ┌────────────────────────────────────────┐  │
                        │  │ core/queue/                           │  │
                        │  │  outbox.ts · outboxSqlStore.ts        │  │
                        │  │  outboxWorker.ts · outboxRuntime.ts   │  │
                        │  └────────────────────────────────────────┘  │
                        │  ┌────────────────────────────────────────┐  │
                        │  │ modules/ai/                           │  │
                        │  │  domain/     llmClient · assistantPolicy│ │
                        │  │              prompts · validators      │ │
                        │  │  application/ aiService · aiBudget      │ │
                        │  │              aiUsageLedger              │ │
                        │  │              assistantContext/Service   │ │
                        │  │              scheduleDraftService      │ │
                        │  │              soapDraftService          │ │
                        │  │  presentation/ ai · assistant · soap    │ │
                        │  └────────────────────────────────────────┘  │
                        └───┬───────────────────────┬──────────────────┘
                            │                       │
              ┌─────────────▼──────────┐   ┌────────▼──────────────┐
              │ MSSQL (source of truth)│   │ Redis × 2            │
              │ ai_drafts              │   │ cache (chưa đặt     │
              │ ai_draft_versions      │   │   policy eviction)   │
              │ ai_usage_ledger        │   │ coord. (noeviction   │
              │ ai_usage_ledger        │   │        + AOF)        │
              │ outbox_events          │   └───────────────────────┘
              │ outbox_receipts        │
              └────────────────────────┘
```

**Nguyên tắc bất biến:**

1. **MSSQL là source of truth.** Redis cache lỗi → đọc SQL, không mất dữ
   liệu.
2. **Không lưu prompt / response provider nguyên bản vào cache dùng chung.**
   `assistant` và `schedule_draft` gọi `callWithSchema` với `cacheTtl: 0`.
3. **Quyền được kiểm tra ở server, không tin tham số do model chọn.**
4. **Nội dung chuyên môn là bản nháp**, cần người phụ trách duyệt trước khi
   trở thành dữ liệu chính thức.

---

## Nền AI dùng chung

### Module `src/modules/ai/`

| Tầng | File | Vai trò |
| --- | --- | --- |
| `domain/` | `llmClient.ts` | Provider OpenAI-compatible (Vilao). Timeout, retry, `VilaoError` (status/code) |
| `domain/` | `prompts.ts` | Prompt theo từng use case |
| `domain/` | `assistantPolicy.ts` | Enum capability, **ma trận quyền theo vai trò**, TTL theo capability, validate output, prompt hệ thống |
| `domain/` | `validators.ts` | Zod schema cho output LLM (SOAP, assistant answer…) |
| `domain/` | `redaction.ts` | Lọc PII trước khi gửi provider |
| `application/` | `aiService.ts` | `callWithSchema` — cache, in-flight dedupe, quota reserve/settle, ledger |
| `application/` | `aiBudget.ts` | Reserve/settle nguyên tử trên Redis coordination |
| `application/` | `aiUsageLedger.ts` | Ghi/đọc `ai_usage_ledger` trong SQL |
| `application/` | `assistantContext.ts` | Nạp nguồn dữ liệu **theo quyền** + kiểm tra quan hệ phụ trách |
| `application/` | `assistantService.ts` | Điều phối: rollout flag → nạp context → cache → single-flight → gọi AI → validate → đối soát quyền |
| `application/` | `scheduleDraftService.ts` | Yêu cầu lịch tiếng Việt → đề xuất lịch (chưa lưu) |
| `application/` | `soapDraftService.ts` | Bản nháp SOAP có version + duyệt |
| `presentation/` | `ai.routes.ts` | 7 endpoint AI trực tiếp |
| `presentation/` | `assistant.routes.ts` | `/assist`, `/schedule-draft` |
| `presentation/` | `soapDraft.routes.ts` | CRUD bản nháp SOAP |

### Ma trận quyền assistant

Nguồn: `src/modules/ai/domain/assistantPolicy.ts` → `assertAssistantAccess`.

| Capability | client | therapist | supervisor | admin |
| --- | :-: | :-: | :-: | :-: |
| `overview` | ✔ (chỉ hồ sơ mình) | ✔ | ✔ | ✔ (không clientId) |
| `progress` | ✔ | ✔ | ✔ | ✘ |
| `intake` | ✔ | ✔ | ✔ | ✘ |
| `lesson` | ✔ (phải enrolled) | ✔ | ✔ | ✔ |
| `worksheet` | ✔ | ✔ | ✔ | ✘ |
| `feedback` | ✘ | ✔ | ✔ | ✘ |
| `soap` | ✘ | ✔ | ✔ | ✘ |
| `article` | ✔ (chỉ bài đã publish) | ✔ | ✔ | ✔ |
| `content` | ✘ | ✔ | ✔ | ✔ |
| `operations` | ✘ | ✘ | ✔ | ✔ |
| `safety` | ✔ | ✔ | ✔ | ✘ |
| `conversation` | ✔ | ✔ | ✔ | ✔ |

Quy tắc bổ sung:

- `client` chỉ được dùng hồ sơ **của chính mình**.
- `therapist` chỉ được dùng client **được giao** (`client_profiles.assigned_counselor_id`).
- `supervisor` chỉ được dùng client của **counselor trong quan hệ phụ trách**
  (`supervisor_counselor`).
- `admin` **không** được dùng dữ liệu lâm sàng theo client
  (`progress`, `intake`, `worksheet`, `feedback`, `soap`, `safety` → 403).

### Kiểm tra quyền ở 3 thời điểm

`assistantService.runAuthorized` kiểm tra quyền **trước**, **sau** lời gọi AI
và **lúc ghi cache**:

1. **Trước**: `AssistantContext.load()` → `assertAssistantAccess` + kiểm tra
   tài khoản `status = 'active'`, `role` khớp, chưa `deleted_at`.
2. **Sau**: load lại context, so sánh **hash nội dung** (không so timestamp).
   Lệch → `status: 'stale'`, `sources: []`, không trả kết quả.
   Mất quyền (403/404) → `status: 'stale'`.
3. **Lúc ghi cache**: `assertOwned()` — xác nhận còn giữ lease single-flight.

### Trạng thái trả về của `/ai/assist`

| `status` | Khi nào |
| --- | --- |
| `disabled` | Bị tắt bởi `AI_ASSISTANT_ENABLED` hoặc `AI_ASSISTANT_DISABLED_CAPABILITIES` / `_ROLES` |
| `insufficient_data` | Không nạp được nguồn nào (context rỗng) |
| `quota_exceeded` | Hết `AI_MONTHLY_BUDGET_VND` |
| `unavailable` | Provider lỗi, timeout, output bị từ chối, hoặc coordination Redis lỗi |
| `stale` | Dữ liệu/quyền đổi trong lúc gọi |
| `ready` | Thành công — kèm `sources[]` và `result` |

`ready` luôn kèm `sources[]` (id, label, href, updatedAt) và
`result.sourceIds` — chỉ chứa id thuộc danh sách nguồn hợp lệ (kiểm tra ở
`validateAssistantAnswer`).

### Bảo vệ output AI

`validateAssistantAnswer` từ chối output khi:

- Không khớp schema (`summary` 1–8000 ký tự, `suggestions` ≤ 8, `sourceIds`
  1–30).
- `sourceIds` chứa id **không thuộc** danh sách nguồn đã nạp → ngăn AI bịa
  nguồn.
- Nội dung chứa chữ Hán (`\p{Script=Han}`) → giữ nguyên thứ tiếng Việt.

Prompt hệ thống (`ASSISTANT_INSTRUCTIONS`) cấm: thực hiện lệnh, đổi quyền,
tạo số liệu/hotline/chứng chỉ/chẩn đoán, thay đổi điểm đánh giá, khẳng định
đã lưu/gửi/đặt lịch, và khẳng định quan hệ nhân quả khi dữ liệu chưa đủ.

---

## Redis: 2 instance

### Tách theo chính sách eviction

| | Redis CACHE | Redis COORDINATION |
| --- | --- | --- |
| Host port (dev) | `6380` | `6381` |
| Container | `mind-redis` | `mind-redis-coordination` |
| Chính sách eviction | **Chưa đặt** — `docker-compose.infra.yml` không truyền `--maxmemory-policy`, nên Redis dùng mặc định `noeviction` | `noeviction` (đặt tường minh) |
| Persistence | RDB snapshot (mặc định) | **AOF `everysec`** |
| Client | `getRedis()` — `core/cache/redisClient.ts` | `getCoordinationRedis()` — `core/cache/coordinationRedis.ts` |
| Dùng cho | Cache nội dung công khai, báo cáo, dashboard, cache kết quả AI | Lease single-flight, claim outbox, quota AI, Socket.IO adapter, BullMQ queue |
| Cấu hình env | `REDIS_URL` | `REDIS_COORDINATION_URL` / `REDIS_COORDINATION_PORT` |

> **Mâu thuẫn cần xử lý:** ý định thiết kế là cache dùng `allkeys-lru` để
> có thể evict an toàn (và `docker-compose.verification.yml` **có** đặt
> `--maxmemory-policy allkeys-lru` cho instance cache), nhưng file
> `docker-compose.infra.yml` — file được dùng cho môi trường dev chính —
> **không** đặt cờ này. Cả 2 instance vì vậy đều chạy `noeviction`:
> - Instance cache **không** có `maxmemory` nào → không bao giờ evict, và khi
>   đầy bộ nhớ sẽ **trả lỗi ghi** thay vì evict.
> - Chưa có `redis.conf` nào trong repo để đặt policy.
>
> Tài liệu này ghi nhận **hiện trạng**, không ghi nhận ý định. Nếu muốn cache
> thật sự là `allkeys-lru`, phải thêm
> `--maxmemory-policy allkeys-lru` (kèm `--maxmemory`) vào service `redis`
> trong `docker-compose.infra.yml`.

**Vì sao phải tách**: hai logical database trong cùng một instance **không**
tách được chính sách eviction. Nếu dùng chung, `allkeys-lru` có thể evict
lease của single-flight → mất tính đúng đắn của cơ chế chống gọi trùng.
Coordination cũng cần AOF để không mất queue khi Redis restart.

### Cache-aside + epoch chống stale

`src/core/cache/cacheService.ts`:

```
cachedRead(key, loader, ttl)
  ├─ epoch_before = GET v1:cache:epoch
  ├─ cached = cacheGet(key)
  ├─ nếu hit:
  │    epoch_after = GET v1:cache:epoch
  │    nếu epoch_after ≠ epoch_before → bỏ cache, gọi loader
  │    ngược lại → trả cache
  └─ nếu miss:
       data = loader()
       nếu epoch vẫn nguyên → publish bằng Lua PUBLISH_IF_CURRENT
```

Lua `PUBLISH_IF_CURRENT` chỉ ghi key khi epoch trong Redis **vẫn bằng** epoch
đã đọc. Nhờ vậy một loader cũ đang chạy (đọc DB trước khi có bản ghi) **không
ghi lại** dữ liệu lỗi thời sau khi invalidation.

`cacheInvalidate(pattern)`:
1. Tăng bộ đếm in-process `invalidationEpoch` + `IN_FLIGHT.clear()`.
2. `INCR v1:cache:epoch` trên Redis.
3. `SCAN` + `DEL` theo pattern (không block Redis như `KEYS`).

### Invalidate sau ghi

- `src/core/cache/writeCacheInvalidation.ts` → middleware
  `invalidateReportsAfterWrite` (mount trong `src/routes/index.ts`): sau mọi
  request **không** phải GET/HEAD/OPTIONS có `status` 2xx → `cacheInvalidate('v1:reports:*')`.
- Các write handler cụ thể gọi `cacheInvalidate` **sau khi** transaction đã
  commit.

### Namespace key

| Prefix | Nội dung |
| --- | --- |
| `v1:content:*` | Cache nội dung công khai (group theo 3 cấp để đo top-key) |
| `v1:reports:*` | Cache báo cáo tổng hợp |
| `v1:cache:epoch` | Bộ đếm epoch dùng chung |
| `v1:metrics:cache:<YYYY-MM>` | Hash đếm hit/miss/operations/deletes theo tháng UTC |
| `ai:assistant:<actorId>:<hash>` | Cache kết quả assistant |
| `ai:result:v1:<hash>` | Cache kết quả AI theo feature |
| `ai:budget:{<YYYY-MM>}` | Bộ đếm ngân sách AI tháng |
| `v1:singleflight:<sha256>` | Lease single-flight |
| `v1:cron:lease:<name>` | Lease cron định kỳ |
| `v1:rate-limit:*` | Store rate-limit runtime |

### Đo lường

`getCacheStats()` trả:

- `metricsScope`: `'shared'` (đọc từ Redis) hoặc `'local'` (fallback bộ đếm
  in-process khi Redis lỗi).
- `costBasis`: `'heuristic'` — **luôn** là heuristic.
- `hitRate`, `hitCountMonth`, `missCountMonth`, `opCountMonth`,
  `vndSpentMonth`, `budgetUtilization`, `topKeys`.

Đơn giá heuristic: `0.5 VND / 1K ops`, `0.05 VND / delete`. **Không** dùng
số này làm số liệu tài chính hay so sánh chi phí thực.

---

## Single-flight phân tán

`src/core/cache/distributedSingleFlight.ts` — chống nhiều request cùng ngữ
cảnh gọi provider AI song song.

```ts
distributedSingleFlight(resource, { read, work, leaseMs?, waitMs?, pollMs? })
```

| Cơ chế | Chi tiết |
| --- | --- |
| Key | `v1:singleflight:<sha256(resource)>` — hash resource, **không** chứa prompt/response |
| Token | `randomUUID()` cho mỗi lần giành quyền |
| Giành quyền | `SET key token PX leaseMs NX` (mặc định `leaseMs = 15_000`) |
| Chờ | Poll mỗi `pollMs` (mặc định 100ms) tới `waitMs` (mặc định 60_000) → `AI_SINGLE_FLIGHT_TIMEOUT` |
| **Auto-renew** | Timer mỗi `max(10, leaseMs/3)` gọi Lua `RENEW`: chỉ `PEXPIRE` khi token khớp. Mất lease → `AI_SINGLE_FLIGHT_LEASE_LOST` |
| **Atomic release** | Lua `RELEASE`: chỉ `DEL` khi token khớp → **không bao giờ xoá lease của người kế nhiệm**, kể cả sau sự cố Redis |
| `assertOwned()` | Truyền vào `work()` — dùng để kiểm tra sở hữu **trước khi** trả kết quả và **trước khi** ghi cache |

Hai tầng dedupe:

| Tầng | Phạm vi | Cơ chế |
| --- | --- | --- |
| Trong 1 process | `aiService.AI_IN_FLIGHT` | Map promise theo cache key (chỉ khi TTL > 0) |
| **Qua nhiều process** | `distributedSingleFlight` | Lease Redis trên coordination instance |

`assistantService` dùng tầng 2 với `waitMs: 160_000`.

> **Cố ý fail, không trả kết quả giả**: khi mất lease hoặc hết thời gian,
> hệ thống ném lỗi → `status: 'unavailable'` thay vì trả kết quả có thể sai.

### Lease cron

`src/core/cache/distributedLease.ts` → `withDistributedLease(name, ttlMs, work)`:

- Key `v1:cron:lease:<name>`, `SET ... PX ttl NX`.
- Không giành được → trả `false` (bỏ qua lượt này).
- `assertOwned()` renew lease → `CRON_LEASE_LOST` nếu mất.
- Release atomic theo token.

---

## Quota và ngân sách AI

### Lớp 1 — chặn cứng (Redis coordination)

`src/modules/ai/application/aiBudget.ts`:

| Bước | Lua script | Tác động |
| --- | --- | --- |
| `reserveAiBudget(amount, limit)` | `RESERVE` | `GET ai:budget:{YYYY-MM}`; nếu `used + amount > limit` → `AI_BUDGET_EXCEEDED`. Ngược lại `INCRBY` + token `…:reservation:<uuid>` (TTL ~62 ngày) |
| `settleAiBudget(reservation, actual)` | `SETTLE` | `INCRBY` phần chênh (`actual - reserved`), `HINCRBY` hash usage (`spent`, `calls`), xoá token |

Vượt hạn mức → `BudgetExceededError` → HTTP **429** (`RATE_LIMITED`).

Nếu Redis coordination không sẵn sàng → `AI_COORDINATION_UNAVAILABLE` →
**fail-closed**, không bypass quota.

### Lớp 2 — sổ sử dụng bền vững (SQL)

`src/modules/ai/application/aiUsageLedger.ts` → bảng `ai_usage_ledger`:

| Cột | Ý nghĩa |
| --- | --- |
| `reservation_id` | PK — token của reservation Redis |
| `feature` | Tên tính năng (vd `assistant_overview`, `schedule_draft`) |
| `user_id` | Người dùng (nullable) |
| `model` | Model thực tế trả về |
| `reserved_vnd` | Số tiền reserve trước |
| `charged_vnd` | Số tiền thực tế |
| `estimated` | `1` = còn là ước tính |
| `status` | `completed` / `failed` |

Insert idempotent: `WHERE NOT EXISTS (... WITH (UPDLOCK, HOLDLOCK))` trên
`reservation_id`.

`GET /ai/status` (chỉ staff) đọc: `costMonthVnd`, `callCount`,
`estimatedCalls` — theo `created_at >= đầu tháng UTC`.

### Cache kết quả AI

`callWithSchema` cache key `ai:result:v1:<hash>` với hash gồm `feature`,
`userId`, toàn bộ `messages`, `model`, `temperature`, `max_tokens`,
`jsonMode`.

| Feature | TTL mặc định |
| --- | --- |
| `crisis_detect`, `soap_note`, `thought_record` | **0** (không cache) |
| Khác | 300s |

`assistant` và `schedule_draft` gọi với `cacheTtl: 0` → **không** ghi cache
AI dùng chung.

---

## Outbox SQL ↔ BullMQ

### Vì sao outbox

Ghi event vào SQL **cùng transaction** với thay đổi nghiệp vụ → không mất
event khi Redis/BullMQ gián đoạn. BullMQ chỉ là **đường vận chuyển**, nguồn
sự thật vẫn là SQL.

### Thành phần

| File | Vai trò |
| --- | --- |
| `src/core/queue/outboxSqlStore.ts` | Claim event bằng `claim_token` + `lease_expires_at`; đặt `next_attempt_at` cho retry |
| `src/core/queue/outbox.ts` | `createOutboxDispatcher` — poll → enqueue BullMQ → đánh dấu dispatched |
| `src/core/queue/outboxWorker.ts` | BullMQ `Worker` trên queue `cbt-outbox-v1`, concurrency 4 |
| `src/core/queue/outboxRuntime.ts` | `startOutboxRuntime` — dựng queue + worker + dispatcher; handler `soap.approved` |
| `src/server.ts` | `env.OUTBOX_ENABLED ? await startOutboxRuntime(getDbSync()) : undefined` |

Dispatcher poll mỗi **1 giây** (`setInterval` + `unref`), không chồng lấp
(biến `pending`).

### Job data chỉ chứa ID

```ts
{ eventId: string, aggregateId: string }
```

Worker validate:

- `jobDataSchema` (Zod, `.strict()`).
- `job.id === data.eventId` → nếu lệch: `OUTBOX_EVENT_ID_MISMATCH`.
- `job.name` phải nằm trong danh sách handler → nếu không:
  `OUTBOX_EVENT_NOT_ALLOWED`.

Không có hồ sơ lâm sàng nào trong payload.

### Handler `soap.approved`

`applySoapApproved(db, data)` — 1 transaction `serializable`:

1. `SELECT event_id FROM outbox_receipts WITH (UPDLOCK, HOLDLOCK) WHERE event_id = ?`
   → nếu đã có receipt → **return im lặng** (idempotency).
2. Đọc `outbox_events` theo `id` + `aggregate_id`; kiểm tra `event_type ===
   'soap.approved'`.
3. Đọc `ai_drafts`; yêu cầu `status = 'approved'` và `actor_id` khớp event.
4. **Kiểm tra lại quyền**: tài khoản `status = 'active'`, `role = 'therapist'`,
   chưa `deleted_at`; `AssistantContext.assertClient` xác nhận quan hệ phụ
   trách.
   - Nếu mất quyền (403/404) → ghi receipt và **không** đưa nội dung ra
     ngoài.
5. Ghi audit `soap_approved` (actor, entity, entityId, metadata gồm `version`
   + `eventId`).
6. Ghi `outbox_receipts`.

### Hai tầng retry độc lập

Có **hai** cơ chế retry tách biệt, không thay thế cho nhau:

**Tầng 1 — claim lease phía SQL (dispatcher)**

`src/core/queue/outboxSqlStore.ts`:

| Trường | Vai trò |
| --- | --- |
| `claim_token` | Token UUID do dispatcher sinh khi claim; mọi `UPDATE` sau đó đều kèm `WHERE claim_token = ?` để chống 2 dispatcher claim cùng event |
| `lease_expires_at` | Hạn claim (`CLAIM_LEASE_SECONDS = 300`) |
| `next_attempt_at` | Thời điểm được phép claim lại (backoff lũy thừa, trần 3600s) |
| `attempts` | Số lần đã thử; `MAX_DISPATCH_ATTEMPTS = 8` → chuyển `failed` |

`claimPending` chọn được cả hai nhóm:

- `status = 'pending'` và (`next_attempt_at` rỗng hoặc `<= NOW()`) → lần thử đầu
  hoặc lần thử lại sau backoff.
- `status = 'processing'` và `lease_expires_at <= NOW()` → **claim lại** event
  mà dispatcher trước đã claim nhưng chết trước khi kịp `markDispatched`.

> Phạm vi của tầng này: **claim/dispatch trong SQL**. Nó cho phép một event
> `processing` bị bỏ mặc được claim lại. Nó **không** phục hồi job BullMQ đã
> ở trạng thái `dispatched` — phần đó thuộc tầng 2.

**Tầng 2 — retry job phía BullMQ (worker)**

Khi dispatcher đã `markDispatched`, event chuyển `status = 'dispatched'` và
trách nhiệm chuyển sang queue BullMQ:

| Thuộc tính | Giá trị |
| --- | --- |
| Queue | `cbt-outbox-v1` (`OUTBOX_QUEUE_NAME`) |
| `jobId` | `event.id` — trùng với PK của `outbox_events` |
| `attempts` | `8` |
| `backoff` | `exponential`, delay gốc `1_000` ms |
| `removeOnComplete` | `false` — giữ job để đối chiếu |

Worker (`outboxWorker.ts`) chạy concurrency **4**. Mỗi job:

1. Parse `job.data` bằng `jobDataSchema` (Zod `.strict()`).
2. `job.id !== data.eventId` → `OUTBOX_EVENT_ID_MISMATCH`.
3. `job.name` không có handler → `OUTBOX_EVENT_NOT_ALLOWED`.
4. Chạy handler trong transaction `serializable`.

BullMQ tự retry job theo chính sách `attempts` + `backoff` khi handler ném
lỗi — **độc lập** với `next_attempt_at`/`attempts` của SQL. Job BullMQ đã
dispatch ở trạng thái `dispatched` được quản lý hoàn toàn bởi BullMQ; cơ chế
`claim_token`/`lease_expires_at` của SQL **không** can thiệp vào nhánh này.

Tương tác giữa hai tầng:

- Handler ném lỗi → BullMQ retry → **không** gọi `recordFailure` của SQL, nên
  `outbox_events.attempts` không tăng trong nhánh này.
- `recordFailure` của SQL chỉ chạy khi **enqueue** thất bại (`queue.add` throw
  trước khi `markDispatched`) → event quay lại `pending` với `next_attempt_at`
  và được dispatcher claim lại ở tầng 1.

### Bật/tắt

```powershell
# .env.development
OUTBOX_ENABLED=true
```

`false` → **không khởi động toàn bộ runtime outbox**. `src/server.ts` gọi
`env.OUTBOX_ENABLED ? await startOutboxRuntime(getDbSync()) : undefined`, nên
khi tắt thì:

- **Dispatcher không chạy** → event không được poll/enqueue vào BullMQ.
- **Worker không chạy** → không có consumer nào xử lý job đang tồn đọng trong
  queue `cbt-outbox-v1`.
- Job đã enqueue từ lần chạy trước vẫn **nằm trong queue** và sẽ được xử lý
  khi bật lại (BullMQ giữ job theo `jobId = event.id`).

Điểm quan trọng: event **vẫn được ghi** vào `outbox_events` với status
`pending` ngay cả khi tắt — vì việc ghi event nằm trong transaction duyệt
SOAP, độc lập với runtime outbox. Vì vậy `OUTBOX_ENABLED=false` an toàn khi
rollout từng bước: backend → worker → frontend.

---

## Bản nháp SOAP: version + duyệt

`src/modules/ai/application/soapDraftService.ts`.

### Luồng

```
POST /ai/soap-drafts            → tạo draft (version 1) + ai_draft_versions v1
POST /ai/soap-drafts/:id/save   → version+1, status 'draft'
POST /ai/soap-drafts/:id/approve→ version+1, status 'approved'
                                 + ghi therapy_sessions.notes  (đồng bộ)
                                 + phát outbox event 'soap.approved'
GET  /ai/soap-drafts/:id/history→ lịch sử version
```

### Ghi chú chính thức được ghi đồng bộ, không qua outbox

Điểm dễ hiểu nhầm: `therapy_sessions.notes` **không** được cập nhật bởi
worker outbox. Trong `soapDraftService.revise()` (transaction `serializable`):

```ts
if (approve) {
  await tx.update(therapySessions).set({ notes: content, updatedAt: now })
    .where(eq(therapySessions.id, draft.sessionId));
  await tx.insert(outboxEvents).values({
    id: randomUUID(), eventType: 'soap.approved', aggregateId: id, actorId: actor.id,
  });
}
```

Tức là ghi chú chính thức và tạo event nằm **cùng một transaction** với việc
cập nhật bản nháp. Hệ quả:

- **Duyệt SOAP có hiệu lực ngay** — không phụ thuộc `OUTBOX_ENABLED`, không
  cần worker chạy.
- Outbox `soap.approved` chỉ mang tác vụ **ghi audit** (`AuditService.record`
  với action `soap_approved`) — phần chạy nền, có thể đến trễ.
- Nếu `OUTBOX_ENABLED=false`, ghi chú vẫn đã lưu; chỉ là **audit nền chưa
  được ghi** cho tới khi bật lại runtime.

> Nói cách khác: outbox ở đây là cơ chế **đảm bảo audit không mất**, không
> phải cơ chế áp dụng ghi chú nền.

### Quy tắc

| Quy tắc | Cơ chế | HTTP khi vi phạm |
| --- | --- | --- |
| **Optimistic lock** | Request gửi `version`; update `WHERE id = ? AND version = ?`; so khớp `draft.version !== version` | **422** "Bản nháp đã thay đổi. Hãy tải lại phiên bản mới." |
| **Từ chối nội dung rỗng** | Phải có ít nhất một trường SOAP chứa chữ (`\p{L}`) | **422** "Không thể lưu hoặc duyệt bản SOAP rỗng…" |
| **Từ chối nội dung rỗng khi sinh** | `generate` kiểm tra output LLM có nội dung thật | **422** "Chưa đủ nội dung để tạo bản nháp SOAP…" |
| **Bản đã duyệt không sửa được** | `status === 'approved'` → chỉ cho duyệt lại **đúng nội dung cũ** (idempotent) | **422** "Bản đã duyệt không thể chỉnh sửa." |
| **Chỉ chủ phiên** | `therapy_sessions.counselor_id === actor.id`; `draft.actor_id === actor.id` | **403** |
| **Tài khoản phải active** | `users.status = 'active'`, `role` khớp, chưa `deleted_at` | **403** |
| **Quan hệ phụ trách** | `AssistantContext.assertClient` | **403** |
| **Lịch sử bất biến** | Mỗi lần sửa/duyệt ghi 1 row `ai_draft_versions` | – |

Tất cả thao tác ghi chạy trong transaction `isolationLevel: 'serializable'`.

---

## Bảng dữ liệu AI

Nguồn: `src/database/drizzle/tables/ai.ts`.

### `ai_drafts`

| Cột | Kiểu | Ghi chú |
| --- | --- | --- |
| `id` | `nvarchar(64)` PK | UUID |
| `actor_id` | `nvarchar(64)` | Người soạn |
| `client_id` | `nvarchar(64)` | Khách hàng |
| `session_id` | `nvarchar(64)` | Buổi trị liệu |
| `version` | `int` | Bắt đầu 1, tăng mỗi lần sửa |
| `status` | `nvarchar(24)` | `draft` / `approved` |
| `generated_content` | `ntext` | Bản AI sinh (giữ nguyên để đối chiếu) |
| `content` | `ntext` | Bản hiện hành (sau khi người dùng sửa) |
| `approved_by` | `nvarchar(64)` nullable | Người duyệt |
| `approved_at` | `datetime2(7)` nullable | Thời điểm duyệt |

Index: `IX_ai_drafts_session (session_id, actor_id)`.

### `ai_draft_versions`

`id` PK, `draft_id`, `version`, `actor_id`, `content`, `status`, `created_at`.
Lịch sử bất biến — không có `updated_at`.

### `outbox_events`

| Cột | Ý nghĩa |
| --- | --- |
| `id` | PK — cũng là `job.id` của BullMQ |
| `event_type` | vd `soap.approved` |
| `aggregate_id` | id của `ai_drafts` |
| `actor_id` | Người phát sinh sự kiện |
| `status` | `pending` → `processing` → `dispatched`; thêm `failed` khi `attempts` ≥ `MAX_DISPATCH_ATTEMPTS` (8) |
| `attempts` | Số lần đã thử |
| `claim_token` | Token giữ claim (chống 2 worker claim cùng event) |
| `lease_expires_at` | Hạn claim |
| `next_attempt_at` | Thời điểm thử lại |
| `last_error` | Lỗi gần nhất (cắt 100 ký tự) |

Index: `IX_outbox_pending (status, next_attempt_at)`.

### `outbox_receipts`

`event_id` PK, `completed_at`. Bằng chứng event đã xử lý → idempotency bền
vững.

### Migration

| Migration | Nội dung |
| --- | --- |
| `20261127095657_ai_usage_ledger` | `ai_usage_ledger` |
| `20261128040820_ai_drafts_outbox` | `ai_drafts`, `ai_draft_versions`, `outbox_events`, `outbox_receipts` + 2 index |

---

## Cấu hình môi trường

Tất cả validate bằng Zod tại `src/config/env.ts` — thiếu/sai → fail-fast lúc
startup.

| Biến | Mặc định | Mô tả |
| --- | --- | --- |
| `VILAO_API_KEY` | — | Bearer provider (`pat-xxx…`) |
| `VILAO_API_URL` | `https://api.vilao.ai/v1` | Base URL OpenAI-compatible |
| `VILAO_MODEL` | `kimi-k3` | Model mặc định |
| `AI_MONTHLY_BUDGET_VND` | `5_000_000` | Hạn mức tháng. `0` = unlimited |
| `AI_ASSISTANT_ENABLED` | `true` | Cờ bật trợ lý AI |
| `AI_ASSISTANT_DISABLED_CAPABILITIES` | `''` | Capability tắt, phân cách bằng `,` |
| `AI_ASSISTANT_DISABLED_ROLES` | `''` | Role tắt, phân cách bằng `,` |
| `OUTBOX_ENABLED` | `false` | Bật BullMQ worker + dispatcher outbox |
| `REDIS_URL` | — (bắt buộc) | Redis cache. Có AUTH: `redis://:<pw>@host:port` |
| `REDIS_ENABLED` | `true` | `false` = tắt **cache** (không tắt coordination) |
| `REDIS_COORDINATION_URL` | `''` | Rỗng → dựng từ `REDIS_URL` + `REDIS_COORDINATION_PORT` |
| `REDIS_COORDINATION_PORT` | `6381` | Port coordination khi URL rỗng |
| `REDIS_DEFAULT_TTL_SECONDS` | `300` | TTL mặc định |
| `REDIS_MONTHLY_BUDGET_VND` | `500_000` | Chỉ log warning khi vượt, không chặn request |
| `REDIS_INSTANCE_COUNT` | `1` | Cho cost-per-instance metric |

> `REDIS_ENABLED=false` **không** tắt Redis coordination — lease single-flight,
> quota AI và outbox vẫn cần.

---

## Docker

`docker/docker-compose.infra.yml`:

| Service | Container | Image | Command bổ sung |
| --- | --- | --- | --- |
| `mssql` | `cbt-mssql` | `mcr.microsoft.com/mssql/server:2022-latest` | – |
| `redis` | `mind-redis` | `redis:7-alpine` | `--requirepass` |
| `redis-coordination` | `mind-redis-coordination` | `redis:7-alpine` | `--requirepass` · `--appendonly yes` · `--appendfsync everysec` · `--maxmemory-policy noeviction` |

Port host mặc định (trong `docker/.env.fresh`): MSSQL `1434`→`1433`, Redis
`6380`→`6379`, Redis coordination `6381`→`6379`.

```powershell
docker compose -f docker/docker-compose.infra.yml up -d
docker ps
```

`REDIS_PASSWORD` dùng **chung** cho cả 2 instance.

---

## Vận hành

### Health check

| Endpoint | Hành vi |
| --- | --- |
| `GET /api/v1/health` | Liveness — luôn 200 khi process sống |
| `GET /api/v1/health/ready` | **503 chỉ khi DB down**. Redis lỗi chỉ log warning |
| `GET /api/v1/health/redis` | Probe riêng cache: 503 khi Redis thật sự down, 200 + `redis: 'disabled'` khi `REDIS_ENABLED=false`. Có `latencyMs` |

### Log cần theo dõi

| Log | Ý nghĩa |
| --- | --- |
| `Assistant generation failed` | Provider lỗi — có `providerStatus`, `providerCode`, `quotaExceeded` |
| `Assistant output rejected` | Output sai schema (`invalid_provider_output`) hoặc sai nguồn / có chữ Hán (`invalid_sources_or_safety`) |
| `Assistant coordination failed` | `reason: 'coordination_failed'` — single-flight không dùng được |
| `Redis periodic stats` | 1 dòng/giờ: `hitRate`, `vndSpentMonth`, `opCountMonth` |
| `Shared cache metrics unavailable` | Bộ đếm Redis lỗi → fallback local |
| `Outbox dispatch failed; SQL event retained` | Đẩy BullMQ lỗi — event vẫn còn trong SQL |
| `Outbox worker Redis error` / `Outbox job failed` | Worker/queue lỗi |
| `AI budget settlement failed; reservation retained` | Không settle được — reservation giữ lại (fail-safe theo hướng không vượt hạn mức) |
| `Coordination Redis connection error` | Redis coordination mất kết nối |

### Shutdown

`src/server.ts` → `shutdown()`: dừng cron + timer → đóng socket.io → đóng
outbox runtime → đóng Redis cache + Redis coordination → đóng HTTP server →
đóng DB. Timeout 10s → `process.exit(1)`.

### Rollout an toàn

Thứ tự: **backend → worker → frontend**.

Khi rollback:

1. Tắt cờ năng lực (`AI_ASSISTANT_ENABLED=false`,
   `AI_ASSISTANT_DISABLED_CAPABILITIES`).
2. Dừng nhận job mới (`OUTBOX_ENABLED=false`).
3. Xử lý / đối soát job đang chạy.
4. **Giữ** dữ liệu SQL (bảng AI + outbox) để khôi phục — không xoá lịch sử
   bằng rollback phá hủy.

---

## Kiểm thử

```powershell
npm test
npm run test:coverage
```

### Bộ test liên quan AI / Redis

| Nhóm | File |
| --- | --- |
| Assistant policy | `tests/unit/ai/assistantPolicy.test.ts` |
| Assistant context | `tests/unit/ai/assistantContext.test.ts` |
| Assistant service | `tests/unit/ai/assistantService.test.ts` |
| Assistant routes | `tests/unit/ai/assistant.routes.test.ts` |
| Schedule draft | `tests/unit/ai/scheduleDraftService.test.ts` |
| Budget | `tests/unit/ai/aiBudget.test.ts` |
| Ledger | `tests/unit/ai/aiUsageLedger.test.ts`, `tests/integration/aiUsageLedger.test.ts` |
| AI service | `tests/unit/ai/aiService.test.ts` |
| Single-flight | `tests/integration/distributedSingleFlight.test.ts` |
| Coordination Redis | `tests/unit/core/coordinationRedis.test.ts` |
| Cache | `tests/unit/core/cacheService.test.ts`, `cacheConcurrency.test.ts`, `cacheService.smoke.ts` |
| Cache nội dung / báo cáo | `tests/unit/core/publicContentCache.test.ts`, `reportCache.test.ts` |
| Invalidation | `tests/unit/core/writeCacheInvalidation.test.ts` |
| Rate-limit store | `tests/unit/core/redisRateLimitStore.test.ts` |
| AI + Redis tích hợp | `tests/integration/aiRedisMechanisms.test.ts` |
| Outbox | `tests/unit/outbox.test.ts`, `outboxSqlStore.test.ts`, `outboxWorker.test.ts` |
| Outbox recovery | `tests/integration/outboxRecovery.test.ts` |
| SOAP + outbox | `tests/integration/soapDraftOutbox.test.ts` |
| Redis cache tích hợp | `tests/integration/redisCache.test.ts` |
| Socket.IO adapter | `tests/unit/chat-redis-adapter.test.ts` |

### Về ngưỡng coverage

`vitest.config.ts` đặt ngưỡng **80%** trên `src/modules/*/domain/`,
`src/core/`, `src/config/`. Tầng `application/` — nơi chứa phần lớn logic AI
mới — **chưa nằm trong ngưỡng**. Vì vậy **không** thể khẳng định toàn bộ mã
AI/Redis mới đã đạt 80%.

---

## Giới hạn đã biết / chưa xác minh đầy đủ

Các mục dưới đây **chưa được kiểm chứng đầy đủ**. Không coi là đã nghiệm
thu khi đọc tài liệu này — trạng thái ghi "chưa xác minh đầy đủ" nghĩa là
**chưa tìm thấy bằng chứng trong repo**, không phải khẳng định rằng tính
năng đó chưa tồn tại.

| Hạng mục | Trạng thái | Ghi chú |
| --- | --- | --- |
| **Single-flight qua nhiều tiến trình** | Chưa xác minh đầy đủ | Test hiện có (`tests/integration/distributedSingleFlight.test.ts`) chưa chứng minh hành vi khi **hai process thật** cạnh tranh giành lease cùng một resource |
| **Purge cache khi xoá tài khoản** | Chưa xác minh đầy đủ | Chưa xác minh cache key nào theo user bị xoá đầy đủ khi xoá tài khoản (cache AI theo `actorId`, cache context chờ trong job…) |
| **Đổi phân công trong lúc AI đang chạy** | Chưa xác minh đầy đủ | Cơ chế so hash nội dung sau lời gọi (`stale`) đã có, nhưng chưa có test chứng minh hành vi đúng khi đổi `assigned_counselor_id` giữa chừng |
| **Xung đột lịch** | Chưa xác minh đầy đủ | `ScheduleDraftService` chỉ **đề xuất** lịch, không ghi. Chưa xác minh đầy đủ toàn bộ đường ghi lịch có kiểm tra xung đột trong transaction. (Phía FE **đã có** `features/schedule/domain/conflictDetector.js` kèm test — nhưng đó là kiểm tra client-side, không thay thế kiểm tra ở BE) |
| **Bộ đánh giá AI tiếng Việt** | Chưa xác minh đầy đủ | Tìm trong cả 2 repo không thấy bộ ca / golden dataset / benchmark cho ca thiếu dữ liệu, ý định tự hại, gợi ý ngoài nguồn hay nội dung độc hại. Chưa thể kết luận là chưa có hay chỉ là chưa xác minh — cần xác nhận với người phụ trách |
| **Coverage ≥ 80% cho toàn bộ mã mới** | Chưa đạt/không đo | Ngưỡng hiện chỉ áp dụng `domain/` + `core/` + `config/`, không phủ `application/` |
| **Chính sách eviction của Redis cache** | Chưa khớp ý định | `docker-compose.infra.yml` **không** đặt `--maxmemory-policy allkeys-lru` cho instance cache (chỉ file `docker-compose.verification.yml` có). Cả 2 instance hiện chạy `noeviction`; cache không có `maxmemory` nên khi đầy sẽ trả lỗi ghi thay vì evict |
| **Số đo hiệu năng** | Không ghi nhận | Không có artifact đo còn tồn tại trong repo. **Không** dùng các con số đo hẹp (ví dụ "40 truy vấn SQL → 1", "hit 97,5%", "p50 2,32ms → 1,87ms") làm SLA hay số liệu tải thực — chúng là phép đo hẹp trên tập dữ liệu nhỏ |
| **Redis coordination trong production** | Chưa xác minh | Cần xác minh thực tế: Redis có chạy đúng chính sách `noeviction` + AOF, số API instance thật, và hành vi khi Redis gián đoạn |
| **Vector search** | Chưa xác minh đầy đủ | Truy xuất tài liệu hiện là SQL có nguồn; grep trong `src/` không thấy triển khai embedding/vector. Chưa rõ là chưa đánh giá nhu cầu hay đã có ở nơi khác — cần xác nhận |

---

## Tài liệu liên quan

- [`../README.md`](../README.md) — tổng quan backend (stack, env, migration, API).
- [`REPOSITORY.md`](./REPOSITORY.md) — cấu trúc mono-repo + quy tắc trỏ link.
- [`vilao.ai/VilaoLLM.md`](./vilao.ai/VilaoLLM.md) — tích hợp provider Vilao LLM.
- [`../src/docs/openapi.ts`](../src/docs/openapi.ts) — OpenAPI spec (Swagger).
- Hướng dẫn phía frontend:
  [AI & Redis — FE](https://github.com/ai-cbt-mental-health/cbt-portal-client/blob/develop-v2/docs/AI_REDIS.md).
