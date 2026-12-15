import { Elysia, t } from 'elysia'
import type { AppContext } from '../../context.ts'
import { rolesNote, security } from '../../lib/auth.ts'
import { errorModel } from '../../lib/errors.ts'
import { IdempotencyHeader, IsoDate, Uuid } from '../../lib/schema.ts'
import { getPaymentRow, startGatewayPayment } from '../payments/service.ts'
import * as fn from '../../db/sql.ts'
import { CondimentToggle, OrderListQuery, orderModel, PaymentCreate, StageInput } from './model.ts'
import {
  assertBotCanStartPayment,
  createStaffOrder,
  getOrder,
  listOrders,
  toPaymentDto,
  queueBoard,
  queuePosition,
  setStage,
  toggleCondiment,
} from './service.ts'

const STAFF = ['owner', 'cashier'] as const
const STAFF_AND_BOT = ['owner', 'cashier', 'service'] as const
const IdParam = t.Object({ id: Uuid('ID pesanan') })

export const ordersModule = ({ db, auth, gateway, config }: AppContext) =>
  new Elysia({ name: 'module.orders', prefix: '/orders', detail: { tags: ['Pesanan'] } })
    .use(auth.plugin)
    .use(errorModel)
    .use(orderModel)
    .get('', ({ query }) => listOrders(db, query), {
      auth: STAFF,
      query: OrderListQuery,
      response: { 200: 'OrderList', 401: 'ApiError', 403: 'ApiError', 422: 'ApiError' },
      detail: {
        operationId: 'listOrders',
        summary: 'Daftar pesanan per tanggal bisnis (urut nomor antrean)',
        description: `Default hari ini (WIB). Filter status turunan, kanal, jenis, dan pencarian nama/nomor. ${rolesNote(STAFF)}`,
        security: security(STAFF),
      },
    })
    .post(
      '',
      async ({ body, headers, principal, actorId, set }) => {
        const result = await createStaffOrder(db, body, {
          actorId,
          idempotencyKey: headers['idempotency-key'],
          serviceOnly: principal.kind === 'service',
        })
        set.status = result.created ? 201 : 200
        return result.order
      },
      {
        auth: STAFF_AND_BOT,
        body: 'OrderCreate',
        headers: IdempotencyHeader,
        response: {
          200: 'Order',
          201: 'Order',
          401: 'ApiError',
          403: 'ApiError',
          409: 'ApiError',
          422: 'ApiError',
        },
        detail: {
          operationId: 'createOrder',
          summary: 'Buat pesanan kasir / WhatsApp dan ambil nomor antrean',
          description:
            'Harga & total dihitung database dari menu aktif; stok harian (kalau diatur) dikurangi atomik. ' +
            'Opsional `payment` untuk langsung mencatat tunai/QRIS kasir. ' +
            'Kirim `Idempotency-Key` agar tombol yang ditekan dua kali tidak membuat pesanan dobel ' +
            '(201 = baru, 200 = pesanan yang sama dikembalikan). ' +
            `Bot hanya boleh source=whatsapp dan tidak boleh mengisi \`payment\` (403). ${rolesNote(STAFF_AND_BOT)}`,
          security: security(STAFF_AND_BOT),
        },
      },
    )
    .get('/:id', ({ params }) => getOrder(db, params.id), {
      auth: STAFF_AND_BOT,
      params: IdParam,
      response: {
        200: 'Order',
        401: 'ApiError',
        403: 'ApiError',
        404: 'ApiError',
        422: 'ApiError',
      },
      detail: {
        operationId: 'getOrder',
        summary: 'Detail pesanan',
        description: rolesNote(STAFF_AND_BOT),
        security: security(STAFF_AND_BOT),
      },
    })
    .post('/:id/stage', ({ params, body, actorId }) => setStage(db, params.id, body, actorId), {
      auth: STAFF,
      params: IdParam,
      body: StageInput,
      response: {
        200: 'Order',
        401: 'ApiError',
        403: 'ApiError',
        404: 'ApiError',
        409: 'ApiError',
        422: 'ApiError',
      },
      detail: {
        operationId: 'setOrderStage',
        summary: 'Majukan tahap pesanan (diproses / siap / selesai / batal)',
        description:
          'Urutan dijaga database: antre → diproses → siap → selesai. Selesai butuh lunas. ' +
          'Batal hanya sebelum siap dan sebelum lunas, wajib `reason`. Klik ulang tahap yang sama aman. ' +
          'Kirim `expectedStatus` untuk menolak perubahan kalau pesanan sudah diubah pengguna lain (409 STALE_STATE). ' +
          rolesNote(STAFF),
        security: security(STAFF),
      },
    })
    .post(
      '/:id/payments',
      async ({ params, body, principal, set }) => {
        if (principal.kind === 'service') {
          await assertBotCanStartPayment(db, params.id, body.method)
        }
        set.status = 201
        if (body.method === 'gateway') {
          return startGatewayPayment(db, gateway, params.id, { ttlMinutes: config.qrTtlMinutes })
        }
        const created = await fn.createPayment(db, { orderId: params.id, method: body.method })
        return toPaymentDto(await getPaymentRow(db, created.paymentId))
      },
      {
        auth: STAFF_AND_BOT,
        params: IdParam,
        body: PaymentCreate,
        response: {
          201: 'Payment',
          401: 'ApiError',
          403: 'ApiError',
          404: 'ApiError',
          409: 'ApiError',
          422: 'ApiError',
          502: 'ApiError',
          503: 'ApiError',
        },
        detail: {
          operationId: 'createOrderPayment',
          summary: 'Catat pembayaran pesanan (tunai, QRIS kasir, atau QRIS online)',
          description:
            '`cash` / `qris_manual`: langsung lunas (dikonfirmasi kasir). `gateway`: membuat QRIS online ' +
            'Ngonlenin dan mengembalikan `qrContent`/`paymentUrl`; lunas setelah dikonfirmasi gateway. ' +
            'Nominal selalu = total pesanan. 409 kalau pesanan batal atau sudah lunas. ' +
            'Bot hanya boleh `gateway` untuk pesanan WhatsApp (lainnya 403). ' +
            rolesNote(STAFF_AND_BOT),
          security: security(STAFF_AND_BOT),
        },
      },
    )
    .patch(
      '/:id/condiments/:condimentId',
      ({ params, body, actorId }) =>
        toggleCondiment(db, params.id, params.condimentId, body.packed, actorId),
      {
        auth: STAFF,
        params: t.Object({ id: Uuid('ID pesanan'), condimentId: Uuid('ID pelengkap') }),
        body: CondimentToggle,
        response: {
          200: 'Order',
          401: 'ApiError',
          403: 'ApiError',
          404: 'ApiError',
          409: 'ApiError',
          422: 'ApiError',
        },
        detail: {
          operationId: 'toggleOrderCondiment',
          summary: 'Centang pelengkap yang sudah dimasukkan ke kantong (bungkus/pick-up)',
          description: rolesNote(STAFF),
          security: security(STAFF),
        },
      },
    )

export const queueModule = ({ db }: AppContext) =>
  new Elysia({ name: 'module.queue', prefix: '/queue', detail: { tags: ['Antrean'] } })
    .use(errorModel)
    .use(orderModel)
    .get('/board', ({ query }) => queueBoard(db, query.date), {
      query: t.Object({ date: t.Optional(IsoDate) }),
      response: { 200: 'QueueBoard', 422: 'ApiError' },
      detail: {
        operationId: 'getQueueBoard',
        summary: 'Layar antrean publik',
        description:
          'Pesanan aktif (antre, diproses, siap) hari ini. Hanya nomor, nama depan, jenis, dan status. Publik.',
      },
    })
    .get('/orders/:id', ({ params }) => queuePosition(db, params.id), {
      params: IdParam,
      response: { 200: 'QueuePosition', 404: 'ApiError', 422: 'ApiError' },
      detail: {
        operationId: 'getQueuePosition',
        summary: 'Posisi antrean pembeli (link/QR struk)',
        description:
          'Publik dengan ID pesanan (UUID acak, tidak bisa ditebak). Tanpa nomor WhatsApp atau data pribadi lain.',
      },
    })
