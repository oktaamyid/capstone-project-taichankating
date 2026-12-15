import { useQuery } from '@tanstack/react-query'
import { RefreshCw } from 'lucide-react'
import { useMemo, useState } from 'react'
import { api, unwrap } from '@/lib/api/client'
import type { OrderStatus } from '@/lib/api/types'
import { STATUS_LABEL, todayWib } from '@/lib/format'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Empty, ErrorBox, Loading } from '@/components/app/states'
import { KitchenOrderCard } from './order-card'

const FILTERS: { value: 'all' | OrderStatus; label: string }[] = [
  { value: 'all', label: 'Aktif' },
  { value: 'awaiting_payment', label: STATUS_LABEL.awaiting_payment },
  { value: 'queued', label: STATUS_LABEL.queued },
  { value: 'processing', label: STATUS_LABEL.processing },
  { value: 'ready', label: STATUS_LABEL.ready },
  { value: 'completed', label: STATUS_LABEL.completed },
  { value: 'cancelled', label: STATUS_LABEL.cancelled },
]

export function DapurApp() {
  const [date, setDate] = useState(todayWib())
  const [filter, setFilter] = useState<'all' | OrderStatus>('all')

  const orders = useQuery({
    queryKey: ['orders', date],
    // Semua halaman: filter & hitungan per status dihitung di sini, jadi tidak boleh terpotong
    // di hari ramai (> 1 halaman).
    queryFn: async () => {
      const all = []
      for (let page = 1; ; page++) {
        const res = await unwrap(
          api.GET('/v1/orders', { params: { query: { date, page, limit: 200 } } }),
        )
        all.push(...res.data)
        if (page >= Number(res.meta.totalPages)) return all
      }
    },
    refetchInterval: 20_000,
  })

  const allOrders = orders.data ?? []

  const counts = useMemo(() => {
    const map: Record<'all' | OrderStatus, number> = {
      all: 0,
      awaiting_payment: 0,
      queued: 0,
      processing: 0,
      ready: 0,
      completed: 0,
      cancelled: 0,
    }
    for (const order of allOrders) {
      map[order.status] += 1
      if (!['completed', 'cancelled'].includes(order.status)) {
        map.all += 1
      }
    }
    return map
  }, [allOrders])

  const rows = allOrders.filter((order) =>
    filter === 'all' ? !['completed', 'cancelled'].includes(order.status) : order.status === filter,
  )

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          type="date"
          value={date}
          onChange={(e) => setDate(e.target.value || todayWib())}
          className="w-44"
        />
        <Button variant="outline" size="sm" onClick={() => orders.refetch()}>
          <RefreshCw className={orders.isFetching ? 'animate-spin' : ''} /> Muat ulang
        </Button>
        <p className="ml-auto text-xs text-muted-foreground">
          {orders.dataUpdatedAt ? `Diperbarui ${new Date(orders.dataUpdatedAt).toLocaleTimeString('id-ID')}` : '—'}
          {' · '}
          {rows.length} pesanan
        </p>
      </div>

      <Tabs value={filter} onValueChange={(value) => setFilter(value as 'all' | OrderStatus)}>
        <TabsList className="no-scrollbar w-full justify-start overflow-x-auto">
          {FILTERS.map((item) => (
            <TabsTrigger key={item.value} value={item.value}>
              {item.label}
              {counts[item.value] > 0 ? (
                <span className="tabular ml-1.5 rounded-full bg-muted px-1.5 py-0.5 text-[11px] font-semibold text-foreground">
                  {counts[item.value]}
                </span>
              ) : null}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>

      {orders.isLoading ? (
        <Loading label="Memuat pesanan…" rows={4} />
      ) : orders.error ? (
        <ErrorBox error={orders.error} onRetry={() => orders.refetch()} />
      ) : rows.length === 0 ? (
        <Empty title="Belum ada pesanan" hint="Pesanan baru muncul otomatis di sini." />
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {rows.map((order) => (
            <KitchenOrderCard key={order.id} order={order} />
          ))}
        </div>
      )}
    </div>
  )
}
