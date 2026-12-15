# Kontrak API — Full-Stack, Gen AI, DS (T15)

Sumber kebenaran adalah kode. Dokumen ini menjelaskan aturan yang tidak terlihat dari skema saja.

| Dokumen                                  | Isi                                                              | Dibuat                   |
| ---------------------------------------- | ---------------------------------------------------------------- | ------------------------ |
| `GET /docs`                              | Docs interaktif (Scalar): coba request langsung, contoh kode     | otomatis                 |
| [`openapi.json`](./openapi.json)         | Spesifikasi OpenAPI 3 untuk generator client & Postman           | `bun run openapi:export` |
| [`api-reference.md`](./api-reference.md) | Referensi semua endpoint (parameter, body, respons, model)       | `bun run openapi:export` |
| Dokumen ini                              | Aturan lintas tim: auth, error, alur, pembayaran, definisi angka | manual                   |

| Lingkungan | Base URL                | Docs                         |
| ---------- | ----------------------- | ---------------------------- |
| Lokal      | `http://localhost:3000` | `http://localhost:3000/docs` |
| Deploy     | isi setelah T38         | `<base>/docs`                |

Semua endpoint bisnis di bawah `/v1`. Perubahan yang merusak klien (hapus field, ganti arti) = prefix baru, bukan ubah `/v1`. Versi API ada di `info.version` OpenAPI dan `GET /health`.

## Arsitektur data

- Database = skema SQL `taichan_kating_full.sql` (migrasi `apps/api/drizzle/0000_taichan_schema.sql`), dipakai bersama oleh API, layanan analytics DS (`ds/api`), dan notebook DS.
- **Semua aturan bisnis ada di fungsi SQL** (`create_order`, `create_qr_order`, `set_order_stage`, `create_payment`, `apply_payment_event`, dll.): harga dari tabel menu, stok dikurangi atomik, nomor antrean berurutan tanpa loncat, urutan tahapan dijaga trigger, pembayaran idempoten. API hanya memanggil fungsi itu (`apps/api/src/db/sql.ts`).
- **Tidak ada kolom status.** Tahapan disimpan sebagai waktu (`queued_at`, `processing_at`, `ready_at`, `completed_at`, `cancelled_at`); status diturunkan darinya.

## Aturan umum

- JSON `camelCase`. Uang = **integer rupiah**. Tanggal bisnis = `YYYY-MM-DD` **WIB**; waktu = ISO 8601 UTC.
- Satu objek → dikembalikan langsung. Daftar → `{ "data": [...] }`. Daftar berhalaman (`GET /v1/orders`) → `{ "data": [...], "meta": { page, limit, total, totalPages } }`.
- Setiap respons membawa header `x-request-id` (boleh dikirim klien untuk penelusuran).
- Klien **tidak pernah** mengirim harga, total, atau nomor antrean; semuanya dihitung database.
- POST yang tidak boleh dobel menerima header `Idempotency-Key: <uuid>` (`POST /v1/orders`, wajib di `POST /v1/qr/{token}/orders`). Kirim ulang dengan kunci sama → hasil yang sama (200), bukan data baru (201) Kunci yang dipakai ulang oleh pemanggil lain (akun/kanal/perangkat berbeda) → 409 `IDEMPOTENCY_KEY_REUSED`; buat UUID baru per pesanan.
- **Perubahan bersamaan.** `PATCH /v1/menus/{id}`, `PATCH /v1/tables/{id}`, dan `PATCH /v1/users/{id}` menerima `expectedUpdatedAt` (nilai `updatedAt` saat data dibuka). Kalau sudah diubah orang lain → 409 `STALE_STATE` dengan `details.currentUpdatedAt`; muat ulang lalu ulangi. Tanpa field ini, perubahan terakhir yang menang (perilaku lama). Untuk tahap pesanan pakai `expectedStatus`.

### Autentikasi & role

