import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { BOT_KEY, createTestApp, TABLE_M01_TOKEN } from './helpers.ts'

let t: Awaited<ReturnType<typeof createTestApp>>
let owner: string
let kasir: string
beforeAll(async () => {
  t = await createTestApp({ publicWebUrl: 'https://taichan.test' })
  owner = await t.login('owner')
  kasir = await t.login('kasir1')
})
afterAll(() => t.close())

describe('menus', () => {
  test('public list of active menus with categories', async () => {
    const res = await t.req('GET', '/v1/menus')
    expect(res.status).toBe(200)
    expect(res.body.data.length).toBe(14)
    expect(res.body.data[0]).toMatchObject({ category: 'Taichan', active: true })
    expect((await t.req('GET', '/v1/menu-categories')).body.data.map((c: any) => c.name)).toEqual([
      'Taichan',
      'Minuman',
      'Karbo',
      'Tambahan',
    ])
  })

  test('owner manages menus; cashier cannot', async () => {
    const cat = (await t.req('GET', '/v1/menu-categories')).body.data[1].id
    const created = await t.req('POST', '/v1/menus', {
      token: owner,
      body: { name: 'Es Teh Jumbo', categoryId: cat, price: 8000 },
    })
    expect(created.status).toBe(201)
    expect(created.body).toMatchObject({ name: 'Es Teh Jumbo', category: 'Minuman', price: 8000 })
    const dup = await t.req('POST', '/v1/menus', {
      token: owner,
      body: { name: 'es teh jumbo', categoryId: cat, price: 8000 },
    })
    expect(dup.status).toBe(409)
    expect(dup.body.error.code).toBe('MENU_EXISTS')
    const off = await t.req('PATCH', `/v1/menus/${created.body.id}`, {
      token: owner,
      body: { active: false },
    })
    expect(off.body.active).toBe(false)
    expect(
      (await t.req('GET', '/v1/menus')).body.data.some((m: any) => m.id === created.body.id),
    ).toBe(false)
    expect(
      (
        await t.req('POST', '/v1/menus', {
          token: kasir,
          body: { name: 'X', categoryId: cat, price: 1 },
        })
      ).status,
    ).toBe(403)
  })
})

describe('tables & QR tokens', () => {
  test('only the owner sees QR tokens; rotating invalidates the old QR', async () => {
    const asKasir = await t.req('GET', '/v1/tables', { token: kasir })
    expect(asKasir.body.data[0].qrToken).toBeNull()
    const asOwner = await t.req('GET', '/v1/tables', { token: owner })
    const m01 = asOwner.body.data.find((x: any) => x.code === 'M01')
    expect(m01.qrUrl).toBe(`https://taichan.test/qr/${TABLE_M01_TOKEN}`)
    const rotated = await t.req('POST', `/v1/tables/${m01.id}/rotate-qr`, { token: owner })
    expect(rotated.body.qrToken).not.toBe(TABLE_M01_TOKEN)
    expect((await t.req('GET', `/v1/qr/${TABLE_M01_TOKEN}`)).status).toBe(404)
    expect((await t.req('GET', `/v1/qr/${rotated.body.qrToken}`)).status).toBe(200)
  })

  test('creating a table validates the code', async () => {
    const ok = await t.req('POST', '/v1/tables', { token: owner, body: { code: 'm09', seats: 2 } })
    expect(ok.status).toBe(201)
    expect(ok.body.code).toBe('M09')
    expect(ok.body.qrToken).toMatch(/^[a-f0-9]{32}$/)
    expect(
      (await t.req('POST', '/v1/tables', { token: owner, body: { code: 'M09' } })).status,
    ).toBe(409)
  })
})

describe('WhatsApp log', () => {
  test('bot logs messages idempotently; owner can read them', async () => {
    const headers = { 'x-api-key': BOT_KEY }
    const msg = {
      waMessageId: 'wamid.ABC',
      direction: 'inbound',
      waPhone: '6281234567890',
      body: 'menu apa aja kak?',
      intent: 'ask_menu',
      intentConfidence: 0.93,
    }
    const first = await t.req('POST', '/v1/wa/messages', { headers, body: msg })
    expect(first.status).toBe(201)
    expect(first.body.duplicate).toBe(false)
    const again = await t.req('POST', '/v1/wa/messages', { headers, body: msg })
    expect(again.status).toBe(200)
    expect(again.body.duplicate).toBe(true)
    const list = await t.req('GET', '/v1/wa/messages?phone=6281234567890', { token: owner })
    expect(list.body.data[0]).toMatchObject({ intent: 'ask_menu', intentConfidence: 0.93 })
    const badPhone = await t.req('POST', '/v1/wa/messages', {
      headers,
      body: { ...msg, waMessageId: 'x', waPhone: '0812' },
    })
    expect(badPhone.status).toBe(422)
  })
})
