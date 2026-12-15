import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlertTriangle,
  CalendarRange,
  Download,
  RefreshCw,
  Sparkles,
  TrendingDown,
  TrendingUp,
} from 'lucide-react'
import { useState } from 'react'
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, XAxis, YAxis } from 'recharts'
import { ANALYTICS_URL, analytics, downloadFile, unwrap } from '@/lib/api/client'
import { formatTime, num, percent, rupiah } from '@/lib/format'
import { cn } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from '@/components/ui/chart'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { ErrorBox, Loading } from '@/components/app/states'
import { StatCard } from '@/components/app/stat-card'

type Granularity = 'day' | 'week' | 'month'

const TREND_CONFIG: ChartConfig = {
  revenue: { label: 'Omzet', color: 'var(--primary)' },
}

const PEAK_CONFIG: ChartConfig = {
  revenue: { label: 'Omzet', color: 'var(--primary)' },
}

const CSV_REPORTS = [
  { id: 'daily', label: 'Harian' },
  { id: 'menus', label: 'Per menu' },
  { id: 'hourly', label: 'Per jam' },
  { id: 'transactions', label: 'Transaksi' },
] as const

function formatInt(value: string | number | null | undefined): string {
  return new Intl.NumberFormat('id-ID').format(Math.round(num(value)))
}

function formatCompactRupiah(value: number): string {
  if (value >= 1_000_000) {
    return `Rp ${(value / 1_000_000).toFixed(1).replace('.0', '')} jt`
  }
  if (value >= 1_000) {
    return `Rp ${Math.round(value / 1_000)} rb`
  }
  return `Rp ${Math.round(value)}`
}

function isLowerBetter(kpiKey: string): boolean {
  return /cancel|lead|wait|time/i.test(kpiKey)
}

