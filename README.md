# Taichan Kating — Capstone Dicoding Asah A26-CS110

Backend untuk UMKM **Taichan Kating** (warung sate taichan, Dramaga, Bogor, buka 18.00–23.59 WIB): pencatatan pesanan kasir, antrean dapur FIFO, pesan mandiri lewat **QR meja** dengan pembayaran **QRIS online (Ngonlenin)**, posisi antrean pembeli, rekap & dasbor penjualan, analitik DS, dan layanan Gen AI untuk bot chat. Front-end dibangun terpisah dari kontrak OpenAPI.

| Layanan                   | Isi                                                                      | Docs                                                          |
| ------------------------- | ------------------------------------------------------------------------ | ------------------------------------------------------------- |
| `apps/api` (Bun + Elysia) | Kasir, antrean, QR meja, pembayaran & webhook, stok, meja, akun, laporan | `GET /docs`, [`docs/api-reference.md`](docs/api-reference.md) |
| `ds/api` (FastAPI)        | Analitik dasbor penjual: KPI, insight, tren, perkiraan, menu, jam ramai  | [`ds/api/README.md`](ds/api/README.md)                        |
| `ai/` (FastAPI)           | Klasifikasi intent & ekstraksi pesanan dari chat                         | [`ai/README.md`](ai/README.md)                                |

## Diagram

