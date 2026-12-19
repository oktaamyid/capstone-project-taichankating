import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createHmac } from 'node:crypto'
import { createTestApp, fakeNgonlenin, MENU, TABLE_M01_TOKEN } from './helpers.ts'

const sign = (raw: string, secret = 'whsec_test') =>
  createHmac('sha256', secret).update(raw).digest('hex')

describe('QR self-order with mock gateway', () => {
  let t: Awaited<ReturnType<typeof createTestApp>>
  beforeAll(async () => {
    t = await createTestApp()
  })
  afterAll(() => t.close())

  const guest = crypto.randomUUID()
  const order = (key = crypto.randomUUID(), items = [{ menuId: MENU.original, quantity: 2 }]) =>
    t.req('POST', `/v1/qr/${TABLE_M01_TOKEN}/orders`, {
      body: { items },
      headers: { 'x-guest-token': guest, 'idempotency-key': key },
    })

  test('QR menu is public; bad or inactive tokens are 404', async () => {
    const res = await t.req('GET', `/v1/qr/${TABLE_M01_TOKEN}`)
    expect(res.status).toBe(200)
    expect(res.body.table.code).toBe('M01')
    expect(res.body.categories[0].name).toBe('Taichan')
    const bad = await t.req('GET', `/v1/qr/${'0'.repeat(32)}`)
    expect(bad.status).toBe(404)
    expect(bad.body.error.code).toBe('TABLE_NOT_FOUND')
  })

  test('order waits for payment, has a QRIS, and is idempotent', async () => {
    const key = crypto.randomUUID()
    const first = await order(key)
    expect(first.status).toBe(201)
    expect(first.body).toMatchObject({
      status: 'awaiting_payment',
      queueNumber: null,
      paid: false,
      totalAmount: 40000,
    })
    expect(first.body.payment).toMatchObject({
      method: 'gateway',
      status: 'pending',
      amount: 40000,
    })
    expect(first.body.payment.qrContent).toContain('MOCK-QRIS')
    const again = await order(key)
    expect(again.status).toBe(200)
    expect(again.body.id).toBe(first.body.id)
    expect(again.body.payment.id).toBe(first.body.payment.id)
    // Tidak tampil di layar antrean sebelum lunas.
    const board = await t.req('GET', '/v1/queue/board')
    expect(board.body.data.some((d: any) => d.id === first.body.id)).toBe(false)
  })

  test('paying (mock) puts the order in the queue with a number', async () => {
    const created = (await order()).body
    const ref = created.payment.id
    const paid = await t.req('POST', `/v1/payments/mock/${ref}/pay`, { body: {} })
    expect(paid.body.result).toBe('applied')
    const mine = await t.req('GET', '/v1/qr/orders', { headers: { 'x-guest-token': guest } })
    const o = mine.body.data.find((x: any) => x.id === created.id)
    expect(o).toMatchObject({ status: 'queued', paid: true })
    expect(o.queueNumber).toBeGreaterThan(0)
  })

  test('pending orders per table are capped', async () => {
    let status = 201
    for (let i = 0; i < 4 && status !== 409; i++) status = (await order()).status
    expect(status).toBe(409)
  })

  test('another device cannot renew payment for someone else’s order', async () => {
    const owner = await t.login('owner')
    const list = await t.req('GET', '/v1/orders?status=awaiting_payment', { token: owner })
    const id = list.body.data[0].id
    const res = await t.req('POST', `/v1/qr/orders/${id}/payment`, {
      headers: { 'x-guest-token': crypto.randomUUID() },
    })
    expect(res.status).toBe(404)
  })

  test('guest headers are required', async () => {
    const res = await t.req('POST', `/v1/qr/${TABLE_M01_TOKEN}/orders`, {
      body: { items: [{ menuId: MENU.original, quantity: 1 }] },
    })
    expect(res.status).toBe(422)
  })
})

