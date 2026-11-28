# Cấu trúc Repository

> Tài liệu này giải thích cấu trúc **mono-repo** của dự án MIND và cách
> trỏ link giữa các repo cho đúng — đặc biệt khi render trên GitHub.

## Mono-repo = nhiều repo Git cạnh nhau

Dự án MIND gồm **nhiều repo Git độc lập**, mỗi repo tự có `package.json`,
CI riêng, release riêng, v.v. Repo này nằm ở thư mục
`api-cbt-portal-client/` trong workspace lớn, **KHÔNG phải submodule** —
chỉ là convention đặt cạnh nhau cho tiện dev.

### Workspace layout trên local

```
ai-cbt-mental-health/                  # workspace lớn (KHÔNG có git)
├── api-cbt-portal-client/             # repo BE (đây là repo này)
│   ├── .git/                          # git riêng
│   ├── package.json
│   ├── src/
│   └── docs/
│       └── REPOSITORY.md              # file này
│
├── cbt-portal-client/                 # repo FE (repo riêng)
│   ├── .git/                          # git riêng
│   ├── package.json
│   └── docs/
│       └── REPOSITORY.md              # mirror file này
│
└── .cursor/                           # rule + skill + scratch (KHÔNG push)
    ├── rules/
    └── skills/
```

### Quy tắc trỏ link giữa các repo

Vì mỗi sub-folder là 1 repo Git riêng nên **GitHub UI sẽ không theo
đường dẫn tương đối** `../<other-repo>/...` được. Phải dùng **URL GitHub
tuyệt đối** với branch cụ thể.

| Loại link | Cú pháp | Ví dụ |
| --- | --- | --- |
| **Cùng repo (file nội bộ)** | Đường dẫn tương đối `./` hoặc tuyệt đối `/` | `[`./src/app.ts`](./src/app.ts)` |
| **Repo khác (README, docs)** | URL GitHub tuyệt đối + branch | `[`cbt-portal-client`]`(https://github.com/ai-cbt-mental-health/cbt-portal-client/blob/develop-v2/README.md)` |
| **Repo khác (file code cụ thể)** | URL GitHub + `/blob/<branch>/<path>` | `[`openapi.ts`](https://github.com/ai-cbt-mental-health/api-cbt-portal-client/blob/develop-v2/src/docs/openapi.ts)` |
| **Filesystem local (code đọc file)** | Đường dẫn tương đối OS — KHÔNG phải link | `const path = './seeds/fixtures/data/'` |

### Quy ước đặt tên branch

Hiện tại cả 2 repo dùng chung branch `develop-v2` cho môi trường dev.
Khi release có thể đổi tên (vd `main`, `release/2026.Q1`) — lúc đó phải
update link trong README của cả 2 repo.

> **TODO khi đổi branch**: dùng `git grep '../cbt-portal-client\|../api-cbt-portal-client'`
> để quét nhanh chỗ còn link cũ trong repo này.

## Danh sách repo trong workspace

| Repo | Path local | URL GitHub | README |
| --- | --- | --- | --- |
| **BE — API** (repo này) | `api-cbt-portal-client/` | https://github.com/ai-cbt-mental-health/api-cbt-portal-client | [`../README.md`](../README.md) |
| **FE — Portal** | `../cbt-portal-client/` | https://github.com/ai-cbt-mental-health/cbt-portal-client | [README trên GitHub](https://github.com/ai-cbt-mental-health/cbt-portal-client/blob/develop-v2/README.md) |

## Workflow dev khi cần cả 2 repo cùng lúc

1. **Clone 2 repo cạnh nhau** (xem layout ở trên).
2. Seed data (`npm run seed`) của BE đọc JSON từ `seeds/fixtures/data/`
   ngay trong repo BE — **không** đọc chéo sang repo FE. Nên việc seed
   không cần FE nằm cạnh nhau (chỉ cần cho `npm install`).
3. Khi build production, FE và BE deploy độc lập — không cần layout cạnh
   nhau.

## Tài liệu nội bộ repo này

- [`../README.md`](../README.md) — tổng quan BE.
- `CHANGELOG.md` — lịch sử thay đổi (chưa có trong repo BE).
- `SECURITY.md` — security policy (chưa có trong repo BE).
- [`./AI_REDIS.md`](./AI_REDIS.md) — chuyên đề AI + Redis: nền AI
  dùng chung, 2 instance Redis, single-flight, quota, outbox/BullMQ, bản nháp
  SOAP có version + duyệt, bảng dữ liệu AI, giới hạn chưa xác minh đầy đủ.
- [`./vilao.ai/VilaoLLM.md`](./vilao.ai/VilaoLLM.md) — tích hợp
  provider Vilao LLM.
