import { useQuery } from '@tanstack/react-query'
import { CalendarDays, ChevronLeft, ChevronRight, Download } from 'lucide-react'
import { useState } from 'react'
import { api, unwrap } from '@/lib/api/client'
import { downloadCsv } from '@/lib/csv'
import {
  METHOD_LABEL,
  SOURCE_LABEL,
  TYPE_LABEL,
  addDays,
  formatTime,
  num,
  percent,
  rupiah,
  todayWib,
} from '@/lib/format'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { ErrorBox, Loading } from '@/components/app/states'
import { StatCard } from '@/components/app/stat-card'
import { StatusBadge } from '@/components/app/status-badge'

export function RekapApp() {
  const [date, setDate] = useState(todayWib())

  const report = useQuery({
    queryKey: ['report', 'daily', date],
    queryFn: () => unwrap(api.GET('/v1/reports/daily', { params: { query: { date } } })),
  })

  const orders = useQuery({
    queryKey: ['orders', date, 'rekap'],
    queryFn: () =>
      unwrap(api.GET('/v1/orders', { params: { query: { date, limit: 200 } } })),
  })

  const totals = report.data?.totals
  const maxHour = Math.max(1, ...(report.data?.byHour ?? []).map((row) => num(row.revenue)))

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="icon-sm" onClick={() => setDate(addDays(date, -1))}>
          <ChevronLeft />
        </Button>
        <div className="relative">
          <CalendarDays className="absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value || todayWib())}
            className="w-44 pl-9"
          />
        </div>
        <Button variant="outline" size="icon-sm" onClick={() => setDate(addDays(date, 1))}>
          <ChevronRight />
        </Button>
        <Button variant="ghost" size="sm" onClick={() => setDate(todayWib())}>
          Hari ini
        </Button>

        <Button
          variant="outline"
          size="sm"
          className="ml-auto"
          disabled={!report.data}
          onClick={() =>
            downloadCsv(`rekap-menu-${date}.csv`, [
              { laporan: 'ringkasan', kunci: 'omzet', nilai: num(totals?.revenue) },
              { laporan: 'ringkasan', kunci: 'transaksi', nilai: num(totals?.transactions) },
              { laporan: 'ringkasan', kunci: 'rata_rata', nilai: num(totals?.averageTransaction) },
              { laporan: 'ringkasan', kunci: 'item_terjual', nilai: num(totals?.itemsSold) },
              ...(report.data?.byMenu ?? []).map((row) => ({
                laporan: 'menu',
                kunci: `${row.category} / ${row.menuName}`,
                nilai: num(row.quantity),
                omzet: num(row.revenue),
              })),
            ])
          }
        >
          <Download /> Ekspor CSV
        </Button>
      </div>

      {report.isLoading ? (
        <Loading label="Menghitung rekap…" rows={5} />
      ) : report.error ? (
        <ErrorBox error={report.error} onRetry={() => report.refetch()} />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
            <StatCard label="Omzet lunas" value={rupiah(totals?.revenue)} hint={`${num(totals?.transactions)} transaksi`} />
            <StatCard label="Rata-rata / transaksi" value={rupiah(totals?.averageTransaction)} hint={`${num(totals?.itemsSold)} item terjual`} />
            <StatCard label="Dibatalkan" value={num(totals?.cancelledOrders)} hint="termasuk yang belum bayar" />
            <StatCard label="Belum bayar" value={num(totals?.awaitingPaymentOrders)} hint="menunggu pembayaran" />
          </div>

          <div className="grid gap-3 lg:grid-cols-2">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">Omzet per jam</CardTitle>
              </CardHeader>
              <CardContent className="space-y-1.5">
                {(report.data?.byHour ?? []).length === 0 ? (
                  <p className="py-6 text-center text-sm text-muted-foreground">Belum ada transaksi.</p>
                ) : (
                  (report.data?.byHour ?? []).map((row) => (
                    <div key={row.hour} className="flex items-center gap-2 text-xs">
                      <span className="tabular w-10 shrink-0 text-muted-foreground">
                        {String(row.hour).padStart(2, '0')}.00
                      </span>
                      <div className="h-4 flex-1 overflow-hidden rounded bg-muted">
                        <div
                          className="h-full rounded bg-primary/80"
                          style={{ width: `${Math.max(2, (num(row.revenue) / maxHour) * 100)}%` }}
                        />
                      </div>
                      <span className="tabular w-24 shrink-0 text-right">{rupiah(row.revenue)}</span>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">Kanal, jenis, pembayaran</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3 text-sm">
                {[
                  { title: 'Kanal', rows: report.data?.bySource ?? [], label: (key: string) => SOURCE_LABEL[key as keyof typeof SOURCE_LABEL] },
                  { title: 'Jenis', rows: report.data?.byType ?? [], label: (key: string) => TYPE_LABEL[key as keyof typeof TYPE_LABEL] },
                  { title: 'Pembayaran', rows: report.data?.byPaymentMethod ?? [], label: (key: string) => METHOD_LABEL[key as keyof typeof METHOD_LABEL] },
                ].map((group) => (
                  <div key={group.title} className="space-y-1">
                    <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                      {group.title}
                    </p>
                    {group.rows.length === 0 ? (
                      <p className="text-xs text-muted-foreground">—</p>
                    ) : (
                      group.rows.map((row) => (
                        <div key={row.key} className="flex justify-between gap-2">
                          <span>{group.label(row.key)}</span>
                          <span className="tabular text-muted-foreground">
                            {num(row.transactions)}× · {rupiah(row.revenue)} ({percent(row.share)})
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                ))}
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm">Menu terjual</CardTitle>
            </CardHeader>
            <CardContent className="px-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Menu</TableHead>
                    <TableHead>Kategori</TableHead>
                    <TableHead className="text-right">Qty</TableHead>
                    <TableHead className="text-right">Omzet</TableHead>
                    <TableHead className="text-right">Porsi</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(report.data?.byMenu ?? []).map((row) => (
                    <TableRow key={row.menuId}>
                      <TableCell className="font-medium">{row.menuName}</TableCell>
                      <TableCell className="text-muted-foreground">{row.category}</TableCell>
                      <TableCell className="tabular text-right">{num(row.quantity)}</TableCell>
                      <TableCell className="tabular text-right">{rupiah(row.revenue)}</TableCell>
                      <TableCell className="tabular text-right">{percent(row.revenueShare)}</TableCell>
                    </TableRow>
                  ))}
                  {(report.data?.byMenu ?? []).length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={5} className="py-8 text-center text-muted-foreground">
                        Tidak ada penjualan pada tanggal ini.
                      </TableCell>
                    </TableRow>
                  ) : null}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </>
      )}

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">Transaksi ({orders.data?.data.length ?? 0})</CardTitle>
        </CardHeader>
        <CardContent className="px-0">
          {orders.isLoading ? (
            <div className="px-4 py-6 text-sm text-muted-foreground">Memuat transaksi…</div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Jam</TableHead>
                  <TableHead>Pembeli</TableHead>
                  <TableHead>Jenis</TableHead>
                  <TableHead className="text-right">Total</TableHead>
                  <TableHead>Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(orders.data?.data ?? []).map((order) => (
                  <TableRow key={order.id}>
                    <TableCell className="tabular text-muted-foreground">{formatTime(order.createdAt)}</TableCell>
                    <TableCell>
                      <span className="font-medium">{order.customerName}</span>
                      <span className="tabular block text-xs text-muted-foreground">
                        {order.queueNumber == null ? 'tanpa antrean' : `#${order.queueNumber}`} ·{' '}
                        {SOURCE_LABEL[order.source]}
                      </span>
                    </TableCell>
                    <TableCell className="text-muted-foreground">{TYPE_LABEL[order.type]}</TableCell>
                    <TableCell className="tabular text-right">{rupiah(order.totalAmount)}</TableCell>
                    <TableCell>
                      <StatusBadge status={order.status} />
                    </TableCell>
                  </TableRow>
                ))}
                {(orders.data?.data ?? []).length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={5} className="py-8 text-center text-muted-foreground">
                      Belum ada transaksi.
                    </TableCell>
                  </TableRow>
                ) : null}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