| Pemanggil             | Cara                                                    | Akses                                                                                                          |
| --------------------- | ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Owner                 | `POST /v1/auth/login` → `Authorization: Bearer <token>` | Semua                                                                                                          |
| Kasir (`cashier`)     | sama                                                    | Pesanan, tahapan, bayar, checklist, stok (baca), rekap harian, cek pembayaran                                  |
| Bot WhatsApp/Telegram | header `x-api-key: <SERVICE_API_KEY>`                   | Buat pesanan `source=whatsapp` (tanpa `payment`), QRIS `gateway` untuk pesanan WA, lihat pesanan, log pesan WA |
| Publik                | –                                                       | Menu, layar & posisi antrean, pesan via QR meja, webhook gateway                                               |

- Token berlaku `AUTH_TOKEN_TTL_HOURS` (default 12 jam). Setiap request mengecek ulang akun di database: akun dinonaktifkan, role diubah, atau password diganti **langsung** mencabut token lama.
- Login: pesan error sama untuk username/password salah; dibatasi 5 gagal per akun per 5 menit & 20 per IP per menit.
- Otorisasi dicek **sebelum** validasi body: klien tanpa hak selalu mendapat 401/403, bukan 422.
- `AUTH_REQUIRED=false` hanya untuk dev lokal dan ditolak saat `NODE_ENV=production`.

### Error

```json
{
  "error": {
    "code": "STALE_STATE",
    "message": "Pesanan sudah diubah pengguna lain (tahap sekarang: processing)",
    "requestId": "…"
  }
}
```

Klien bercabang dengan `code` dan menampilkan `message` (Bahasa Indonesia). `details` opsional.

| HTTP | `code`                                                                                                                              | Kapan                                                                                                                                   |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| 400  | `BAD_REQUEST`                                                                                                                       | Body bukan JSON / webhook tanpa `orderReference`                                                                                        |
| 401  | `UNAUTHORIZED`, `INVALID_CREDENTIALS`                                                                                               | Belum login / token tidak berlaku / login salah                                                                                         |
| 403  | `FORBIDDEN`                                                                                                                         | Role tidak punya akses (bot hanya `source=whatsapp`)                                                                                    |
| 404  | `NOT_FOUND`, `TABLE_NOT_FOUND`                                                                                                      | Data/route tidak ada; QR meja tidak valid/nonaktif                                                                                      |
| 409  | `RULE_VIOLATION`                                                                                                                    | Aturan tahapan/stok dari database (pesan menjelaskan, mis. "Pesanan belum lunas, tidak bisa diselesaikan", "Stok Nasi tidak mencukupi") |
| 409  | `STALE_STATE`                                                                                                                       | `expectedStatus`/`expectedUpdatedAt` tidak cocok: data sudah diubah orang lain                                                          |
| 409  | `IDEMPOTENCY_KEY_REUSED`, `STOCK_BELOW_SOLD`, `LAST_OWNER`                                                                          | Kunci idempoten milik pemanggil lain; stok awal di bawah porsi terjual; owner aktif terakhir tidak boleh diturunkan/dinonaktifkan       |
| 409  | `CONFLICT`, `ALREADY_PAID`, `USERNAME_TAKEN`, `MENU_EXISTS`, `TABLE_EXISTS`, `NOT_TAKEAWAY`, `SELF_LOCKOUT`, `NOT_AWAITING_PAYMENT` | Bentrok data                                                                                                                            |
| 413  | `PAYLOAD_TOO_LARGE`                                                                                                                 | Webhook > 64 KB                                                                                                                         |
| 422  | `VALIDATION`                                                                                                                        | Body/query/param tidak sesuai skema. `details = [{ path, message }]`                                                                    |
| 422  | `INVALID_INPUT`, `WHATSAPP_REQUIRED`, `REASON_REQUIRED`, `INVALID_RANGE`, `RANGE_TOO_LONG`, `WRONG_PASSWORD`                        | Input ditolak aturan bisnis                                                                                                             |
| 429  | `RATE_LIMITED`                                                                                                                      | Terlalu sering. Header `retry-after` (detik)                                                                                            |
| 502  | `GATEWAY_ERROR`, `GATEWAY_UNREACHABLE`, `GATEWAY_BAD_RESPONSE`                                                                      | Ngonlenin gagal/tidak bisa dihubungi                                                                                                    |
| 503  | `GATEWAY_NOT_CONFIGURED`, `RETRY`, `TIMEOUT`                                                                                        | Konfigurasi gateway belum ada / DB sibuk                                                                                                |
| 500  | `INTERNAL`                                                                                                                          | Bug server (sebutkan `requestId` saat lapor)                                                                                            |

