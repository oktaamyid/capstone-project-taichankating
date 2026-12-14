import { asc, eq, sql } from 'drizzle-orm'
import { Elysia, t } from 'elysia'
import type { AppContext } from '../../context.ts'
import { diningTables } from '../../db/schema.ts'
import * as fn from '../../db/sql.ts'
import { rolesNote, security } from '../../lib/auth.ts'
import { assertNotStale, errorModel, notFound } from '../../lib/errors.ts'
import { ExpectedUpdatedAt, IsoDateTime, List, Uuid } from '../../lib/schema.ts'

const STAFF = ['owner', 'cashier'] as const
const OWNER = ['owner'] as const

const Table = t.Object({
  id: Uuid(),
  code: t.String({ examples: ['M03'] }),
  seats: t.Integer(),
  active: t.Boolean(),
  qrToken: t.Nullable(t.String({ description: 'Hanya untuk owner' })),
  qrUrl: t.Nullable(t.String({ description: 'URL yang dicetak jadi QR. Hanya untuk owner' })),
  updatedAt: IsoDateTime,
})

const tableModel = new Elysia({ name: 'model.table' }).model({
  DiningTable: Table,
  DiningTableList: List(Table),
})

export const tablesModule = ({ db, auth, config }: AppContext) => {
  const toDto = (row: typeof diningTables.$inferSelect, owner: boolean) => ({
    id: row.tableId,
    code: row.tableCode,
    seats: row.seats,
    active: row.deactivatedAt === null,
    qrToken: owner ? row.qrToken : null,
    qrUrl: owner ? `${config.publicWebUrl}/qr/${row.qrToken}` : null,
    updatedAt: row.updatedAt.toISOString(),
  })
  const isOwner = (p: { kind: string; user?: { role: string } }) =>
    p.kind === 'dev' || (p.kind === 'user' && p.user?.role === 'owner')
  const getRow = async (id: string) => {
    const [row] = await db.select().from(diningTables).where(eq(diningTables.tableId, id)).limit(1)
    if (!row) throw notFound('Meja')
    return row
  }

  return new Elysia({ name: 'module.tables', prefix: '/tables', detail: { tags: ['Meja'] } })
    .use(auth.plugin)
    .use(errorModel)
    .use(tableModel)
    .get(
      '',
      async ({ principal }) => ({
        data: (await db.select().from(diningTables).orderBy(asc(diningTables.tableCode))).map((r) =>
          toDto(r, isOwner(principal)),
        ),
      }),
      {
        auth: STAFF,
        response: { 200: 'DiningTableList', 401: 'ApiError', 403: 'ApiError' },
        detail: {
          operationId: 'listTables',
          summary: 'Daftar meja',
          description: `Token & URL QR hanya ditampilkan untuk owner. ${rolesNote(STAFF)}`,
          security: security(STAFF),
        },
      },
    )
    .post(
      '',
      async ({ body, set }) => {
        const [row] = await db
          .insert(diningTables)
          .values({ tableCode: body.code.toUpperCase(), seats: body.seats ?? 4 })
          .returning()
        set.status = 201
        return toDto(row!, true)
      },
      {
        auth: OWNER,
        body: t.Object({
          code: t.String({ pattern: '^[A-Za-z0-9-]{1,10}$', examples: ['M09'] }),
          seats: t.Optional(t.Integer({ minimum: 1, maximum: 50 })),
        }),
        response: {
          201: 'DiningTable',
          401: 'ApiError',
          403: 'ApiError',
          409: 'ApiError',
          422: 'ApiError',
        },
        detail: {
          operationId: 'createTable',
          summary: 'Tambah meja (token QR dibuat otomatis)',
          description: rolesNote(OWNER),
          security: security(OWNER),
        },
      },
    )
    .patch(
      '/:id',
      async ({ params, body }) => {
        const row = await db.transaction(async (tx) => {
          const [current] = await tx
            .select({ updatedAt: diningTables.updatedAt })
            .from(diningTables)
            .where(eq(diningTables.tableId, params.id))
            .for('update')
          if (!current) throw notFound('Meja')
          assertNotStale(current.updatedAt, body.expectedUpdatedAt)
          const [updated] = await tx
            .update(diningTables)
            .set({
              ...(body.seats ? { seats: body.seats } : {}),
              ...(body.active === undefined
                ? {}
                : {
                    deactivatedAt: body.active
                      ? null
                      : sql`coalesce(${diningTables.deactivatedAt}, now())`,
                  }),
            })
            .where(eq(diningTables.tableId, params.id))
            .returning()
          return updated!
        })
        return toDto(row, true)
      },
      {
        auth: OWNER,
        params: t.Object({ id: Uuid('ID meja') }),
        body: t.Object({
          seats: t.Optional(t.Integer({ minimum: 1, maximum: 50 })),
          active: t.Optional(t.Boolean({ description: 'false = QR meja langsung ditolak' })),
          expectedUpdatedAt: t.Optional(ExpectedUpdatedAt),
        }),
        response: {
          200: 'DiningTable',
          401: 'ApiError',
          403: 'ApiError',
          404: 'ApiError',
          409: 'ApiError',
          422: 'ApiError',
        },
        detail: {
          operationId: 'updateTable',
          summary: 'Ubah kursi atau aktif/nonaktifkan meja',
          description: rolesNote(OWNER),
          security: security(OWNER),
        },
      },
    )
    .post(
      '/:id/rotate-qr',
      async ({ params }) => {
        await getRow(params.id)
        await fn.rotateTableQr(db, params.id)
        return toDto(await getRow(params.id), true)
      },
      {
        auth: OWNER,
        params: t.Object({ id: Uuid('ID meja') }),
        response: {
          200: 'DiningTable',
          401: 'ApiError',
          403: 'ApiError',
          404: 'ApiError',
          422: 'ApiError',
        },
        detail: {
          operationId: 'rotateTableQr',
          summary: 'Ganti token QR meja (QR lama langsung tidak berlaku)',
          description: `Pakai kalau foto QR disalahgunakan, lalu cetak ulang. ${rolesNote(OWNER)}`,
          security: security(OWNER),
        },
      },
    )
}
