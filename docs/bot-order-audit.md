# Audit alur pesanan bot (WhatsApp / Telegram)

Tanggal: 2026-12-15. Basis: `main` @ `958d643`.

## Status live

| Host                              | `/health`                                | `GET /v1/menus` | `POST /v1/orders` tanpa key | `GET /v1/queue/orders/<uuid acak>` |
| --------------------------------- | ---------------------------------------- | --------------- | --------------------------- | ---------------------------------- |
| `taichan-api-staging.asqara.tech` | 200, `db: true`, gateway `ngonlenin`, v2 | 200, ada menu   | 401 `UNAUTHORIZED`          | 404 `NOT_FOUND`                    |
| `taichan-api.rin.ci`              | 200, `db: true`, gateway `mock`, v2      | 200, ada menu   | 401 `UNAUTHORIZED`          | -                                  |

Endpoint order sudah live dan terkunci dengan benar. **Belum diuji di live:** membuat pesanan dengan
`SERVICE_API_KEY` asli (key tidak tersedia, dan test akan membuat pesanan sungguhan). Bot sendiri
(`bot/`) tidak terlihat ter-deploy (README: deploy belum).

## Test yang ditambahkan

| File                                | Isi                                                                                                                                                | Jalankan                                                                                    |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `apps/api/test/bot-flow.test.ts`    | 22 test: alur menu → pesanan → detail → antrean → log; tahap dapur; idempotensi; validasi; stok habis; menu nonaktif; batas hak akses bot; log WA  | `bun test` (PGlite)                                                                         |
| `bot/tests/test_flows.py`           | 75 test: perintah cepat, cek antrean per status, YA/BATAL, draf diganti, fallback AI, error transient vs bisnis, hook link bayar, log WA, Telegram | `cd bot && pytest`                                                                          |
| `bot/tests/test_integration_api.py` | 10 test: `HttpBackend` + `Conversation` sungguhan terhadap API asli (bukan mock)                                                                   | `bun apps/api/scripts/serve-test.ts` lalu `BOT_IT_API_URL=http://127.0.0.1:3999 pytest ...` |
| `apps/api/scripts/serve-test.ts`    | API di atas PGlite + seed master di port 3999, untuk test integrasi lintas bahasa                                                                  |                                                                                             |

Hasil: `bun run check` lolos (API 83 pass / 14 skip, shared 8), `bot` 116 pass + 10 integrasi pass, `ruff` bersih.

## Kekurangan

### Bug / celah

1. ~~**Bot bisa menandai pesanan lunas tanpa uang masuk.**~~ **Diperbaiki di branch ini.**
   Field `payment` di body `POST /v1/orders` tidak dicek per peran, jadi key bot bisa membuat pesanan
   WA "lunas tunai". Sekarang `createStaffOrder` menolak `payment` dari bot (403 `FORBIDDEN`) sebelum
   menulis apa pun; kasir tetap boleh. Test: `bot cannot mark its own order as paid…` dan
   `cashier can still record payment inline…`.
2. **Idempotency-Key tidak membandingkan isi body.** Key sama + isi berbeda → pesanan pertama
   dikembalikan diam-diam (200). Aman untuk bot sekarang (draf baru = `uuid4` baru), tapi standar
   umumnya 422/409 kalau body beda.

### Fitur belum ada

3. **Telegram tidak bisa membuat pesanan di mode `http`.** `source` hanya `cashier | whatsapp`, dan
   WA wajib `customerWa` 62…. Perlu `telegram` di `STAFF_ORDER_SOURCES` + CHECK SQL + migrasi, lalu
   `API_ACCEPTS_TELEGRAM=1`.
4. ~~**Tidak ada link bayar dari bot.**~~ **Diperbaiki di branch ini (opsi b, PR 26).** Bot (x-api-key)
   boleh `POST /v1/orders/{id}/payments` khusus `method=gateway` dan hanya untuk pesanan WhatsApp;
   lunas tetap dari konfirmasi gateway. Bot di PR 26 masih memakai akun kasir; perlu diganti ke x-api-key.
5. **Pembeli tidak diberi tahu saat pesanan siap.** Bot hanya menjawab kalau ditanya ("cek antrean");
   tidak ada push saat status `ready`. Butuh webhook/polling dari API ke bot + template WA (di luar
   jendela 24 jam butuh template berbayar).
6. **Bot tidak bisa membatalkan pesanan** atas permintaan pembeli setelah YA; harus lewat kasir.
7. **Cek antrean hanya pesanan terakhir** per chat; pesanan sebelumnya di hari yang sama tidak bisa dicek.

### Operasional

8. **State percakapan di memori** (draf, pesanan terakhir, dedupe `wamid`). Restart/deploy ulang =
   draf hilang, "cek antrean" lupa pesanan, dan kiriman ulang Meta bisa diproses dua kali (API tetap
   menolak duplikat log, tapi balasan bisa terkirim lagi). Lebih dari satu instance bot = state pecah.
9. **Bot belum ter-deploy** dan butuh token WA permanen (System User); token sementara 24 jam.
10. **Rate limit tidak ada untuk key bot**: `POST /v1/orders` dengan key bot tidak dibatasi, beda dengan
    `/v1/qr/*`. Kalau bot dibanjiri chat, pesanan bisa dibanjiri juga.
11. **Test paralel PGlite agak flaky di beban tinggi**: sekali `bun run check` gagal di `beforeAll`
    QR/payments (timeout 5 dtk); jalan ulang lolos. Bukan dari test baru (lolos 2× tanpa beban), tapi
    pertimbangkan menaikkan timeout hook.

### Batas cakupan test

- Balapan sungguhan antar request (Idempotency-Key paralel) hanya teruji di
  `concurrency.pg.test.ts` yang butuh Postgres (`CONCURRENCY_DATABASE_URL`); di PGlite request jalan berurutan.
  Test itu tidak dijalankan di audit ini.
- Layanan `ai/` di test bot diganti `FakeAI`; kualitas intent/ekstraksi tidak diuji di sini (`ai/` punya test sendiri, 39 pass).
- Kirim pesan ke WhatsApp Cloud API / Telegram tidak diuji ke server Meta/Telegram asli.