export function DasborApp() {
  const queryClient = useQueryClient()
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [granularity, setGranularity] = useState<Granularity>('day')

  const meta = useQuery({
    queryKey: ['analytics', 'meta'],
    queryFn: () => unwrap(analytics.GET('/v1/analytics/meta')),
    staleTime: 5 * 60_000,
  })

  const start = from || meta.data?.defaultRange.from || ''
  const end = to || meta.data?.defaultRange.to || ''
  const ready = Boolean(start && end)
  const filter = { from: start || undefined, to: end || undefined }

  const today = useQuery({
    queryKey: ['analytics', 'today'],
    queryFn: () => unwrap(analytics.GET('/v1/analytics/today', { params: { query: {} } })),
    refetchInterval: 60_000,
  })
  const overview = useQuery({
    queryKey: ['analytics', 'overview', filter.from, filter.to],
    queryFn: () => unwrap(analytics.GET('/v1/analytics/overview', { params: { query: filter } })),
    enabled: ready,
  })
  const trend = useQuery({
    queryKey: ['analytics', 'trend', filter.from, filter.to, granularity],
    queryFn: () =>
      unwrap(analytics.GET('/v1/analytics/trend', { params: { query: { ...filter, granularity } } })),
    enabled: ready,
  })
  const insights = useQuery({
    queryKey: ['analytics', 'insights', filter.from, filter.to],
    queryFn: () => unwrap(analytics.GET('/v1/analytics/insights', { params: { query: filter } })),
    enabled: ready,
  })
  const menus = useQuery({
    queryKey: ['analytics', 'menus', filter.from, filter.to],
    queryFn: () =>
      unwrap(analytics.GET('/v1/analytics/menus', { params: { query: { ...filter, sort: 'revenue' } } })),
    enabled: ready,
  })
  const pairs = useQuery({
    queryKey: ['analytics', 'pairs', filter.from, filter.to],
    queryFn: () =>
      unwrap(analytics.GET('/v1/analytics/menus/pairs', { params: { query: filter } })),
    enabled: ready,
  })
  const peak = useQuery({
    queryKey: ['analytics', 'peak', filter.from, filter.to],
    queryFn: () => unwrap(analytics.GET('/v1/analytics/peak-hours', { params: { query: filter } })),
    enabled: ready,
  })
  const channels = useQuery({
    queryKey: ['analytics', 'channels', filter.from, filter.to],
    queryFn: () => unwrap(analytics.GET('/v1/analytics/channels', { params: { query: filter } })),
    enabled: ready,
  })
  const leadTime = useQuery({
    queryKey: ['analytics', 'lead', filter.from, filter.to],
    queryFn: () =>
      unwrap(analytics.GET('/v1/analytics/operations/lead-time', { params: { query: filter } })),
    enabled: ready,
  })
  const cancellations = useQuery({
    queryKey: ['analytics', 'cancellations', filter.from, filter.to],
    queryFn: () =>
      unwrap(analytics.GET('/v1/analytics/operations/cancellations', { params: { query: filter } })),
    enabled: ready,
  })
  const payments = useQuery({
    queryKey: ['analytics', 'payments', filter.from, filter.to],
    queryFn: () => unwrap(analytics.GET('/v1/analytics/payments', { params: { query: filter } })),
    enabled: ready,
  })

  const kpis = overview.data?.kpis ?? []
  const primaryKpis = kpis.slice(0, 4)
  const secondaryKpis = kpis.slice(4)
  const insightsItems = insights.data?.items ?? []
  const pairItems = pairs.data?.items ?? []
  const trendPoints = trend.data?.points ?? []
  const peakHours = peak.data?.byHour ?? []

  const formatKpiValue = (kpi: (typeof kpis)[number]) =>
    kpi.unit === 'rupiah'
      ? rupiah(kpi.value)
      : kpi.unit === 'percent'
        ? percent(kpi.value)
        : kpi.unit === 'minutes'
          ? `${num(kpi.value)} mnt`
          : formatInt(kpi.value)

  const exportCsv = (report: 'daily' | 'menus' | 'hourly' | 'transactions') => {
    const params = new URLSearchParams({ delimiter: 'semicolon' })
    if (start) params.set('from', start)
    if (end) params.set('to', end)
    void downloadFile(
      `${ANALYTICS_URL}/v1/analytics/export/${report}.csv?${params}`,
      `taichan-${report}-${start}_${end}.csv`,
    )
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h1 className="font-display text-lg font-bold">Dasbor bisnis</h1>
          <p className="text-xs text-muted-foreground">
            Ringkasan performa penjualan, operasional dapur, dan tren pelanggan.
          </p>
        </div>

        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          <div className="grid w-full grid-cols-[1fr_auto_1fr] items-center gap-2 sm:flex sm:w-auto">
            <CalendarRange className="hidden size-4 text-muted-foreground sm:block" />
            <Input
              type="date"
              className="w-full sm:w-40"
              value={start}
              onChange={(e) => setFrom(e.target.value)}
            />
            <span className="text-xs text-muted-foreground">s/d</span>
            <Input
              type="date"
              className="w-full sm:w-40"
              value={end}
              onChange={(e) => setTo(e.target.value)}
            />
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              className="flex-1 rounded-xl sm:flex-none"
              onClick={() => {
                setFrom('')
                setTo('')
              }}
            >
              Rentang default
            </Button>
            <Button
              variant="outline"
              size="icon-sm"
              className="rounded-xl"
              aria-label="Muat ulang"
              onClick={() => void queryClient.invalidateQueries({ queryKey: ['analytics'] })}
            >
              <RefreshCw />
            </Button>
          </div>
        </div>
      </div>

      {today.data?.isToday ? (
        <div className="rounded-2xl border border-[#FCD695] bg-[#FFF9ED] px-5 py-3.5 text-[#271900] shadow-xs">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            <div>
              <p className="flex items-center gap-1.5 text-xs text-[#7A5416]">
                <span className="size-2 animate-pulse rounded-full bg-emerald-500" />
                Hari ini ({today.data.weekdayLabel})
              </p>
              <p className="tabular font-display mt-0.5 text-xl font-bold text-[#121212]">
                {rupiah(today.data.totals.revenue)}
              </p>
            </div>
            <div>
              <p className="text-xs text-[#7A5416]">Transaksi</p>
              <p className="tabular mt-0.5 text-base font-semibold">
                {formatInt(today.data.totals.transactions)}
              </p>
            </div>
            <div>
              <p className="text-xs text-[#7A5416]">Vs minggu lalu</p>
              <div className="mt-0.5">
                <Change value={today.data.revenueChange} />
              </div>
            </div>
            <div>
              <p className="text-xs text-[#7A5416]">Antrean</p>
              <p className="tabular mt-0.5 text-sm font-semibold">
                {num(today.data.queue.waiting)} tunggu · {num(today.data.queue.processing)} masak ·{' '}
                {num(today.data.queue.ready)} siap
              </p>
            </div>
            <div>
              <p className="text-xs text-[#7A5416]">Pesanan terakhir</p>
              <p className="mt-0.5 text-sm font-semibold">
                {today.data.lastOrderAt ? formatTime(today.data.lastOrderAt) : '—'}
              </p>
            </div>
          </div>
        </div>
      ) : null}

      {overview.isLoading || !ready ? (
        <Loading label="Menghitung KPI…" rows={2} />
      ) : overview.error ? (
        <ErrorBox error={overview.error} onRetry={() => overview.refetch()} />
      ) : (
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {primaryKpis.map((kpi, index) => (
              <StatCard
                key={kpi.key}
                label={kpi.label}
                value={formatKpiValue(kpi)}
                className={index === 0 ? 'border-primary/30' : undefined}
                hint={
                  <span className="inline-flex items-center gap-1.5">
                    <Change value={kpi.change} invert={isLowerBetter(kpi.key)} />
                    <span>vs periode lalu</span>
                  </span>
                }
              />
            ))}
          </div>

          {secondaryKpis.length > 0 ? (
            <Card className="gap-0 py-0">
              <div className="grid divide-y sm:grid-cols-2 sm:divide-y-0 xl:grid-cols-4 xl:divide-x">
                {secondaryKpis.map((kpi) => (
                  <div key={kpi.key} className="px-4 py-3">
                    <p className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
                      {kpi.label}
                    </p>
                    <div className="mt-1 flex flex-wrap items-baseline justify-between gap-2">
                      <span className="tabular font-display text-lg font-bold">
                        {formatKpiValue(kpi)}
                      </span>
                      <Change value={kpi.change} invert={isLowerBetter(kpi.key)} />
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          ) : null}
        </div>
      )}

      <div className={cn('grid gap-4', insightsItems.length > 0 && 'lg:grid-cols-[1fr_22rem]')}>
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-2">
            <CardTitle className="text-sm">Tren omzet</CardTitle>
            <Tabs value={granularity} onValueChange={(value) => setGranularity(value as Granularity)}>
              <TabsList>
                <TabsTrigger value="day" className="h-7 px-3 text-xs">
                  Harian
                </TabsTrigger>
                <TabsTrigger value="week" className="h-7 px-3 text-xs">
                  Mingguan
                </TabsTrigger>
                <TabsTrigger value="month" className="h-7 px-3 text-xs">
                  Bulanan
                </TabsTrigger>
              </TabsList>
            </Tabs>
          </CardHeader>
          <CardContent>
            {trend.isLoading ? (
              <Skeleton className="h-64 w-full" />
            ) : trendPoints.length === 0 ? (
              <p className="py-12 text-center text-sm text-muted-foreground">
                Tidak ada data pada rentang ini.
              </p>
            ) : (
              <ChartContainer config={TREND_CONFIG} className="aspect-auto h-64 w-full">
                <AreaChart data={trendPoints} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <defs>
                    <linearGradient id="omzetFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="var(--color-revenue)" stopOpacity={0.24} />
                      <stop offset="95%" stopColor="var(--color-revenue)" stopOpacity={0.01} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid vertical={false} strokeDasharray="3 3" />
                  <XAxis
                    dataKey="label"
                    tickLine={false}
                    axisLine={false}
                    tickMargin={8}
                    minTickGap={16}
                  />
                  <YAxis
                    tickLine={false}
                    axisLine={false}
                    width={72}
                    tickFormatter={(value) => formatCompactRupiah(Number(value))}
                  />
                  <ChartTooltip
                    content={
                      <ChartTooltipContent
                        valueFormatter={(value, key) =>
                          key === 'revenue' ? rupiah(value) : `${formatInt(value)} transaksi`
                        }
                      />
                    }
                  />
                  <Area
                    type="monotone"
                    dataKey="revenue"
                    stroke="var(--color-revenue)"
                    strokeWidth={2}
                    fill="url(#omzetFill)"
                  />
                </AreaChart>
              </ChartContainer>
            )}
          </CardContent>
        </Card>

        {insightsItems.length > 0 ? (
          <Card className="flex flex-col">
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-sm">Sorotan bisnis</CardTitle>
              <Badge variant="outline" className="tabular text-xs">
                {insightsItems.length}
              </Badge>
            </CardHeader>
            <CardContent className="max-h-[290px] flex-1 divide-y overflow-y-auto pt-0">
              {insightsItems.map((insight) => {
                const isWarning = insight.type === 'warning'
                const isPositive = insight.type === 'positive'
                return (
                  <div key={insight.id} className="flex items-start gap-2.5 py-2.5 first:pt-1 last:pb-1">
                    <span
                      className={cn(
                        'mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full',
                        isWarning
                          ? 'bg-primary/10 text-primary'
                          : isPositive
                            ? 'bg-emerald-500/10 text-emerald-600'
                            : 'bg-muted text-muted-foreground',
                      )}
                    >
                      {isWarning ? (
                        <AlertTriangle className="size-3.5" />
                      ) : isPositive ? (
                        <TrendingUp className="size-3.5" />
                      ) : (
                        <Sparkles className="size-3.5" />
                      )}
                    </span>
                    <div className="min-w-0 text-xs">
                      <p className="font-semibold text-foreground">{insight.title}</p>
                      <p className="mt-0.5 leading-relaxed text-muted-foreground">{insight.message}</p>
                    </div>
                  </div>
                )
              })}
            </CardContent>
          </Card>
        ) : null}
      </div>

      <div className="grid gap-3 lg:grid-cols-2 lg:items-start">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">
              Jam ramai
              {peak.data?.busiestHour ? (
                <span className="font-normal text-muted-foreground">
                  {' · '}puncak {peak.data.busiestHour.label}
                </span>
              ) : null}
            </CardTitle>
          </CardHeader>
          <CardContent>
            {peakHours.length === 0 ? (
              <p className="py-10 text-center text-sm text-muted-foreground">Belum ada data.</p>
            ) : (
              <ChartContainer config={PEAK_CONFIG} className="aspect-auto h-56 w-full">
                <BarChart data={peakHours} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid vertical={false} strokeDasharray="3 3" />
                  <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} />
                  <YAxis
                    tickLine={false}
                    axisLine={false}
                    width={72}
                    tickFormatter={(value) => formatCompactRupiah(Number(value))}
                  />
                  <ChartTooltip
                    content={<ChartTooltipContent valueFormatter={(value) => rupiah(value)} />}
                  />
                  <Bar dataKey="revenue" radius={[6, 6, 0, 0]}>
                    {peakHours.map((row) => (
                      <Cell
                        key={row.hour}
                        fill={
                          row.hour === peak.data?.busiestHour?.hour
                            ? 'var(--primary)'
                            : 'color-mix(in srgb, var(--primary) 32%, var(--muted))'
                        }
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ChartContainer>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Kanal &amp; jenis pesanan</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            {[
              { title: 'Kanal', rows: channels.data?.bySource ?? [] },
              { title: 'Jenis', rows: channels.data?.byType ?? [] },
            ].map((group) => (
              <div key={group.title} className="space-y-2">
                <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                  {group.title}
                </p>
                {group.rows.map((row) => {
                  const width = Math.min(100, Math.max(2, Number(row.share) || 0))
                  return (
                    <div key={row.code} className="space-y-1">
                      <div className="flex justify-between gap-2 text-xs">
                        <span className="font-medium">{row.label}</span>
                        <span className="tabular text-muted-foreground">
                          {formatInt(row.transactions)}× · {rupiah(row.revenue)} ({percent(row.share)})
                        </span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                        <div className="h-full rounded-full bg-primary/75" style={{ width: `${width}%` }} />
                      </div>
                    </div>
                  )
                })}
              </div>
            ))}
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-3 lg:grid-cols-2 lg:items-start">
        <div className="min-w-0 space-y-3">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm">Menu teratas</CardTitle>
          </CardHeader>
          <CardContent className="px-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-10">#</TableHead>
                  <TableHead>Menu</TableHead>
                  <TableHead className="text-right">Qty</TableHead>
                  <TableHead className="text-right">Omzet</TableHead>
                  <TableHead className="text-right">Δ qty</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(menus.data?.items ?? []).slice(0, 10).map((item, idx) => (
                  <TableRow key={item.menuId}>
                    <TableCell className="tabular text-xs font-semibold">
                      <span
                        className={cn(
                          'inline-flex size-5 items-center justify-center rounded-full',
                          idx < 3 ? 'bg-primary/10 text-primary' : 'text-muted-foreground',
                        )}
                      >
                        {idx + 1}
                      </span>
                    </TableCell>
                    <TableCell>
                      <span className="font-medium">{item.menuName}</span>
                      <span className="block text-xs text-muted-foreground">{item.category}</span>
                    </TableCell>
                    <TableCell className="tabular text-right">{formatInt(item.quantity)}</TableCell>
                    <TableCell className="tabular text-right">{rupiah(item.revenue)}</TableCell>
                    <TableCell className="text-right">
                      <Change value={item.quantityChange} />
                    </TableCell>
                  </TableRow>
                ))}
                {(menus.data?.items ?? []).length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={5} className="py-6 text-center text-muted-foreground">
                      Belum ada penjualan.
                    </TableCell>
                  </TableRow>
                ) : null}
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Pembayaran</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            {(payments.data?.byMethod ?? []).map((row) => {
              const width = Math.min(100, Math.max(2, Number(row.share) || 0))
              return (
                <div key={row.method} className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <span className="font-medium">{row.label}</span>
                    <span className="tabular text-muted-foreground">
                      {formatInt(row.transactions)}× · {rupiah(row.revenue)} ({percent(row.share)})
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                    <div className="h-full rounded-full bg-primary/75" style={{ width: `${width}%` }} />
                  </div>
                </div>
              )
            })}
            {(payments.data?.attempts ?? [])
              .filter((row) => row.attempts > 0)
              .map((row) => (
                <div key={row.method} className="flex justify-between text-xs text-muted-foreground">
                  <span>{row.label}</span>
                  <span className="tabular">
                    {formatInt(row.paid)}/{formatInt(row.attempts)} berhasil ({percent(row.successRate)})
                  </span>
                </div>
              ))}
            {payments.data && payments.data.refunds.outstanding > 0 ? (
              <div className="flex justify-between border-t pt-2 text-primary">
                <span>Refund belum selesai</span>
                <span className="tabular">
                  {formatInt(payments.data.refunds.outstanding)}× ·{' '}
                  {rupiah(payments.data.refunds.outstandingAmount)}
                </span>
              </div>
            ) : null}
          </CardContent>
        </Card>
        </div>

        <div className="min-w-0 space-y-3">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Pasangan menu (ide paket)</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            {pairItems.length === 0 ? (
              <p className="py-6 text-center text-muted-foreground">Belum ada pasangan menonjol.</p>
            ) : (
              pairItems.slice(0, 6).map((pair) => (
                <div
                  key={`${pair.menuA.menuId}-${pair.menuB.menuId}`}
                  className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2"
                >
                  <span className="text-xs font-medium">
                    {pair.menuA.menuName} + {pair.menuB.menuName}
                  </span>
                  <Badge variant="outline" className="tabular shrink-0">
                    {formatInt(pair.transactions)}× · lift {pair.lift.toFixed(2)}
                  </Badge>
                </div>
              ))
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Operasional</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div className="space-y-2 rounded-xl bg-muted/50 px-3.5 py-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-muted-foreground">
                  Siap tepat waktu (≤ {num(leadTime.data?.targetMinutes)} mnt)
                </span>
                <span className="tabular font-display text-lg font-bold">
                  {percent(leadTime.data?.withinTargetRate)}
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                <div
                  className={cn(
                    'h-full rounded-full transition-all',
                    (leadTime.data?.withinTargetRate ?? 0) >= 70 ? 'bg-emerald-500' : 'bg-primary',
                  )}
                  style={{
                    width: `${Math.min(100, Math.max(0, Number(leadTime.data?.withinTargetRate) || 0))}%`,
                  }}
                />
              </div>
            </div>

            <div className="divide-y rounded-xl border">
              {(leadTime.data?.stages ?? []).map((stage) => (
                <div
                  key={stage.key}
                  className="flex flex-col gap-1.5 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <span className="text-xs font-medium text-foreground">{stage.label}</span>
                  <div className="tabular flex flex-wrap items-center gap-1.5 text-xs">
                    <span className="rounded-md bg-muted px-2 py-0.5 font-semibold text-foreground whitespace-nowrap">
                      Rata {num(stage.avgMinutes)} mnt
                    </span>
                    <span className="rounded-md bg-muted/60 px-2 py-0.5 text-muted-foreground whitespace-nowrap">
                      P90 {num(stage.p90Minutes)} mnt
                    </span>
                  </div>
                </div>
              ))}
            </div>

            <div className="flex flex-col gap-1 rounded-xl border border-primary/20 bg-secondary/40 px-3.5 py-2.5 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-wrap items-baseline gap-x-2">
                <span className="text-xs font-semibold text-foreground">Pesanan batal</span>
                <span className="tabular text-xs text-muted-foreground">
                  {formatInt(cancellations.data?.cancelled)} dari {formatInt(cancellations.data?.orders)} (
                  {percent(cancellations.data?.cancelRate)})
                </span>
              </div>
              <span className="tabular text-xs font-semibold text-primary whitespace-nowrap">
                Rugi {rupiah(cancellations.data?.lostRevenue)}
              </span>
            </div>
          </CardContent>
        </Card>
        </div>
      </div>

      <Card className="gap-0 py-3.5">
        <CardContent className="flex flex-col gap-3 px-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-sm font-semibold">Ekspor laporan CSV</p>
            <p className="text-xs text-muted-foreground">Unduh data sesuai rentang tanggal di atas.</p>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
            {CSV_REPORTS.map((report) => (
              <Button
                key={report.id}
                size="default"
                variant="outline"
                className="h-10 justify-center rounded-xl border-input bg-card px-3.5 text-sm font-semibold shadow-sm hover:border-primary/50 hover:bg-secondary/40"
                onClick={() => exportCsv(report.id)}
              >
                <Download className="size-4 text-primary" /> {report.label}
              </Button>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  )
}

function Change({
  value,
  invert = false,
  dark = false,
}: {
  value: number | null | undefined
  invert?: boolean
  dark?: boolean
}) {
  if (value == null) {
    return (
      <span
        className={cn(
          'tabular text-xs',
          dark ? 'text-charcoal-foreground/50' : 'text-muted-foreground',
        )}
      >
        —
      </span>
    )
  }
  if (value === 0) {
    return (
      <span
        className={cn(
          'tabular inline-flex items-center rounded-full px-1.5 py-0.5 text-[11px] font-semibold',
          dark ? 'bg-white/10 text-charcoal-foreground/70' : 'bg-muted text-muted-foreground',
        )}
      >
        0%
      </span>
    )
  }
  const up = value > 0
  const good = invert ? !up : up
  return (
    <span
      className={cn(
        'tabular inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[11px] font-semibold',
        dark
          ? good
            ? 'bg-emerald-400/15 text-emerald-300'
            : 'bg-red-400/15 text-red-300'
          : good
            ? 'bg-emerald-500/10 text-emerald-700'
            : 'bg-primary/10 text-primary',
      )}
    >
      {up ? <TrendingUp className="size-3" /> : <TrendingDown className="size-3" />}
      {percent(value)}
    </span>
  )
}
