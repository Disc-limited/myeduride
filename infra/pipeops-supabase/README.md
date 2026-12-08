# Self-Hosted Supabase API Layer on PipeOps (100% Off Supabase Cloud)

This lightweight stack puts **PostgREST**, **GoTrue Auth**, **Realtime**, and an **Nginx API Gateway** in front of your existing PipeOps `Black Darkness` PostgreSQL addon (`black-darkness.void-pulse-production.svc.cluster.local:5432`).

> Photo storage is already handled by PipeOps Object Store (`myeduride-storage`), so no Storage container is needed.

---

## Step 1: Sync Internal DB Role Passwords on `Black Darkness`
Open **PipeOps → AddOns → `Black Darkness` → Terminal** and run this once (replace `<POSTGRES_PASSWORD>` with the `POSTGRES_PASSWORD` from `Black Darkness → Settings → Environment Variables`):

```bash
psql -U postgres -d postgres -c "
ALTER ROLE authenticator WITH LOGIN PASSWORD '<POSTGRES_PASSWORD>';
ALTER ROLE supabase_auth_admin WITH LOGIN PASSWORD '<POSTGRES_PASSWORD>';
CREATE SCHEMA IF NOT EXISTS _realtime;
GRANT ALL ON SCHEMA _realtime TO postgres;
"
```

## Step 2: Generate Your Own `ANON_KEY` and `SERVICE_ROLE_KEY`
Grab `JWT_SECRET` from **PipeOps → AddOns → `Black Darkness` → Settings → Environment Variables**, then run locally:

```bash
node infra/pipeops-supabase/generate-keys.mjs "<YOUR_BLACK_DARKNESS_JWT_SECRET>"
```

Keep the generated `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, and `REALTIME_SECRET_KEY_BASE`.

## Step 3: Deploy `infra/pipeops-supabase/docker-compose.yml` on PipeOps
Create a new project in **PipeOps** (same server `Void Pulse`, same environment `Production`) pointing to `infra/pipeops-supabase/docker-compose.yml`, exposing port **`8000`** on `gateway` (PipeOps will give you an HTTPS URL like `https://supabase-api.abj.pipeops.app`), with these environment variables:

```env
POSTGRES_HOST=black-darkness.void-pulse-production.svc.cluster.local
POSTGRES_PORT=5432
POSTGRES_DB=postgres
POSTGRES_PASSWORD=<YOUR_BLACK_DARKNESS_POSTGRES_PASSWORD>
JWT_SECRET=<YOUR_BLACK_DARKNESS_JWT_SECRET>
API_EXTERNAL_URL=https://<YOUR_NEW_PIPEOPS_SUPABASE_API_DOMAIN>
SITE_URL=https://myedurideapp.abj.pipeops.app
REALTIME_SECRET_KEY_BASE=<GENERATED_IN_STEP_2>
```

## Step 4: Point `Myedurideapp` to Your PipeOps Supabase API
In **PipeOps → Projects → `Myedurideapp` → Settings → Environment Variables**, set:

```env
NEXT_PUBLIC_SUPABASE_URL=https://<YOUR_NEW_PIPEOPS_SUPABASE_API_DOMAIN>
NEXT_PUBLIC_SUPABASE_ANON_KEY=<GENERATED_IN_STEP_2>
SUPABASE_SERVICE_ROLE_KEY=<GENERATED_IN_STEP_2>
NEXT_PUBLIC_APP_URL=https://myedurideapp.abj.pipeops.app
S3_ENDPOINT=https://objects.pipeops.run
S3_BUCKET=myeduride-storage
S3_ACCESS_KEY_ID=<YOUR_S3_ACCESS_KEY>
S3_SECRET_ACCESS_KEY=<YOUR_S3_SECRET_KEY>
NEXT_PUBLIC_STORAGE_CDN_URL=https://myeduride-storage.objects.pipeops.run
```

Then click **Save & Redeploy** on `Myedurideapp`.

## Step 5: Verify
1. `https://<YOUR_NEW_PIPEOPS_SUPABASE_API_DOMAIN>/health` → returns `OK`
2. `https://<YOUR_NEW_PIPEOPS_SUPABASE_API_DOMAIN>/auth/v1/health` → returns GoTrue version JSON
3. Log in at `https://myedurideapp.abj.pipeops.app/auth/login` with **`MrZeco` / `123456`**!

