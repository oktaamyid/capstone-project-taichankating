# Deploy Coolify (seluruh backend)

`docker-compose.yml` di folder ini menjalankan semua backend sebagai **satu resource** Coolify:

| Service     | Isi                        | Publik? | Port |
| ----------- | -------------------------- | ------- | ---- |
| `db`        | Postgres 17                | tidak   | 5432 |
| `api`       | `apps/api` (Elysia)        | ya      | 3000 |
| `analytics` | `ds/api` (FastAPI)         | ya      | 8001 |
| `ai`        | `ai/` (intent & ekstraksi) | tidak   | 8000 |
| `bot`       | `bot/` (WA/Telegram)       | ya      | 8080 |

Antar-service memakai nama service (`http://api:3000`, `http://ai:8000`, `db:5432`). Front-end (`apps/web`) di-deploy terpisah ke Cloudflare Pages.

## Setup di Coolify

1. **New Resource → Public Repository** (atau GitHub App), branch `main`.
2. Build pack **Docker Compose**, Base Directory `/`, Docker Compose Location `/deploy/coolify/docker-compose.yml`.
3. Domain per service: `api` → `https://<api-domain>:3000`, `analytics` → `:8001`, `bot` → `:8080`.
4. Isi Environment Variables (lihat di bawah), lalu Deploy.

Setelah deploy pertama, isi data:

```bash
# master (menu, meja, akun uji) + 2.600 pesanan dummy; --master-only untuk data bersih
docker exec <container-api> bun src/db/seed.ts
```

## Environment variables

| Variabel                                                                    | Wajib | Keterangan                                                 |
| --------------------------------------------------------------------------- | ----- | ---------------------------------------------------------- |
| `POSTGRES_PASSWORD`                                                         | ya    | `openssl rand -hex 16`                                     |
| `AUTH_SECRET`                                                               | ya    | `openssl rand -hex 32`, dipakai `api` dan `analytics`      |
| `SERVICE_API_KEY`                                                           | ya    | `openssl rand -hex 32`, kunci bot → API                    |
| `PUBLIC_WEB_URL`                                                            | ya    | URL front-end, mis. `https://taichan.rin.ci` (juga CORS)   |
| `NODE_ENV`                                                                  | tidak | `development` (default, boleh payment mock) / `production` |
| `PAYMENT_PROVIDER`                                                          | tidak | `mock` (default) / `ngonlenin` (+ `NGONLENIN_*`)           |
| `GEMINI_API_KEY`, `GEMINI_MODEL`                                            | tidak | Kosong = ekstraksi pesanan pakai aturan saja               |
| `GEMINI_TIMEOUT_S`, `AI_TIMEOUT_S`                                          | tidak | Default `15` (ai) / `30` (bot); bot harus > ai             |
| `BOT_BACKEND_MODE`                                                          | tidak | `mock` (default) / `http`                                  |
| `BOT_PAYMENT`                                                               | tidak | `qris` (default, bot kirim QRIS) / `kasir`                 |
| `TG_BOT_TOKEN`, `TG_WEBHOOK_SECRET`                                         | tidak | Telegram (webhook `https://<bot-domain>/webhook/telegram`) |
| `WA_ACCESS_TOKEN`, `WA_PHONE_NUMBER_ID`, `WA_VERIFY_TOKEN`, `WA_APP_SECRET` | tidak | WhatsApp Cloud API (webhook `/webhook/whatsapp`)           |

## Batas resource

Setiap container punya `mem_limit` (db 512m, api 384m, analytics 256m, ai 768m, bot 256m), filesystem read-only (`/tmp` tmpfs), `cap_drop: ALL` untuk service aplikasi, dan rotasi log 3 × 10 MB. Pemakaian normal: ~270 MB total.
