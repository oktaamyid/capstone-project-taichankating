import {
  deriveOrderStatus,
  derivePaymentStatus,
  isTakeaway,
  type OrderStage,
  type OrderStatus,
  type OrderType,
  type PaymentMethod,
  type StaffOrderSource,
  toBusinessDate,
} from '@taichan/shared'
import {
  and,
  asc,
  count,
  desc,
  eq,
  ilike,
  inArray,
  isNotNull,
  isNull,
  or,
  type SQL,
  sql,
} from 'drizzle-orm'
import type { Database } from '../../db/client.ts'
import {
  condiments,
  diningTables,
  menuCategories,
  menus,
  orderCondimentChecks,
  orderItems,
  orders,
  payments,
} from '../../db/schema.ts'
import * as fn from '../../db/sql.ts'
import { AppError, fromPgError, notFound } from '../../lib/errors.ts'
import { iso, pageMeta } from '../../lib/schema.ts'
import type { OrderCreateDto, OrderDto, OrderListQueryDto, PaymentDto } from './model.ts'

type OrderRow = typeof orders.$inferSelect

export function toPaymentDto(p: typeof payments.$inferSelect): PaymentDto {
  return {
    id: p.paymentId,
    method: p.method as PaymentMethod,
    status: derivePaymentStatus(p),
    amount: p.amount,
    paymentUrl: p.paymentUrl,
    qrContent: p.qrContent,
    expiresAt: iso(p.expiresAt),
    createdAt: p.createdAt.toISOString(),
    paidAt: iso(p.paidAt),
  }
}

/** Muat pesanan lengkap (item, pembayaran, checklist) dalam 4 query, urutan sesuai `ids`. */
export async function loadOrders(db: Database, ids: string[]): Promise<OrderDto[]> {
  if (ids.length === 0) return []
  const [rows, items, pays, checks] = await Promise.all([
    db
      .select({ order: orders, tableCode: diningTables.tableCode })
      .from(orders)
      .leftJoin(diningTables, eq(diningTables.tableId, orders.tableId))
      .where(inArray(orders.orderId, ids)),
    db
      .select({
        id: orderItems.orderItemId,
        orderId: orderItems.orderId,
        menuId: orderItems.menuId,
        menuName: menus.name,
        category: menuCategories.name,
        quantity: orderItems.quantity,
        unitPrice: orderItems.unitPrice,
        subtotal: orderItems.subtotal,
        note: orderItems.note,
      })
      .from(orderItems)
      .innerJoin(menus, eq(menus.menuId, orderItems.menuId))
      .innerJoin(menuCategories, eq(menuCategories.categoryId, menus.categoryId))
      .where(inArray(orderItems.orderId, ids))
      .orderBy(asc(orderItems.createdAt), asc(orderItems.orderItemId)),
    db
      .select()
      .from(payments)
      .where(inArray(payments.orderId, ids))
      .orderBy(desc(payments.createdAt)),
    db
      .select({
        orderId: orderCondimentChecks.orderId,
        condimentId: orderCondimentChecks.condimentId,
        name: condiments.name,
        packedAt: orderCondimentChecks.packedAt,
      })
      .from(orderCondimentChecks)
      .innerJoin(condiments, eq(condiments.condimentId, orderCondimentChecks.condimentId))
      .where(inArray(orderCondimentChecks.orderId, ids))
      .orderBy(asc(condiments.name)),
  ])
  const byId = new Map(rows.map((r) => [r.order.orderId, r]))
  return ids.flatMap((id) => {
    const r = byId.get(id)
    if (!r) return []
    const o = r.order
    const orderPays = pays.filter((p) => p.orderId === id)
    return [
      {
        id: o.orderId,
        businessDate: o.businessDate,
        queueNumber: o.queueNumber,
        status: deriveOrderStatus(o),
        customerName: o.customerName,
        customerWa: o.customerWa,
        source: o.orderSource as OrderDto['source'],
        type: o.orderType as OrderType,
        totalAmount: o.totalAmount,
        notes: o.notes,
        table: o.tableId && r.tableCode ? { id: o.tableId, code: r.tableCode } : null,
        createdBy: o.createdBy,
        createdAt: o.createdAt.toISOString(),
        queuedAt: iso(o.queuedAt),
        processingAt: iso(o.processingAt),
        readyAt: iso(o.readyAt),
        completedAt: iso(o.completedAt),
        cancelledAt: iso(o.cancelledAt),
        cancelReason: o.cancelReason,
        paid: orderPays.some((p) => p.paidAt && !p.refundRequiredAt),
        items: items
          .filter((i) => i.orderId === id)
          .map(({ orderId: _o, subtotal, ...i }) => ({
            ...i,
            subtotal: subtotal ?? i.quantity * i.unitPrice,
          })),
        payments: orderPays.map(toPaymentDto),
        condiments: checks
          .filter((c) => c.orderId === id)
          .map((c) => ({ condimentId: c.condimentId, name: c.name, packedAt: iso(c.packedAt) })),
      },
    ]
  })
}

