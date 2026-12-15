/**
 * Alur bot WhatsApp/Telegram dari sisi API (x-api-key), persis urutan yang dipanggil `bot/`:
 * menu → buat pesanan (Idempotency-Key) → cek antrean → log chat. Plus batas hak akses bot.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { toBusinessDate } from '@taichan/shared'
import { BOT_KEY, createTestApp, MENU } from './helpers.ts'

let t: Awaited<ReturnType<typeof createTestApp>>
let kasir: string
let owner: string
beforeAll(async () => {
  t = await createTestApp()
  kasir = await t.login('kasir1')
  owner = await t.login('owner')
})
afterAll(() => t.close())

const bot = { 'x-api-key': BOT_KEY }
const WA = '6281234568111'
let keySeq = 0
const newKey = () => crypto.randomUUID()

/** Body yang sama dengan `build_order_body` di bot/app/backend.py. */
const waOrder = (extra: Record<string, unknown> = {}) => ({
  customerName: 'WA ••8111',
  source: 'whatsapp',
  type: 'takeaway',
  customerWa: WA,
  items: [
    { menuId: MENU.crispy, quantity: 2, note: 'pedas, sambal dipisah' },
    { menuId: MENU.jeruk, quantity: 1 },
  ],
  ...extra,
})

const createWa = (extra: Record<string, unknown> = {}, key = newKey()) =>
  t.req('POST', '/v1/orders', {
    headers: { ...bot, 'idempotency-key': key },
    body: waOrder(extra),
  })

