import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, Minus, Plus, ShoppingBag, Ticket } from 'lucide-react'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { api, unwrap, ApiError } from '@/lib/api/client'
import type { GuestOrder } from '@/lib/api/types'
import { addToCart, cartCount, cartTotal, changeQuantity, type CartLine } from '@/lib/cart'
import { STATUS_LABEL, formatTime, num, rupiah } from '@/lib/format'
import { guestToken, idempotencyKey } from '@/lib/guest'
import { cn } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import {
  PendingQrisBanner,
  QRIS_HINT,
  QrisDialogHeader,
  QrisPayment,
  isUsableQris,
} from '@/components/app/qris-payment'
import { Dialog, DialogContent } from '@/components/ui/dialog'

export function QrApp({ token }: { token: string }) {
  const queryClient = useQueryClient()
  const [guest] = useState(guestToken)
  const [lines, setLines] = useState<CartLine[]>([])
  const [notes, setNotes] = useState('')
  const [category, setCategory] = useState('all')
  const [activeId, setActiveId] = useState<string | null>(null)
  // Modal QRIS; ditutup → banner "Buka QRIS" tetap tampil sampai lunas.
  const [payOpen, setPayOpen] = useState(false)

  const menu = useQuery({
    queryKey: ['qr-menu', token],
    queryFn: () => unwrap(api.GET('/v1/qr/{qrToken}', { params: { path: { qrToken: token } } })),
    retry: false,
  })

  const orders = useQuery({
    queryKey: ['qr-orders', guest],
    queryFn: () =>
      unwrap(
        api.GET('/v1/qr/orders', {
          params: { header: { 'x-guest-token': guest } },
        }),
      ),
    // Ada QRIS yang menunggu dibayar → cek tiap 3 dtk supaya status lunas cepat muncul.
    refetchInterval: (query) =>
      query.state.data?.data.some((o) => !o.paid && o.status !== 'cancelled') ? 3_000 : 15_000,
  })

  const submit = useMutation({
    mutationFn: () =>
      unwrap(
        api.POST('/v1/qr/{qrToken}/orders', {
          params: {
            path: { qrToken: token },
            header: { 'x-guest-token': guest, 'idempotency-key': idempotencyKey() },
          },
          body: {
            items: lines.map((line) => ({
              menuId: line.menuId,
              quantity: line.quantity,
              ...(line.note.trim() ? { note: line.note.trim() } : {}),
            })),
            ...(notes.trim() ? { notes: notes.trim() } : {}),
          },
        }),
      ),
    onSuccess: (order) => {
      setActiveId(order.id)
      setPayOpen(true)
      setLines([])
      setNotes('')
      toast.success('Pesanan dikirim. Selesaikan pembayaran QRIS.')
      void queryClient.invalidateQueries({ queryKey: ['qr-orders'] })
    },
    onError: (error) => {
      toast.error(
        error instanceof ApiError
          ? error.code === 'RATE_LIMITED'
            ? 'Terlalu banyak percobaan. Tunggu sebentar lalu coba lagi.'
            : error.message
          : 'Pesanan gagal dikirim',
      )
    },
  })

  const renew = useMutation({
    mutationFn: (orderId: string) =>
      unwrap(
        api.POST('/v1/qr/orders/{id}/payment', {
          params: { path: { id: orderId }, header: { 'x-guest-token': guest } },
        }),
      ),
    onSuccess: () => {
      toast.success('QRIS baru dibuat')
      void queryClient.invalidateQueries({ queryKey: ['qr-orders'] })
    },
    onError: (error) => toast.error(error instanceof ApiError ? error.message : 'Gagal memperbarui QRIS'),
  })

  const list = orders.data?.data ?? []
  const active = useMemo(
    () => list.find((order) => order.id === activeId) ?? list[0],
    [list, activeId],
  )

  const menus = useMemo(() => {
    const all = (menu.data?.categories ?? []).flatMap((group) =>
      group.menus.map((item) => ({ ...item, categoryId: group.id })),
    )
    return category === 'all' ? all : all.filter((item) => item.categoryId === category)
  }, [menu.data, category])

  if (menu.isLoading) {
    return (
      <div className="mx-auto max-w-3xl space-y-3 p-4">
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    )
  }

  if (menu.error || !menu.data) {
    return (
      <div className="mx-auto max-w-md p-6 text-center">
        <p className="font-display text-lg font-bold">QR meja tidak dikenali</p>
        <p className="mt-1 text-sm text-muted-foreground">
          Minta kasir untuk mencetak ulang QR meja ini.
        </p>
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-3xl space-y-4 p-4 pb-28">
      <header className="flex items-center justify-between gap-3 rounded-2xl bg-charcoal px-4 py-3 text-charcoal-foreground">
        <div className="flex items-center gap-2">
          <img src="/favicon.svg" alt="" className="size-9" />
          <div>
            <p className="font-display text-sm font-bold">Taichan Kating</p>
            <p className="text-xs opacity-70">
              Meja {menu.data.table.code} · {num(menu.data.table.seats)} kursi
            </p>
          </div>
        </div>
        <Badge className="bg-white/15 text-charcoal-foreground">Pesan mandiri</Badge>
      </header>

      {active ? (
        <>
          <ActiveOrder order={active} onOpenPayment={() => setPayOpen(true)} />
          <PayDialog
            order={active}
            open={payOpen}
            onOpenChange={setPayOpen}
            onRenew={() => renew.mutate(active.id)}
            renewing={renew.isPending}
            onCheck={() => void orders.refetch()}
            checking={orders.isFetching}
          />
        </>
      ) : null}

      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h1 className="font-display text-lg font-bold">Menu</h1>
          <a href="/antrean" className="flex items-center gap-1 text-xs text-primary underline">
            <Ticket className="size-3" /> Lacak antrean
          </a>
        </div>

        <Tabs value={category} onValueChange={setCategory} className="sticky top-0 z-20 -mx-4 bg-background/95 px-4 py-2 backdrop-blur">
          <TabsList className="no-scrollbar w-full justify-start overflow-x-auto">
            <TabsTrigger value="all">Semua</TabsTrigger>
            {menu.data.categories.map((group) => (
              <TabsTrigger key={group.id} value={group.id}>
                {group.name}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>

        <div className="grid gap-2 sm:grid-cols-2">
          {menus.map((item) => {
            const inCart = lines.find((line) => line.menuId === item.id)
            return (
              <Card
                key={item.id}
                className={cn('py-3 transition-colors', inCart && 'border-primary/50 bg-secondary/30')}
              >
                <CardContent className="flex items-center justify-between gap-2 px-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold">{item.name}</p>
                    <p className="tabular text-sm font-bold text-primary">{rupiah(item.price)}</p>
                  </div>
                  {inCart ? (
                    <div className="flex items-center gap-1">
                      <Button
                        size="icon-sm"
                        variant="outline"
                        onClick={() => setLines((current) => changeQuantity(current, item.id, -1))}
                      >
                        <Minus />
                      </Button>
                      <span className="tabular w-5 text-center text-sm font-bold">{inCart.quantity}</span>
                      <Button
                        size="icon-sm"
                        onClick={() => setLines((current) => addToCart(current, item))}
                      >
                        <Plus />
                      </Button>
                    </div>
                  ) : (
                    <Button size="sm" onClick={() => setLines((current) => addToCart(current, item))}>
                      <Plus /> Tambah
                    </Button>
                  )}
                </CardContent>
              </Card>
            )
          })}
        </div>
      </div>

      {lines.length > 0 ? (
        <Card>
          <CardContent className="space-y-3 py-3">
            <p className="flex items-center gap-2 font-display text-sm font-bold">
              <ShoppingBag className="size-4" /> Keranjang
            </p>
            {lines.map((line) => (
              <div key={line.menuId} className="space-y-1">
                <div className="flex justify-between text-sm">
                  <span>
                    {line.quantity}× {line.name}
                  </span>
                  <span className="tabular">{rupiah(line.price * line.quantity)}</span>
                </div>
                <Input
                  className="h-8 text-xs"
                  placeholder="Catatan (mis. pedas, tanpa sambal)"
                  value={line.note}
                  onChange={(e) =>
                    setLines((current) =>
                      current.map((item) =>
                        item.menuId === line.menuId ? { ...item, note: e.target.value } : item,
                      ),
                    )
                  }
                />
              </div>
            ))}
            <Textarea
              rows={2}
              placeholder="Catatan untuk dapur (opsional)"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </CardContent>
        </Card>
      ) : null}

      {lines.length > 0 ? (
        <div className="fixed inset-x-0 bottom-0 border-t bg-card/95 p-3 backdrop-blur">
          <div className="mx-auto flex max-w-3xl items-center gap-3">
            <div className="flex-1">
              <p className="text-xs text-muted-foreground">{cartCount(lines)} item</p>
              <p className="tabular font-display text-lg font-bold">{rupiah(cartTotal(lines))}</p>
            </div>
            <Button size="lg" disabled={submit.isPending} onClick={() => submit.mutate()}>
              {submit.isPending ? 'Mengirim…' : 'Pesan & bayar QRIS'}
            </Button>
          </div>
        </div>
      ) : null}

      {list.length > 0 ? (
        <section className="space-y-2 pt-2">
          <h2 className="font-display text-sm font-bold">Pesanan saya hari ini</h2>
          {list.map((order) => (
            <button
              key={order.id}
              type="button"
              onClick={() => {
                setActiveId(order.id)
                if (!order.paid && order.status !== 'cancelled') setPayOpen(true)
              }}
              className={cn(
                'flex w-full items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left text-sm',
                order.id === active?.id ? 'border-primary/50 bg-secondary' : 'bg-card',
              )}
            >
              <span>
                <span className="font-semibold">
                  {order.queueNumber == null ? 'Menunggu bayar' : `Antrean #${order.queueNumber}`}
                </span>
                <span className="block text-xs text-muted-foreground">
                  {formatTime(order.createdAt)} · {order.items.length} item · {rupiah(order.totalAmount)}
                </span>
              </span>
              <Badge variant={order.paid ? 'siap' : 'muted'}>
                {order.paid ? STATUS_LABEL[order.status] : 'Belum bayar'}
              </Badge>
            </button>
          ))}
        </section>
      ) : null}
    </div>
  )
}

/** Kartu pesanan aktif: belum bayar → banner untuk membuka QRIS lagi; lunas → info antrean. */
function ActiveOrder({ order, onOpenPayment }: { order: GuestOrder; onOpenPayment: () => void }) {
  if (order.status === 'cancelled') return null
  if (!order.paid) {
    return (
      <PendingQrisBanner
        total={order.totalAmount}
        itemCount={order.items.length}
        label="Pesanan belum dibayar"
        onOpen={onOpenPayment}
      />
    )
  }
  return (
    <Card className="border-primary/30">
      <CardContent className="flex items-start gap-3 py-3">
        <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-primary" />
        <div className="min-w-0 flex-1 text-sm">
          <p className="font-display font-bold">
            {order.queueNumber == null ? 'Pesanan diterima' : `Antrean #${order.queueNumber}`}
          </p>
          <p className="text-xs text-muted-foreground">
            Lunas {rupiah(order.totalAmount)} · {order.items.length} item ·{' '}
            <a href={`/antrean?order=${order.id}`} className="text-primary underline">
              pantau antrean
            </a>
          </p>
        </div>
        <Badge variant="siap">{STATUS_LABEL[order.status]}</Badge>
      </CardContent>
    </Card>
  )
}

/** Modal (drawer di HP) pembayaran QRIS pesanan meja, komponen QRIS sama dengan kasir. */
function PayDialog({
  order,
  open,
  onOpenChange,
  onRenew,
  renewing,
  onCheck,
  checking,
}: {
  order: GuestOrder
  open: boolean
  onOpenChange: (open: boolean) => void
  onRenew: () => void
  renewing: boolean
  onCheck: () => void
  checking: boolean
}) {
  const payment = isUsableQris(order.payment) ? order.payment : null
  const waiting = !order.paid && order.status !== 'cancelled'

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <QrisDialogHeader
          waiting={waiting}
          description={
            waiting
              ? QRIS_HINT
              : order.queueNumber == null
                ? 'Pesananmu sudah masuk.'
                : `Nomor antreanmu #${order.queueNumber}. Pantau posisinya di halaman antrean.`
          }
        />

        {waiting ? (
          <QrisPayment
            items={order.items}
            total={order.totalAmount}
            qrContent={payment?.qrContent}
            expiresAt={payment?.expiresAt}
            paymentUrl={payment?.paymentUrl}
            onCheck={onCheck}
            checking={checking}
            onRenew={onRenew}
            renewing={renewing}
          />
        ) : null}

        <Button variant="outline" onClick={() => onOpenChange(false)}>
          {waiting ? 'Tutup, bayar nanti' : 'Tutup'}
        </Button>
      </DialogContent>
    </Dialog>
  )
}
