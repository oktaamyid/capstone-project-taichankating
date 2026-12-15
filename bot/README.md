# Bot WhatsApp / Telegram (`bot/`, T26)

Bot pemesanan Taichan Kating. Menerima chat pembeli lewat **WhatsApp Cloud API** (nomor uji), memanggil layanan AI (`ai/`), lalu membuat pesanan di API utama. **Telegram** tersedia sebagai kanal cadangan dengan alur yang sama (risiko di Project Plan). FastAPI, Python 3.11+.

Kontrak: [`docs/api-contract.md#bot-telegram--whatsapp-t35`](../docs/api-contract.md#bot-telegram--whatsapp-t35).

```text
WhatsApp / Telegram ─► bot (webhook) ─► ai/ POST /v1/intent
                                       └► ai/ POST /v1/extract-order (Gemini + cadangan aturan)
                         │
                         └► API utama (x-api-key): GET /v1/menus, POST /v1/orders (Idempotency-Key),
                            GET /v1/queue/orders/{id}, POST /v1/wa/messages (log + intent),
                            GET /v1/orders/{id} (payments[] → QRIS)
                         └► API utama (akun kasir bot, opsional): POST /v1/orders/{id}/payments
                            (BACKEND_MODE=mock: tiruan di memori, belum butuh API/DB)
```

## Alur percakapan

| Pesan pembeli                                 | Balasan                                                                                              |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Sapaan (`halo min`)                           | Salam + contoh cara pesan                                                                            |
| `menu`, tanya menu/harga                      | Daftar menu + harga dari `GET /v1/menus`                                                             |
| Tanya jam buka                                | 18.00–23.59 WIB                                                                                      |
| Pesanan (`crispy 2 pedes, es teh 2, bungkus`) | Ringkasan item, level pedas, jenis pesanan, perkiraan total, minta balas **YA** / **BATAL**          |
| `YA`                                          | `POST /v1/orders` (`source: whatsapp`), balas nomor antrean, kode, total, link `/antrean?order=<id>` |
| `cek antrean`                                 | Status + jumlah pesanan di depan (`GET /v1/queue/{id}`)                                              |
| `bayar`                                       | Gambar QRIS pesanan terakhir, atau "sudah lunas" / "bayar di kasir"                                  |
| Menu tidak ada (`bakso urat`)                 | "Maaf, _bakso urat_ tidak ada di menu kami"                                                          |
| Di luar konteks                               | Ditolak dengan sopan (intent `di_luar_konteks` **atau** Gemini `outOfScope`)                         |
| Gambar/stiker/voice note                      | "Hanya bisa membaca pesan teks"                                                                      |

Draf pesanan kedaluwarsa setelah 20 menit (`PENDING_TTL_S`), jadi "ok" yang dikirim belakangan tidak membuat pesanan. Pesan dari satu chat diproses berurutan, jadi "ya" dua kali tidak membuat pesanan dobel.

Kalau layanan AI mati: pesan error yang jelas. Kalau API utama mati saat konfirmasi: pesanan tetap disimpan sebagai draf, pembeli bisa balas **YA** lagi.

Nama di antrean memakai `WA ••1234` (4 digit terakhir), bukan nama profil/nomor lengkap, supaya tidak menyimpan data pribadi.

## Menjalankan lokal

```bash
# Terminal 1: layanan AI
cd ai && uvicorn app.main:app --port 8000

# Terminal 2: bot
cd bot
python -m venv .venv && . .venv/bin/activate      # Windows: .venv\Scripts\activate
pip install -r requirements-dev.txt
cp .env.example .env                               # isi token (lihat di bawah)
uvicorn app.main:app --reload --port 8080 --env-file .env
pytest && ruff check .
```

Meta butuh URL **HTTPS publik** untuk webhook. Untuk lokal pakai tunnel, mis. `cloudflared tunnel --url http://localhost:8080` atau `ngrok http 8080`, lalu pakai URL-nya + `/webhook/whatsapp`.

## Setup WhatsApp Cloud API (dikerjakan sendiri, sekali)

1. Masuk [developers.facebook.com](https://developers.facebook.com) dengan akun Facebook, daftar sebagai developer.
2. **Create App** → use case **"Connect with customers through WhatsApp"** (tipe Business). Kalau diminta, buat/ pilih Business Portfolio.
3. Menu **WhatsApp → API Setup**:
   - Salin **Phone number ID** nomor uji → `WA_PHONE_NUMBER_ID`.
   - Klik **Generate access token** → `WA_ACCESS_TOKEN` (berlaku 24 jam; untuk demo buat token permanen lewat _System User_ di Business Settings).
   - Di **To**, tambahkan nomor HP penerima uji (maks. 5) dan verifikasi kodenya. Nomor yang belum ditambahkan tidak akan menerima balasan (error `131030`).
4. **App settings → Basic** → salin **App secret** → `WA_APP_SECRET`.
5. Buat string acak sendiri untuk `WA_VERIFY_TOKEN`.
6. Webhook menolak semua POST (401) kalau `WA_APP_SECRET` kosong. Untuk uji lokal tanpa secret, set `WA_SKIP_SIGNATURE=1` (jangan di deploy).
7. Jalankan bot + tunnel, lalu di **WhatsApp → Configuration → Webhook**:
   - Callback URL: `https://<url-tunnel-atau-deploy>/webhook/whatsapp`
   - Verify token: sama dengan `WA_VERIFY_TOKEN` → **Verify and save**.
   - **Webhook fields** → subscribe **messages**.
8. Kirim chat dari HP yang sudah didaftarkan ke nomor uji. Balasan muncul dalam beberapa detik.

Catatan kuota nomor uji: gratis, penerima maks. 5 nomor terdaftar; bot hanya membalas pesan pembeli (dalam jendela 24 jam), jadi tidak perlu template pesan.

## Cadangan: Telegram

1. Chat [@BotFather](https://t.me/BotFather) → `/newbot` → salin token → `TG_BOT_TOKEN`.
2. Paling mudah tanpa URL publik: `cd bot && set -a && . ./.env && set +a && python -m app.telegram_poll`.
3. Atau webhook: isi `TG_WEBHOOK_SECRET`, lalu panggil
   `https://api.telegram.org/bot<TOKEN>/setWebhook?url=https://<url>/webhook/telegram&secret_token=<TG_WEBHOOK_SECRET>`.

## Env

Lihat [`.env.example`](.env.example). Semua token/secret hanya di `.env` lokal atau env platform deploy, **tidak pernah** di-commit.

| Env                                 | Default                 | Isi                                                                              |
| ----------------------------------- | ----------------------- | -------------------------------------------------------------------------------- |
| `AI_URL`                            | `http://localhost:8000` | Layanan `ai/`                                                                    |
| `API_URL`                           | `http://localhost:3000` | API utama                                                                        |
| `BACKEND_MODE`                      | `mock`                  | `mock` (memori) atau `http` (API utama, integrasi T35)                           |
| `SERVICE_API_KEY`                   |                         | Sama dengan `SERVICE_API_KEY` API utama (header `x-api-key`), wajib untuk `http` |
| `BOT_PAYMENT`                       | `kasir`                 | `kasir` = bayar di kasir; `qris` = bot kirim gambar QRIS setelah pesanan dibuat  |
| `BOT_CASHIER_USERNAME`, `_PASSWORD` |                         | Akun kasir khusus bot untuk membuat QRIS online (mode `qris`)                    |
| `API_ACCEPTS_TELEGRAM`              | `0`                     | `1` setelah API menerima `source: telegram`                                      |
| `WA_LOG`                            | `1`                     | `0` = jangan catat pesan ke `POST /v1/wa/messages`                               |
| `WEB_URL`                           | `http://localhost:4321` | Untuk link cek antrean                                                           |
| `AI_TIMEOUT_S`                      | `20`                    | Timeout ke `ai/`, harus > `GEMINI_TIMEOUT_S`                                     |
| `PENDING_TTL_S`                     | `1200`                  | Umur draf pesanan sebelum kedaluwarsa                                            |
| `WA_*`                              |                         | Lihat setup WhatsApp                                                             |
| `TG_BOT_TOKEN`, `TG_WEBHOOK_SECRET` |                         | Telegram                                                                         |

## Integrasi API v2 (T35)

`BACKEND_MODE=http` memakai API utama v2 (`apps/api`) dan sudah diuji ke API yang berjalan (Postgres + seed master):

| Bot                                                | API v2                                                                                                                                                                                         |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ambil menu                                         | `GET /v1/menus` → `data[]`; kategori `Taichan/Minuman/Karbo/Tambahan` dipetakan ke `sate/minuman/pelengkap/add_on` untuk layanan AI                                                            |
| Konfirmasi YA                                      | `POST /v1/orders` dengan `x-api-key`, `Idempotency-Key` = id draf, `source: whatsapp`, `customerWa`, `type` `dine_in/takeaway/gojek_pickup`. Level pedas & sambal dipisah masuk `items[].note` |
| Balas YA lagi setelah API timeout                  | Idempotency-Key sama → API mengembalikan pesanan yang sama, tidak dobel                                                                                                                        |
| Cek antrean                                        | `GET /v1/queue/orders/{id}` (status `queued/processing/ready/...`, `ordersAhead`)                                                                                                              |
| Riwayat chat                                       | `POST /v1/wa/messages` untuk pesan masuk (intent `place_order/ask_menu/check_queue/other` + confidence, `orderId` kalau ada) dan balasan keluar. Matikan dengan `WA_LOG=0`                     |
| Ditolak aturan bisnis (menu/stok/validasi)         | `message` dari API (Bahasa Indonesia) ditampilkan ke pembeli, draf dibuang                                                                                                                     |
| API mati / 5xx / 401-403 (`SERVICE_API_KEY` salah) | Draf disimpan, pembeli bisa balas YA lagi                                                                                                                                                      |

Menjalankan API lokal **tanpa Docker**: API hanya butuh PostgreSQL (versi 16/17). Pakai Postgres yang di-install biasa (Windows: installer EDB dari postgresql.org) atau database gratis Supabase/Neon, isi `DATABASE_URL` di `.env` root, lalu `bun run db:migrate && bun run db:seed -- --master-only && bun run dev`. Isi `SERVICE_API_KEY` yang sama di `.env` root (API) dan `bot/.env`.

### Pembayaran QRIS

Pesanan dari bot langsung dapat nomor antrean, tapi **belum punya baris pembayaran** (`payments: []`). QRIS online dibuat lewat `POST /v1/orders/{id}/payments` `{"method": "gateway"}`, yang hanya boleh untuk owner/kasir. Dua alur (saran backend):

1. **Bot pakai akun kasir** (`BOT_PAYMENT=qris` + `BOT_CASHIER_USERNAME/PASSWORD`): setelah YA, bot login (`POST /v1/auth/login`, token disimpan, login ulang saat 401), membuat QRIS, lalu `GET /v1/orders/{id}` dan mengirim `payments[].qrContent` sebagai **gambar QR PNG** (WhatsApp: upload `POST /{phone-number-id}/media` lalu kirim `image`; Telegram: `sendPhoto`). `paymentUrl` ikut di caption kalau ada.
2. **Kasir yang membuat QRIS** dari dasbor (`BOT_PAYMENT=kasir`): pembeli ketik `bayar`, bot membaca `GET /v1/orders/{id}` (cukup `x-api-key`) dan mengirim QRIS yang masih berlaku.

QRIS yang masih pending dipakai ulang (API juga idempoten), pesanan lunas dibalas "sudah lunas". Diuji ke API lokal dengan provider `mock` (`PAYMENT_PROVIDER=mock`, akun seed `kasir1`) dan `POST /v1/payments/mock/{ref}/pay`.

Belum bisa / perlu keputusan tim:

- **Telegram belum punya `source` sendiri:** sesuai saran backend, bot meminta nomor WA pembeli (ketik `0812...` atau tombol **Bagikan nomor** Telegram, hanya nomor milik pengirim), lalu mengirim pesanan sebagai `source: whatsapp` + `customerWa` dengan catatan `[via Telegram]`. Akibatnya laporan per kanal menghitungnya sebagai WhatsApp. Setelah API menerima `source: telegram`, set `API_ACCEPTS_TELEGRAM=1`.
- State percakapan (draf, pesanan terakhir) masih di memori bot dan hilang saat restart.
- Deploy (Render, Docker: `bot/Dockerfile`).
