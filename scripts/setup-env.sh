#!/usr/bin/env bash
# scripts/setup-env.sh
# Tạo file .env từ .env.development và regenerate TẤT CẢ secret bằng openssl.
#
# Usage:  wsl -e bash -c "bash /mnt/d/Sources/ai-cbt-mental-health/api-cbt-portal-client/scripts/setup-env.sh"
#
# ⚠ Lưu ý:
# - KHÔNG commit .env thật vào git.
# - Script KHÔNG in giá trị secret ra terminal.
# - Nếu .env đã tồn tại → backup thành .env.bak.<timestamp> trước khi overwrite.

set -euo pipefail

ENV_FILE="/mnt/d/Sources/ai-cbt-mental-health/api-cbt-portal-client/.env"
SRC_FILE="/mnt/d/Sources/ai-cbt-mental-health/api-cbt-portal-client/.env.development"

# 1. Sanity check
if [[ ! -f "$SRC_FILE" ]]; then
  echo "❌ Không tìm thấy $SRC_FILE"
  exit 1
fi

# 2. Backup file cũ (nếu có)
if [[ -f "$ENV_FILE" ]]; then
  TS=$(date +%Y%m%d-%H%M%S)
  cp "$ENV_FILE" "${ENV_FILE}.bak.${TS}"
  echo "📦 Đã backup .env cũ → .env.bak.${TS}"
fi

# 3. Copy template → .env
cp "$SRC_FILE" "$ENV_FILE"
echo "📋 Đã copy .env.development → .env"

# 4. Sinh 5 secret mới bằng openssl
# Lưu vào biến shell, KHÔNG in ra terminal
DB_PW=$(openssl rand -base64 24 | tr -d '=+/' | cut -c1-20)
JWT_ACC=$(openssl rand -hex 32)
JWT_REF=$(openssl rand -hex 32)
CSRF_SEC=$(openssl rand -hex 32)
KEY_SEC=$(openssl rand -hex 32)

# 5. Validate độ dài tối thiểu (32 ký tự cho JWT/CSRF/KEY; 8+ cho DB_PW)
if [[ ${#DB_PW} -lt 8 ]]; then echo "❌ DB_PW quá ngắn"; exit 1; fi
for v in "$JWT_ACC" "$JWT_REF" "$CSRF_SEC" "$KEY_SEC"; do
  if [[ ${#v} -lt 32 ]]; then echo "❌ Secret sinh ra quá ngắn"; exit 1; fi
done

# 6. sed replace từng dòng (escape ký tự đặc biệt cho sed)
# DB_PASSWORD: chỉ thay dòng bắt đầu bằng "DB_PASSWORD=" (KHÔNG đụng DB_PASSWORD_xxx)
sed -i "s|^DB_PASSWORD=.*|DB_PASSWORD=${DB_PW}|" "$ENV_FILE"
sed -i "s|^JWT_ACCESS_SECRET=.*|JWT_ACCESS_SECRET=${JWT_ACC}|" "$ENV_FILE"
sed -i "s|^JWT_REFRESH_SECRET=.*|JWT_REFRESH_SECRET=${JWT_REF}|" "$ENV_FILE"
sed -i "s|^CSRF_SECRET=.*|CSRF_SECRET=${CSRF_SEC}|" "$ENV_FILE"
sed -i "s|^KEY_SERVER_SECRET=.*|KEY_SERVER_SECRET=${KEY_SEC}|" "$ENV_FILE"

# 7. Báo cáo (không lộ giá trị)
echo ""
echo "✅ Đã cập nhật 5/5 biến secret trong .env:"
echo "   - DB_PASSWORD         (mới, $(printf '%s' "$DB_PW" | wc -c) ký tự)"
echo "   - JWT_ACCESS_SECRET   (mới, ${#JWT_ACC} ký tự hex)"
echo "   - JWT_REFRESH_SECRET  (mới, ${#JWT_REF} ký tự hex)"
echo "   - CSRF_SECRET         (mới, ${#CSRF_SEC} ký tự hex)"
echo "   - KEY_SERVER_SECRET   (mới, ${#KEY_SEC} ký tự hex)"
echo ""
echo "🔐 DB_PASSWORD cũng cần khớp với MSSQL_SA_PASSWORD khi chạy docker compose."
echo "   Xem file: docker/docker-compose.infra.yml"
echo ""
echo "➡  Bước tiếp theo:"
echo "   1. Mở docker/.env.fresh, set MSSQL_SA_PASSWORD = '\$DB_PW' vừa sinh"
echo "   2. Chạy:  docker compose -f docker/docker-compose.infra.yml --env-file docker/.env.fresh up -d"
echo "   3. Restart BE:  cd /mnt/d/Sources/ai-cbt-mental-health/api-cbt-portal-client && npm run dev"