## Pesanan

### Status

```text
QR meja:      awaiting_payment ──(lunas)──► queued ─► processing ─► ready ─► completed
Kasir / bot:  queued (langsung dapat nomor) ─► processing ─► ready ─► completed
Batal:        dari awaiting_payment / queued / processing, hanya kalau BELUM lunas, wajib alasan
```

- Ubah tahap: `POST /v1/orders/{id}/stage { stage, expectedStatus?, reason? }` dengan `stage` ∈ `processing | ready | completed | cancelled`. Klik ulang tahap yang sama aman (tidak mengubah apa-apa).
- `completed` butuh pembayaran lunas. Pesanan yang sudah `ready` tidak bisa dibatalkan.
- Kirim `expectedStatus` (status yang terlihat di layar) supaya dua karyawan tidak saling menimpa → 409 `STALE_STATE`.

### Membuat pesanan (kasir & bot)

```jsonc
// POST /v1/orders            Authorization: Bearer …   Idempotency-Key: 3f0c…
{
  "customerName": "Budi",
  "source": "cashier", // cashier | whatsapp (QR meja lewat /v1/qr)
  "type": "takeaway", // dine_in | takeaway | gojek_pickup
  "items": [
    {
      "menuId": "01a036dd-3998-73b8-a687-7991815ef6d1",
      "quantity": 2,
      "note": "pedas, sambal pisah",
    },
    { "menuName": "Jeruk", "quantity": 1 }, // bot boleh pakai nama menu persis
  ],
  "customerWa": "6281234567890", // wajib kalau source = whatsapp
  "payment": { "method": "cash" }, // opsional, staf saja (bot → 403): langsung lunas (cash | qris_manual)
}
// 201 → Order lengkap: queueNumber, status, totalAmount, items (harga snapshot), payments, condiments
```

Pesanan `takeaway`/`gojek_pickup` otomatis mendapat checklist pelengkap aktif (`condiments`), dicentang lewat `PATCH /v1/orders/{id}/condiments/{condimentId} { packed }`.

### Pembayaran

| Metode                            | Cara                                                                                                                   | Lunas                         |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ----------------------------- |
| `cash`, `qris_manual`             | `POST /v1/orders/{id}/payments { method }` atau `payment` saat membuat pesanan                                         | Langsung (dikonfirmasi kasir) |
| `gateway` (QRIS online Ngonlenin) | `POST /v1/orders/{id}/payments { method: "gateway" }` (staf, atau bot untuk pesanan WhatsApp) atau otomatis di QR meja | Setelah dikonfirmasi gateway  |

Nominal selalu = total pesanan. `POST …/payments { method: "gateway" }` yang dikirim berkali-kali (klik dobel, retry, kasir + pembeli) mengembalikan **QRIS yang sama** selama masih menunggu dan berlaku > 1 menit; QRIS baru hanya dibuat kalau yang lama kedaluwarsa/gagal. Pembayaran tunai/QRIS manual dobel → yang pertama lunas, sisanya 409 `ALREADY_PAID`. Maksimal satu pembayaran lunas per pesanan; pembayaran ganda/terlambat untuk pesanan yang batal atau sudah lunas ditandai `refund_required` dan muncul di `GET /v1/payments/issues` (owner menandai selesai lewat `POST /v1/payments/{id}/refund`).