export async function getOrder(db: Database, id: string): Promise<OrderDto> {
  const [order] = await loadOrders(db, [id])
  if (!order) throw notFound('Pesanan')
  return order
}

/** Kondisi SQL untuk status turunan (sama dengan `deriveOrderStatus`). */
export function statusCondition(status: OrderStatus): SQL {
  switch (status) {
    case 'awaiting_payment':
      return and(isNull(orders.queuedAt), isNull(orders.cancelledAt))!
    case 'queued':
      return and(
        isNotNull(orders.queuedAt),
        isNull(orders.processingAt),
        isNull(orders.cancelledAt),
      )!
    case 'processing':
      return and(
        isNotNull(orders.processingAt),
        isNull(orders.readyAt),
        isNull(orders.cancelledAt),
      )!
    case 'ready':
      return and(isNotNull(orders.readyAt), isNull(orders.completedAt))!
    case 'completed':
      return isNotNull(orders.completedAt)
    case 'cancelled':
      return isNotNull(orders.cancelledAt)
  }
}

export async function listOrders(db: Database, query: OrderListQueryDto) {
  const page = query.page ?? 1
  const limit = query.limit ?? 50
  const date = query.date ?? toBusinessDate()
  const filters: SQL[] = [eq(orders.businessDate, date)]
  if (query.status) filters.push(statusCondition(query.status))
  if (query.source) filters.push(eq(orders.orderSource, query.source))
  if (query.type) filters.push(eq(orders.orderType, query.type))
  if (query.q?.trim()) {
    const q = query.q.trim()
    const num = /^#?\d{1,4}$/.test(q) ? Number(q.replace('#', '')) : null
    filters.push(
      or(
        ilike(orders.customerName, `%${q.replace(/[%_\\]/g, '\\$&')}%`),
        ...(num !== null ? [eq(orders.queueNumber, num)] : []),
      )!,
    )
  }
  const where = and(...filters)
  const [totalRow] = await db.select({ n: count() }).from(orders).where(where)
  // FIFO: yang sudah antre urut nomor, yang menunggu bayar (tanpa nomor) di belakang.
  const ids = await db
    .select({ id: orders.orderId })
    .from(orders)
    .where(where)
    .orderBy(sql`${orders.queueNumber} ASC NULLS LAST`, asc(orders.createdAt))
    .limit(limit)
    .offset((page - 1) * limit)
  return {
    data: await loadOrders(
      db,
      ids.map((r) => r.id),
    ),
    meta: pageMeta(page, limit, totalRow?.n ?? 0),
  }
}

async function findByRequestId(db: Database, key: string): Promise<OrderRow | undefined> {
  const [row] = await db.select().from(orders).where(eq(orders.clientRequestId, key)).limit(1)
  return row
}