describe('Ngonlenin gateway & webhook security', () => {
  let t: Awaited<ReturnType<typeof createTestApp>>
  let ng: ReturnType<typeof fakeNgonlenin>
  let kasir: string
  let owner: string
  beforeAll(async () => {
    ng = fakeNgonlenin()
    t = await createTestApp({ gateway: ng.gateway })
    kasir = await t.login('kasir1')
    owner = await t.login('owner')
  })
  afterAll(() => t.close())

  async function gatewayOrder() {
    const order = (
      await t.req('POST', '/v1/orders', {
        token: kasir,
        body: {
          customerName: 'Rina',
          source: 'cashier',
          type: 'takeaway',
          items: [{ menuId: MENU.crispy, quantity: 1 }],
        },
      })
    ).body
    const payment = await t.req('POST', `/v1/orders/${order.id}/payments`, {
      token: kasir,
      body: { method: 'gateway' },
    })
    expect(payment.status).toBe(201)
    return { order, payment: payment.body }
  }
  const webhook = (payload: unknown, headers: Record<string, string> = {}) => {
    const raw = JSON.stringify(payload)
    return t.req('POST', '/v1/webhooks/ngonlenin', {
      raw,
      headers: { 'x-ngonlenin-signature': sign(raw), ...headers },
    })
  }
  const getOrder = (id: string) =>
    t.req('GET', `/v1/orders/${id}`, { token: kasir }).then((r) => r.body)

  test('creating a QRIS calls Ngonlenin per its API contract', async () => {
    const { payment } = await gatewayOrder()
    const call = ng.calls.at(-1)!
    expect(call.method).toBe('POST')
    expect(call.url).toBe('https://api.ngonlenin.test/merchants/merchant-1/external/payments/')
    expect(call.auth).toBe('Bearer test-api-key')
    expect(call.body).toMatchObject({ orderReference: payment.id, amount: '23000', method: 'qris' })
    expect(call.body.customer).toMatchObject({ name: 'Rina', email: 'kasir@taichankating.id' })
    expect(payment).toMatchObject({ status: 'pending', qrContent: `000201FAKEQRIS${payment.id}` })
  })

  test('customer names are sent as plain ASCII (Ngonlenin fails non-ASCII names)', async () => {
    const order = (
      await t.req('POST', '/v1/orders', {
        token: kasir,
        body: {
          customerName: 'WA ••8111',
          source: 'whatsapp',
          customerWa: '6281234568111',
          type: 'takeaway',
          items: [{ menuId: MENU.crispy, quantity: 1 }],
        },
      })
    ).body
    await t.req('POST', `/v1/orders/${order.id}/payments`, {
      token: kasir,
      body: { method: 'gateway' },
    })
    expect(ng.calls.at(-1)!.body.customer.name).toBe('WA 8111')
  })

  test('signed webhook marks the order paid after confirming with the API', async () => {
    const { order, payment } = await gatewayOrder()
    ng.setStatus(payment.id, 'paid')
    const res = await webhook({
      id: 'evt_1',
      type: 'payment.paid',
      data: { orderReference: payment.id },
    })
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ received: true, result: 'applied' })
    expect((await getOrder(order.id)).paid).toBe(true)
    // Dikirim ulang (retry) → diproses sekali saja.
    const dup = await webhook({
      id: 'evt_1',
      type: 'payment.paid',
      data: { orderReference: payment.id },
    })
    expect(dup.body.result).toBe('duplicate_event')
  })

  test('the rotation secret (x-ngonlenin-signature-next) is accepted', async () => {
    const { order, payment } = await gatewayOrder()
    ng.setStatus(payment.id, 'paid')
    const raw = JSON.stringify({
      id: 'evt_rot',
      type: 'payment.paid',
      data: { orderReference: payment.id },
    })
    const res = await t.req('POST', '/v1/webhooks/ngonlenin', {
      raw,
      headers: {
        'x-ngonlenin-signature': 'deadbeef',
        'x-ngonlenin-signature-next': sign(raw, 'whsec_next'),
      },
    })
    expect(res.body.result).toBe('applied')
    expect((await getOrder(order.id)).paid).toBe(true)
  })

  test('FORGED webhook claiming "paid" cannot mark an unpaid order as paid', async () => {
    const { order, payment } = await gatewayOrder()
    // Gateway (sumber kebenaran) masih awaiting_payment.
    const forged = await webhook(
      {
        id: 'evt_fake',
        type: 'payment.paid',
        data: { orderReference: payment.id, status: 'paid', amount: '23000' },
      },
      { 'x-ngonlenin-signature': sign('lain', 'tebakan-secret') },
    )
    expect(forged.status).toBe(200)
    expect(forged.body.result).toBe('no_change')
    expect((await getOrder(order.id)).paid).toBe(false)
    // Bahkan dengan tanda tangan valid, isi webhook "paid" diabaikan kalau API bilang belum.
    const signedLie = await webhook({
      id: 'evt_lie',
      type: 'payment.paid',
      data: { orderReference: payment.id, status: 'paid' },
    })
    expect(signedLie.body.result).toBe('no_change')
    expect((await getOrder(order.id)).paid).toBe(false)
    const issues = await t.req('GET', '/v1/payments/issues', { token: owner })
    expect(issues.body.data.some((i: any) => i.issue === 'invalid_signature')).toBe(true)
  })

  test('amount mismatch reported by the gateway is not applied', async () => {
    const { order, payment } = await gatewayOrder()
    ng.setStatus(payment.id, 'paid', 1000)
    const res = await webhook({
      id: 'evt_amt',
      type: 'payment.paid',
      data: { orderReference: payment.id },
    })
    expect(res.body.result).toBe('amount_mismatch')
    expect((await getOrder(order.id)).paid).toBe(false)
  })

  test('unknown references are logged, not applied; malformed bodies are 400', async () => {
    const unknown = await webhook({
      id: 'evt_u',
      type: 'payment.paid',
      data: { orderReference: 'ORD-tidak-ada' },
    })
    expect(unknown.status).toBe(200)
    expect(unknown.body.result).toBe('unknown_payment')
    expect(ng.calls.at(-1)!.url).not.toContain('ORD-tidak-ada') // tidak memanggil API untuk ref asing
    const bad = await t.req('POST', '/v1/webhooks/ngonlenin', { raw: '{not json' })
    expect(bad.status).toBe(400)
    const noRef = await webhook({ type: 'payment.paid', data: {} })
    expect(noRef.status).toBe(200)
    expect(noRef.body.result).toBe('ignored')
  })

  test('webhook.test from the dashboard is acknowledged only with a valid signature', async () => {
    const payload = { id: 'evt_test', type: 'webhook.test', data: { message: 'hello' } }
    const raw = JSON.stringify(payload)
    const ts = String(Math.floor(Date.now() / 1000))
    const headers = {
      'x-ngonlenin-event': 'webhook.test',
      'x-ngonlenin-event-id': '01a26027-17a0-7582-8a60-01f3a91dabf0',
      'x-ngonlenin-timestamp': ts,
    }
    // Format asli Ngonlenin: sha256=<hex>, plus header timestamp.
    const ok = await t.req('POST', '/v1/webhooks/ngonlenin', {
      raw,
      headers: { ...headers, 'x-ngonlenin-signature': `sha256=${sign(raw)}` },
    })
    expect(ok.status).toBe(200)
    expect(ok.body).toEqual({ received: true, result: 'ignored' })
    const signedWithTs = await t.req('POST', '/v1/webhooks/ngonlenin', {
      raw,
      headers: { ...headers, 'x-ngonlenin-signature': `sha256=${sign(`${ts}.${raw}`)}` },
    })
    expect(signedWithTs.status).toBe(200)
    const bad = await t.req('POST', '/v1/webhooks/ngonlenin', {
      raw,
      headers: { ...headers, 'x-ngonlenin-signature': 'sha256=deadbeef' },
    })
    expect(bad.status).toBe(401)
    expect(bad.body.error.code).toBe('INVALID_SIGNATURE')
  })

  test('payment.expired closes the pending QRIS; a late "paid" after cancel requires refund', async () => {
    const { order, payment } = await gatewayOrder()
    ng.setStatus(payment.id, 'expired')
    expect(
      (
        await webhook({
          id: 'evt_exp',
          type: 'payment.expired',
          data: { orderReference: payment.id },
        })
      ).body.result,
    ).toBe('applied')
    expect((await getOrder(order.id)).payments[0].status).toBe('expired')

    const second = await t.req('POST', `/v1/orders/${order.id}/payments`, {
      token: kasir,
      body: { method: 'gateway' },
    })
    await t.req('POST', `/v1/orders/${order.id}/stage`, {
      token: kasir,
      body: { stage: 'cancelled', reason: 'Pembeli pergi' },
    })
    ng.setStatus(second.body.id, 'paid')
    const late = await webhook({
      id: 'evt_late',
      type: 'payment.paid',
      data: { orderReference: second.body.id },
    })
    expect(late.body.result).toBe('refund_required')
    const issues = await t.req('GET', '/v1/payments/issues', { token: owner })
    expect(
      issues.body.data.some(
        (i: any) => i.issue === 'refund_required' && i.paymentId === second.body.id,
      ),
    ).toBe(true)
    expect(
      (await t.req('POST', `/v1/payments/${second.body.id}/refund`, { token: kasir })).status,
    ).toBe(403)
    const refunded = await t.req('POST', `/v1/payments/${second.body.id}/refund`, { token: owner })
    expect(refunded.body.status).toBe('refunded')
  })

  test('manual sync pulls the status when the webhook never arrives', async () => {
    const { order, payment } = await gatewayOrder()
    ng.setStatus(payment.id, 'paid')
    const res = await t.req('POST', `/v1/payments/${payment.id}/sync`, { token: kasir })
    expect(res.body.result).toBe('applied')
    expect(res.body.payment.status).toBe('paid')
    expect((await getOrder(order.id)).paid).toBe(true)
  })

  test('gateway outage → 502 with a clear error, pending payment is marked failed', async () => {
    const order = (
      await t.req('POST', '/v1/orders', {
        token: kasir,
        body: {
          customerName: 'Ani',
          source: 'cashier',
          type: 'dine_in',
          items: [{ menuId: MENU.jeruk, quantity: 1 }],
        },
      })
    ).body
    ng.setDown(true)
    const res = await t.req('POST', `/v1/orders/${order.id}/payments`, {
      token: kasir,
      body: { method: 'gateway' },
    })
    ng.setDown(false)
    expect(res.status).toBe(502)
    expect(res.body.error.code).toBe('GATEWAY_UNREACHABLE')
    expect((await getOrder(order.id)).payments[0].status).toBe('failed')
  })

  test('mock payment route does not exist with the real gateway', async () => {
    expect((await t.req('POST', '/v1/payments/mock/abc/pay', { body: {} })).status).toBe(404)
  })
})