## QR meja (pesan mandiri, tanpa login)

1. Pembeli scan QR → web membuka `/qr/<qrToken>` → `GET /v1/qr/{qrToken}` (meja + menu).
2. Web membuat `x-guest-token` (UUID, simpan di `localStorage`) dan `Idempotency-Key` baru per tombol "Pesan".
3. `POST /v1/qr/{qrToken}/orders` → pesanan `awaiting_payment` + `payment.qrContent` (render jadi QRIS) / `paymentUrl`.
4. Setelah lunas, pesanan otomatis dapat nomor antrean (urutan = urutan bayar). Pantau lewat `GET /v1/queue/orders/{id}` atau `GET /v1/qr/orders` (header `x-guest-token`).
5. QRIS kedaluwarsa → `POST /v1/qr/orders/{id}/payment` (hanya perangkat pemilik).

Pengaman: token QR acak 32 hex (owner bisa `rotate-qr` kalau foto QR disalahgunakan), maksimal `QR_MAX_PENDING_PER_TABLE` pesanan belum dibayar per meja, pesanan tak dibayar dibatalkan otomatis setelah `QR_CHECKOUT_TTL_MINUTES`, rate limit per IP & per meja.

## Payment gateway Ngonlenin & webhook

Referensi: <https://api.ngonlenin.id/docs>. API memakai endpoint merchant (`Authorization: Bearer NGONLENIN_API_KEY`):

| Aksi       | Endpoint Ngonlenin                                                                                                                                         |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Buat QRIS  | `POST /merchants/{NGONLENIN_MERCHANT_ID}/external/payments/` body `{ orderReference, amount: "23000", method: "qris", customer: { name, email, phone? } }` |
| Cek status | `GET /merchants/{NGONLENIN_MERCHANT_ID}/external/payments/{orderReference}`                                                                                |

`orderReference` = `payments.payment_id` kita (dibuat di database **sebelum** memanggil Ngonlenin, jadi webhook secepat apa pun selalu menemukan barisnya).

**Setup webhook:** dashboard Ngonlenin → Webhooks → Endpoints → URL `https://<api>/v1/webhooks/ngonlenin`, event `payment.paid` dan `payment.expired`. Simpan secret ke `NGONLENIN_WEBHOOK_SECRET`. Saat rotasi secret (24 jam), isi secret baru di `NGONLENIN_WEBHOOK_SECRET_NEXT`; header `x-ngonlenin-signature-next` ikut diterima.

**Keamanan webhook (berlapis):**

1. Tanda tangan HMAC-SHA256 `x-ngonlenin-signature` diverifikasi dengan perbandingan waktu-konstan (format hex/base64, `sha256=`, atau `t=…,v1=…` dengan toleransi 5 menit).
2. **Status lunas tidak pernah diambil dari isi webhook.** Webhook hanya pemicu; API selalu menanyakan status ke `GET …/external/payments/{orderReference}` dengan API key merchant, lalu menerapkannya. Webhook palsu tidak bisa membuat pesanan lunas.
3. Hanya `orderReference` milik pembayaran gateway kita yang diproses; ref asing dan tanda tangan salah dicatat (`GET /v1/payments/issues`), tidak mengubah apa pun, dan tidak memicu panggilan keluar.
4. Penerapan lewat fungsi SQL `apply_payment_event`: idempoten (webhook dobel / retry diproses sekali), nominal dicek (`amount_mismatch` tidak diterapkan), urutan terbalik (`expired` setelah `paid`) tidak menimpa, bayar setelah batal → `refund_required`.
5. Payload maks 64 KB, rate limit per IP, balasan 200 untuk event yang diterima (termasuk duplikat), 503 kalau Ngonlenin tidak bisa dihubungi (Ngonlenin mengirim ulang).

