/**
 * API sungguhan di atas PGlite (skema + seed master, tanpa Docker/Postgres) untuk test integrasi
 * lintas bahasa (mis. bot/tests/test_integration_api.py) dan untuk mencoba web secara lokal.
 *
 *   bun apps/api/scripts/serve-test.ts            # port 3999, gateway mock
 *   PORT=4000 bun apps/api/scripts/serve-test.ts
 *   bun --env-file=.env apps/api/scripts/serve-test.ts   # PAYMENT_PROVIDER=ngonlenin → QRIS asli
 *
 * SERVICE_API_KEY = BOT_KEY dari test/helpers.ts. Data hilang saat proses berhenti.
 * Dengan Ngonlenin, QRIS yang dibuat sungguhan (tagihan menunggu di merchant) dan lunas hanya
 * kalau benar-benar dibayar; tanpa webhook publik, status diperbarui lewat "Cek pembayaran".
 */
import { createNgonleninGateway } from '../src/lib/payment-gateway.ts'
import { BOT_KEY, createTestApp } from '../test/helpers.ts'

const env = process.env
const port = Number(env.PORT ?? 3999)
const ngonlenin = env.PAYMENT_PROVIDER === 'ngonlenin'
const gateway = ngonlenin
  ? createNgonleninGateway({
      apiUrl: (env.NGONLENIN_API_URL ?? 'https://api.ngonlenin.id').replace(/\/+$/, ''),
      merchantId: env.NGONLENIN_MERCHANT_ID,
      apiKey: env.NGONLENIN_API_KEY,
      webhookSecret: env.NGONLENIN_WEBHOOK_SECRET,
      webhookSecretNext: env.NGONLENIN_WEBHOOK_SECRET_NEXT,
      customerEmail: env.NGONLENIN_CUSTOMER_EMAIL ?? 'pembeli@taichankating.id',
    })
  : undefined

const { app } = await createTestApp({ gateway })
Bun.serve({ port, hostname: '127.0.0.1', fetch: (req) => app.handle(req) })
console.info(
  `test API on http://127.0.0.1:${port} (x-api-key: ${BOT_KEY}, gateway: ${ngonlenin ? 'ngonlenin' : 'mock'})`,
)
