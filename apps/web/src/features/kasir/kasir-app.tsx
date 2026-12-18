import { useQuery } from '@tanstack/react-query'
import { Minus, Plus, Search, ShoppingCart, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { api, unwrap, ApiError } from '@/lib/api/client'
import type { Order } from '@/lib/api/types'
import { ORDER_TYPES } from '@/lib/labels'
import { num, rupiah, todayWib } from '@/lib/format'
import { cn } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Separator } from '@/components/ui/separator'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { Empty, ErrorBox, Loading } from '@/components/app/states'
import { orderLink } from '@/lib/links'
import { addToCart, cartCount, cartTotal, changeQuantity, type CartLine } from '@/lib/cart'
import { PendingQrisBanner } from '@/components/app/qris-payment'
import { OrderSuccess } from './order-success'

const date = todayWib()

export function KasirApp() {
  const menus = useQuery({
    queryKey: ['menus'],
    queryFn: () => unwrap(api.GET('/v1/menus')),
  })
  const categories = useQuery({
    queryKey: ['categories'],
    queryFn: () => unwrap(api.GET('/v1/menu-categories')),
  })
  const stocks = useQuery({
    queryKey: ['stocks', date],
    queryFn: () => unwrap(api.GET('/v1/stocks/{date}', { params: { path: { date } } })),
    retry: false,
  })

  const [category, setCategory] = useState('all')
  const [search, setSearch] = useState('')
  const [lines, setLines] = useState<CartLine[]>([])
  const [customerName, setCustomerName] = useState('')
  const [type, setType] = useState<'dine_in' | 'takeaway' | 'gojek_pickup'>('dine_in')
  // qris = QRIS online (Ngonlenin) yang tampil di layar kasir; lunas otomatis setelah dibayar.
  const [method, setMethod] = useState<'' | 'cash' | 'qris'>('cash')
  const [notes, setNotes] = useState('')
  const [busy, setBusy] = useState(false)
  const [created, setCreated] = useState<{ order: Order; qris: boolean } | null>(null)
  // Pesanan QRIS yang dialognya ditutup sebelum lunas → banner "Buka QRIS".
  const [unpaidId, setUnpaidId] = useState<string | null>(null)
  const unpaid = useQuery({
    queryKey: ['order', unpaidId],
    queryFn: () => unwrap(api.GET('/v1/orders/{id}', { params: { path: { id: unpaidId! } } })),
    enabled: unpaidId != null && created == null,
    refetchInterval: 5_000,
  })
  const unpaidOrder = unpaid.data
  useEffect(() => {
    if (!unpaidOrder) return
    if (unpaidOrder.paid) {
      toast.success(
        unpaidOrder.queueNumber == null
          ? 'Pembayaran QRIS diterima'
          : `Pesanan #${unpaidOrder.queueNumber} lunas via QRIS`,
      )
      setUnpaidId(null)
    } else if (unpaidOrder.status === 'cancelled') {
      setUnpaidId(null)
    }
  }, [unpaidOrder])

  const stockByMenu = useMemo(() => {
    const map = new Map<string, { remaining: number | null; soldOut: boolean; limited: boolean }>()
    for (const item of stocks.data?.data ?? []) {
      map.set(item.menuId, {
        remaining: item.remainingStock == null ? null : num(item.remainingStock),
        soldOut: item.soldOut,
        limited: item.limited,
      })
    }
    return map
  }, [stocks.data])

  const filtered = useMemo(() => {
    const keyword = search.trim().toLowerCase()
    return (menus.data?.data ?? []).filter(
      (menu) =>
        menu.active &&
        (category === 'all' || menu.categoryId === category) &&
        (!keyword || menu.name.toLowerCase().includes(keyword)),
    )
  }, [menus.data, category, search])

  const total = cartTotal(lines)
  const qtyByMenu = useMemo(
    () => new Map(lines.map((line) => [line.menuId, line.quantity])),
    [lines],
  )

  async function submit() {
    if (lines.length === 0) return
    setBusy(true)
    try {
      const order = await unwrap(
        api.POST('/v1/orders', {
          body: {
            customerName: customerName.trim() || 'Pelanggan',
            source: 'cashier',
            type,
            items: lines.map((line) => ({
              menuId: line.menuId,
              quantity: line.quantity,
              ...(line.note.trim() ? { note: line.note.trim() } : {}),
            })),
            ...(notes.trim() ? { notes: notes.trim() } : {}),
            ...(method === 'cash' ? { payment: { method: 'cash' as const } } : {}),
          },
          params: { header: { 'idempotency-key': crypto.randomUUID() } },
        }),
      )
      setCreated({ order, qris: method === 'qris' })
      setLines([])
      setCustomerName('')
      setNotes('')
      void stocks.refetch()
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : 'Pesanan gagal dibuat')
    } finally {
      setBusy(false)
    }
  }

  if (menus.isLoading) return <Loading label="Memuat menu…" rows={6} />
  if (menus.error) return <ErrorBox error={menus.error} onRetry={() => menus.refetch()} />

  return (
    <div className={cn('grid gap-4 lg:grid-cols-[1fr_24rem]', lines.length > 0 && 'pb-24 lg:pb-0')}>
      <section className="min-w-0 space-y-3">
        {unpaidOrder && !unpaidOrder.paid && unpaidOrder.status !== 'cancelled' ? (
          <PendingQrisBanner
            total={unpaidOrder.totalAmount}
            itemCount={unpaidOrder.items.length}
            label="Menunggu QRIS"
            name={unpaidOrder.customerName}
            onOpen={() => {
              setCreated({ order: unpaidOrder, qris: true })
              setUnpaidId(null)
            }}
          />
        ) : null}
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-0 flex-1">
            <Search className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              placeholder="Cari menu…"
              className="pl-9"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <Badge variant="outline" className="h-9 px-3">
            {filtered.length} menu
          </Badge>
        </div>

        <Tabs value={category} onValueChange={setCategory}>
          <TabsList className="no-scrollbar w-full justify-start overflow-x-auto">
            <TabsTrigger value="all">Semua</TabsTrigger>
            {(categories.data?.data ?? []).map((item) => (
              <TabsTrigger key={item.id} value={item.id}>
                {item.name}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>

        {filtered.length === 0 ? (
          <Empty title="Menu tidak ditemukan" hint="Coba kata kunci atau kategori lain." />
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
            {filtered.map((menu) => {
              const stock = stockByMenu.get(menu.id)
              const disabled = stock?.soldOut ?? false
              const qty = qtyByMenu.get(menu.id) ?? 0
              return (
                <button
                  key={menu.id}
                  type="button"
                  disabled={disabled}
                  onClick={() => setLines((current) => addToCart(current, menu))}
                  className={cn(
                    'relative flex flex-col justify-between gap-2 rounded-xl border bg-card p-3 text-left shadow-xs transition-all',
                    'hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-md',
                    qty > 0 && 'border-primary/60 bg-secondary/40 ring-1 ring-primary/20',
                    disabled && 'pointer-events-none opacity-50',
                  )}
                >
                  {qty > 0 ? (
                    <span className="tabular absolute -top-2 -right-2 flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-[11px] font-bold text-primary-foreground shadow-xs">
                      ×{qty}
                    </span>
                  ) : null}
                  <div>
                    <p className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
                      {menu.category}
                    </p>
                    <p className="font-display leading-tight font-semibold">{menu.name}</p>
                  </div>
                  <div className="flex items-end justify-between gap-1">
                    <span className="tabular text-sm font-bold text-primary">{rupiah(menu.price)}</span>
                    {stock?.limited ? (
                      <span
                        className={cn(
                          'text-[11px] font-medium',
                          stock.remaining === 0 ? 'text-destructive' : 'text-muted-foreground',
                        )}
                      >
                        sisa {stock.remaining ?? 0}
                      </span>
                    ) : null}
                  </div>
                </button>
              )
            })}
          </div>
        )}
      </section>

      <Card id="kasir-cart" className="h-fit lg:sticky lg:top-16">
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <ShoppingCart className="size-4" /> Pesanan baru
            {cartCount(lines) > 0 ? <Badge className="ml-auto">{cartCount(lines)}</Badge> : null}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {lines.length === 0 ? (
            <p className="rounded-lg border border-dashed py-8 text-center text-sm text-muted-foreground">
              Pilih menu di sebelah kiri.
            </p>
          ) : (
            <div className="space-y-3">
              {lines.map((line) => (
                <div key={line.menuId} className="space-y-1.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold">{line.name}</p>
                      <p className="tabular text-xs text-muted-foreground">
                        {rupiah(line.price)} × {line.quantity} = {rupiah(line.price * line.quantity)}
                      </p>
                    </div>
                    <div className="flex items-center gap-1">
                      <Button
                        variant="outline"
                        size="icon-sm"
                        onClick={() => setLines((c) => changeQuantity(c, line.menuId, -1))}
                      >
                        <Minus />
                      </Button>
                      <span className="tabular w-6 text-center text-sm font-semibold">{line.quantity}</span>
                      <Button
                        variant="outline"
                        size="icon-sm"
                        onClick={() => setLines((c) => changeQuantity(c, line.menuId, 1))}
                      >
                        <Plus />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        onClick={() => setLines((c) => changeQuantity(c, line.menuId, -line.quantity))}
                      >
                        <Trash2 />
                      </Button>
                    </div>
                  </div>
                  <Input
                    className="h-8 text-xs"
                    placeholder="Catatan item (mis. pedas, sambal pisah)"
                    value={line.note}
                    onChange={(e) =>
                      setLines((c) =>
                        c.map((item) =>
                          item.menuId === line.menuId ? { ...item, note: e.target.value } : item,
                        ),
                      )
                    }
                  />
                </div>
              ))}
            </div>
          )}

          <Separator />

          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="customerName">Nama pembeli</Label>
              <Input
                id="customerName"
                placeholder="Pelanggan"
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <Label>Jenis pesanan</Label>
              <div className="grid grid-cols-3 gap-1.5">
                {ORDER_TYPES.map((option) => (
                  <Button
                    key={option.value}
                    type="button"
                    size="sm"
                    className="min-w-0 px-2 text-xs leading-tight whitespace-normal"
                    variant={type === option.value ? 'default' : 'outline'}
                    onClick={() => setType(option.value)}
                  >
                    {option.label}
                  </Button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <Label>Pembayaran</Label>
              <div className="grid grid-cols-3 gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  className="min-w-0 px-2 text-xs"
                  variant={method === 'cash' ? 'default' : 'outline'}
                  onClick={() => setMethod('cash')}
                >
                  Tunai
                </Button>
                <Button
                  type="button"
                  size="sm"
                  className="min-w-0 px-2 text-xs"
                  variant={method === 'qris' ? 'default' : 'outline'}
                  onClick={() => setMethod('qris')}
                >
                  QRIS
                </Button>
                <Button
                  type="button"
                  size="sm"
                  className="min-w-0 px-2 text-xs"
                  variant={method === '' ? 'default' : 'outline'}
                  onClick={() => setMethod('')}
                >
                  Nanti
                </Button>
              </div>
              <p className="text-[11px] text-muted-foreground">
                {method === 'qris'
                  ? 'QRIS muncul di layar setelah pesanan dibuat; lunas otomatis begitu dibayar.'
                  : '"Nanti" = pesanan menunggu pembayaran; nomor antrean keluar setelah lunas.'}
              </p>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="notes">Catatan pesanan</Label>
              <Textarea
                id="notes"
                rows={2}
                placeholder="Opsional"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </div>
          </div>

          <div className="flex items-center justify-between text-sm">
            <span className="text-muted-foreground">Total</span>
            <span className="tabular text-lg font-bold">{rupiah(total)}</span>
          </div>

          <Button
            size="lg"
            className="w-full"
            disabled={lines.length === 0 || busy}
            onClick={submit}
          >
            {busy ? 'Menyimpan…' : 'Buat pesanan'}
          </Button>
        </CardContent>
      </Card>

      {lines.length > 0 ? (
        <div className="fixed inset-x-0 bottom-0 z-20 border-t bg-card/95 p-3 backdrop-blur lg:hidden">
          <div className="mx-auto flex max-w-7xl items-center justify-between gap-3">
            <div>
              <p className="text-xs text-muted-foreground">{cartCount(lines)} item di keranjang</p>
              <p className="tabular font-display text-base font-bold">{rupiah(total)}</p>
            </div>
            <Button
              size="default"
              onClick={() =>
                document.getElementById('kasir-cart')?.scrollIntoView({ behavior: 'smooth' })
              }
            >
              Lihat keranjang
            </Button>
          </div>
        </div>
      ) : null}

      {created ? (
        <OrderSuccess
          order={created.order}
          qris={created.qris}
          link={orderLink(created.order.id)}
          onClose={(latest) => {
            setCreated(null)
            const waiting = created.qris && !latest.paid && latest.status !== 'cancelled'
            setUnpaidId(waiting ? latest.id : null)
          }}
        />
      ) : null}
    </div>
  )
}