**Cadangan:** job tiap 60 detik membatalkan checkout QR basi dan mengecek ulang QRIS yang masih menunggu; kasir bisa menekan "Cek pembayaran" (`POST /v1/payments/{id}/sync`).

**Dev:** `PAYMENT_PROVIDER=mock` membuat QRIS palsu dan route `POST /v1/payments/mock/{ref}/pay` untuk simulasi bayar. Provider mock ditolak di production.

## Definisi angka

Dipakai sama persis oleh `GET /v1/reports/*`, view SQL `v_daily_sales` / `v_menu_sales_daily`, layanan analytics `ds/api`, dan notebook DS. Test API memastikan hasil endpoint sama dengan view di 2.600 pesanan dummy.

| Angka               | Definisi                                                                                                         |
| ------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Transaksi           | Pesanan `cancelled_at` kosong **dan** punya pembayaran `paid_at` terisi yang tidak `refund_required`             |
| Omzet               | Σ `payments.amount` transaksi                                                                                    |
| Rata-rata transaksi | Omzet ÷ transaksi (dibulatkan)                                                                                   |
| Porsi menu          | Σ `order_items.quantity` dari transaksi                                                                          |
| Tanggal / jam       | `business_date` (WIB) / jam WIB dari `created_at`                                                                |
| Pertumbuhan omzet   | (omzet periode − omzet periode sebelumnya yang sama panjang) ÷ omzet sebelumnya × 100; `null` kalau sebelumnya 0 |

Menunggu bayar dan batal ditampilkan terpisah (`awaitingPaymentOrders`, `cancelledOrders`), tidak masuk omzet.

## Data

- Skema & fungsi: `apps/api/drizzle/*.sql`. Seed: `apps/api/seed/01_master.sql` (kategori, 14 menu, pelengkap, 8 meja, akun uji) dan `02_dummy.sql` (2.600 pesanan dummy 1 Sep – 23 Nov 2026). `bun run db:seed` hanya memuat dummy kalau tabel `orders` kosong; `--master-only` untuk production.
- Akun uji seed: `owner`, `kasir1`, `kasir2`, password `kating123` — **hanya dev/demo**, ganti sebelum dipakai sungguhan.
- Analitik lanjutan (insight, matriks menu, perkiraan omzet, dll.): layanan `ds/api`, lihat [`ds/api/README.md`](../ds/api/README.md).

## Bot WhatsApp / Telegram (T35)

Bot adalah klien biasa dari API ini dengan `x-api-key`. Bot **tidak** menulis ke database langsung. Kode: [`bot/`](../bot/README.md).

```text
chat pembeli ─▶ bot ─▶ layanan AI (/v1/intent, /v1/extract-order)
                 │
                 └─▶ API: GET /v1/menus, POST /v1/orders (source=whatsapp), GET /v1/orders/{id},
                          POST /v1/orders/{id}/payments (gateway), GET /v1/queue/orders/{id},
                          POST /v1/wa/messages (log + intent)
```

1. Ambil menu aktif dari `GET /v1/menus` (cache ±5 menit), kirim ke layanan AI sebagai katalog.
2. Intent pesan → ekstrak item → ringkasan ke pembeli → setelah konfirmasi, `POST /v1/orders` dengan `source: "whatsapp"`, `customerWa`, dan `Idempotency-Key`. Item boleh memakai `menuName`.
3. Balas nomor antrean dan link `https://<web>/antrean?order=<id>`.
4. Menu tidak ditemukan → 422 `INVALID_INPUT` dengan nama menunya di `message`.
5. Pembayaran (opsional): `POST /v1/orders/{id}/payments { method: "gateway" }` dengan `x-api-key` → QRIS online (`qrContent`/`paymentUrl`), dirender bot jadi gambar. Dipanggil ulang selama masih menunggu → QRIS yang sama. Lunas hanya dari konfirmasi gateway; status dibaca lewat `GET /v1/orders/{id}`. Bot ditolak 403 untuk `cash`/`qris_manual`, untuk pesanan non-WhatsApp, dan untuk field `payment` di `POST /v1/orders`.
6. Catat pesan masuk/keluar ke `POST /v1/wa/messages` (idempoten per `waMessageId`). Intent: `ask_menu | place_order | check_queue | other`.

