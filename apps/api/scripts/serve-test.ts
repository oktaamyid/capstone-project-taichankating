/**
 * API sungguhan di atas PGlite (skema + seed master, tanpa Docker/Postgres) untuk test integrasi
 * lintas bahasa, mis. bot/tests/test_integration_api.py.
 *
 *   bun apps/api/scripts/serve-test.ts            # port 3999
 *   PORT=4000 bun apps/api/scripts/serve-test.ts
 *
 * SERVICE_API_KEY = BOT_KEY dari test/helpers.ts. Data hilang saat proses berhenti.
 */
import { BOT_KEY, createTestApp } from '../test/helpers.ts'

const port = Number(process.env.PORT ?? 3999)
const { app } = await createTestApp()
Bun.serve({ port, hostname: '127.0.0.1', fetch: (req) => app.handle(req) })
console.info(`test API on http://127.0.0.1:${port} (x-api-key: ${BOT_KEY})`)
