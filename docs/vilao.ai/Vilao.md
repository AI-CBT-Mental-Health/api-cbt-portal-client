# ViLao AI API v2 — Tài khoản & key LLM

> Tài liệu tự chứa cho lập trình viên và AI agent, sinh từ API Explorer (https://vilao.ai/docs/api-explorer?group=buyer). Bản OpenAPI 3.1 của cùng dữ liệu tải ở trang đó.

- Base URL: `https://vilao.ai`
- Xác thực: `Authorization: Bearer pat-…`
- Phản hồi: `{"data": …, "request_id": "…"}` / `{"error": {"code", "message"}, "request_id"}`

Quản lý key LLM và model đã đăng ký, xem số dư, nạp tiền và lịch sử dùng bằng token `pat-…`. Gọi model thì dùng key `sk-…` ở địa chỉ tương thích OpenAI (xem bài API Reference).

## Bắt đầu với API v2

1. **Tạo token** — Vào **Console → Tài khoản → API token**, đặt tên và chọn scope tối thiểu mà tích hợp cần. Mỗi tài khoản có tối đa **20 token** — mỗi tích hợp (server, bot, web bán lẻ) một token để thu hồi riêng khi cần. Token `pat-…` chỉ hiện một lần lúc tạo. Token có scope `reseller:*` cần tài khoản Reseller đang hoạt động, đã bật 2FA, và nhập lại mã 2FA / passkey khi tạo.
2. **Gọi API** — Gửi `Authorization: Bearer pat-…` ở mọi request tới `https://vilao.ai/api/v2/…`, body JSON kèm `Content-Type: application/json`. Chỉ gọi từ server của bạn — không đặt token trong trình duyệt hay app.
3. **Đọc phản hồi** — Thành công: `{"data": …, "request_id"}`; danh sách có thêm `total_count` (và `page`, `page_size` hoặc `next_page_token`). Lỗi: `{"error": {"code", "message", "suggestion"?, "details"?}, "request_id"}` kèm HTTP status đúng nghĩa — rẽ nhánh theo `error.code`, không theo `message`. Gửi kèm `request_id` khi cần hỗ trợ.
4. **Tôn trọng giới hạn** — Giới hạn tính theo từng token: mặc định 120 request/phút, chỉnh 10–600 ở trang Tài khoản. Token chỉ có `reseller:store` mặc định 10.000/phút, chỉnh tới 30.000 (các token loại này của cùng một tài khoản đếm chung). Vượt → HTTP 429 `rate-limit/exceeded`: chờ rồi thử lại với backoff (một số route gửi `Retry-After` tính bằng giây).

### Scope của token

Token mới mặc định có mọi scope trừ `reseller:*`. Gửi `scopes` khi tạo để giới hạn — vd. web bán lẻ riêng chỉ cần `["reseller:store"]`. Thiếu scope → 403 `auth/insufficient-scope`.

| Scope | Cho phép | Cấp |
|---|---|---|
| `llm:read` | Xem key LLM, model đã đăng ký, marketplace, lịch sử dùng | Mặc định |
| `llm:write` | Tạo / thu hồi key LLM, đăng ký / huỷ model | Mặc định |
| `account:read` | Xem thông tin tài khoản và số dư | Mặc định |
| `wallet:read` | Xem giao dịch nạp tiền | Mặc định |
| `wallet:write` | Tạo yêu cầu nạp tiền (QR, crypto) | Mặc định |
| `provider:read` | Xem provider, key upstream, model, số liệu và thu nhập (Seller) | Mặc định |
| `provider:write` | Sửa provider, key upstream, model, giá; thu tiền (Seller) | Mặc định |
| `reseller:read` | Đọc console Reseller: bảng giá, key của khách, lịch sử, mã nạp | Reseller + 2FA |
| `reseller:write` | Thao tác console Reseller: tạo key, nạp hạn mức, khoá / thu hồi, tạo mã | Reseller + 2FA |
| `reseller:store` | Chỉ `/api/v2/store/*` (mọi method) — token cho server web bán lẻ riêng | Reseller + 2FA |

### Lỗi thường gặp

Mã lỗi riêng của từng nhóm có tiền tố (vd. `reseller/…`, `store/…`, `token/…`). Tạo token có scope Reseller trả lỗi dạng `{"error", "error_code"}` (vd. `RESELLER_SCOPE_NOT_ALLOWED`, `TWO_FACTOR_INVALID_CODE`).

| HTTP | Mã | Ý nghĩa / cách xử lý |
|---|---|---|
| 401 | `auth/missing-token` | Thiếu header `Authorization: Bearer pat-…`. |
| 401 | `auth/invalid-token` | Token sai, đã thu hồi hoặc hết hạn — tạo token mới. |
| 401 | `auth/invalid-token-type` | Không phải token `pat-…` (vd. dán nhầm key `sk-…` dùng để gọi model). |
| 403 | `auth/insufficient-scope` | Token thiếu scope của route — tạo token có scope đó. |
| 403 | `auth/account-banned` | Tài khoản bị khoá — liên hệ hỗ trợ. |
| 400 | `token/limit-reached` | Đã có 20 token — thu hồi một token cũ để tạo token mới. |
| 429 | `rate-limit/exceeded` | Vượt giới hạn request/phút của token — chờ rồi thử lại với backoff. |
| 503 | `auth/unavailable` | Tạm thời không xác thực được — thử lại sau vài giây. |

### Phân trang

Danh sách nhận `page` (từ 1) và `page_size` (tối đa 100), trả kèm `total_count`. Lịch sử dùng (`GET /api/v2/llm/usage`) phân trang bằng con trỏ: gửi `next_page_token` của trang trước vào `page_token`; trang cuối không có `next_page_token`.

## Endpoint

### Account

Lấy thông tin tài khoản, số dư

#### `GET /api/v2/account/me`

**Lấy thông tin tài khoản**

- **Scope:** `account:read`

**cURL**

```bash
curl -X GET "https://vilao.ai/api/v2/account/me" \
  -H "Authorization: Bearer pat-your-token"
```

**Ví dụ phản hồi**

```json
{
  "success": true,
  "data": {
    "id": "user-id",
    "username": "demo",
    "email": "demo@example.com",
    "role": "user",
    "balance": 100000,
    "created_at": "2025-01-01T00:00:00Z"
  }
}
```

#### `GET /api/v2/account/balance`

**Lấy số dư tài khoản**

- **Scope:** `account:read`

**cURL**

```bash
curl -X GET "https://vilao.ai/api/v2/account/balance" \
  -H "Authorization: Bearer pat-your-token"
```

**Ví dụ phản hồi**

```json
{
  "success": true,
  "data": {
    "balance": 100000,
    "withdrawable_balance": 50000,
    "used_balance": 50000
  }
}
```

### Wallet / Payments

Nạp tiền qua QR chuyển khoản ngân hàng, theo dõi trạng thái giao dịch

#### `POST /api/v2/wallet/topup`

**Tạo yêu cầu nạp tiền (QR)**

Tạo một giao dịch nạp tiền mới. Trả về mã QR chuyển khoản ngân hàng (SePay). User quét QR để chuyển khoản, hệ thống tự động xác nhận qua webhook. Giao dịch hết hạn sau **30 phút** nếu chưa thanh toán.

- **Scope:** `wallet:write`

**Body (JSON)** — Số tiền nạp (VND), từ 10,000 đến 100,000,000

```json
{
  "amount": 100000
}
```

**cURL**

```bash
curl -X POST "https://vilao.ai/api/v2/wallet/topup" \
  -H "Authorization: Bearer pat-your-token" \
  -H "Content-Type: application/json" \
  -d '{
  "amount": 100000
}'
```

**Ví dụ phản hồi**

```json
{
  "data": {
    "transaction_id": "SEVQR661f1a2b3c4d5e6f7a8b9c",
    "status": "pending",
    "amount": 100000,
    "currency": "VND",
    "qr_image_url": "https://qr.sepay.vn/img?acc=123456789&bank=Vietcombank&amount=100000&des=SEVQR661f...",
    "transfer_content": "SEVQR661f1a2b3c4d5e6f7a8b9c",
    "account_number": "123456789",
    "bank_name": "Vietcombank",
    "expires_at": "2026-04-12T10:30:00Z"
  },
  "request_id": "uuid"
}
```

#### `GET /api/v2/wallet/topup/:id`

**Lấy trạng thái giao dịch nạp tiền**

Kiểm tra trạng thái giao dịch nạp tiền. Dùng để polling cho đến khi `status` chuyển sang `paid` hoặc `expired`. Nếu giao dịch vẫn `pending`, response bao gồm lại QR và thông tin chuyển khoản.

- **Scope:** `wallet:read`

**Tham số**

| Tên | Vị trí | Kiểu | Bắt buộc | Mô tả |
|---|---|---|---|---|
| `id` | path | string | Có | Giá trị `id` trên đường dẫn |

**cURL**

```bash
curl -X GET "https://vilao.ai/api/v2/wallet/topup/<id>" \
  -H "Authorization: Bearer pat-your-token"
```

**Ví dụ phản hồi**

```json
{
  "data": {
    "transaction_id": "SEVQR661f1a2b3c4d5e6f7a8b9c",
    "status": "paid",
    "amount_expected": 100000,
    "amount_paid": 100000,
    "currency": "VND",
    "created_at": "2026-04-12T10:00:00Z",
    "expires_at": "2026-04-12T10:30:00Z",
    "paid_at": "2026-04-12T10:05:23Z"
  },
  "request_id": "uuid"
}
```

#### `GET /api/v2/wallet/transactions`

**Lịch sử giao dịch nạp tiền**

Danh sách tất cả giao dịch nạp tiền của user, phân trang. Có thể lọc theo `status`: `pending`, `paid`, `expired`, `failed`, `need_review`, `refunded`.

- **Scope:** `wallet:read`

**Tham số**

| Tên | Vị trí | Kiểu | Bắt buộc | Mô tả |
|---|---|---|---|---|
| `page` | query | number | Không | Trang (mặc định 1) |
| `page_size` | query | number | Không | Số lượng/trang (mặc định 20, max 100) |
| `status` | query | string | Không | Lọc theo trạng thái: pending, paid, expired, failed, need_review, refunded |

**cURL**

```bash
curl -X GET "https://vilao.ai/api/v2/wallet/transactions" \
  -H "Authorization: Bearer pat-your-token"
```

**Ví dụ phản hồi**

```json
{
  "data": [
    {
      "id": "SEVQR661f1a2b3c4d5e6f7a8b9c",
      "status": "paid",
      "amount_expected": 100000,
      "amount_paid": 100000,
      "currency": "VND",
      "created_at": "2026-04-12T10:00:00Z",
      "paid_at": "2026-04-12T10:05:23Z"
    },
    {
      "id": "SEVQR662a1b2c3d4e5f6a7b8c9d",
      "status": "expired",
      "amount_expected": 50000,
      "amount_paid": 0,
      "currency": "VND",
      "created_at": "2026-04-11T08:00:00Z"
    }
  ],
  "total_count": 2,
  "request_id": "uuid"
}
```

### LLM API Keys

Quản lý LLM consumer keys, subscriptions, usage

#### `GET /api/v2/llm/keys`

**Danh sách API keys**

- **Scope:** `llm:read`

**cURL**

```bash
curl -X GET "https://vilao.ai/api/v2/llm/keys" \
  -H "Authorization: Bearer pat-your-token"
```

**Ví dụ phản hồi**

```json
{
  "success": true,
  "data": []
}
```

#### `GET /api/v2/llm/keys/:id`

**Chi tiết API key**

- **Scope:** `llm:read`

**Tham số**

| Tên | Vị trí | Kiểu | Bắt buộc | Mô tả |
|---|---|---|---|---|
| `id` | path | string | Có | Giá trị `id` trên đường dẫn |

**cURL**

```bash
curl -X GET "https://vilao.ai/api/v2/llm/keys/<id>" \
  -H "Authorization: Bearer pat-your-token"
```

**Ví dụ phản hồi**

```json
{
  "success": true,
  "data": {
    "id": "key-id",
    "name": "My Key"
  }
}
```

#### `POST /api/v2/llm/keys`

**Tạo API key mới**

- **Scope:** `llm:write`

**Body (JSON)**

```json
{
  "name": "My LLM Key"
}
```

**cURL**

```bash
curl -X POST "https://vilao.ai/api/v2/llm/keys" \
  -H "Authorization: Bearer pat-your-token" \
  -H "Content-Type: application/json" \
  -d '{
  "name": "My LLM Key"
}'
```

**Ví dụ phản hồi**

```json
{
  "success": true,
  "data": {
    "key": {
      "id": "key-id"
    },
    "raw_key": "sk-xxx..."
  }
}
```

#### `DELETE /api/v2/llm/keys/:id`

**Thu hồi API key**

- **Scope:** `llm:write`

**Tham số**

| Tên | Vị trí | Kiểu | Bắt buộc | Mô tả |
|---|---|---|---|---|
| `id` | path | string | Có | Giá trị `id` trên đường dẫn |

**cURL**

```bash
curl -X DELETE "https://vilao.ai/api/v2/llm/keys/<id>" \
  -H "Authorization: Bearer pat-your-token"
```

**Ví dụ phản hồi**

```json
{
  "success": true
}
```

#### `GET /api/v2/llm/keys/:id/subscriptions`

**Danh sách subscriptions của key**

- **Scope:** `llm:read`

**Tham số**

| Tên | Vị trí | Kiểu | Bắt buộc | Mô tả |
|---|---|---|---|---|
| `id` | path | string | Có | Giá trị `id` trên đường dẫn |

**cURL**

```bash
curl -X GET "https://vilao.ai/api/v2/llm/keys/<id>/subscriptions" \
  -H "Authorization: Bearer pat-your-token"
```

**Ví dụ phản hồi**

```json
{
  "success": true,
  "data": []
}
```

#### `POST /api/v2/llm/keys/:id/subscriptions`

**Subscribe model cho key**

- **Scope:** `llm:write`

**Tham số**

| Tên | Vị trí | Kiểu | Bắt buộc | Mô tả |
|---|---|---|---|---|
| `id` | path | string | Có | Giá trị `id` trên đường dẫn |

**Body (JSON)**

```json
{
  "provider_id": "provider-uuid",
  "model_id": "model-id",
  "alias": "my-alias"
}
```

**cURL**

```bash
curl -X POST "https://vilao.ai/api/v2/llm/keys/<id>/subscriptions" \
  -H "Authorization: Bearer pat-your-token" \
  -H "Content-Type: application/json" \
  -d '{
  "provider_id": "provider-uuid",
  "model_id": "model-id",
  "alias": "my-alias"
}'
```

**Ví dụ phản hồi**

```json
{
  "success": true
}
```

#### `DELETE /api/v2/llm/keys/:id/subscriptions/:sub_id`

**Unsubscribe model**

- **Scope:** `llm:write`

**Tham số**

| Tên | Vị trí | Kiểu | Bắt buộc | Mô tả |
|---|---|---|---|---|
| `id` | path | string | Có | Giá trị `id` trên đường dẫn |
| `sub_id` | path | string | Có | Giá trị `sub_id` trên đường dẫn |

**cURL**

```bash
curl -X DELETE "https://vilao.ai/api/v2/llm/keys/<id>/subscriptions/<sub_id>" \
  -H "Authorization: Bearer pat-your-token"
```

**Ví dụ phản hồi**

```json
{
  "success": true
}
```

#### `GET /api/v2/llm/marketplace/models`

**Danh sách models marketplace**

- **Scope:** `llm:read`

**cURL**

```bash
curl -X GET "https://vilao.ai/api/v2/llm/marketplace/models" \
  -H "Authorization: Bearer pat-your-token"
```

**Ví dụ phản hồi**

```json
{
  "success": true,
  "data": []
}
```

#### `GET /api/v2/llm/usage`

**Lịch sử sử dụng LLM**

- **Scope:** `llm:read`

**Tham số**

| Tên | Vị trí | Kiểu | Bắt buộc | Mô tả |
|---|---|---|---|---|
| `page` | query | number | Không | Trang |
| `page_size` | query | number | Không | Số lượng/trang |
| `days` | query | number | Không | Số ngày gần nhất |
| `page_token` | query | string | Không | Giá trị next_page_token của trang trước: đọc tiếp từ dòng cuối trang đó (page bị bỏ qua). Trang nào cũng nhanh như trang đầu; trang cuối không có next_page_token |

**cURL**

```bash
curl -X GET "https://vilao.ai/api/v2/llm/usage" \
  -H "Authorization: Bearer pat-your-token"
```

**Ví dụ phản hồi**

```json
{
  "data": [],
  "next_page_token": "eyJ0IjoxNzYzMTg0MDAwMDAwfQ",
  "total_count": 0
}
```

### Token API (PAT)

Tạo và quản lý Personal Access Token. Các route này gọi bằng phiên đăng nhập console (JWT), không nhận PAT.

#### `GET /api/v2/tokens`

**Danh sách token**

Tối đa 20 token của tài khoản, mới nhất trước. Không bao giờ trả lại token đầy đủ — chỉ `token_prefix`, scope, giới hạn và lần dùng cuối.

- **Scope:** `session`

**cURL**

```bash
curl -X GET "https://vilao.ai/api/v2/tokens" \
  -H "Authorization: Bearer pat-your-token"
```

**Ví dụ phản hồi**

```json
{
  "data": [
    {
      "id": "2c4e6a8b-1d3f-4a5c-9e7b-0f1a2b3c4d5e",
      "user_id": "4b738332-217f-45ba-a4b1-a34e288ad4a3",
      "name": "storefront-prod",
      "token_prefix": "pat-3f9c...a1b2",
      "scopes": [
        "reseller:store"
      ],
      "rate_limit_rpm": 10000,
      "is_active": true,
      "last_used_at": "2026-11-26T12:31:51Z",
      "created_at": "2026-11-26T08:00:00Z"
    }
  ],
  "request_id": "8f1d2c3b-7a6e-4d5c-9b8a-0e1f2a3b4c5d"
}
```

#### `POST /api/v2/tokens`

**Tạo token**

Body tuỳ chọn. `scopes` là tập scope tường minh — vd. `["reseller:store"]` cho server web bán lẻ riêng; bỏ trống = mọi scope trừ `reseller:*`. `include_reseller_scopes: true` (cách cũ, khi không gửi `scopes`) thêm `reseller:read` + `reseller:write`. Có scope `reseller:*` thì cần tài khoản Reseller đang hoạt động, đã bật 2FA, và gửi kèm `code` (mã 2FA), `recovery_code` hoặc `passkey`. Đã có 20 token → 400 `token/limit-reached`. Trả 201; `raw_token` chỉ có trong phản hồi này.

- **Scope:** `session`

**Body (JSON)** — `name` (≤ 64 ký tự), `scopes`, và `code` / `recovery_code` / `passkey` khi xin scope Reseller

```json
{
  "name": "storefront-prod",
  "scopes": [
    "reseller:store"
  ],
  "code": "123456"
}
```

**cURL**

```bash
curl -X POST "https://vilao.ai/api/v2/tokens" \
  -H "Authorization: Bearer pat-your-token" \
  -H "Content-Type: application/json" \
  -d '{
  "name": "storefront-prod",
  "scopes": [
    "reseller:store"
  ],
  "code": "123456"
}'
```

**Ví dụ phản hồi**

```json
{
  "data": {
    "token": {
      "id": "2c4e6a8b-1d3f-4a5c-9e7b-0f1a2b3c4d5e",
      "user_id": "4b738332-217f-45ba-a4b1-a34e288ad4a3",
      "name": "storefront-prod",
      "token_prefix": "pat-3f9c...a1b2",
      "scopes": [
        "reseller:store"
      ],
      "rate_limit_rpm": 10000,
      "is_active": true,
      "last_used_at": "2026-11-26T12:31:51Z",
      "created_at": "2026-11-26T08:00:00Z"
    },
    "raw_token": "pat-3f9c0d…a1b2"
  },
  "request_id": "8f1d2c3b-7a6e-4d5c-9b8a-0e1f2a3b4c5d"
}
```

#### `PUT /api/v2/tokens/:id/rate-limit`

**Đổi giới hạn request/phút**

`rate_limit_rpm` từ 10 tới 600; token chỉ có `reseller:store` chỉnh được tới 30.000.

- **Scope:** `session`

**Tham số**

| Tên | Vị trí | Kiểu | Bắt buộc | Mô tả |
|---|---|---|---|---|
| `id` | path | string | Có | Giá trị `id` trên đường dẫn |

**Body (JSON)** — `rate_limit_rpm` (bắt buộc)

```json
{
  "rate_limit_rpm": 1200
}
```

**cURL**

```bash
curl -X PUT "https://vilao.ai/api/v2/tokens/<id>/rate-limit" \
  -H "Authorization: Bearer pat-your-token" \
  -H "Content-Type: application/json" \
  -d '{
  "rate_limit_rpm": 1200
}'
```

**Ví dụ phản hồi**

```json
{
  "data": {
    "id": "2c4e6a8b-1d3f-4a5c-9e7b-0f1a2b3c4d5e",
    "user_id": "4b738332-217f-45ba-a4b1-a34e288ad4a3",
    "name": "storefront-prod",
    "token_prefix": "pat-3f9c...a1b2",
    "scopes": [
      "reseller:store"
    ],
    "rate_limit_rpm": 1200,
    "is_active": true,
    "last_used_at": "2026-11-26T12:31:51Z",
    "created_at": "2026-11-26T08:00:00Z"
  },
  "request_id": "8f1d2c3b-7a6e-4d5c-9b8a-0e1f2a3b4c5d"
}
```

#### `DELETE /api/v2/tokens/:id`

**Thu hồi token**

Token ngừng hoạt động ngay. Trả 204, không có body.

- **Scope:** `session`

**Tham số**

| Tên | Vị trí | Kiểu | Bắt buộc | Mô tả |
|---|---|---|---|---|
| `id` | path | string | Có | Giá trị `id` trên đường dẫn |

**cURL**

```bash
curl -X DELETE "https://vilao.ai/api/v2/tokens/<id>" \
  -H "Authorization: Bearer pat-your-token"
```

## v2 coverage

Console endpoints reachable with a PAT. `console` = same handler and request body as the console endpoint, v2 envelope; `store` = same handler as the hosted storefront (`/api/v2/store`, for building your own storefront); `v2` = dedicated v2 handler.

| Method | v2 path | Scope | Handler | Console path |
|--------|---------|-------|---------|--------------|
| GET | `/api/v2/dashboard` | `account:read` | console | `/api/v1/user/dashboard` |
| GET | `/api/v2/account/me` | `account:read` | v2 | `/api/v1/user/me` |
| GET | `/api/v2/settings` | `account:read` | console | `/api/v1/user/settings` |
| GET | `/api/v2/stats` | `account:read` | console | `/api/v1/user/stats` |
| GET | `/api/v2/llm/combo-templates` | `llm:read` | console | `/api/v1/user/llm/combo-templates` |
| POST | `/api/v2/llm/combo-templates` | `llm:write` | console | `/api/v1/user/llm/combo-templates` |
| DELETE | `/api/v2/llm/combo-templates/:id` | `llm:write` | console | `/api/v1/user/llm/combo-templates/:id` |
| GET | `/api/v2/llm/combo-templates/:id` | `llm:read` | console | `/api/v1/user/llm/combo-templates/:id` |
| PATCH | `/api/v2/llm/combo-templates/:id` | `llm:write` | console | `/api/v1/user/llm/combo-templates/:id` |
| POST | `/api/v2/llm/combo-templates/:id/attach` | `llm:write` | console | `/api/v1/user/llm/combo-templates/:id/attach` |
| POST | `/api/v2/llm/combo-templates/:id/detach` | `llm:write` | console | `/api/v1/user/llm/combo-templates/:id/detach` |
| POST | `/api/v2/llm/combo-templates/:id/sync` | `llm:write` | console | `/api/v1/user/llm/combo-templates/:id/sync` |
| POST | `/api/v2/llm/combo-templates/preview` | `llm:read` | console | `/api/v1/user/llm/combo-templates/preview` |
| GET | `/api/v2/llm/combo-templates/suggestions` | `llm:read` | console | `/api/v1/user/llm/combo-templates/suggestions` |
| GET | `/api/v2/llm/consumer-keys/:keyId/priority` | `llm:read` | console | `/api/v1/user/llm/consumer-keys/:keyId/priority` |
| PUT | `/api/v2/llm/consumer-keys/:keyId/priority` | `llm:write` | console | `/api/v1/user/llm/consumer-keys/:keyId/priority` |
| DELETE | `/api/v2/llm/favorites` | `llm:write` | console | `/api/v1/user/llm/favorites` |
| GET | `/api/v2/llm/favorites` | `llm:read` | console | `/api/v1/user/llm/favorites` |
| POST | `/api/v2/llm/favorites` | `llm:write` | console | `/api/v1/user/llm/favorites` |
| GET | `/api/v2/llm/key-range-stats` | `llm:read` | console | `/api/v1/user/llm/key-range-stats` |
| GET | `/api/v2/llm/keys` | `llm:read` | v2 | `/api/v1/user/llm/keys` |
| POST | `/api/v2/llm/keys` | `llm:write` | v2 | `/api/v1/user/llm/keys` |
| DELETE | `/api/v2/llm/keys/:id` | `llm:write` | v2 | `/api/v1/user/llm/keys/:id` |
| GET | `/api/v2/llm/keys/:id` | `llm:read` | v2 | `/api/v1/user/llm/keys/:id` |
| PATCH | `/api/v2/llm/keys/:id/active` | `llm:write` | console | `/api/v1/user/llm/keys/:id/active` |
| PATCH | `/api/v2/llm/keys/:id/auto-payg-fallback` | `llm:write` | console | `/api/v1/user/llm/keys/:id/auto-payg-fallback` |
| POST | `/api/v2/llm/keys/:id/clone` | `llm:write` | console | `/api/v1/user/llm/keys/:id/clone` |
| GET | `/api/v2/llm/keys/:id/clone-preview` | `llm:read` | console | `/api/v1/user/llm/keys/:id/clone-preview` |
| PATCH | `/api/v2/llm/keys/:id/config` | `llm:write` | console | `/api/v1/user/llm/keys/:id/config` |
| PATCH | `/api/v2/llm/keys/:id/credit` | `llm:write` | console | `/api/v1/user/llm/keys/:id/credit` |
| POST | `/api/v2/llm/keys/:id/credit/add` | `llm:write` | console | `/api/v1/user/llm/keys/:id/credit/add` |
| PATCH | `/api/v2/llm/keys/:id/favorite` | `llm:write` | console | `/api/v1/user/llm/keys/:id/favorite` |
| GET | `/api/v2/llm/keys/:id/model-stats` | `llm:read` | console | `/api/v1/user/llm/keys/:id/model-stats` |
| GET | `/api/v2/llm/keys/:id/monitor` | `llm:read` | console | `/api/v1/user/llm/keys/:id/monitor` |
| GET | `/api/v2/llm/keys/:id/monitor/user-agents` | `llm:read` | console | `/api/v1/user/llm/keys/:id/monitor/user-agents` |
| PATCH | `/api/v2/llm/keys/:id/name` | `llm:write` | console | `/api/v1/user/llm/keys/:id/name` |
| PATCH | `/api/v2/llm/keys/:id/price-increase-policy` | `llm:write` | console | `/api/v1/user/llm/keys/:id/price-increase-policy` |
| POST | `/api/v2/llm/keys/:id/rotate` | `llm:write` | console | `/api/v1/user/llm/keys/:id/rotate` |
| GET | `/api/v2/llm/keys/:id/routing-combos` | `llm:read` | console | `/api/v1/user/llm/keys/:id/routing-combos` |
| POST | `/api/v2/llm/keys/:id/routing-combos` | `llm:write` | console | `/api/v1/user/llm/keys/:id/routing-combos` |
| DELETE | `/api/v2/llm/keys/:id/routing-combos/:comboId` | `llm:write` | console | `/api/v1/user/llm/keys/:id/routing-combos/:comboId` |
| GET | `/api/v2/llm/keys/:id/routing-combos/:comboId` | `llm:read` | console | `/api/v1/user/llm/keys/:id/routing-combos/:comboId` |
| PATCH | `/api/v2/llm/keys/:id/routing-combos/:comboId` | `llm:write` | console | `/api/v1/user/llm/keys/:id/routing-combos/:comboId` |
| POST | `/api/v2/llm/keys/:id/routing-combos/:comboId/promote` | `llm:write` | console | `/api/v1/user/llm/keys/:id/routing-combos/:comboId/promote` |
| POST | `/api/v2/llm/keys/:id/routing-combos/batch` | `llm:read` | console | `/api/v1/user/llm/keys/:id/routing-combos/batch` |
| PATCH | `/api/v2/llm/keys/:id/routing-strategy` | `llm:write` | console | `/api/v1/user/llm/keys/:id/routing-strategy` |
| POST | `/api/v2/llm/keys/:id/score-warnings/ack` | `llm:write` | console | `/api/v1/user/llm/keys/:id/score-warnings/ack` |
| POST | `/api/v2/llm/keys/:id/subscriptions` | `llm:write` | v2 | `/api/v1/user/llm/keys/:id/subscribe` |
| DELETE | `/api/v2/llm/keys/:id/subscriptions/:sub_id` | `llm:write` | v2 | `/api/v1/user/llm/keys/:id/subscribe/:sub_id` |
| POST | `/api/v2/llm/keys/:id/subscriptions/:sub_id/confirm-price` | `llm:write` | console | `/api/v1/user/llm/keys/:id/subscriptions/:sub_id/confirm-price` |
| POST | `/api/v2/llm/keys/:id/subscriptions/import` | `llm:write` | console | `/api/v1/user/llm/keys/:id/subscriptions/import` |
| POST | `/api/v2/llm/keys/:id/subscriptions/import/preview` | `llm:read` | console | `/api/v1/user/llm/keys/:id/subscriptions/import/preview` |
| POST | `/api/v2/llm/keys/:id/subscriptions/unsubscribe/batch` | `llm:write` | console | `/api/v1/user/llm/keys/:id/subscriptions/unsubscribe/batch` |
| POST | `/api/v2/llm/keys/:id/test` | `llm:write` | console | `/api/v1/user/llm/keys/:id/test` |
| PATCH | `/api/v2/llm/keys/:id/unlimited-models` | `llm:write` | console | `/api/v1/user/llm/keys/:id/unlimited-models` |
| GET | `/api/v2/llm/keys/:id/usage` | `llm:read` | console | `/api/v1/user/llm/keys/:id/usage` |
| GET | `/api/v2/llm/keys/:id/video-content` | `llm:read` | console | `/api/v1/user/llm/keys/:id/video-content` |
| GET | `/api/v2/llm/keys/:id/video-status` | `llm:read` | console | `/api/v1/user/llm/keys/:id/video-status` |
| POST | `/api/v2/llm/keys/model-health` | `llm:read` | console | `/api/v1/user/llm/keys/model-health` |
| POST | `/api/v2/llm/keys/quick` | `llm:write` | console | `/api/v1/user/llm/keys/quick` |
| POST | `/api/v2/llm/marketplace/reports` | `llm:write` | console | `/api/v1/user/llm/marketplace/reports` |
| DELETE | `/api/v2/llm/model-blacklist` | `llm:write` | console | `/api/v1/user/llm/model-blacklist` |
| GET | `/api/v2/llm/model-blacklist` | `llm:read` | console | `/api/v1/user/llm/model-blacklist` |
| POST | `/api/v2/llm/model-blacklist` | `llm:write` | console | `/api/v1/user/llm/model-blacklist` |
| POST | `/api/v2/llm/model-check` | `llm:write` | console | `/api/v1/user/llm/model-check` |
| GET | `/api/v2/llm/model-check/support` | `llm:read` | console | `/api/v1/user/llm/model-check/support` |
| GET | `/api/v2/llm/model-tests` | `llm:read` | console | `/api/v1/user/llm/model-tests` |
| POST | `/api/v2/llm/models/resolve` | `llm:read` | console | `/api/v1/user/llm/models/resolve` |
| GET | `/api/v2/llm/monitor` | `llm:read` | console | `/api/v1/user/llm/monitor` |
| GET | `/api/v2/llm/plan-subscriptions` | `llm:read` | console | `/api/v1/user/llm/plan-subscriptions` |
| POST | `/api/v2/llm/plan-subscriptions` | `llm:write` | console | `/api/v1/user/llm/plan-subscriptions` |
| DELETE | `/api/v2/llm/plan-subscriptions/:id` | `llm:write` | console | `/api/v1/user/llm/plan-subscriptions/:id` |
| PUT | `/api/v2/llm/plan-subscriptions/:id/auto-renew` | `llm:write` | console | `/api/v1/user/llm/plan-subscriptions/:id/auto-renew` |
| POST | `/api/v2/llm/plan-subscriptions/:id/confirm-price` | `llm:write` | console | `/api/v1/user/llm/plan-subscriptions/:id/confirm-price` |
| POST | `/api/v2/llm/plan-subscriptions/:id/transfer-key` | `llm:write` | console | `/api/v1/user/llm/plan-subscriptions/:id/transfer-key` |
| POST | `/api/v2/llm/plan-subscriptions/:id/upgrade` | `llm:write` | console | `/api/v1/user/llm/plan-subscriptions/:id/upgrade` |
| POST | `/api/v2/llm/plan-subscriptions/:id/upgrade/quote` | `llm:read` | console | `/api/v1/user/llm/plan-subscriptions/:id/upgrade/quote` |
| POST | `/api/v2/llm/plan-subscriptions/bulk-adjust` | `provider:write` | console | `/api/v1/user/llm/plan-subscriptions/bulk-adjust` |
| GET | `/api/v2/llm/plan-subscriptions/by-key/:keyId` | `llm:read` | console | `/api/v1/user/llm/plan-subscriptions/by-key/:keyId` |
| GET | `/api/v2/llm/plan-subscriptions/check-trial` | `llm:read` | console | `/api/v1/user/llm/plan-subscriptions/check-trial` |
| POST | `/api/v2/llm/plan-subscriptions/preview-gift` | `llm:read` | console | `/api/v1/user/llm/plan-subscriptions/preview-gift` |
| GET | `/api/v2/llm/promotions` | `llm:read` | console | `/api/v1/user/llm/promotions` |
| GET | `/api/v2/llm/promotions/commitments` | `llm:read` | console | `/api/v1/user/llm/promotions/commitments` |
| POST | `/api/v2/llm/promotions/redeem` | `llm:write` | console | `/api/v1/user/llm/promotions/redeem` |
| POST | `/api/v2/llm/ratings` | `llm:write` | console | `/api/v1/user/llm/ratings` |
| POST | `/api/v2/llm/ratings/:id/replies` | `llm:write` | console | `/api/v1/user/llm/ratings/:id/replies` |
| GET | `/api/v2/llm/ratings/eligibility` | `llm:read` | console | `/api/v1/user/llm/ratings/eligibility` |
| POST | `/api/v2/llm/subscriptions/batch` | `llm:write` | console | `/api/v1/user/llm/subscriptions/batch` |
| POST | `/api/v2/llm/subscriptions/confirm-price/batch` | `llm:write` | console | `/api/v1/user/llm/subscriptions/confirm-price/batch` |
| GET | `/api/v2/llm/summary` | `llm:read` | console | `/api/v1/user/llm/summary` |
| GET | `/api/v2/llm/tickets` | `llm:read` | console | `/api/v1/user/llm/tickets` |
| POST | `/api/v2/llm/tickets` | `llm:write` | console | `/api/v1/user/llm/tickets` |
| GET | `/api/v2/llm/tickets/:id` | `llm:read` | console | `/api/v1/user/llm/tickets/:id` |
| PATCH | `/api/v2/llm/tickets/:id/close` | `llm:write` | console | `/api/v1/user/llm/tickets/:id/close` |
| POST | `/api/v2/llm/tickets/:id/messages` | `llm:write` | console | `/api/v1/user/llm/tickets/:id/messages` |
| GET | `/api/v2/llm/tickets/:id/refund-quote` | `llm:read` | console | `/api/v1/user/llm/tickets/:id/refund-quote` |
| POST | `/api/v2/llm/tickets/:id/refund-request` | `llm:write` | console | `/api/v1/user/llm/tickets/:id/refund-request` |
| PATCH | `/api/v2/llm/tickets/:id/resolve` | `llm:write` | console | `/api/v1/user/llm/tickets/:id/resolve` |
| POST | `/api/v2/llm/tickets/:id/translations` | `llm:write` | console | `/api/v1/user/llm/tickets/:id/translations` |
| GET | `/api/v2/llm/tickets/:id/usage` | `llm:read` | console | `/api/v1/user/llm/tickets/:id/usage` |
| GET | `/api/v2/llm/usage/records` | `llm:read` | console | `/api/v1/user/llm/usage` |
| GET | `/api/v2/llm/usage/models` | `llm:read` | console | `/api/v1/user/llm/usage/models` |
| GET | `/api/v2/llm/usage/providers` | `llm:read` | console | `/api/v1/user/llm/usage/providers` |
| POST | `/api/v2/balance/transfer-from-withdrawable` | `wallet:write` | console | `/api/v1/user/balance/transfer-from-withdrawable` |
| GET | `/api/v2/balance/withdrawable` | `wallet:read` | console | `/api/v1/user/balance/withdrawable` |
| GET | `/api/v2/wallet/transactions` | `wallet:read` | v2 | `/api/v1/user/billing/history` |
| POST | `/api/v2/gift-codes/redeem` | `wallet:write` | console | `/api/v1/user/gift-codes/redeem` |
| GET | `/api/v2/gift-codes/redeemed` | `wallet:read` | console | `/api/v1/user/gift-codes/redeemed` |
| GET | `/api/v2/wallet/deposit-packages` | `wallet:read` | console | `/api/v1/user/wallet/deposit-packages` |
| POST | `/api/v2/wallet/idatariver/checkout` | `wallet:write` | console | `/api/v1/user/wallet/idatariver/checkout` |
| GET | `/api/v2/wallet/idatariver/options` | `wallet:read` | console | `/api/v1/user/wallet/idatariver/options` |
| GET | `/api/v2/wallet/invoice-profile` | `wallet:read` | console | `/api/v1/user/wallet/invoice-profile` |
| PUT | `/api/v2/wallet/invoice-profile` | `wallet:write` | console | `/api/v1/user/wallet/invoice-profile` |
| GET | `/api/v2/wallet/invoice-requests` | `wallet:read` | console | `/api/v1/user/wallet/invoice-requests` |
| POST | `/api/v2/wallet/crypto/topup` | `wallet:write` | v2 | `/api/v1/user/wallet/nowpayments/checkout` |
| GET | `/api/v2/wallet/crypto/currencies` | `wallet:read` | v2 | `/api/v1/user/wallet/nowpayments/currencies` |
| POST | `/api/v2/wallet/topup` | `wallet:write` | v2 | `/api/v1/user/wallet/topup` |
| GET | `/api/v2/wallet/topup/:id` | `wallet:read` | v2 | `/api/v1/user/wallet/topup/:id` |
| GET | `/api/v2/wallet/topup/:id/invoice-request` | `wallet:read` | console | `/api/v1/user/wallet/topup/:id/invoice-request` |
| POST | `/api/v2/wallet/topup/:id/invoice-request` | `wallet:write` | console | `/api/v1/user/wallet/topup/:id/invoice-request` |

Console only (not available with a PAT):

- `POST /api/v1/user/2fa/disable` — account-security
- `POST /api/v1/user/2fa/enable` — account-security
- `POST /api/v1/user/2fa/recovery-codes/regenerate` — account-security
- `POST /api/v1/user/2fa/setup` — account-security
- `PUT /api/v1/user/account/change-password` — account-security
- `GET /api/v1/user/affiliate/attributed-users` — referral
- `POST /api/v1/user/affiliate/collect` — referral
- `GET /api/v1/user/affiliate/earnings` — referral
- `GET /api/v1/user/affiliate/links` — referral
- `POST /api/v1/user/affiliate/links` — referral
- `PATCH /api/v1/user/affiliate/links/:id` — referral
- `GET /api/v1/user/affiliate/overview` — referral
- `GET /api/v1/user/affiliate/timeseries` — referral
- `GET /api/v1/user/client-ip` — account-settings
- `PATCH /api/v1/user/email-preferences` — account-settings
- `POST /api/v1/user/email/change-request` — account-security
- `POST /api/v1/user/email/change-verify` — account-security
- `DELETE /api/v1/user/news/comments/:id` — news
- `PATCH /api/v1/user/news/comments/:id` — news
- `DELETE /api/v1/user/news/comments/:id/reaction` — news
- `POST /api/v1/user/news/comments/:id/reaction` — news
- `POST /api/v1/user/news/follows` — news
- `DELETE /api/v1/user/news/follows/:type/:id` — news
- `PATCH /api/v1/user/news/follows/:type/:id` — news
- `GET /api/v1/user/news/me` — news
- `POST /api/v1/user/news/posts` — news
- `DELETE /api/v1/user/news/posts/:id` — news
- `PATCH /api/v1/user/news/posts/:id` — news
- `POST /api/v1/user/news/posts/:id/comments` — news
- `DELETE /api/v1/user/news/posts/:id/hide` — news
- `POST /api/v1/user/news/posts/:id/hide` — news
- `DELETE /api/v1/user/news/posts/:id/interest` — news
- `POST /api/v1/user/news/posts/:id/interest` — news
- `DELETE /api/v1/user/news/posts/:id/reaction` — news
- `POST /api/v1/user/news/posts/:id/reaction` — news
- `DELETE /api/v1/user/news/posts/:id/save` — news
- `POST /api/v1/user/news/posts/:id/save` — news
- `POST /api/v1/user/news/posts/:id/share` — news
- `GET /api/v1/user/news/profiles/:publicId/seller-tools` — news
- `POST /api/v1/user/news/reports` — news
- `GET /api/v1/user/news/saved` — news
- `POST /api/v1/user/news/seen` — news
- `POST /api/v1/user/news/snoozes` — news
- `DELETE /api/v1/user/news/snoozes/:type/:id` — news
- `GET /api/v1/user/notifications` — notifications
- `DELETE /api/v1/user/notifications/:id` — notifications
- `POST /api/v1/user/notifications/:id/read` — notifications
- `GET /api/v1/user/notifications/groups` — notifications
- `POST /api/v1/user/notifications/read-all` — notifications
- `POST /api/v1/user/notifications/read-group` — notifications
- `GET /api/v1/user/notifications/unread-by-type` — notifications
- `GET /api/v1/user/notifications/unread-count` — notifications
- `DELETE /api/v1/user/oauth/:provider` — account-security
- `POST /api/v1/user/oauth/:provider/link-url` — account-security
- `GET /api/v1/user/passkeys` — account-security
- `DELETE /api/v1/user/passkeys/:id` — account-security
- `PATCH /api/v1/user/passkeys/:id` — account-security
- `POST /api/v1/user/passkeys/register/begin` — account-security
- `POST /api/v1/user/passkeys/register/finish` — account-security
- `POST /api/v1/user/passkeys/step-up` — account-security
- `PATCH /api/v1/user/profile` — account-settings
- `POST /api/v1/user/referrals/apply` — referral
- `GET /api/v1/user/referrals/my-code` — referral
- `GET /api/v1/user/referrals/my-referred-users` — referral
- `GET /api/v1/user/referrals/my-stats` — referral
- `POST /api/v1/user/session-pin` — account-security
- `POST /api/v1/user/session-pin/disable` — account-security
- `GET /api/v1/user/sessions` — account-security
- `DELETE /api/v1/user/sessions/:id` — account-security
- `POST /api/v1/user/sessions/logout-all` — account-security
- `PUT /api/v1/user/settings` — account-settings
- `GET /api/v1/user/teams` — team
- `POST /api/v1/user/teams` — team
- `DELETE /api/v1/user/teams/:teamId` — team
- `GET /api/v1/user/teams/:teamId` — team
- `PATCH /api/v1/user/teams/:teamId` — team
- `GET /api/v1/user/teams/:teamId/billing` — team
- `POST /api/v1/user/teams/:teamId/invite` — team
- `GET /api/v1/user/teams/:teamId/join-requests` — team
- `POST /api/v1/user/teams/:teamId/join-requests/:userId` — team
- `DELETE /api/v1/user/teams/:teamId/llm/keys/:keyId` — team
- `PATCH /api/v1/user/teams/:teamId/llm/keys/:keyId/active` — team
- `GET /api/v1/user/teams/:teamId/llm/stats` — team
- `GET /api/v1/user/teams/:teamId/llm/usage` — team
- `GET /api/v1/user/teams/:teamId/members` — team
- `POST /api/v1/user/teams/:teamId/members` — team
- `DELETE /api/v1/user/teams/:teamId/members/:memberId` — team
- `PUT /api/v1/user/teams/:teamId/members/:memberId/limits` — team
- `GET /api/v1/user/teams/:teamId/resources` — team
- `POST /api/v1/user/teams/:teamId/topup` — team
- `POST /api/v1/user/teams/:teamId/withdraw` — team
- `POST /api/v1/user/teams/join` — team
- `GET /api/v1/user/teams/metrics` — team
- `GET /api/v1/user/teams/search-users` — team
- `DELETE /api/v1/user/telegram` — telegram
- `GET /api/v1/user/telegram/connect-link` — telegram
- `GET /api/v1/user/telegram/status` — telegram
- `PUT /api/v1/user/translation-preference` — account-settings
- `GET /api/v1/user/llm/keys/:id/reveal` — secret
- `POST /api/v1/user/llm/keys/:id/setup-openclaw` — secret
- `POST /api/v1/user/llm/keys/:id/setup-script` — secret
- `POST /api/v1/user/llm/keys/:id/test-svg-multi` — ui-tool
- `GET /api/v1/user/llm/review-reply-notices` — notifications
- `POST /api/v1/user/llm/review-reply-notices/seen` — notifications
- `GET /api/v1/user/llm/svg-tests` — ui-tool
- `GET /api/v1/user/bank-accounts` — money-out
- `POST /api/v1/user/bank-accounts` — money-out
- `DELETE /api/v1/user/bank-accounts/:id` — money-out
- `PATCH /api/v1/user/bank-accounts/:id/default` — money-out
- `GET /api/v1/user/withdrawals` — money-out
- `POST /api/v1/user/withdrawals` — money-out
- `DELETE /api/v1/user/withdrawals/:id` — money-out
- `GET /api/v1/user/withdrawals/:id` — money-out