describe('bot happy path', () => {
  test('menu → order → detail → queue → chat log', async () => {
    // 1. Menu publik, tanpa key (bot cache 5 menit).
    const menus = await t.req('GET', '/v1/menus')
    expect(menus.status).toBe(200)
    const crispy = menus.body.data.find((m: any) => m.id === MENU.crispy)
    const jeruk = menus.body.data.find((m: any) => m.id === MENU.jeruk)
    expect(crispy).toMatchObject({ active: true, category: 'Taichan' })

    // 2. Pembeli balas YA → POST /v1/orders.
    const created = await createWa()
    expect(created.status).toBe(201)
    expect(created.body).toMatchObject({
      source: 'whatsapp',
      type: 'takeaway',
      customerWa: WA,
      createdBy: null,
      paid: false,
      status: 'queued',
      businessDate: toBusinessDate(),
      totalAmount: crispy.price * 2 + jeruk.price,
    })
    expect(created.body.queueNumber).toBeGreaterThan(0)
    expect(created.body.items[0].note).toBe('pedas, sambal dipisah')
    const id = created.body.id

    // 3. Bot boleh baca detail pesanan.
    const detail = await t.req('GET', `/v1/orders/${id}`, { headers: bot })
    expect(detail.status).toBe(200)
    expect(detail.body.id).toBe(id)

    // 4. "cek antrean" → endpoint publik, tanpa data pribadi.
    const pos = await t.req('GET', `/v1/queue/orders/${id}`)
    expect(pos.status).toBe(200)
    expect(pos.body).toMatchObject({ id, status: 'queued', paid: false })
    expect(typeof pos.body.ordersAhead).toBe('number')
    expect(pos.body.customerWa).toBeUndefined()
    expect(pos.body.customerName).toBeUndefined()

    // 5. Log pesan masuk dengan orderId, lalu balasan keluar.
    const inbound = await t.req('POST', '/v1/wa/messages', {
      headers: bot,
      body: {
        waMessageId: `wamid.in.${id}`,
        direction: 'inbound',
        waPhone: WA,
        body: 'ya',
        intent: 'place_order',
        intentConfidence: 0.91,
        orderId: id,
      },
    })
    expect(inbound.status).toBe(201)
    const outbound = await t.req('POST', '/v1/wa/messages', {
      headers: bot,
      body: {
        waMessageId: `wamid.out.${id}`,
        direction: 'outbound',
        waPhone: WA,
        body: `Pesanan diterima! Nomor antrean #${created.body.queueNumber}`,
      },
    })
    expect(outbound.status).toBe(201)
    const log = await t.req('GET', `/v1/wa/messages?phone=${WA}`, { token: owner })
    expect(log.body.data.some((m: any) => m.orderId === id && m.intent === 'place_order')).toBe(
      true,
    )
  })

  test('the order shows up for the cashier and kitchen like any other', async () => {
    const created = await createWa()
    const list = await t.req('GET', '/v1/orders?source=whatsapp', { token: kasir })
    expect(list.status).toBe(200)
    expect(list.body.data.some((o: any) => o.id === created.body.id)).toBe(true)
    const board = await t.req('GET', '/v1/queue/board')
    expect(board.body.data.some((o: any) => o.id === created.body.id)).toBe(true)
  })

  test('each order type the AI can produce is accepted', async () => {
    for (const type of ['dine_in', 'takeaway', 'gojek_pickup']) {
      const res = await createWa({ type })
      expect(res.status).toBe(201)
      expect(res.body.type).toBe(type)
    }
  })

  test('queue position follows the stages the cashier sets', async () => {
    const id = (await createWa()).body.id
    const stage = (s: string, extra: Record<string, unknown> = {}) =>
      t.req('POST', `/v1/orders/${id}/stage`, { token: kasir, body: { stage: s, ...extra } })
    const pos = async () => (await t.req('GET', `/v1/queue/orders/${id}`)).body

    expect((await stage('processing')).status).toBe(200)
    expect((await pos()).status).toBe('processing')
    expect((await stage('ready')).status).toBe(200)
    const ready = await pos()
    expect(ready.status).toBe('ready')
    expect(ready.ordersAhead).toBeNull()
    expect(ready.readyAt).not.toBeNull()

    // Selesai butuh lunas; WA dibayar di kasir.
    expect((await stage('completed')).status).toBe(409)
    const pay = await t.req('POST', `/v1/orders/${id}/payments`, {
      token: kasir,
      body: { method: 'cash' },
    })
    expect(pay.status).toBe(201)
    expect((await stage('completed')).status).toBe(200)
    expect((await pos()).status).toBe('completed')
  })

  test('cancelled WA order reports cancelled to the buyer', async () => {
    const id = (await createWa()).body.id
    const cancel = await t.req('POST', `/v1/orders/${id}/stage`, {
      token: kasir,
      body: { stage: 'cancelled', reason: 'pembeli tidak datang' },
    })
    expect(cancel.status).toBe(200)
    const pos = await t.req('GET', `/v1/queue/orders/${id}`)
    expect(pos.body).toMatchObject({ status: 'cancelled', ordersAhead: null })
  })
})

