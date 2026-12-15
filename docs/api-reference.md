# Taichan Kating API — Referensi Endpoint

> **Dibuat otomatis** dari kode oleh `bun run openapi:export` (versi 2.0.0). Jangan edit manual.
> Docs interaktif: `GET /docs` (Scalar), spesifikasi mesin: [`openapi.json`](./openapi.json),
> aturan lintas tim: [`api-contract.md`](./api-contract.md).

API kasir, antrean, pembayaran, dan laporan **Taichan Kating** (warung sate taichan, Dramaga, Bogor).

### Konvensi
- Base path `/v1`. JSON `camelCase`. Uang = integer rupiah. Tanggal bisnis = `YYYY-MM-DD` WIB,
  waktu = ISO 8601 UTC.
- Satu objek → dikembalikan langsung. Daftar → `{ "data": [...] }`, berhalaman → `{ "data", "meta": { page, limit, total, totalPages } }`.
- Error selalu `{ "error": { "code", "message", "details"?, "requestId" } }`. Bercabang dengan `code`,
  tampilkan `message` (Bahasa Indonesia). Header `x-request-id` ada di setiap respons.
- Status pesanan **diturunkan** dari kolom tahapan (`queuedAt`, `processingAt`, `readyAt`, `completedAt`,
  `cancelledAt`): `awaiting_payment → queued → processing → ready → completed`, atau `cancelled`.
- Semua aturan bisnis (harga, stok, nomor antrean, urutan tahapan, pembayaran) dijalankan fungsi SQL
  yang atomik di database; klien tidak pernah mengirim harga atau total.
- POST yang tidak boleh dobel menerima header `Idempotency-Key` (UUID).

### Autentikasi
- Karyawan: `POST /v1/auth/login` → `Authorization: Bearer <token>`. Role `owner` atau `cashier`.
- Bot WhatsApp/Telegram: header `x-api-key` (hak terbatas, lihat keterangan tiap endpoint).
- Publik tanpa login: menu, layar & posisi antrean, pesan via QR meja, webhook gateway.
- Batas laju: login, QR meja, dan webhook dibatasi per IP (429 + header `retry-after`).

## Daftar endpoint