Semua diagram ditulis dengan Mermaid, jadi GitHub menampilkannya langsung dan bisa diedit seperti teks. Untuk laporan atau slide, salin bloknya ke [mermaid.live](https://mermaid.live) lalu ekspor PNG/SVG.

### Arsitektur sistem

```mermaid
flowchart LR
  subgraph Klien
    FE["Front-end<br/>(kasir, dapur, layar, pembeli)"]
    BOT["Bot WhatsApp / Telegram"]
  end
  API["apps/api<br/>Elysia"]
  DB[("PostgreSQL<br/>skema + fungsi SQL")]
  NG["Ngonlenin<br/>QRIS"]
  DSA["ds/api<br/>analytics"]
  AI["ai/<br/>intent & ekstraksi"]

  FE -->|Bearer token / publik| API
  BOT -->|x-api-key| API
  BOT -.-> AI
  API -->|fungsi SQL atomik| DB
  API -->|buat & cek QRIS| NG
  NG -->|webhook ditandatangani| API
  DSA -->|read-only| DB
  FE --> DSA
```

### Peran Data Science ke semua role

DS menjadi satu sumber data dan definisi angka, supaya kasir, dasbor, AI, dan notebook menghitung omzet dengan cara yang sama.

```mermaid
flowchart TB
  SRC["Sumber nyata<br/>menu, harga, jam buka, kanal"]
  APP["Data aplikasi<br/>transaksi nyata (setelah dipakai warung)"]
  DS["Data Science<br/>notebook, analytics API, definisi angka"]
  FS["Full-Stack<br/>seed database, test laporan"]
  AI["Gen AI<br/>menu, FAQ, dataset intent"]
  OW["Owner UMKM<br/>rekap, dasbor, rekomendasi"]

  SRC --> DS
  APP -.-> DS
  DS --> FS
  DS --> AI
  DS --> OW
```

### Alur pesanan

```mermaid
sequenceDiagram
  actor P as Pembeli
  participant K as Kasir / Bot
  participant A as API
  participant DB as Postgres (fungsi SQL)
  participant N as Ngonlenin

  rect rgb(245,245,245)
  note over P,DB: Kasir / WhatsApp
  K->>A: POST /v1/orders (Idempotency-Key)
  A->>DB: create_order → harga, stok, nomor antrean
  A-->>K: Pesanan #nomor (+ bayar tunai/QRIS kasir)
  end

  rect rgb(245,245,245)
  note over P,N: QR meja (wajib bayar dulu)
  P->>A: POST /v1/qr/{token}/orders
  A->>DB: create_qr_order + create_payment(gateway)
  A->>N: POST external/payments (orderReference = payment_id)
  A-->>P: QRIS
  P->>N: Bayar
  N->>A: webhook payment.paid (HMAC)
  A->>N: GET external/payments/{ref} (konfirmasi)
  A->>DB: apply_payment_event → lunas → nomor antrean
  end

  loop Dapur
    K->>A: POST /v1/orders/{id}/stage (processing → ready → completed)
  end
  P->>A: GET /v1/queue/orders/{id}
```

### Status pesanan

```mermaid
stateDiagram-v2
  [*] --> awaiting_payment: QR meja
  [*] --> queued: kasir / bot
  awaiting_payment --> queued: lunas (nomor antrean)
  awaiting_payment --> cancelled: tidak dibayar 15 menit
  queued --> processing
  processing --> ready
  ready --> completed: harus lunas
  queued --> cancelled: belum lunas, wajib alasan
  processing --> cancelled: belum lunas, wajib alasan
  completed --> [*]
  cancelled --> [*]
```

Status tidak disimpan di database: diturunkan dari kolom `queued_at`, `processing_at`, `ready_at`, `completed_at`, `cancelled_at`. Urutan dijaga trigger SQL; API hanya memanggil `set_order_stage`.

### Skema database

```mermaid
erDiagram
  MENU_CATEGORIES ||--o{ MENUS : berisi
  MENUS ||--o{ ORDER_ITEMS : "dipesan di"
  MENUS ||--o{ DAILY_STOCKS : "stok harian"
  ORDERS ||--|{ ORDER_ITEMS : berisi
  ORDERS ||--o{ PAYMENTS : "percobaan bayar"
  PAYMENTS ||--o{ PAYMENT_EVENTS : "kabar gateway"
  ORDERS ||--o{ ORDER_CONDIMENT_CHECKS : checklist
  CONDIMENTS ||--o{ ORDER_CONDIMENT_CHECKS : ""
  DINING_TABLES ||--o{ ORDERS : "QR meja"
  DAILY_QUEUE_COUNTERS ||--o{ ORDERS : "nomor antrean"
  USERS ||--o{ ORDERS : "dibuat oleh"
  ORDERS ||--o{ WA_MESSAGES : terkait

  ORDERS {
    uuid order_id PK "uuidv7"
    date business_date "WIB"
    int queue_number "null sampai lunas (QR)"
    varchar order_source "cashier, whatsapp, qr_table"
    varchar order_type "dine_in, takeaway, gojek_pickup"
    int total_amount "trigger = SUM(subtotal)"
    timestamptz queued_at
    timestamptz processing_at
    timestamptz ready_at
    timestamptz completed_at
    timestamptz cancelled_at
  }
  PAYMENTS {
    uuid payment_id PK "= gateway_ref"
    varchar method "cash, qris_manual, gateway"
    int amount "= total pesanan"
    timestamptz paid_at
    timestamptz expired_at
    timestamptz refund_required_at
  }
```

Sumber: [`apps/api/drizzle/0000_taichan_schema.sql`](apps/api/drizzle/0000_taichan_schema.sql) (asal `taichan_kating_full.sql`): 13 tabel, trigger integritas, fungsi transaksi (`create_order`, `create_qr_order`, `set_order_stage`, `create_payment`, `apply_payment_event`, …), dan view (`v_daily_sales`, `v_menu_sales_daily`, `v_queue_board`, `v_order_lead_time`, `v_payment_issues`).

## Tim

| Nama                   | Peran                  | GitHub                                           |
| ---------------------- | ---------------------- | ------------------------------------------------ |
| Rafa Al Razzak (ketua) | Data Science           | [@rafaalrazzak](https://github.com/rafaalrazzak) |
| Alfath                 | Data Science           | [@Asqara](https://github.com/Asqara)             |
| Irfan                  | Full-Stack (back-end)  |                                                  |
| Aurakha                | Full-Stack (front-end) | [@Aurakha](https://github.com/Aurakha)           |
| Firtiansyah Okta       | Gen AI                 | [@Tayen15](https://github.com/Tayen15)           |
| Anaqi                  | Gen AI                 |                                                  |

<!-- Lengkapi username GitHub yang masih kosong, juga di .github/CODEOWNERS -->

## Stack

| Bagian               | Teknologi                                                                          |
| -------------------- | ---------------------------------------------------------------------------------- |
| Monorepo             | Bun workspaces, TypeScript 6 strict, oxlint, oxfmt                                 |
| API (`apps/api`)     | Elysia, Drizzle ORM, PostgreSQL 17/18, fungsi PL/pgSQL, OpenAPI + Scalar (`/docs`) |
| Pembayaran           | Ngonlenin QRIS (webhook HMAC + konfirmasi API)                                     |
| Gen AI (`ai/`)       | FastAPI, Pydantic, scikit-learn                                                    |
| Data Science (`ds/`) | Python, pandas, Jupyter, FastAPI (analytics API)                                   |

```text
apps/api          REST API: skema & fungsi SQL (drizzle/), seed SQL, modul per domain
packages/shared   Enum domain (sesuai CHECK SQL), label Indonesia, format rupiah/tanggal
ai/               Layanan intent & ekstraksi pesanan untuk bot
ds/               Notebook analisis + analytics API (baca DB yang sama)
docs/             Kontrak lintas tim, openapi.json, api-reference.md (dibuat dari kode)
```

## Menjalankan lokal

Butuh [Bun](https://bun.sh) ≥ 1.4 dan Docker (untuk Postgres).

```bash
bun install
cp .env.example .env   # isi AUTH_SECRET: openssl rand -hex 32
bun run db:up          # Postgres di localhost:5432
bun run db:migrate     # skema, trigger, fungsi, view
bun run db:seed        # menu, meja, akun uji + 2.600 pesanan dummy
bun run dev            # API http://localhost:3000 · docs http://localhost:3000/docs
```

- Akun uji (seed, **hanya dev**): `owner`, `kasir1`, `kasir2`, password `kating123`.
- `PAYMENT_PROVIDER=mock` (default dev): QRIS palsu + `POST /v1/payments/mock/{ref}/pay` untuk simulasi bayar.
- Semua dalam Docker: `docker compose --profile full up --build`.
- Hanya master data (tanpa transaksi dummy): `bun run db:seed -- --master-only`.

## Perintah

| Perintah                                        | Fungsi                                                             |
| ----------------------------------------------- | ------------------------------------------------------------------ |
| `bun run check`                                 | Format, lint, typecheck, test. Jalankan sebelum push.              |
| `bun run fmt` · `bun run lint:fix`              | Rapikan format / perbaiki lint                                     |
| `bun run test`                                  | Test API (PGlite + skema & seed SQL asli, tanpa Docker) dan shared |
| `bun run db:generate -- --custom --name <nama>` | Migrasi SQL baru                                                   |
| `bun run openapi:export`                        | Perbarui `docs/openapi.json` & `docs/api-reference.md`             |

AI dan DS memakai Python; lihat [`ai/README.md`](ai/README.md) dan [`ds/README.md`](ds/README.md).

## Layanan AI (Gen AI)

- **Masalah yang diselesaikan:** Mengklasifikasikan maksud pesan chat pembeli ke 7 intent (`pesan`, `tanya_menu`, `tanya_harga`, `tanya_jam_buka`, `cek_antrean`, `sapaan`, `di_luar_konteks`) dan mengekstrak draf pesanan terstruktur (`OrderDraft`) dari chat Bahasa Indonesia.
- **Sumber data & library:** Dataset latih `ai/data/intent_dataset.csv` (210 sampel, 7 kelas seimbang), katalog menu dari `apps/api/seed/01_master.sql` / `GET /v1/menus`, dibangun dengan `FastAPI`, `scikit-learn`, `joblib`, dan `Pydantic`.
- **Perbandingan model intent (5-fold CV & split 80/20):**

  | Model                                     | CV F1-Macro | Test Accuracy | Test F1-Macro | Latency (ms/sampel) |
  | ----------------------------------------- | ----------: | ------------: | ------------: | ------------------: |
  | **TF-IDF + LogisticRegression (dipilih)** |      0.8877 |    **0.9762** |    **0.9760** |               0.055 |
  | TF-IDF + CalibratedLinearSVC              |  **0.8954** |        0.9524 |        0.9495 |               0.158 |
  | TF-IDF + ComplementNB                     |      0.8381 |        0.8571 |        0.8485 |           **0.030** |

  Model **TF-IDF + LogisticRegression** dipilih karena F1-macro uji tertinggi dengan latensi rendah dan menghasilkan probabilitas terkalibrasi untuk ambang `di_luar_konteks` (`AI_OOS_THRESHOLD`).

- **Tautan model ML:** [`intent.joblib` di Google Drive](https://drive.google.com/file/d/1hd19lbY2OOqclpJEUFj1KrUOOxRvew2O/view) (salinan `ai/artifacts/intent.joblib`). Unduh, simpan di folder `ai/artifacts/` (atau folder yang diatur lewat `AI_MODEL_DIR`), lalu muat dengan `joblib.load("intent.joblib")`. Layanan `ai/` memuatnya otomatis saat start.
- **Uji luar konteks:** **12/12** pertanyaan di luar konteks ditolak pada [`ai/artifacts/rules_eval.md`](ai/artifacts/rules_eval.md) serta **11** kasus uji otomatis pada [`ai/tests/test_api.py`](ai/tests/test_api.py) (total **41/41** test `pytest` lulus).
- **Menjalankan layanan AI:**

  ```bash
  cd ai && python -m venv .venv && .venv/Scripts/activate
  pip install -r requirements-dev.txt
  uvicorn app.main:app --reload --port 8000   # Swagger: http://localhost:8000/docs
  pytest
  ```

## Dokumentasi

| Dokumen                                                      | Isi                                                                               |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------- |
| [`docs/api-contract.md`](docs/api-contract.md)               | Aturan lintas tim: auth, error, status, pembayaran & webhook, definisi angka, bot |
| [`docs/api-reference.md`](docs/api-reference.md)             | Referensi semua endpoint (dibuat otomatis dari kode)                              |
| [`docs/openapi.json`](docs/openapi.json)                     | Spesifikasi OpenAPI 3 untuk generator client & Postman                            |
| [`apps/api/README.md`](apps/api/README.md)                   | Arsitektur API, perintah, ringkasan keamanan                                      |
| [`docs/demo-umkm.md`](docs/demo-umkm.md)                     | Skenario demo ke UMKM dan lembar feedback                                         |
| [`ds/README.md`](ds/README.md)                               | Notebook analisis, sumber data SQL                                                |
| [`ds/api/README.md`](ds/api/README.md)                       | Analytics API untuk dasbor penjual                                                |
| [`ai/README.md`](ai/README.md)                               | Layanan intent dan ekstraksi pesanan                                              |
| [`AGENTS.md`](AGENTS.md)                                     | Aturan kode untuk anggota tim dan AI coding agent                                 |
| [Project Board](https://github.com/users/Tayen15/projects/3) | Papan tugas capstone (per role, status, dan deadline)                             |

## Deploy

Semua bisa di free tier. Urutan: database → API → webhook Ngonlenin → analytics/AI.

1. **Postgres** (Supabase / Neon): pakai URL session pooler (port 5432). Jalankan `bun run db:migrate` dengan `DATABASE_URL` production (DB yang sudah dimuat `taichan_kating_full.sql` otomatis di-baseline), lalu `bun run db:seed -- --master-only`. Ganti password akun uji.
2. **API** (Render / Railway / Fly.io, `apps/api/Dockerfile`, build context root repo). Env minimal (lengkap di [`.env.example`](.env.example)):

   | Env                | Isi                                                                                    |
   | ------------------ | -------------------------------------------------------------------------------------- |
   | `NODE_ENV`         | `production`                                                                           |
   | `DATABASE_URL`     | Connection string Postgres                                                             |
   | `AUTH_SECRET`      | `openssl rand -hex 32`                                                                 |
   | `SERVICE_API_KEY`  | Kunci bot, `openssl rand -hex 32`                                                      |
   | `CORS_ORIGINS`     | URL front-end                                                                          |
   | `TRUST_PROXY`      | `true` (di belakang proxy platform)                                                    |
   | `PAYMENT_PROVIDER` | `ngonlenin` + `NGONLENIN_MERCHANT_ID`, `NGONLENIN_API_KEY`, `NGONLENIN_WEBHOOK_SECRET` |
   | `RUN_MIGRATIONS`   | `true` (opsional, migrasi saat start)                                                  |

   Healthcheck: `GET /health`. API menolak start kalau setelan production tidak aman.

3. **Webhook Ngonlenin**: dashboard Ngonlenin → Webhooks → Endpoints → `https://<api>/v1/webhooks/ngonlenin`, event `payment.paid` & `payment.expired`.
4. **Analytics** (`ds/api/Dockerfile`) dan **AI** (`ai/Dockerfile`): Render / Hugging Face Spaces.
5. **Web** (Cloudflare Pages, terhubung ke repo GitHub). Setiap push ke `main` di-build ulang otomatis; branch lain dapat URL preview. Setelan project:

   | Setelan                | Isi                                                                                  |
   | ---------------------- | ------------------------------------------------------------------------------------ |
   | Production branch      | `main`                                                                               |
   | Root directory         | `apps/web`                                                                           |
   | Build command          | `bun install --frozen-lockfile && bun run build`                                     |
   | Build output directory | `dist/client`                                                                        |
   | Environment variables  | `PUBLIC_API_URL`, `PUBLIC_ANALYTICS_URL`, `PUBLIC_SITE_URL`, `BUN_VERSION` (`1.4.4`) |

   Custom domain web harus sama dengan `PUBLIC_WEB_URL`/`CORS_ORIGINS` di API dan analytics. Workflow `.github/workflows/web.yml` hanya mengecek (typecheck + test + build), tidak men-deploy.

## Kontribusi

- Branch dari `dev`: `feat/<scope>-<nama>`, `fix/<scope>-<nama>`, `docs/<nama>`. Scope: `api`, `shared`, `ai`, `ds`, `docs`, `ci`.
- Commit: [Conventional Commits](https://www.conventionalcommits.org/id/v1.0.0/), mis. `feat(api): add stock endpoint`.
- PR ke `dev`, isi template, minimal 1 reviewer, CI harus hijau.
- `main` hanya menerima PR dari `dev` untuk rilis.
- Panduan untuk AI coding agent dan aturan kode lengkap: [`AGENTS.md`](AGENTS.md).

### Setup repository (admin)

- [ ] Branch protection `main` dan `dev`: wajib PR, 1 approval, status check `CI` lolos.
- [ ] Lengkapi username di tabel Tim dan `.github/CODEOWNERS`.

## Sumber data

Database memakai skema dan data dummy `taichan_kating_full.sql` (2.600 pesanan, 1 Sep – 23 Nov 2026), dipakai bersama oleh API, analytics `ds/api`, dan notebook DS. Menu & harga dari Instagram Taichan Kating; pola transaksinya data dummy. Rincian: [`ds/README.md`](ds/README.md).