## Layanan AI (`ai/`, T30–T31)

> **Catatan migrasi API v2:** skema layanan AI di bawah masih memakai nilai lama (`type: "bungkus"`, id menu `M04`). Sampai `ai/` diperbarui, bot memetakan hasilnya ke kode API v2 (`takeaway`, `dine_in`, `gojek_pickup`) dan memakai `menuName` / UUID dari `GET /v1/menus`.

FastAPI terpisah, port `8000`. Spesifikasi otomatis di `/docs` (Swagger) dan `/openapi.json`. Skema Pydantic ada di `ai/app/schemas.py`.

| Method | Path                | Isi                                                     |
| ------ | ------------------- | ------------------------------------------------------- |
| GET    | `/health`           | `{ status, modelLoaded }`. 503 kalau model belum dimuat |
| POST   | `/v1/intent`        | Klasifikasi pesan chat                                  |
| POST   | `/v1/extract-order` | Ubah chat jadi draf `OrderCreate`                       |

```jsonc
// POST /v1/intent
{ "text": "kak taichan crispy 2 pedes ya, bungkus" }
// 200
{ "intent": "pesan", "confidence": 0.93, "outOfScope": false }
```

Intent awal: `pesan`, `tanya_menu`, `tanya_harga`, `tanya_jam_buka`, `cek_antrean`, `sapaan`, `di_luar_konteks`. Label final mengikuti dataset T24. Kalau `outOfScope = true`, bot menolak dengan sopan (syarat checklist: minimal 10 pertanyaan uji di luar konteks).

```jsonc
// POST /v1/extract-order
{
  "text": "kak taichan crispy 2 pedes ya, bungkus",
  "menus": [{ "id": "M04", "name": "Taichan Crispy", "category": "sate" }]
}
// 200 — bentuknya sengaja sama dengan body POST /v1/orders
{
  "order": {
    "type": "bungkus",
    "items": [{ "menuId": "M04", "quantity": 2, "spiceLevel": "pedas" }]
  },
  "unmatched": [],
  "confidence": 0.88
}
```

Field tambahan T31 (aditif): `outOfScope` (boolean, default `false`; `true` = bot menolak dengan sopan, `order` selalu `null`) dan `engine` (`gemini` atau `rules`). Kalau Gemini gagal/kuota habis, layanan memakai ekstraktor aturan, jadi respons tetap `200`.

Aturan:

- Layanan AI tidak memanggil API pesanan; bot yang memanggil setelah pembeli konfirmasi.
- Error memakai bentuk yang sama: `{ "error": { "code", "message", "details"? } }`.
- Sesuai Playbook: model utama (intent) dilatih tim sendiri dari data DS, bukan model siap pakai atau API ChatGPT/LLM pihak ketiga. Gemini hanya dipakai sebagai fitur tambahan generatif untuk ekstraksi pesanan (T31), dengan cadangan aturan.

## Klien yang dibuat dari kontrak

| Bahasa               | Cara                                                                                                                        |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| TypeScript           | Eden Treaty `treaty<App>(url)` (`import type { App } from '@taichan/api'`), atau `npx openapi-typescript docs/openapi.json` |
| Python (bot, AI, DS) | `openapi-python-client generate --path docs/openapi.json`                                                                   |
| Manual / Postman     | Import `docs/openapi.json`, atau coba langsung di `GET /docs`                                                               |