| Method | Path | Ringkasan | Akses |
| --- | --- | --- | --- |
| `GET` | `/health` | [Cek kesehatan API dan koneksi database (healthcheck deploy)](#gethealth) | publik |
| `POST` | `/v1/auth/login` | [Login karyawan](#login) | publik |
| `GET` | `/v1/auth/me` | [Profil akun yang sedang login](#getme) | login |
| `POST` | `/v1/auth/change-password` | [Ganti password sendiri](#changepassword) | login |
| `GET` | `/v1/users` | [Daftar akun karyawan](#listusers) | login |
| `POST` | `/v1/users` | [Tambah akun karyawan](#createuser) | login |
| `PATCH` | `/v1/users/{id}` | [Ubah nama, role, status aktif, atau reset password akun](#updateuser) | login |
| `GET` | `/v1/menus` | [Daftar menu & harga](#listmenus) | publik |
| `POST` | `/v1/menus` | [Tambah menu](#createmenu) | login |
| `PATCH` | `/v1/menus/{id}` | [Ubah nama, kategori, harga, atau status jual menu](#updatemenu) | login |
| `GET` | `/v1/menu-categories` | [Daftar kategori menu](#listmenucategories) | publik |
| `POST` | `/v1/menu-categories` | [Tambah kategori menu](#createmenucategory) | login |
| `GET` | `/v1/condiments` | [Master pelengkap bungkus (sambal, jeruk nipis, …)](#listcondiments) | login |
| `POST` | `/v1/condiments` | [Tambah pelengkap](#createcondiment) | login |
| `PATCH` | `/v1/condiments/{id}` | [Ubah atau nonaktifkan pelengkap](#updatecondiment) | login |
| `GET` | `/v1/orders` | [Daftar pesanan per tanggal bisnis (urut nomor antrean)](#listorders) | login |
| `POST` | `/v1/orders` | [Buat pesanan kasir / WhatsApp dan ambil nomor antrean](#createorder) | login / API key bot |
| `GET` | `/v1/orders/{id}` | [Detail pesanan](#getorder) | login / API key bot |
| `POST` | `/v1/orders/{id}/stage` | [Majukan tahap pesanan (diproses / siap / selesai / batal)](#setorderstage) | login |
| `POST` | `/v1/orders/{id}/payments` | [Catat pembayaran pesanan (tunai, QRIS kasir, atau QRIS online)](#createorderpayment) | login / API key bot |
| `PATCH` | `/v1/orders/{id}/condiments/{condimentId}` | [Centang pelengkap yang sudah dimasukkan ke kantong (bungkus/pick-up)](#toggleordercondiment) | login |
| `GET` | `/v1/queue/board` | [Layar antrean publik](#getqueueboard) | publik |
| `GET` | `/v1/queue/orders/{id}` | [Posisi antrean pembeli (link/QR struk)](#getqueueposition) | publik |
| `GET` | `/v1/qr/{qrToken}` | [Buka QR meja: info meja + menu aktif](#getqrmenu) | publik |
| `POST` | `/v1/qr/{qrToken}/orders` | [Pesan mandiri dari QR meja (wajib bayar QRIS dulu)](#createqrorder) | publik |
| `GET` | `/v1/qr/orders` | ["Pesanan saya" di HP pembeli (hari ini)](#listguestorders) | publik |
| `POST` | `/v1/qr/orders/{id}/payment` | [Minta QRIS baru kalau yang lama kedaluwarsa](#renewguestpayment) | publik |
| `POST` | `/v1/payments/{id}/sync` | [Cek ulang status pembayaran QRIS online ke Ngonlenin](#syncpayment) | login |
| `POST` | `/v1/payments/{id}/refund` | [Tandai dana "perlu refund" sudah dikembalikan ke pembeli](#markpaymentrefunded) | login |
| `GET` | `/v1/payments/issues` | [Masalah pembayaran yang perlu dicek owner](#listpaymentissues) | login |
| `POST` | `/v1/payments/mock/{ref}/pay` | [[DEV] Simulasikan pembeli membayar QRIS mock](#simulatemockpayment) | publik |
| `POST` | `/v1/webhooks/ngonlenin` | [Webhook pembayaran Ngonlenin (payment.paid, payment.expired)](#receivengonleninwebhook) | publik |
| `GET` | `/v1/tables` | [Daftar meja](#listtables) | login |
| `POST` | `/v1/tables` | [Tambah meja (token QR dibuat otomatis)](#createtable) | login |
| `PATCH` | `/v1/tables/{id}` | [Ubah kursi atau aktif/nonaktifkan meja](#updatetable) | login |
| `POST` | `/v1/tables/{id}/rotate-qr` | [Ganti token QR meja (QR lama langsung tidak berlaku)](#rotatetableqr) | login |
| `GET` | `/v1/stocks/{date}` | [Stok harian semua menu aktif](#getstocks) | login |
| `PUT` | `/v1/stocks/{date}` | [Atur stok awal menu untuk satu tanggal](#setstocks) | login |
| `DELETE` | `/v1/stocks/{date}/{menuId}` | [Hapus batas stok menu (jadi tidak dibatasi)](#removestock) | login |
| `GET` | `/v1/reports/daily` | [Rekap penjualan harian (T36)](#getdailyreport) | login |
| `GET` | `/v1/reports/summary` | [Ringkasan dasbor penjualan (T37)](#getsalessummary) | login |
| `POST` | `/v1/wa/messages` | [Catat pesan WhatsApp masuk/keluar + intent (bot)](#logwamessage) | login / API key bot |
| `GET` | `/v1/wa/messages` | [Riwayat pesan WhatsApp (terbaru dulu)](#listwamessages) | login |

## Sistem

### getHealth

`GET /health` — **Cek kesehatan API dan koneksi database (healthcheck deploy)**

**Respons**

| Status | Isi |
| --- | --- |
| 200 | object |
| 503 | object |

## Auth

### login

`POST /v1/auth/login` — **Login karyawan**

Mengembalikan token Bearer (berlaku `AUTH_TOKEN_TTL_HOURS`). Dibatasi 5 percobaan gagal per akun per 5 menit dan 20 per IP per menit. Pesan error sama untuk username/password salah.

**Body**

| Field | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- |
| `username` | string | ya |  |
| `password` | string | ya |  |

**Respons**

| Status | Isi |
| --- | --- |
| 200 | LoginResult |
| 401 | ApiError |
| 422 | ApiError |
| 429 | ApiError |

### getMe

`GET /v1/auth/me` — **Profil akun yang sedang login**

**Respons**

| Status | Isi |
| --- | --- |
| 200 | User |
| 401 | ApiError |
| 403 | ApiError |

### changePassword

`POST /v1/auth/change-password` — **Ganti password sendiri**

Semua token lama otomatis tidak berlaku; login ulang setelah ini.

**Body**

| Field | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- |
| `currentPassword` | string | ya |  |
| `newPassword` | string | ya | Minimal 8 karakter (maks 72, batas bcrypt) |

**Respons**

| Status | Isi |
| --- | --- |
| 204 | Response for status 204 |
| 401 | ApiError |
| 403 | ApiError |
| 409 | ApiError |
| 422 | ApiError |

## Pengguna

### listUsers

`GET /v1/users` — **Daftar akun karyawan**

**Akses:** owner.

**Respons**

| Status | Isi |
| --- | --- |
| 200 | UserList |
| 401 | ApiError |
| 403 | ApiError |

### createUser

`POST /v1/users` — **Tambah akun karyawan**

**Akses:** owner.

**Body**

| Field | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- |
| `username` | string | ya | Huruf kecil, angka, titik, garis bawah (3–30) |
| `fullName` | string | ya |  |
| `password` | string | ya | Minimal 8 karakter (maks 72, batas bcrypt) |
| `role` | `owner` \| `cashier` | ya | owner (semua akses) atau cashier (kasir & dapur) |

**Respons**

| Status | Isi |
| --- | --- |
| 201 | User |
| 401 | ApiError |
| 403 | ApiError |
| 409 | ApiError |
| 422 | ApiError |

### updateUser

`PATCH /v1/users/{id}` — **Ubah nama, role, status aktif, atau reset password akun**

Menonaktifkan akun atau reset password langsung mencabut semua tokennya. Owner aktif terakhir tidak bisa diturunkan/dinonaktifkan (409 LAST_OWNER), juga saat dua owner mengubah bersamaan. Kirim `expectedUpdatedAt` agar perubahan owner lain tidak tertimpa (409 STALE_STATE). **Akses:** owner.

| Parameter | Lokasi | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- | --- |
| `id` | path | string (uuid) | ya | ID pengguna |

**Body**

| Field | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- |
| `fullName` | string |  |  |
| `role` | `owner` \| `cashier` |  | owner (semua akses) atau cashier (kasir & dapur) |
| `active` | boolean |  |  |
| `password` | string |  | Minimal 8 karakter (maks 72, batas bcrypt) |
| `expectedUpdatedAt` | string (date-time) |  | Opsional. Nilai `updatedAt` saat data dibuka. Kalau sudah diubah orang lain → 409 STALE_STATE (perubahan tidak saling menimpa). |

**Respons**

| Status | Isi |
| --- | --- |
| 200 | User |
| 401 | ApiError |
| 403 | ApiError |
| 404 | ApiError |
| 409 | ApiError |
| 422 | ApiError |

## Menu

### listMenus

`GET /v1/menus` — **Daftar menu & harga**

Publik. Urut kategori lalu nama. Dipakai kasir, QR meja, dan bot.

| Parameter | Lokasi | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- | --- |
| `includeInactive` | query | boolean |  | Sertakan menu nonaktif (untuk halaman pengaturan) |

**Respons**

| Status | Isi |
| --- | --- |
| 200 | MenuList |
| 422 | ApiError |

### createMenu

`POST /v1/menus` — **Tambah menu**

**Akses:** owner.

**Body**

| Field | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- |
| `name` | string | ya |  |
| `categoryId` | string (uuid) | ya |  |
| `price` | string (integer) \| integer | ya | Rupiah |

**Respons**

| Status | Isi |
| --- | --- |
| 201 | Menu |
| 401 | ApiError |
| 403 | ApiError |
| 409 | ApiError |
| 422 | ApiError |

### updateMenu

`PATCH /v1/menus/{id}` — **Ubah nama, kategori, harga, atau status jual menu**

Harga baru hanya berlaku untuk pesanan baru (item lama menyimpan harga saat itu). Kirim `expectedUpdatedAt` agar perubahan owner lain tidak tertimpa (409 STALE_STATE). **Akses:** owner.

| Parameter | Lokasi | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- | --- |
| `id` | path | string (uuid) | ya | ID menu |

**Body**

| Field | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- |
| `name` | string |  |  |
| `categoryId` | string (uuid) |  |  |
| `price` | string (integer) \| integer |  | Rupiah |
| `active` | boolean |  | false = tidak dijual lagi (riwayat tetap aman) |
| `expectedUpdatedAt` | string (date-time) |  | Opsional. Nilai `updatedAt` saat data dibuka. Kalau sudah diubah orang lain → 409 STALE_STATE (perubahan tidak saling menimpa). |

**Respons**

| Status | Isi |
| --- | --- |
| 200 | Menu |
| 401 | ApiError |
| 403 | ApiError |
| 404 | ApiError |
| 409 | ApiError |
| 422 | ApiError |

### listMenuCategories

`GET /v1/menu-categories` — **Daftar kategori menu**

Publik.

**Respons**

| Status | Isi |
| --- | --- |
| 200 | CategoryList |

### createMenuCategory

`POST /v1/menu-categories` — **Tambah kategori menu**

**Akses:** owner.

**Body**

| Field | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- |
| `name` | string | ya |  |
| `sortOrder` | string (integer) \| integer |  |  |

**Respons**

| Status | Isi |
| --- | --- |
| 201 | Category |
| 401 | ApiError |
| 403 | ApiError |
| 409 | ApiError |
| 422 | ApiError |

### listCondiments

`GET /v1/condiments` — **Master pelengkap bungkus (sambal, jeruk nipis, …)**

Pelengkap aktif otomatis jadi checklist di setiap pesanan bungkus/pick-up.

| Parameter | Lokasi | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- | --- |
| `includeInactive` | query | boolean |  |  |

**Respons**

| Status | Isi |
| --- | --- |
| 200 | CondimentList |
| 401 | ApiError |
| 403 | ApiError |
| 422 | ApiError |

### createCondiment

`POST /v1/condiments` — **Tambah pelengkap**

**Akses:** owner.

**Body**

| Field | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- |
| `name` | string | ya |  |

**Respons**

| Status | Isi |
| --- | --- |
| 201 | Condiment |
| 401 | ApiError |
| 403 | ApiError |
| 409 | ApiError |
| 422 | ApiError |

### updateCondiment

`PATCH /v1/condiments/{id}` — **Ubah atau nonaktifkan pelengkap**

**Akses:** owner.

| Parameter | Lokasi | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- | --- |
| `id` | path | string (uuid) | ya | ID pelengkap |

**Body**

| Field | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- |
| `name` | string |  |  |
| `active` | boolean |  |  |

**Respons**

| Status | Isi |
| --- | --- |
| 200 | Condiment |
| 401 | ApiError |
| 403 | ApiError |
| 404 | ApiError |
| 409 | ApiError |
| 422 | ApiError |

## Pesanan

### listOrders

`GET /v1/orders` — **Daftar pesanan per tanggal bisnis (urut nomor antrean)**

Default hari ini (WIB). Filter status turunan, kanal, jenis, dan pencarian nama/nomor. **Akses:** owner, kasir.

| Parameter | Lokasi | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- | --- |
| `date` | query | string (date) |  | Tanggal bisnis WIB (YYYY-MM-DD) |
| `status` | query | `awaiting_payment` \| `queued` \| `processing` \| `ready` \| `completed` \| `cancelled` |  | Diturunkan dari kolom tahapan: awaiting_payment (QR belum bayar) → queued → processing → ready → completed; atau cancelled |
| `source` | query | `cashier` \| `whatsapp` \| `qr_table` |  | Kanal pesanan |
| `type` | query | `dine_in` \| `takeaway` \| `gojek_pickup` |  | Jenis pesanan |
| `q` | query | string |  | Cari nama pembeli atau nomor antrean |
| `page` | query | string (integer) \| integer |  | Halaman, mulai 1 |
| `limit` | query | string (integer) \| integer |  | Isi per halaman |

**Respons**

| Status | Isi |
| --- | --- |
| 200 | OrderList |
| 401 | ApiError |
| 403 | ApiError |
| 422 | ApiError |

### createOrder

`POST /v1/orders` — **Buat pesanan kasir / WhatsApp dan ambil nomor antrean**

Harga & total dihitung database dari menu aktif; stok harian (kalau diatur) dikurangi atomik. Opsional `payment` untuk langsung mencatat tunai/QRIS kasir. Kirim `Idempotency-Key` agar tombol yang ditekan dua kali tidak membuat pesanan dobel (201 = baru, 200 = pesanan yang sama dikembalikan). Bot hanya boleh source=whatsapp dan tidak boleh mengisi `payment` (403). **Akses:** owner, kasir, bot (API key).

| Parameter | Lokasi | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- | --- |
| `idempotency-key` | header | string (uuid) |  | UUID acak per aksi (crypto.randomUUID()). Kirim ulang dengan nilai sama = hasil yang sama, tidak dobel. |

**Body**

| Field | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- |
| `customerName` | string | ya |  |
| `source` | `cashier` \| `whatsapp` | ya | cashier atau whatsapp. Pesanan QR meja lewat /v1/qr |
| `type` | `dine_in` \| `takeaway` \| `gojek_pickup` | ya | Jenis pesanan |
| `items` | object[] | ya |  |
| `items[].menuId` | string (uuid) |  | ID menu. Isi ini ATAU menuName |
| `items[].menuName` | string |  | Nama menu persis (dipakai bot) |
| `items[].quantity` | string (integer) \| integer | ya |  |
| `items[].note` | string |  |  |
| `customerWa` | string |  | Nomor WhatsApp, format 62xxxxxxxxxx |
| `notes` | string |  |  |
| `payment` | object |  | Langsung catat pembayaran tunai/QRIS kasir saat pesanan dibuat |
| `payment.method` | `cash` \| `qris_manual` | ya |  |

**Respons**

| Status | Isi |
| --- | --- |
| 200 | Order |
| 201 | Order |
| 401 | ApiError |
| 403 | ApiError |
| 409 | ApiError |
| 422 | ApiError |

### getOrder

`GET /v1/orders/{id}` — **Detail pesanan**

**Akses:** owner, kasir, bot (API key).

| Parameter | Lokasi | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- | --- |
| `id` | path | string (uuid) | ya | ID pesanan |

**Respons**

| Status | Isi |
| --- | --- |
| 200 | Order |
| 401 | ApiError |
| 403 | ApiError |
| 404 | ApiError |
| 422 | ApiError |

### setOrderStage

`POST /v1/orders/{id}/stage` — **Majukan tahap pesanan (diproses / siap / selesai / batal)**

Urutan dijaga database: antre → diproses → siap → selesai. Selesai butuh lunas. Batal hanya sebelum siap dan sebelum lunas, wajib `reason`. Klik ulang tahap yang sama aman. Kirim `expectedStatus` untuk menolak perubahan kalau pesanan sudah diubah pengguna lain (409 STALE_STATE). **Akses:** owner, kasir.

| Parameter | Lokasi | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- | --- |
| `id` | path | string (uuid) | ya | ID pesanan |

**Body**

| Field | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- |
| `stage` | `processing` \| `ready` \| `completed` \| `cancelled` | ya | Tahap yang boleh diatur karyawan |
| `expectedStatus` | `awaiting_payment` \| `queued` \| `processing` \| `ready` \| `completed` \| `cancelled` |  | Status terakhir yang terlihat di layar. Kalau sudah diubah orang lain, ditolak 409 STALE_STATE |
| `reason` | string |  | Alasan batal |

**Respons**

| Status | Isi |
| --- | --- |
| 200 | Order |
| 401 | ApiError |
| 403 | ApiError |
| 404 | ApiError |
| 409 | ApiError |
| 422 | ApiError |

### createOrderPayment

`POST /v1/orders/{id}/payments` — **Catat pembayaran pesanan (tunai, QRIS kasir, atau QRIS online)**

`cash` / `qris_manual`: langsung lunas (dikonfirmasi kasir). `gateway`: membuat QRIS online Ngonlenin dan mengembalikan `qrContent`/`paymentUrl`; lunas setelah dikonfirmasi gateway. Nominal selalu = total pesanan. 409 kalau pesanan batal atau sudah lunas. Bot hanya boleh `gateway` untuk pesanan WhatsApp (lainnya 403). **Akses:** owner, kasir, bot (API key).

| Parameter | Lokasi | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- | --- |
| `id` | path | string (uuid) | ya | ID pesanan |

**Body**

| Field | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- |
| `method` | `cash` \| `qris_manual` \| `gateway` | ya | cash, qris_manual (dikonfirmasi kasir), gateway (QRIS online) |

**Respons**

| Status | Isi |
| --- | --- |
| 201 | Payment |
| 401 | ApiError |
| 403 | ApiError |
| 404 | ApiError |
| 409 | ApiError |
| 422 | ApiError |
| 502 | ApiError |
| 503 | ApiError |

### toggleOrderCondiment

`PATCH /v1/orders/{id}/condiments/{condimentId}` — **Centang pelengkap yang sudah dimasukkan ke kantong (bungkus/pick-up)**

**Akses:** owner, kasir.

| Parameter | Lokasi | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- | --- |
| `id` | path | string (uuid) | ya | ID pesanan |
| `condimentId` | path | string (uuid) | ya | ID pelengkap |

**Body**

| Field | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- |
| `packed` | boolean | ya |  |

**Respons**

| Status | Isi |
| --- | --- |
| 200 | Order |
| 401 | ApiError |
| 403 | ApiError |
| 404 | ApiError |
| 409 | ApiError |
| 422 | ApiError |

## Antrean

### getQueueBoard

`GET /v1/queue/board` — **Layar antrean publik**

Pesanan aktif (antre, diproses, siap) hari ini. Hanya nomor, nama depan, jenis, dan status. Publik.

| Parameter | Lokasi | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- | --- |
| `date` | query | string (date) |  | Tanggal bisnis WIB (YYYY-MM-DD) |

**Respons**

| Status | Isi |
| --- | --- |
| 200 | QueueBoard |
| 422 | ApiError |

### getQueuePosition

`GET /v1/queue/orders/{id}` — **Posisi antrean pembeli (link/QR struk)**

Publik dengan ID pesanan (UUID acak, tidak bisa ditebak). Tanpa nomor WhatsApp atau data pribadi lain.

| Parameter | Lokasi | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- | --- |
| `id` | path | string (uuid) | ya | ID pesanan |

**Respons**

| Status | Isi |
| --- | --- |
| 200 | QueuePosition |
| 404 | ApiError |
| 422 | ApiError |

## QR Meja

### getQrMenu

`GET /v1/qr/{qrToken}` — **Buka QR meja: info meja + menu aktif**

Publik. Token tidak valid / meja nonaktif → 404 TABLE_NOT_FOUND.

| Parameter | Lokasi | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- | --- |
| `qrToken` | path | string | ya | Token dari URL QR meja |

**Respons**

| Status | Isi |
| --- | --- |
| 200 | QrMenu |
| 404 | ApiError |
| 422 | ApiError |
| 429 | ApiError |

### createQrOrder

`POST /v1/qr/{qrToken}/orders` — **Pesan mandiri dari QR meja (wajib bayar QRIS dulu)**

Publik, tanpa login. Pesanan masuk antrean **setelah lunas**; respons berisi `payment.qrContent` untuk dirender jadi QRIS. Harga dari database. Batas pesanan belum dibayar per meja (`QR_MAX_PENDING_PER_TABLE`, 409) dan pesanan yang tidak dibayar dibatalkan otomatis setelah `QR_CHECKOUT_TTL_MINUTES`. `Idempotency-Key` sama → pesanan & QR yang sama (200).

| Parameter | Lokasi | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- | --- |
| `qrToken` | path | string | ya | Token dari URL QR meja |
| `x-guest-token` | header | string (uuid) | ya | ID perangkat pembeli |
| `idempotency-key` | header | string (uuid) | ya | UUID baru per tombol "Pesan". Kirim ulang dengan nilai sama = pesanan yang sama. |

**Body**

| Field | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- |
| `customerName` | string |  | Kosong = "Meja M03" |
| `notes` | string |  |  |
| `items` | object[] | ya |  |
| `items[].menuId` | string (uuid) | ya |  |
| `items[].quantity` | string (integer) \| integer | ya |  |
| `items[].note` | string |  |  |

**Respons**

| Status | Isi |
| --- | --- |
| 200 | GuestOrder |
| 201 | GuestOrder |
| 404 | ApiError |
| 409 | ApiError |
| 422 | ApiError |
| 429 | ApiError |
| 502 | ApiError |
| 503 | ApiError |

### listGuestOrders

`GET /v1/qr/orders` — **"Pesanan saya" di HP pembeli (hari ini)**

Publik, berdasarkan header `x-guest-token` perangkat.

| Parameter | Lokasi | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- | --- |
| `x-guest-token` | header | string (uuid) | ya | ID perangkat pembeli (crypto.randomUUID() disimpan di localStorage). Pengganti login. |

**Respons**

| Status | Isi |
| --- | --- |
| 200 | GuestOrderList |
| 422 | ApiError |

### renewGuestPayment

`POST /v1/qr/orders/{id}/payment` — **Minta QRIS baru kalau yang lama kedaluwarsa**

Hanya perangkat yang membuat pesanan (`x-guest-token` cocok).

| Parameter | Lokasi | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- | --- |
| `id` | path | string (uuid) | ya | ID pesanan |
| `x-guest-token` | header | string (uuid) | ya | ID perangkat pembeli (crypto.randomUUID() disimpan di localStorage). Pengganti login. |

**Respons**

| Status | Isi |
| --- | --- |
| 200 | GuestOrder |
| 404 | ApiError |
| 409 | ApiError |
| 422 | ApiError |
| 502 | ApiError |
| 503 | ApiError |

## Pembayaran

### syncPayment

`POST /v1/payments/{id}/sync` — **Cek ulang status pembayaran QRIS online ke Ngonlenin**

Untuk tombol "Cek pembayaran" di kasir saat webhook terlambat. Status diambil dari API Ngonlenin lalu diterapkan dengan aturan yang sama seperti webhook. **Akses:** owner, kasir.

| Parameter | Lokasi | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- | --- |
| `id` | path | string (uuid) | ya | ID pembayaran |

**Respons**

| Status | Isi |
| --- | --- |
| 200 | SyncResult |
| 401 | ApiError |
| 403 | ApiError |
| 404 | ApiError |
| 409 | ApiError |
| 422 | ApiError |
| 502 | ApiError |
| 503 | ApiError |

### markPaymentRefunded

`POST /v1/payments/{id}/refund` — **Tandai dana "perlu refund" sudah dikembalikan ke pembeli**

Hanya untuk pembayaran berstatus refund_required. **Akses:** owner.

| Parameter | Lokasi | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- | --- |
| `id` | path | string (uuid) | ya | ID pembayaran |

**Respons**

| Status | Isi |
| --- | --- |
| 200 | Payment |
| 401 | ApiError |
| 403 | ApiError |
| 404 | ApiError |
| 409 | ApiError |
| 422 | ApiError |

### listPaymentIssues

`GET /v1/payments/issues` — **Masalah pembayaran yang perlu dicek owner**

Dari view `v_payment_issues`: perlu refund, nominal tidak cocok, signature webhook tidak valid, ref tidak dikenal. **Akses:** owner.

**Respons**

| Status | Isi |
| --- | --- |
| 200 | PaymentIssueList |
| 401 | ApiError |
| 403 | ApiError |

### simulateMockPayment

`POST /v1/payments/mock/{ref}/pay` — **[DEV] Simulasikan pembeli membayar QRIS mock**

Hanya tersedia saat PAYMENT_PROVIDER=mock (dev & test).

| Parameter | Lokasi | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- | --- |
| `ref` | path | string | ya |  |

**Body**

| Field | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- |
| `status` | `paid` \| `expired` \| `failed` |  | Default paid |

**Respons**

| Status | Isi |
| --- | --- |
| 200 | WebhookAck |
| 404 | ApiError |

## Webhook

### receiveNgonleninWebhook

`POST /v1/webhooks/ngonlenin` — **Webhook pembayaran Ngonlenin (payment.paid, payment.expired)**

Daftarkan URL ini di dashboard Ngonlenin (Webhooks → Endpoints) untuk event `payment.paid` dan
`payment.expired`, lalu simpan secret-nya di `NGONLENIN_WEBHOOK_SECRET`.

**Keamanan:** tanda tangan `x-ngonlenin-signature` (dan `-next` saat rotasi secret) diverifikasi
dengan perbandingan waktu-konstan. Status lunas **tidak** diambil dari isi webhook: API selalu
mengonfirmasi status ke `GET /merchants/{id}/external/payments/{orderReference}` memakai API key
merchant, lalu menerapkannya lewat fungsi SQL `apply_payment_event` (idempoten, cek nominal,
aman dari webhook dobel / urutan terbalik). Webhook palsu tidak bisa membuat pesanan lunas.
Event dengan tanda tangan salah atau ref asing dicatat di `GET /v1/payments/issues`.

Event selain `payment.*` (mis. `webhook.test`) dijawab 200 `ignored` kalau tanda tangannya sah, 401 kalau tidak.

Balasan 200 = diterima (termasuk duplikat). 503 = API Ngonlenin tidak bisa dihubungi, kirim ulang nanti.

| Parameter | Lokasi | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- | --- |
| `x-ngonlenin-signature` | header | string |  | HMAC-SHA256 raw body dengan secret endpoint webhook |
| `x-ngonlenin-signature-next` | header | string |  | Tanda tangan dengan secret baru selama rotasi (24 jam) |

**Respons**

| Status | Isi |
| --- | --- |
| 200 | WebhookAck |
| 400 | ApiError |
| 401 | ApiError |
| 413 | ApiError |
| 429 | ApiError |
| 502 | ApiError |
| 503 | ApiError |

## Meja

### listTables

`GET /v1/tables` — **Daftar meja**

Token & URL QR hanya ditampilkan untuk owner. **Akses:** owner, kasir.

**Respons**

| Status | Isi |
| --- | --- |
| 200 | DiningTableList |
| 401 | ApiError |
| 403 | ApiError |

### createTable

`POST /v1/tables` — **Tambah meja (token QR dibuat otomatis)**

**Akses:** owner.

**Body**

| Field | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- |
| `code` | string | ya |  |
| `seats` | string (integer) \| integer |  |  |

**Respons**

| Status | Isi |
| --- | --- |
| 201 | DiningTable |
| 401 | ApiError |
| 403 | ApiError |
| 409 | ApiError |
| 422 | ApiError |

### updateTable

`PATCH /v1/tables/{id}` — **Ubah kursi atau aktif/nonaktifkan meja**

**Akses:** owner.

| Parameter | Lokasi | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- | --- |
| `id` | path | string (uuid) | ya | ID meja |

**Body**

| Field | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- |
| `seats` | string (integer) \| integer |  |  |
| `active` | boolean |  | false = QR meja langsung ditolak |
| `expectedUpdatedAt` | string (date-time) |  | Opsional. Nilai `updatedAt` saat data dibuka. Kalau sudah diubah orang lain → 409 STALE_STATE (perubahan tidak saling menimpa). |

**Respons**

| Status | Isi |
| --- | --- |
| 200 | DiningTable |
| 401 | ApiError |
| 403 | ApiError |
| 404 | ApiError |
| 409 | ApiError |
| 422 | ApiError |

### rotateTableQr

`POST /v1/tables/{id}/rotate-qr` — **Ganti token QR meja (QR lama langsung tidak berlaku)**

Pakai kalau foto QR disalahgunakan, lalu cetak ulang. **Akses:** owner.

| Parameter | Lokasi | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- | --- |
| `id` | path | string (uuid) | ya | ID meja |

**Respons**

| Status | Isi |
| --- | --- |
| 200 | DiningTable |
| 401 | ApiError |
| 403 | ApiError |
| 404 | ApiError |
| 422 | ApiError |

## Stok

### getStocks

`GET /v1/stocks/{date}` — **Stok harian semua menu aktif**

Menu tanpa baris stok = tidak dibatasi. Stok berkurang otomatis saat pesanan dibuat & kembali saat batal. **Akses:** owner, kasir.

| Parameter | Lokasi | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- | --- |
| `date` | path | string (date) | ya | Tanggal bisnis WIB (YYYY-MM-DD) |

**Respons**

| Status | Isi |
| --- | --- |
| 200 | StockList |
| 401 | ApiError |
| 403 | ApiError |
| 422 | ApiError |

### setStocks

`PUT /v1/stocks/{date}` — **Atur stok awal menu untuk satu tanggal**

Kalau stok sudah ada, sisa disesuaikan dengan selisih stok awal (porsi terjual tetap). Stok awal di bawah porsi terjual → 409 STOCK_BELOW_SOLD. **Akses:** owner.

| Parameter | Lokasi | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- | --- |
| `date` | path | string (date) | ya | Tanggal bisnis WIB (YYYY-MM-DD) |

**Body**

| Field | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- |
| `items` | object[] | ya |  |
| `items[].menuId` | string (uuid) | ya |  |
| `items[].initialStock` | string (integer) \| integer | ya |  |

**Respons**

| Status | Isi |
| --- | --- |
| 200 | StockList |
| 401 | ApiError |
| 403 | ApiError |
| 409 | ApiError |
| 422 | ApiError |

### removeStock

`DELETE /v1/stocks/{date}/{menuId}` — **Hapus batas stok menu (jadi tidak dibatasi)**

**Akses:** owner.

| Parameter | Lokasi | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- | --- |
| `date` | path | string (date) | ya | Tanggal bisnis WIB (YYYY-MM-DD) |
| `menuId` | path | string (uuid) | ya |  |

**Respons**

| Status | Isi |
| --- | --- |
| 200 | StockList |
| 401 | ApiError |
| 403 | ApiError |
| 404 | ApiError |
| 422 | ApiError |

## Laporan

### getDailyReport

`GET /v1/reports/daily` — **Rekap penjualan harian (T36)**

Omzet, transaksi, rata-rata, per menu, kanal, jenis, metode bayar, dan jam. Default hari ini (WIB). **Akses:** owner, kasir.

| Parameter | Lokasi | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- | --- |
| `date` | query | string (date) |  | Tanggal bisnis WIB (YYYY-MM-DD) |

**Respons**

| Status | Isi |
| --- | --- |
| 200 | DailyReport |
| 401 | ApiError |
| 403 | ApiError |
| 422 | ApiError |

### getSalesSummary

`GET /v1/reports/summary` — **Ringkasan dasbor penjualan (T37)**

Default 30 hari sampai tanggal terakhir yang punya transaksi. Pertumbuhan dibanding periode sebelumnya dengan panjang sama. Analitik lanjutan ada di layanan ds/api. **Akses:** owner.

| Parameter | Lokasi | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- | --- |
| `from` | query | string (date) |  | Tanggal bisnis WIB (YYYY-MM-DD) |
| `to` | query | string (date) |  | Tanggal bisnis WIB (YYYY-MM-DD) |

**Respons**

| Status | Isi |
| --- | --- |
| 200 | SalesSummary |
| 401 | ApiError |
| 403 | ApiError |
| 422 | ApiError |

## WhatsApp

### logWaMessage

`POST /v1/wa/messages` — **Catat pesan WhatsApp masuk/keluar + intent (bot)**

Idempoten per waMessageId: kiriman ulang dari Meta → 200 duplicate. **Akses:** bot (API key), owner.

**Body**

| Field | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- |
| `waMessageId` | string | ya | ID dari Meta (wamid.*) — kunci idempotensi |
| `direction` | `inbound` \| `outbound` | ya |  |
| `waPhone` | string | ya | Nomor WhatsApp, format 62xxxxxxxxxx |
| `body` | string | ya |  |
| `intent` | `ask_menu` \| `place_order` \| `check_queue` \| `other` |  | Hasil model intent (hanya pesan masuk) |
| `intentConfidence` | number |  |  |
| `orderId` | string (uuid) |  |  |

**Respons**

| Status | Isi |
| --- | --- |
| 200 | WaLogResult |
| 201 | WaLogResult |
| 401 | ApiError |
| 403 | ApiError |
| 422 | ApiError |

### listWaMessages

`GET /v1/wa/messages` — **Riwayat pesan WhatsApp (terbaru dulu)**

**Akses:** owner.

| Parameter | Lokasi | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- | --- |
| `phone` | query | string |  | Nomor WhatsApp, format 62xxxxxxxxxx |
| `limit` | query | string (integer) \| integer |  |  |

**Respons**

| Status | Isi |
| --- | --- |
| 200 | WaMessageList |
| 401 | ApiError |
| 403 | ApiError |
| 422 | ApiError |

## Model

### ApiError

Format error seragam untuk semua endpoint

| Field | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- |
| `error` | object | ya |  |
| `error.code` | string | ya | Kode mesin, stabil. Klien bercabang dengan ini, bukan dengan `message`. |
| `error.message` | string | ya | Pesan Bahasa Indonesia, siap ditampilkan |
| `error.details` | any |  | Info tambahan, mis. field yang salah |
| `error.requestId` | string | ya | Sama dengan header `x-request-id`; sebutkan saat melapor masalah |

### User

| Field | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- |
| `id` | string (uuid) | ya |  |
| `username` | string | ya |  |
| `fullName` | string | ya |  |
| `role` | `owner` \| `cashier` | ya | owner (semua akses) atau cashier (kasir & dapur) |
| `active` | boolean | ya |  |
| `deactivatedAt` | string,null (date-time) | ya | Waktu ISO 8601 (UTC) |
| `createdAt` | string (date-time) | ya | Waktu ISO 8601 (UTC) |
| `updatedAt` | string (date-time) | ya | Waktu ISO 8601 (UTC) |

### UserList

| Field | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- |
| `data` | object[] | ya |  |
| `data[].id` | string (uuid) | ya |  |
| `data[].username` | string | ya |  |
| `data[].fullName` | string | ya |  |
| `data[].role` | `owner` \| `cashier` | ya | owner (semua akses) atau cashier (kasir & dapur) |
| `data[].active` | boolean | ya |  |
| `data[].deactivatedAt` | string,null (date-time) | ya | Waktu ISO 8601 (UTC) |
| `data[].createdAt` | string (date-time) | ya | Waktu ISO 8601 (UTC) |
| `data[].updatedAt` | string (date-time) | ya | Waktu ISO 8601 (UTC) |

### LoginInput

| Field | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- |
| `username` | string | ya |  |
| `password` | string | ya |  |

### LoginResult

| Field | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- |
| `token` | string | ya | Kirim sebagai `Authorization: Bearer <token>` |
| `expiresAt` | string (date-time) | ya | Waktu ISO 8601 (UTC) |
| `user` | object | ya |  |
| `user.id` | string (uuid) | ya |  |
| `user.username` | string | ya |  |
| `user.fullName` | string | ya |  |
| `user.role` | `owner` \| `cashier` | ya | owner (semua akses) atau cashier (kasir & dapur) |
| `user.active` | boolean | ya |  |
| `user.deactivatedAt` | string,null (date-time) | ya | Waktu ISO 8601 (UTC) |
| `user.createdAt` | string (date-time) | ya | Waktu ISO 8601 (UTC) |
| `user.updatedAt` | string (date-time) | ya | Waktu ISO 8601 (UTC) |

### UserCreate

| Field | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- |
| `username` | string | ya | Huruf kecil, angka, titik, garis bawah (3–30) |
| `fullName` | string | ya |  |
| `password` | string | ya | Minimal 8 karakter (maks 72, batas bcrypt) |
| `role` | `owner` \| `cashier` | ya | owner (semua akses) atau cashier (kasir & dapur) |

### UserUpdate

| Field | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- |
| `fullName` | string |  |  |
| `role` | `owner` \| `cashier` |  | owner (semua akses) atau cashier (kasir & dapur) |
| `active` | boolean |  |  |
| `password` | string |  | Minimal 8 karakter (maks 72, batas bcrypt) |
| `expectedUpdatedAt` | string (date-time) |  | Opsional. Nilai `updatedAt` saat data dibuka. Kalau sudah diubah orang lain → 409 STALE_STATE (perubahan tidak saling menimpa). |

### Menu

| Field | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- |
| `id` | string (uuid) | ya |  |
| `name` | string | ya |  |
| `categoryId` | string (uuid) | ya |  |
| `category` | string | ya |  |
| `price` | string (integer) \| integer | ya | Rupiah, tanpa desimal |
| `active` | boolean | ya |  |
| `updatedAt` | string (date-time) | ya | Waktu ISO 8601 (UTC) |

### MenuList

| Field | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- |
| `data` | object[] | ya |  |
| `data[].id` | string (uuid) | ya |  |
| `data[].name` | string | ya |  |
| `data[].categoryId` | string (uuid) | ya |  |
| `data[].category` | string | ya |  |
| `data[].price` | string (integer) \| integer | ya | Rupiah, tanpa desimal |
| `data[].active` | boolean | ya |  |
| `data[].updatedAt` | string (date-time) | ya | Waktu ISO 8601 (UTC) |

### Category

| Field | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- |
| `id` | string (uuid) | ya |  |
| `name` | string | ya |  |
| `sortOrder` | string (integer) \| integer | ya |  |

### CategoryList

| Field | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- |
| `data` | object[] | ya |  |
| `data[].id` | string (uuid) | ya |  |
| `data[].name` | string | ya |  |
| `data[].sortOrder` | string (integer) \| integer | ya |  |

### Condiment

| Field | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- |
| `id` | string (uuid) | ya |  |
| `name` | string | ya |  |
| `active` | boolean | ya |  |
| `deactivatedAt` | string,null (date-time) | ya | Waktu ISO 8601 (UTC) |

### CondimentList

| Field | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- |
| `data` | object[] | ya |  |
| `data[].id` | string (uuid) | ya |  |
| `data[].name` | string | ya |  |
| `data[].active` | boolean | ya |  |
| `data[].deactivatedAt` | string,null (date-time) | ya | Waktu ISO 8601 (UTC) |

### Order

Pesanan lengkap dengan item, pembayaran, dan checklist pelengkap

| Field | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- |
| `id` | string (uuid) | ya |  |
| `businessDate` | string (date) | ya | Tanggal bisnis WIB (YYYY-MM-DD) |
| `queueNumber` | string (integer) \| integer \| null | ya |  |
| `status` | `awaiting_payment` \| `queued` \| `processing` \| `ready` \| `completed` \| `cancelled` | ya | Diturunkan dari kolom tahapan: awaiting_payment (QR belum bayar) → queued → processing → ready → completed; atau cancelled |
| `customerName` | string | ya |  |
| `customerWa` | string,null | ya | Nomor WhatsApp, format 62xxxxxxxxxx |
| `source` | `cashier` \| `whatsapp` \| `qr_table` | ya | Kanal pesanan |
| `type` | `dine_in` \| `takeaway` \| `gojek_pickup` | ya | Jenis pesanan |
| `totalAmount` | string (integer) \| integer | ya | Rupiah, tanpa desimal |
| `notes` | string,null | ya |  |
| `table` | object,null | ya |  |
| `table.id` | string (uuid) | ya |  |
| `table.code` | string | ya |  |
| `createdBy` | string,null (uuid) | ya | User kasir yang membuat (null untuk bot/QR) |
| `createdAt` | string (date-time) | ya | Waktu ISO 8601 (UTC) |
| `queuedAt` | string,null (date-time) | ya | Waktu ISO 8601 (UTC) |
| `processingAt` | string,null (date-time) | ya | Waktu ISO 8601 (UTC) |
| `readyAt` | string,null (date-time) | ya | Waktu ISO 8601 (UTC) |
| `completedAt` | string,null (date-time) | ya | Waktu ISO 8601 (UTC) |
| `cancelledAt` | string,null (date-time) | ya | Waktu ISO 8601 (UTC) |
| `cancelReason` | string,null | ya |  |
| `paid` | boolean | ya | Ada pembayaran lunas yang sah (bukan refund) |
| `items` | object[] | ya |  |
| `items[].id` | string (uuid) | ya |  |
| `items[].menuId` | string (uuid) | ya |  |
| `items[].menuName` | string | ya |  |
| `items[].category` | string | ya |  |
| `items[].quantity` | string (integer) \| integer | ya |  |
| `items[].unitPrice` | string (integer) \| integer | ya | Rupiah, tanpa desimal |
| `items[].subtotal` | string (integer) \| integer | ya | Rupiah, tanpa desimal |
| `items[].note` | string,null | ya |  |
| `payments` | object[] | ya | Semua percobaan bayar, terbaru dulu |
| `payments[].id` | string (uuid) | ya |  |
| `payments[].method` | `cash` \| `qris_manual` \| `gateway` | ya | cash, qris_manual (dikonfirmasi kasir), gateway (QRIS online) |
| `payments[].status` | `pending` \| `paid` \| `failed` \| `expired` \| `cancelled` \| `refund_required` \| `refunded` | ya |  |
| `payments[].amount` | string (integer) \| integer | ya | Rupiah, tanpa desimal |
| `payments[].paymentUrl` | string,null | ya | Halaman bayar gateway (kalau ada) |
| `payments[].qrContent` | string,null | ya | Isi QRIS untuk dirender jadi gambar QR |
| `payments[].expiresAt` | string,null (date-time) | ya | Waktu ISO 8601 (UTC) |
| `payments[].createdAt` | string (date-time) | ya | Waktu ISO 8601 (UTC) |
| `payments[].paidAt` | string,null (date-time) | ya | Waktu ISO 8601 (UTC) |
| `condiments` | object[] | ya | Checklist pelengkap (bungkus / pick-up) |
| `condiments[].condimentId` | string (uuid) | ya |  |
| `condiments[].name` | string | ya |  |
| `condiments[].packedAt` | string,null (date-time) | ya | Waktu ISO 8601 (UTC) |

### Payment

| Field | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- |
| `id` | string (uuid) | ya |  |
| `method` | `cash` \| `qris_manual` \| `gateway` | ya | cash, qris_manual (dikonfirmasi kasir), gateway (QRIS online) |
| `status` | `pending` \| `paid` \| `failed` \| `expired` \| `cancelled` \| `refund_required` \| `refunded` | ya |  |
| `amount` | string (integer) \| integer | ya | Rupiah, tanpa desimal |
| `paymentUrl` | string,null | ya | Halaman bayar gateway (kalau ada) |
| `qrContent` | string,null | ya | Isi QRIS untuk dirender jadi gambar QR |
| `expiresAt` | string,null (date-time) | ya | Waktu ISO 8601 (UTC) |
| `createdAt` | string (date-time) | ya | Waktu ISO 8601 (UTC) |
| `paidAt` | string,null (date-time) | ya | Waktu ISO 8601 (UTC) |

### OrderList

| Field | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- |
| `data` | object[] | ya |  |
| `data[].id` | string (uuid) | ya |  |
| `data[].businessDate` | string (date) | ya | Tanggal bisnis WIB (YYYY-MM-DD) |
| `data[].queueNumber` | string (integer) \| integer \| null | ya |  |
| `data[].status` | `awaiting_payment` \| `queued` \| `processing` \| `ready` \| `completed` \| `cancelled` | ya | Diturunkan dari kolom tahapan: awaiting_payment (QR belum bayar) → queued → processing → ready → completed; atau cancelled |
| `data[].customerName` | string | ya |  |
| `data[].customerWa` | string,null | ya | Nomor WhatsApp, format 62xxxxxxxxxx |
| `data[].source` | `cashier` \| `whatsapp` \| `qr_table` | ya | Kanal pesanan |
| `data[].type` | `dine_in` \| `takeaway` \| `gojek_pickup` | ya | Jenis pesanan |
| `data[].totalAmount` | string (integer) \| integer | ya | Rupiah, tanpa desimal |
| `data[].notes` | string,null | ya |  |
| `data[].table` | object,null | ya |  |
| `data[].createdBy` | string,null (uuid) | ya | User kasir yang membuat (null untuk bot/QR) |
| `data[].createdAt` | string (date-time) | ya | Waktu ISO 8601 (UTC) |
| `data[].queuedAt` | string,null (date-time) | ya | Waktu ISO 8601 (UTC) |
| `data[].processingAt` | string,null (date-time) | ya | Waktu ISO 8601 (UTC) |
| `data[].readyAt` | string,null (date-time) | ya | Waktu ISO 8601 (UTC) |
| `data[].completedAt` | string,null (date-time) | ya | Waktu ISO 8601 (UTC) |
| `data[].cancelledAt` | string,null (date-time) | ya | Waktu ISO 8601 (UTC) |
| `data[].cancelReason` | string,null | ya |  |
| `data[].paid` | boolean | ya | Ada pembayaran lunas yang sah (bukan refund) |
| `data[].items` | object[] | ya |  |
| `data[].payments` | object[] | ya | Semua percobaan bayar, terbaru dulu |
| `data[].condiments` | object[] | ya | Checklist pelengkap (bungkus / pick-up) |
| `meta` | object | ya |  |
| `meta.page` | string (integer) \| integer | ya |  |
| `meta.limit` | string (integer) \| integer | ya |  |
| `meta.total` | string (integer) \| integer | ya |  |
| `meta.totalPages` | string (integer) \| integer | ya |  |

### OrderCreate

| Field | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- |
| `customerName` | string | ya |  |
| `source` | `cashier` \| `whatsapp` | ya | cashier atau whatsapp. Pesanan QR meja lewat /v1/qr |
| `type` | `dine_in` \| `takeaway` \| `gojek_pickup` | ya | Jenis pesanan |
| `items` | object[] | ya |  |
| `items[].menuId` | string (uuid) |  | ID menu. Isi ini ATAU menuName |
| `items[].menuName` | string |  | Nama menu persis (dipakai bot) |
| `items[].quantity` | string (integer) \| integer | ya |  |
| `items[].note` | string |  |  |
| `customerWa` | string |  | Nomor WhatsApp, format 62xxxxxxxxxx |
| `notes` | string |  |  |
| `payment` | object |  | Langsung catat pembayaran tunai/QRIS kasir saat pesanan dibuat |
| `payment.method` | `cash` \| `qris_manual` | ya |  |

### QueueBoard

| Field | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- |
| `date` | string (date) | ya | Tanggal bisnis WIB (YYYY-MM-DD) |
| `nowServing` | string (integer) \| integer \| null | ya |  |
| `data` | object[] | ya |  |
| `data[].id` | string (uuid) | ya |  |
| `data[].queueNumber` | string (integer) \| integer | ya |  |
| `data[].displayName` | string | ya | Nama depan pembeli saja (privasi) |
| `data[].type` | `dine_in` \| `takeaway` \| `gojek_pickup` | ya | Jenis pesanan |
| `data[].status` | `queued` \| `processing` \| `ready` | ya |  |
| `data[].tableCode` | string,null | ya |  |

### QueuePosition

| Field | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- |
| `id` | string (uuid) | ya |  |
| `businessDate` | string (date) | ya | Tanggal bisnis WIB (YYYY-MM-DD) |
| `queueNumber` | string (integer) \| integer \| null | ya |  |
| `status` | `awaiting_payment` \| `queued` \| `processing` \| `ready` \| `completed` \| `cancelled` | ya | Diturunkan dari kolom tahapan: awaiting_payment (QR belum bayar) → queued → processing → ready → completed; atau cancelled |
| `ordersAhead` | string (integer) \| integer \| null | ya |  |
| `paid` | boolean | ya |  |
| `type` | `dine_in` \| `takeaway` \| `gojek_pickup` | ya | Jenis pesanan |
| `items` | object[] | ya |  |
| `items[].menuName` | string | ya |  |
| `items[].quantity` | string (integer) \| integer | ya |  |
| `items[].subtotal` | string (integer) \| integer | ya | Rupiah, tanpa desimal |
| `totalAmount` | string (integer) \| integer | ya | Rupiah, tanpa desimal |
| `createdAt` | string (date-time) | ya | Waktu ISO 8601 (UTC) |
| `readyAt` | string,null (date-time) | ya | Waktu ISO 8601 (UTC) |

### QrMenu

| Field | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- |
| `table` | object | ya |  |
| `table.code` | string | ya |  |
| `table.seats` | string (integer) \| integer | ya |  |
| `categories` | object[] | ya |  |
| `categories[].id` | string (uuid) | ya |  |
| `categories[].name` | string | ya |  |
| `categories[].menus` | object[] | ya |  |

### QrOrderCreate

| Field | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- |
| `customerName` | string |  | Kosong = "Meja M03" |
| `notes` | string |  |  |
| `items` | object[] | ya |  |
| `items[].menuId` | string (uuid) | ya |  |
| `items[].quantity` | string (integer) \| integer | ya |  |
| `items[].note` | string |  |  |

### GuestOrder

| Field | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- |
| `id` | string (uuid) | ya | Simpan untuk cek antrean: GET /v1/queue/orders/{id} |
| `tableCode` | string,null | ya |  |
| `queueNumber` | string (integer) \| integer \| null | ya |  |
| `status` | `awaiting_payment` \| `queued` \| `processing` \| `ready` \| `completed` \| `cancelled` | ya |  |
| `paid` | boolean | ya |  |
| `totalAmount` | string (integer) \| integer | ya | Rupiah, tanpa desimal |
| `items` | object[] | ya |  |
| `items[].menuName` | string | ya |  |
| `items[].quantity` | string (integer) \| integer | ya |  |
| `items[].unitPrice` | string (integer) \| integer | ya | Rupiah, tanpa desimal |
| `items[].subtotal` | string (integer) \| integer | ya | Rupiah, tanpa desimal |
| `createdAt` | string (date-time) | ya | Waktu ISO 8601 (UTC) |
| `payment` | object,null | ya | Pembayaran QRIS terbaru (scan qrContent untuk bayar) |
| `payment.id` | string (uuid) | ya |  |
| `payment.method` | `cash` \| `qris_manual` \| `gateway` | ya | cash, qris_manual (dikonfirmasi kasir), gateway (QRIS online) |
| `payment.status` | `pending` \| `paid` \| `failed` \| `expired` \| `cancelled` \| `refund_required` \| `refunded` | ya |  |
| `payment.amount` | string (integer) \| integer | ya | Rupiah, tanpa desimal |
| `payment.paymentUrl` | string,null | ya | Halaman bayar gateway (kalau ada) |
| `payment.qrContent` | string,null | ya | Isi QRIS untuk dirender jadi gambar QR |
| `payment.expiresAt` | string,null (date-time) | ya | Waktu ISO 8601 (UTC) |
| `payment.createdAt` | string (date-time) | ya | Waktu ISO 8601 (UTC) |
| `payment.paidAt` | string,null (date-time) | ya | Waktu ISO 8601 (UTC) |

### GuestOrderList

| Field | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- |
| `data` | object[] | ya |  |
| `data[].id` | string (uuid) | ya | Simpan untuk cek antrean: GET /v1/queue/orders/{id} |
| `data[].tableCode` | string,null | ya |  |
| `data[].queueNumber` | string (integer) \| integer \| null | ya |  |
| `data[].status` | `awaiting_payment` \| `queued` \| `processing` \| `ready` \| `completed` \| `cancelled` | ya |  |
| `data[].paid` | boolean | ya |  |
| `data[].totalAmount` | string (integer) \| integer | ya | Rupiah, tanpa desimal |
| `data[].items` | object[] | ya |  |
| `data[].createdAt` | string (date-time) | ya | Waktu ISO 8601 (UTC) |
| `data[].payment` | object,null | ya | Pembayaran QRIS terbaru (scan qrContent untuk bayar) |

### WebhookAck

Selalu 200 kalau event diterima, supaya gateway tidak mengirim ulang tanpa henti

| Field | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- |
| `received` | `true` | ya |  |
| `result` | `applied` \| `applied_late` \| `refund_required` \| `no_change` \| `ignored_stale` \| `ignored_final` \| `amount_mismatch` \| `invalid_signature` \| `unknown_payment` \| `duplicate_event` \| `ignored` | ya |  |

### SyncResult

| Field | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- |
| `payment` | object | ya |  |
| `payment.id` | string (uuid) | ya |  |
| `payment.method` | `cash` \| `qris_manual` \| `gateway` | ya | cash, qris_manual (dikonfirmasi kasir), gateway (QRIS online) |
| `payment.status` | `pending` \| `paid` \| `failed` \| `expired` \| `cancelled` \| `refund_required` \| `refunded` | ya |  |
| `payment.amount` | string (integer) \| integer | ya | Rupiah, tanpa desimal |
| `payment.paymentUrl` | string,null | ya | Halaman bayar gateway (kalau ada) |
| `payment.qrContent` | string,null | ya | Isi QRIS untuk dirender jadi gambar QR |
| `payment.expiresAt` | string,null (date-time) | ya | Waktu ISO 8601 (UTC) |
| `payment.createdAt` | string (date-time) | ya | Waktu ISO 8601 (UTC) |
| `payment.paidAt` | string,null (date-time) | ya | Waktu ISO 8601 (UTC) |
| `result` | `applied` \| `applied_late` \| `refund_required` \| `no_change` \| `ignored_stale` \| `ignored_final` \| `amount_mismatch` \| `invalid_signature` \| `unknown_payment` \| `duplicate_event` \| `not_found_at_gateway` \| `not_gateway` | ya |  |

### PaymentIssueList

| Field | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- |
| `data` | object[] | ya |  |
| `data[].issue` | `refund_required` \| `amount_mismatch` \| `invalid_signature` \| `unknown_payment` | ya |  |
| `data[].label` | string | ya |  |
| `data[].paymentId` | string,null (uuid) | ya |  |
| `data[].orderId` | string,null (uuid) | ya |  |
| `data[].gatewayRef` | string,null | ya |  |
| `data[].amount` | string (integer) \| integer \| null | ya |  |
| `data[].reportedAmount` | string (integer) \| integer \| null | ya |  |
| `data[].occurredAt` | string (date-time) | ya | Waktu ISO 8601 (UTC) |
| `data[].note` | string,null | ya |  |

### DiningTable

| Field | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- |
| `id` | string (uuid) | ya |  |
| `code` | string | ya |  |
| `seats` | string (integer) \| integer | ya |  |
| `active` | boolean | ya |  |
| `qrToken` | string,null | ya | Hanya untuk owner |
| `qrUrl` | string,null | ya | URL yang dicetak jadi QR. Hanya untuk owner |
| `updatedAt` | string (date-time) | ya | Waktu ISO 8601 (UTC) |

### DiningTableList

| Field | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- |
| `data` | object[] | ya |  |
| `data[].id` | string (uuid) | ya |  |
| `data[].code` | string | ya |  |
| `data[].seats` | string (integer) \| integer | ya |  |
| `data[].active` | boolean | ya |  |
| `data[].qrToken` | string,null | ya | Hanya untuk owner |
| `data[].qrUrl` | string,null | ya | URL yang dicetak jadi QR. Hanya untuk owner |
| `data[].updatedAt` | string (date-time) | ya | Waktu ISO 8601 (UTC) |

### StockList

| Field | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- |
| `date` | string (date) | ya | Tanggal bisnis WIB (YYYY-MM-DD) |
| `data` | object[] | ya |  |
| `data[].menuId` | string (uuid) | ya |  |
| `data[].menuName` | string | ya |  |
| `data[].category` | string | ya |  |
| `data[].limited` | boolean | ya | false = stok tidak dibatasi |
| `data[].initialStock` | string (integer) \| integer \| null | ya |  |
| `data[].remainingStock` | string (integer) \| integer \| null | ya |  |
| `data[].soldOut` | boolean | ya |  |

### DailyReport

| Field | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- |
| `date` | string (date) | ya | Tanggal bisnis WIB (YYYY-MM-DD) |
| `totals` | object | ya |  |
| `totals.revenue` | string (integer) \| integer | ya | Rupiah, tanpa desimal |
| `totals.transactions` | string (integer) \| integer | ya |  |
| `totals.averageTransaction` | string (integer) \| integer | ya | Omzet ÷ transaksi, dibulatkan |
| `totals.itemsSold` | string (integer) \| integer | ya |  |
| `totals.cancelledOrders` | string (integer) \| integer | ya |  |
| `totals.awaitingPaymentOrders` | string (integer) \| integer | ya |  |
| `byMenu` | object[] | ya |  |
| `byMenu[].menuId` | string (uuid) | ya |  |
| `byMenu[].menuName` | string | ya |  |
| `byMenu[].category` | string | ya |  |
| `byMenu[].quantity` | string (integer) \| integer | ya |  |
| `byMenu[].revenue` | string (integer) \| integer | ya | Rupiah, tanpa desimal |
| `byMenu[].revenueShare` | number,null | ya | Persen 0–100, 1 desimal; null kalau pembagi 0 |
| `bySource` | object[] | ya |  |
| `bySource[].key` | `cashier` \| `whatsapp` \| `qr_table` | ya |  |
| `bySource[].transactions` | string (integer) \| integer | ya |  |
| `bySource[].revenue` | string (integer) \| integer | ya | Rupiah, tanpa desimal |
| `bySource[].share` | number,null | ya | Persen 0–100, 1 desimal; null kalau pembagi 0 |
| `byType` | object[] | ya |  |
| `byType[].key` | `dine_in` \| `takeaway` \| `gojek_pickup` | ya |  |
| `byType[].transactions` | string (integer) \| integer | ya |  |
| `byType[].revenue` | string (integer) \| integer | ya | Rupiah, tanpa desimal |
| `byType[].share` | number,null | ya | Persen 0–100, 1 desimal; null kalau pembagi 0 |
| `byPaymentMethod` | object[] | ya |  |
| `byPaymentMethod[].key` | `cash` \| `qris_manual` \| `gateway` | ya |  |
| `byPaymentMethod[].transactions` | string (integer) \| integer | ya |  |
| `byPaymentMethod[].revenue` | string (integer) \| integer | ya | Rupiah, tanpa desimal |
| `byPaymentMethod[].share` | number,null | ya | Persen 0–100, 1 desimal; null kalau pembagi 0 |
| `byHour` | object[] | ya |  |
| `byHour[].hour` | string (integer) \| integer | ya |  |
| `byHour[].transactions` | string (integer) \| integer | ya |  |
| `byHour[].revenue` | string (integer) \| integer | ya | Rupiah, tanpa desimal |

### SalesSummary

| Field | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- |
| `range` | object | ya |  |
| `range.from` | string (date) | ya | Tanggal bisnis WIB (YYYY-MM-DD) |
| `range.to` | string (date) | ya | Tanggal bisnis WIB (YYYY-MM-DD) |
| `range.days` | string (integer) \| integer | ya |  |
| `dataRange` | object,null | ya | Tanggal pertama & terakhir yang punya transaksi |
| `dataRange.from` | string (date) | ya | Tanggal bisnis WIB (YYYY-MM-DD) |
| `dataRange.to` | string (date) | ya | Tanggal bisnis WIB (YYYY-MM-DD) |
| `previousRange` | object | ya |  |
| `previousRange.from` | string (date) | ya | Tanggal bisnis WIB (YYYY-MM-DD) |
| `previousRange.to` | string (date) | ya | Tanggal bisnis WIB (YYYY-MM-DD) |
| `totals` | object | ya |  |
| `totals.revenue` | string (integer) \| integer | ya | Rupiah, tanpa desimal |
| `totals.transactions` | string (integer) \| integer | ya |  |
| `totals.averageTransaction` | string (integer) \| integer | ya |  |
| `totals.activeDays` | string (integer) \| integer | ya | Hari yang punya transaksi |
| `totals.avgDailyRevenue` | string (integer) \| integer | ya | Omzet ÷ hari buka |
| `totals.previousRevenue` | string (integer) \| integer | ya | Rupiah, tanpa desimal |
| `totals.revenueGrowth` | number,null | ya | Persen 0–100, 1 desimal; null kalau pembagi 0 |
| `daily` | object[] | ya |  |
| `daily[].date` | string (date) | ya | Tanggal bisnis WIB (YYYY-MM-DD) |
| `daily[].revenue` | string (integer) \| integer | ya | Rupiah, tanpa desimal |
| `daily[].transactions` | string (integer) \| integer | ya |  |
| `daily[].averageTransaction` | string (integer) \| integer | ya |  |
| `weekly` | object[] | ya |  |
| `weekly[].weekStart` | string (date) | ya | Tanggal bisnis WIB (YYYY-MM-DD) |
| `weekly[].revenue` | string (integer) \| integer | ya | Rupiah, tanpa desimal |
| `weekly[].transactions` | string (integer) \| integer | ya |  |
| `topMenus` | object[] | ya |  |
| `topMenus[].menuId` | string (uuid) | ya |  |
| `topMenus[].menuName` | string | ya |  |
| `topMenus[].category` | string | ya |  |
| `topMenus[].quantity` | string (integer) \| integer | ya |  |
| `topMenus[].revenue` | string (integer) \| integer | ya | Rupiah, tanpa desimal |
| `topMenus[].revenueShare` | number,null | ya | Persen 0–100, 1 desimal; null kalau pembagi 0 |
| `byHour` | object[] | ya |  |
| `byHour[].hour` | string (integer) \| integer | ya |  |
| `byHour[].transactions` | string (integer) \| integer | ya |  |
| `byHour[].revenue` | string (integer) \| integer | ya | Rupiah, tanpa desimal |
| `byHour[].avgPerDay` | number | ya |  |
| `byWeekday` | object[] | ya |  |
| `byWeekday[].weekday` | string (integer) \| integer | ya | ISO: 1 = Senin |
| `byWeekday[].activeDays` | string (integer) \| integer | ya |  |
| `byWeekday[].avgTransactions` | number | ya |  |
| `byWeekday[].avgRevenue` | string (integer) \| integer | ya |  |
| `bySource` | object[] | ya |  |
| `bySource[].key` | `cashier` \| `whatsapp` \| `qr_table` | ya |  |
| `bySource[].transactions` | string (integer) \| integer | ya |  |
| `bySource[].revenue` | string (integer) \| integer | ya | Rupiah, tanpa desimal |
| `bySource[].share` | number,null | ya | Persen 0–100, 1 desimal; null kalau pembagi 0 |
| `byType` | object[] | ya |  |
| `byType[].key` | `dine_in` \| `takeaway` \| `gojek_pickup` | ya |  |
| `byType[].transactions` | string (integer) \| integer | ya |  |
| `byType[].revenue` | string (integer) \| integer | ya | Rupiah, tanpa desimal |
| `byType[].share` | number,null | ya | Persen 0–100, 1 desimal; null kalau pembagi 0 |
| `byPaymentMethod` | object[] | ya |  |
| `byPaymentMethod[].key` | `cash` \| `qris_manual` \| `gateway` | ya |  |
| `byPaymentMethod[].transactions` | string (integer) \| integer | ya |  |
| `byPaymentMethod[].revenue` | string (integer) \| integer | ya | Rupiah, tanpa desimal |
| `byPaymentMethod[].share` | number,null | ya | Persen 0–100, 1 desimal; null kalau pembagi 0 |

### WaMessage

| Field | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- |
| `id` | string (uuid) | ya |  |
| `waMessageId` | string | ya |  |
| `direction` | `inbound` \| `outbound` | ya |  |
| `waPhone` | string | ya | Nomor WhatsApp, format 62xxxxxxxxxx |
| `body` | string | ya |  |
| `intent` | `ask_menu` \| `place_order` \| `check_queue` \| `other` | ya |  |
| `intentConfidence` | number,null | ya |  |
| `orderId` | string,null (uuid) | ya |  |
| `createdAt` | string (date-time) | ya | Waktu ISO 8601 (UTC) |

### WaMessageList

| Field | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- |
| `data` | object[] | ya |  |
| `data[].id` | string (uuid) | ya |  |
| `data[].waMessageId` | string | ya |  |
| `data[].direction` | `inbound` \| `outbound` | ya |  |
| `data[].waPhone` | string | ya | Nomor WhatsApp, format 62xxxxxxxxxx |
| `data[].body` | string | ya |  |
| `data[].intent` | `ask_menu` \| `place_order` \| `check_queue` \| `other` | ya |  |
| `data[].intentConfidence` | number,null | ya |  |
| `data[].orderId` | string,null (uuid) | ya |  |
| `data[].createdAt` | string (date-time) | ya | Waktu ISO 8601 (UTC) |

### WaLogResult

| Field | Tipe | Wajib | Keterangan |
| --- | --- | --- | --- |
| `id` | string,null (uuid) | ya |  |
| `duplicate` | boolean | ya |  |

