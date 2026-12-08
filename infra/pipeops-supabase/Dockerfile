# ==============================================================================
# MyEduRide All-in-One Supabase API Gateway for PipeOps `Web` Project
# Bundles PostgREST (/rest/v1) + GoTrue Auth (/auth/v1) + Nginx Gateway (:8000)
# Connects to PipeOps `Black Darkness` Postgres over internal cluster DNS.
# ==============================================================================

FROM postgrest/postgrest:v12.2.3 AS postgrest
FROM supabase/gotrue:v2.158.1 AS gotrue

FROM debian:bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
    nginx \
    ca-certificates \
    libpq5 \
    wget \
    && rm -rf /var/lib/apt/lists/* \
    && rm -f /etc/nginx/sites-enabled/default

COPY --from=postgrest /bin/postgrest /usr/local/bin/postgrest
COPY --from=gotrue /usr/local/bin/auth /usr/local/bin/gotrue

COPY nginx-single.conf /etc/nginx/conf.d/default.conf
COPY entrypoint.sh /usr/local/bin/entrypoint.sh
RUN chmod +x /usr/local/bin/entrypoint.sh

EXPOSE 8000

HEALTHCHECK --interval=20s --timeout=5s --start-period=15s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8000/health || exit 1

ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]