/**
 * Idempotency-Key hanya mengembalikan pesanan yang dibuat oleh pemanggil yang SAMA dengan kanal
 * yang sama. Kunci yang dipakai ulang pihak lain ditolak, supaya pesanan orang lain tidak bocor.
 */
function assertSameCaller(existing: OrderRow, input: OrderCreateDto, actorId: string | null) {
  if (existing.orderSource !== input.source || (existing.createdBy ?? null) !== (actorId ?? null)) {
    throw new AppError(
      409,
      'IDEMPOTENCY_KEY_REUSED',
      'Idempotency-Key sudah dipakai untuk permintaan lain. Buat kunci baru per pesanan.',
    )
  }
}

/**
 * Buat pesanan kasir / WhatsApp lewat `create_order` (harga, stok, nomor antrean dari DB).
 * `idempotencyKey` sama → pesanan yang sama dikembalikan (`created: false`), tidak dobel.
 */
export async function createStaffOrder(
  db: Database,
  input: OrderCreateDto,
  opts: { actorId: string | null; idempotencyKey?: string; serviceOnly?: boolean },
): Promise<{ order: OrderDto; created: boolean }> {
  if (opts.serviceOnly && input.source !== 'whatsapp') {
    throw new AppError(403, 'FORBIDDEN', 'Bot hanya boleh membuat pesanan WhatsApp')
  }
  if (opts.serviceOnly && input.payment) {
    // Pembayaran tunai/QRIS kasir hanya boleh dicatat staf yang menerima uangnya.
    throw new AppError(403, 'FORBIDDEN', 'Bot tidak boleh mencatat pembayaran')
  }
  if (input.source === 'whatsapp' && !input.customerWa) {
    throw new AppError(422, 'WHATSAPP_REQUIRED', 'Nomor WhatsApp wajib untuk pesanan WhatsApp')
  }
  if (input.items.some((i) => !i.menuId && !i.menuName)) {
    throw new AppError(422, 'INVALID_INPUT', 'Setiap item wajib punya menuId atau menuName')
  }
  if (opts.idempotencyKey) {
    const existing = await findByRequestId(db, opts.idempotencyKey)
    if (existing) {
      assertSameCaller(existing, input, opts.actorId)
      return { order: await getOrder(db, existing.orderId), created: false }
    }
  }
  try {
    const orderId = await db.transaction(async (tx) => {
      const { orderId } = await fn.createOrder(tx as unknown as Database, {
        customerName: input.customerName.trim(),
        source: input.source as StaffOrderSource,
        type: input.type,
        items: input.items,
        createdBy: opts.actorId,
        customerWa: input.customerWa ?? null,
        notes: input.notes ?? null,
        clientRequestId: opts.idempotencyKey ?? null,
      })
      if (input.payment) {
        await fn.createPayment(tx as unknown as Database, { orderId, method: input.payment.method })
      }
      return orderId
    })
    return { order: await getOrder(db, orderId), created: true }
  } catch (err) {
    // Request kembar yang datang bersamaan: yang kalah balapan mengembalikan pesanan pemenang.
    const pg = fromPgError(err)
    if (opts.idempotencyKey && pg?.errorCode === 'DUPLICATE_REQUEST') {
      const existing = await findByRequestId(db, opts.idempotencyKey)
      if (existing) {
        assertSameCaller(existing, input, opts.actorId)
        return { order: await getOrder(db, existing.orderId), created: false }
      }
    }
    throw err
  }
}

/**
 * Bot (x-api-key) hanya boleh membuat QRIS online (`gateway`) untuk pesanan WhatsApp.
 * Lunasnya tetap dari konfirmasi gateway, jadi bot tidak bisa menandai pesanan lunas sendiri;
 * tunai/QRIS kasir hanya dicatat staf yang menerima uangnya.
 */
