#!/usr/bin/env bash
set -euo pipefail

: "${POSTGRES_HOST:?POSTGRES_HOST is required}"
: "${POSTGRES_PASSWORD:?POSTGRES_PASSWORD is required}"
: "${JWT_SECRET:?JWT_SECRET is required}"

POSTGRES_PORT="${POSTGRES_PORT:-5432}"
POSTGRES_DB="${POSTGRES_DB:-postgres}"
POSTGRES_USER="${POSTGRES_USER:-postgres}"
DB_URI="postgres://${POSTGRES_USER}:${POSTGRES_PASSWORD}@${POSTGRES_HOST}:${POSTGRES_PORT}/${POSTGRES_DB}"

echo "[supabase-api] Starting PostgREST on 127.0.0.1:3000..."
PGRST_SERVER_HOST="127.0.0.1" \
PGRST_SERVER_PORT="3000" \
PGRST_DB_URI="${DB_URI}" \
PGRST_DB_SCHEMAS="public,storage,graphql_public" \
PGRST_DB_ANON_ROLE="anon" \
PGRST_JWT_SECRET="${JWT_SECRET}" \
PGRST_DB_USE_LEGACY_GUCS="false" \
PGRST_APP_SETTINGS_JWT_SECRET="${JWT_SECRET}" \
PGRST_APP_SETTINGS_JWT_EXP="3600" \
/usr/local/bin/postgrest &

echo "[supabase-api] Starting GoTrue Auth on 127.0.0.1:9999..."
GOTRUE_API_HOST="127.0.0.1" \
GOTRUE_API_PORT="9999" \
API_EXTERNAL_URL="${API_EXTERNAL_URL:-http://localhost:8000}" \
GOTRUE_DB_DRIVER="postgres" \
GOTRUE_DB_DATABASE_URL="${DB_URI}?search_path=auth" \
GOTRUE_DB_NAMESPACE="auth" \
GOTRUE_SITE_URL="${SITE_URL:-https://myedurideapp.abj.pipeops.app}" \
GOTRUE_URI_ALLOW_LIST="${SITE_URL:-https://myedurideapp.abj.pipeops.app},http://localhost:3000" \
GOTRUE_DISABLE_SIGNUP="false" \
GOTRUE_JWT_ADMIN_ROLES="service_role" \
GOTRUE_JWT_AUD="authenticated" \
GOTRUE_JWT_DEFAULT_GROUP_NAME="authenticated" \
GOTRUE_JWT_EXP="3600" \
GOTRUE_JWT_SECRET="${JWT_SECRET}" \
GOTRUE_EXTERNAL_EMAIL_ENABLED="true" \
GOTRUE_MAILER_AUTOCONFIRM="true" \
GOTRUE_SMTP_HOST="${SMTP_HOST:-smtp.resend.com}" \
GOTRUE_SMTP_PORT="${SMTP_PORT:-465}" \
GOTRUE_SMTP_USER="${SMTP_USER:-resend}" \
GOTRUE_SMTP_PASS="${SMTP_PASSWORD:-}" \
GOTRUE_SMTP_ADMIN_EMAIL="${SENDER_EMAIL:-noreply@myeduride.com}" \
GOTRUE_SMTP_SENDER_NAME="MyEduRide" \
/usr/local/bin/gotrue &

echo "[supabase-api] Configuring Nginx API Gateway (Realtime target: ${REALTIME_HOST:-eduride-realtime.void-pulse-production.svc.cluster.local}:${REALTIME_PORT:-4000})..."
KUBE_DNS="$(awk '/^nameserver/{print $2; exit}' /etc/resolv.conf || echo '127.0.0.11')"
REALTIME_HOST="${REALTIME_HOST:-eduride-realtime.void-pulse-production.svc.cluster.local}"
REALTIME_PORT="${REALTIME_PORT:-4000}"
sed -i \
  -e "s|__KUBE_DNS__|${KUBE_DNS}|g" \
  -e "s|__REALTIME_HOST__|${REALTIME_HOST}|g" \
  -e "s|__REALTIME_PORT__|${REALTIME_PORT}|g" \
  /etc/nginx/conf.d/default.conf

echo "[supabase-api] Starting Nginx API Gateway on 0.0.0.0:8000..."
exec nginx -g "daemon off;"