describe('bot idempotency (YA dua kali / retry setelah timeout)', () => {
  test('same key returns the same order with 200', async () => {
    const key = newKey()
    const first = await createWa({}, key)
    const retry = await createWa({}, key)
    expect(first.status).toBe(201)
    expect(retry.status).toBe(200)
    expect(retry.body.id).toBe(first.body.id)
    expect(retry.body.queueNumber).toBe(first.body.queueNumber)
  })

  test('parallel retries with one key create one order', async () => {
    const key = newKey()
    const results = await Promise.all([createWa({}, key), createWa({}, key), createWa({}, key)])
    expect(new Set(results.map((r) => r.body.id)).size).toBe(1)
    expect(results.filter((r) => r.status === 201)).toHaveLength(1)
  })

  test('a key used by the cashier cannot be replayed by the bot', async () => {
    const key = newKey()
    const byCashier = await t.req('POST', '/v1/orders', {
      token: kasir,
      headers: { 'idempotency-key': key },
      body: waOrder(),
    })
    expect(byCashier.status).toBe(201)
    const byBot = await createWa({}, key)
    expect(byBot.status).toBe(409)
    expect(byBot.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED')
  })

  test('same key with a different body silently returns the first order', async () => {
    // Didokumentasikan sebagai perilaku saat ini: bot selalu memakai draft_id baru per draf,
    // jadi aman, tapi API tidak memeriksa isi body.
    const key = newKey()
    const first = await createWa({}, key)
    const other = await createWa({ items: [{ menuId: MENU.nasi, quantity: 5 }] }, key)
    expect(other.status).toBe(200)
    expect(other.body.id).toBe(first.body.id)
    expect(other.body.items).toHaveLength(2)
  })
})

describe('bot validation errors (pesan API ditampilkan ke pembeli)', () => {
  test('missing or malformed WhatsApp number', async () => {
    const missing = await createWa({ customerWa: undefined })
    expect(missing.status).toBe(422)
    expect(missing.body.error.code).toBe('WHATSAPP_REQUIRED')
    for (const customerWa of ['081234567890', '+6281234567890', '62812']) {
      const bad = await createWa({ customerWa })
      expect(bad.status).toBe(422)
    }
  })

  test('telegram source is not accepted yet', async () => {
    const res = await createWa({ source: 'telegram', customerWa: undefined })
    expect(res.status).toBe(422)
  })

  test('bot may not create cashier or QR orders', async () => {
    const cashier = await createWa({ source: 'cashier' })
    expect(cashier.status).toBe(403)
    const qr = await createWa({ source: 'qr_table' })
    expect(qr.status).toBe(422)
  })

  test('unknown, inactive and out-of-range items', async () => {
    const unknown = await createWa({ items: [{ menuName: 'bakso urat', quantity: 1 }] })
    expect(unknown.status).toBe(422)
    expect(unknown.body.error.message).toContain('bakso urat')

    const fakeId = await createWa({
      items: [{ menuId: '00000000-0000-4000-8000-000000000000', quantity: 1 }],
    })
    expect(fakeId.status).toBe(422)

    for (const quantity of [0, 100]) {
      expect((await createWa({ items: [{ menuId: MENU.crispy, quantity }] })).status).toBe(422)
    }
    expect((await createWa({ items: [] })).status).toBe(422)
    const tooMany = Array.from({ length: 31 }, () => ({ menuId: MENU.crispy, quantity: 1 }))
    expect((await createWa({ items: tooMany })).status).toBe(422)
    const longNote = await createWa({
      items: [{ menuId: MENU.crispy, quantity: 1, note: 'x'.repeat(101) }],
    })
    expect(longNote.status).toBe(422)
    expect((await createWa({ customerName: 'x'.repeat(51) })).status).toBe(422)
    expect((await createWa({ notes: 'x'.repeat(201) })).status).toBe(422)
  })

  test('inactive menu is refused', async () => {
    const menu = (await t.req('GET', '/v1/menus')).body.data.find((m: any) => m.id === MENU.nasi)
    const off = await t.req('PATCH', `/v1/menus/${MENU.nasi}`, {
      token: owner,
      body: { active: false },
    })
    expect(off.status).toBe(200)
    try {
      const res = await createWa({ items: [{ menuId: MENU.nasi, quantity: 1 }] })
      expect(res.status).toBeGreaterThanOrEqual(400)
      expect(res.status).toBeLessThan(500)
    } finally {
      await t.req('PATCH', `/v1/menus/${MENU.nasi}`, {
        token: owner,
        body: { active: true, price: menu.price },
      })
    }
  })

  test('sold out stock gives a readable 409', async () => {
    const date = toBusinessDate()
    const set = await t.req('PUT', `/v1/stocks/${date}`, {
      token: owner,
      body: { items: [{ menuId: MENU.original, initialStock: 1 }] },
    })
    expect(set.status).toBe(200)
    try {
      expect((await createWa({ items: [{ menuId: MENU.original, quantity: 1 }] })).status).toBe(201)
      const sold = await createWa({ items: [{ menuId: MENU.original, quantity: 1 }] })
      expect(sold.status).toBe(409)
      expect(typeof sold.body.error.message).toBe('string')
    } finally {
      await t.req('PUT', `/v1/stocks/${date}`, {
        token: owner,
        body: { items: [{ menuId: MENU.original, initialStock: null }] },
      })
    }
  })
})

describe('bot permissions', () => {
  test('no key or wrong key is 401', async () => {
    const none = await t.req('POST', '/v1/orders', { body: waOrder() })
    expect(none.status).toBe(401)
    const wrong = await t.req('POST', '/v1/orders', {
      headers: { 'x-api-key': 'salah'.padEnd(40, 'x') },
      body: waOrder(),
    })
    expect(wrong.status).toBe(401)
    const log = await t.req('POST', '/v1/wa/messages', {
      body: { waMessageId: 'w', direction: 'inbound', waPhone: WA, body: 'halo' },
    })
    expect(log.status).toBe(401)
  })

  test('bot cannot touch staff-only order endpoints', async () => {
    const id = (await createWa()).body.id
    const calls: [string, string, unknown?][] = [
      ['GET', '/v1/orders'],
      ['POST', `/v1/orders/${id}/stage`, { stage: 'processing' }],
      ['POST', `/v1/orders/${id}/payments`, { method: 'cash' }],
      ['POST', `/v1/orders/${id}/payments`, { method: 'qris_manual' }],
      ['GET', '/v1/wa/messages'],
      ['GET', '/v1/condiments'],
    ]
    for (const [method, path, body] of calls) {
      const res = await t.req(method, path, { headers: bot, body })
      expect([method, path, res.status]).toEqual([method, path, 403])
    }
  })

  test('bot cannot mark its own order as paid via the inline `payment` field', async () => {
    const before = (await t.req('GET', '/v1/orders?source=whatsapp', { token: kasir })).body.meta
      .total
    for (const method of ['cash', 'qris_manual']) {
      const res = await createWa({ payment: { method } })
      expect(res.status).toBe(403)
      expect(res.body.error.code).toBe('FORBIDDEN')
    }
    // Ditolak sebelum menulis apa pun: tidak ada pesanan yang terbuat.
    const after = (await t.req('GET', '/v1/orders?source=whatsapp', { token: kasir })).body.meta
      .total
    expect(after).toBe(before)
  })

  test('cashier can still record payment inline on a WhatsApp order', async () => {
    const res = await t.req('POST', '/v1/orders', {
      token: kasir,
      headers: { 'idempotency-key': newKey() },
      body: waOrder({ payment: { method: 'cash' } }),
    })
    expect(res.status).toBe(201)
    expect(res.body.paid).toBe(true)
  })
})

describe('bot QRIS (gateway) for WhatsApp orders', () => {
  const pay = (id: string, method = 'gateway') =>
    t.req('POST', `/v1/orders/${id}/payments`, { headers: bot, body: { method } })

  test('bot starts a QRIS; paying it is confirmed by the gateway, not the bot', async () => {
    const order = (await createWa()).body
    const qris = await pay(order.id)
    expect(qris.status).toBe(201)
    expect(qris.body).toMatchObject({
      method: 'gateway',
      status: 'pending',
      amount: order.totalAmount,
    })
    expect(qris.body.qrContent).toContain('MOCK-QRIS')

    // Bot membaca QRIS yang sama dari detail pesanan (alur "bayar" di bot).
    const detail = await t.req('GET', `/v1/orders/${order.id}`, { headers: bot })
    expect(detail.body.paid).toBe(false)
    expect(detail.body.payments.map((p: any) => p.id)).toContain(qris.body.id)

    // Simulasi gateway mock membayar → lunas.
    const paid = await t.req('POST', `/v1/payments/mock/${qris.body.id}/pay`, { body: {} })
    expect(paid.body.result).toBe('applied')
    expect((await t.req('GET', `/v1/orders/${order.id}`, { headers: bot })).body.paid).toBe(true)
    expect((await pay(order.id)).status).toBe(409)
  })

  test('asking again reuses the pending QRIS instead of creating a new one', async () => {
    const id = (await createWa()).body.id
    const first = await pay(id)
    const again = await pay(id)
    expect(again.status).toBe(201)
    expect(again.body.id).toBe(first.body.id)
  })

  test('bot may not record cash or manual QRIS', async () => {
    const id = (await createWa()).body.id
    for (const method of ['cash', 'qris_manual']) {
      const res = await pay(id, method)
      expect(res.status).toBe(403)
      expect(res.body.error.code).toBe('FORBIDDEN')
    }
    expect((await t.req('GET', `/v1/orders/${id}`, { headers: bot })).body.paid).toBe(false)
  })

  test('bot may not start a QRIS for cashier orders', async () => {
    const cashier = await t.req('POST', '/v1/orders', {
      token: kasir,
      body: waOrder({ source: 'cashier', customerWa: undefined }),
    })
    expect(cashier.status).toBe(201)
    const res = await pay(cashier.body.id)
    expect(res.status).toBe(403)
  })

  test('unknown order is 404, cancelled order is 409', async () => {
    expect((await pay('00000000-0000-4000-8000-000000000000')).status).toBe(404)
    const id = (await createWa()).body.id
    await t.req('POST', `/v1/orders/${id}/stage`, {
      token: kasir,
      body: { stage: 'cancelled', reason: 'tes' },
    })
    expect((await pay(id)).status).toBe(409)
  })

  test('staff keep every payment method', async () => {
    const id = (await createWa()).body.id
    const res = await t.req('POST', `/v1/orders/${id}/payments`, {
      token: kasir,
      body: { method: 'cash' },
    })
    expect(res.status).toBe(201)
  })
})

describe('bot chat log', () => {
  const msg = (extra: Record<string, unknown> = {}) => ({
    waMessageId: `wamid.${Date.now()}.${++keySeq}`,
    direction: 'inbound',
    waPhone: WA,
    body: 'halo min',
    ...extra,
  })

  test('every intent the bot maps to is accepted', async () => {
    for (const intent of ['ask_menu', 'place_order', 'check_queue', 'other']) {
      const res = await t.req('POST', '/v1/wa/messages', {
        headers: bot,
        body: msg({ intent, intentConfidence: 0.5 }),
      })
      expect(res.status).toBe(201)
    }
  })

  test('outbound messages may not carry an intent', async () => {
    const res = await t.req('POST', '/v1/wa/messages', {
      headers: bot,
      body: msg({ direction: 'outbound', intent: 'other' }),
    })
    expect(res.status).toBe(422)
  })

  test('bounds: confidence 0..1, body 1..4096, unknown intent', async () => {
    const bad = [
      msg({ intentConfidence: 1.5 }),
      msg({ intentConfidence: -0.1 }),
      msg({ body: '' }),
      msg({ body: 'x'.repeat(4097) }),
      msg({ intent: 'pesan' }),
      msg({ waMessageId: '' }),
    ]
    for (const body of bad) {
      expect((await t.req('POST', '/v1/wa/messages', { headers: bot, body })).status).toBe(422)
    }
    const max = await t.req('POST', '/v1/wa/messages', {
      headers: bot,
      body: msg({ body: 'x'.repeat(4096) }),
    })
    expect(max.status).toBe(201)
  })

  test('orderId pointing at no order is a client error, not a 500', async () => {
    const res = await t.req('POST', '/v1/wa/messages', {
      headers: bot,
      body: msg({ orderId: '00000000-0000-4000-8000-000000000000' }),
    })
    expect(res.status).toBeLessThan(500)
  })
})