export async function assertBotCanStartPayment(db: Database, orderId: string, method: string) {
  if (method !== 'gateway') {
    throw new AppError(403, 'FORBIDDEN', 'Bot hanya boleh membuat QRIS online (gateway)')
  }
  const [order] = await db
    .select({ source: orders.orderSource })
    .from(orders)
    .where(eq(orders.orderId, orderId))
    .limit(1)
  if (!order) throw notFound('Pesanan')
  if (order.source !== 'whatsapp') {
    throw new AppError(403, 'FORBIDDEN', 'Bot hanya boleh membuat QRIS untuk pesanan WhatsApp')
  }
}

export async function setStage(
  db: Database,
  orderId: string,
  input: { stage: OrderStage; expectedStatus?: OrderStatus; reason?: string },
  actorId: string | null,
): Promise<OrderDto> {
  if (input.stage === 'cancelled' && !input.reason?.trim()) {
    throw new AppError(422, 'REASON_REQUIRED', 'Alasan pembatalan wajib diisi')
  }
  await fn.setOrderStage(db, {
    orderId,
    stage: input.stage,
    userId: actorId,
    expectedStage: input.expectedStatus ?? null,
    reason: input.reason ?? null,
  })
  return getOrder(db, orderId)
}

export async function toggleCondiment(
  db: Database,
  orderId: string,
  condimentId: string,
  packed: boolean,
  actorId: string | null,
): Promise<OrderDto> {
  const [order] = await db.select().from(orders).where(eq(orders.orderId, orderId)).limit(1)
  if (!order) throw notFound('Pesanan')
  if (!isTakeaway(order.orderType as OrderType)) {
    throw new AppError(
      409,
      'NOT_TAKEAWAY',
      'Checklist pelengkap hanya untuk pesanan bungkus/pick-up',
    )
  }
  const updated = await db
    .update(orderCondimentChecks)
    .set({ packedAt: packed ? new Date() : null, packedBy: packed ? actorId : null })
    .where(
      and(
        eq(orderCondimentChecks.orderId, orderId),
        eq(orderCondimentChecks.condimentId, condimentId),
      ),
    )
    .returning({ id: orderCondimentChecks.condimentId })
  if (updated.length === 0) throw notFound('Pelengkap pada pesanan ini')
  return getOrder(db, orderId)
}

// ------------------------------------------------------------------ antrean publik

export async function queueBoard(db: Database, date = toBusinessDate()) {
  const rows = await db
    .select({ order: orders, tableCode: diningTables.tableCode })
    .from(orders)
    .leftJoin(diningTables, eq(diningTables.tableId, orders.tableId))
    .where(
      and(
        eq(orders.businessDate, date),
        isNotNull(orders.queuedAt),
        isNull(orders.completedAt),
        isNull(orders.cancelledAt),
      ),
    )
    .orderBy(asc(orders.queueNumber))
  const data = rows.map(({ order: o, tableCode }) => ({
    id: o.orderId,
    queueNumber: o.queueNumber!,
    displayName: o.customerName.trim().split(/\s+/)[0] ?? '',
    type: o.orderType as OrderType,
    status: deriveOrderStatus(o) as 'queued' | 'processing' | 'ready',
    tableCode,
  }))
  const serving = data.find((d) => d.status === 'processing')
  return { date, nowServing: serving?.queueNumber ?? null, data }
}

export async function queuePosition(db: Database, orderId: string) {
  const position = await fn.getQueuePosition(db, orderId)
  if (!position) throw notFound('Pesanan')
  const order = await getOrder(db, orderId)
  return {
    id: order.id,
    businessDate: order.businessDate,
    queueNumber: order.queueNumber,
    status: order.status,
    ordersAhead: position.ordersAhead,
    paid: order.paid,
    type: order.type,
    items: order.items.map((i) => ({
      menuName: i.menuName,
      quantity: i.quantity,
      subtotal: i.subtotal,
    })),
    totalAmount: order.totalAmount,
    createdAt: order.createdAt,
    readyAt: order.readyAt,
  }
}
