import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Banknote, Check, Copy, Flame, QrCode, Timer, TriangleAlert, X } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { api, unwrap, ApiError } from '@/lib/api/client'
import type { Order, OrderStatus } from '@/lib/api/types'
import { TYPE_LABEL, formatTime, minutesAgo, num, rupiah } from '@/lib/format'
import { orderLink } from '@/lib/links'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Separator } from '@/components/ui/separator'
import { QrImage } from '@/components/app/qr-image'
import { StatusBadge } from '@/components/app/status-badge'
import { QrDialog } from '@/components/app/qr-dialog'

const NEXT_STAGE: Partial<Record<OrderStatus, { stage: 'processing' | 'ready' | 'completed'; label: string }>> = {
  queued: { stage: 'processing', label: 'Mulai masak' },
  processing: { stage: 'ready', label: 'Tandai siap' },
  ready: { stage: 'completed', label: 'Selesaikan' },
}

const STATUS_BORDER: Record<OrderStatus, string> = {
  awaiting_payment: 'border-l-amber-400',
  queued: 'border-l-status-antre',
  processing: 'border-l-status-diproses',
  ready: 'border-l-status-siap',
  completed: 'border-l-status-selesai',
  cancelled: 'border-l-status-dibatalkan',
}

export function KitchenOrderCard({ order }: { order: Order }) {
  const queryClient = useQueryClient()
  const [cancelOpen, setCancelOpen] = useState(false)
  const [reason, setReason] = useState('')

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['orders'] })

  function onError(error: unknown) {
    if (error instanceof ApiError && error.code === 'STALE_STATE') {
      toast.warning('Pesanan sudah diubah pengguna lain. Data dimuat ulang.')
      void refresh()
      return
    }
    toast.error(error instanceof ApiError ? error.message : 'Gagal memperbarui pesanan')
  }

  const stage = useMutation({
    mutationFn: (next: 'processing' | 'ready' | 'completed') =>
      unwrap(
        api.POST('/v1/orders/{id}/stage', {
          params: { path: { id: order.id } },
          body: { stage: next, expectedStatus: order.status },
        }),
      ),
    onSuccess: () => void refresh(),
    onError,
  })

  const pay = useMutation({
    mutationFn: (method: 'cash' | 'qris_manual') =>
      unwrap(
        api.POST('/v1/orders/{id}/payments', {
          params: { path: { id: order.id } },
          body: { method },
        }),
      ),
    onSuccess: (payment) => {
      toast.success(
        payment.status === 'paid'
          ? 'Pembayaran lunas. Nomor antrean terbit.'
          : 'Pembayaran menunggu konfirmasi gateway.',
      )
      void refresh()
    },
    onError,
  })

  const condiment = useMutation({
    mutationFn: (input: { condimentId: string; packed: boolean }) =>
      unwrap(
        api.PATCH('/v1/orders/{id}/condiments/{condimentId}', {
          params: { path: { id: order.id, condimentId: input.condimentId } },
          body: { packed: input.packed },
        }),
      ),
    onSuccess: () => void refresh(),
    onError,
  })

  const cancel = useMutation({
    mutationFn: () =>
      unwrap(
        api.POST('/v1/orders/{id}/stage', {
          params: { path: { id: order.id } },
          body: { stage: 'cancelled', expectedStatus: order.status, reason: reason.trim() },
        }),
      ),
    onSuccess: () => {
      toast.success('Pesanan dibatalkan')
      setCancelOpen(false)
      void refresh()
    },
    onError,
  })

  const next = NEXT_STAGE[order.status]
  const canCancel = !order.paid && ['awaiting_payment', 'queued', 'processing'].includes(order.status)
  const pendingPayment = order.payments.find((payment) => payment.status === 'pending')
  const isLate = order.status !== 'completed' && order.status !== 'cancelled' && Date.now() - new Date(order.createdAt).getTime() > 20 * 60_000

  return (
    <Card
      className={cn(
        'gap-0 overflow-hidden border-l-4 py-0',
        STATUS_BORDER[order.status],
        isLate && 'border-destructive/50',
      )}
    >
      <div className="flex items-center justify-between gap-2 bg-muted/60 px-3 py-2">
        <div className="flex items-center gap-2">
          <span className="tabular font-display text-lg font-bold">
            {order.queueNumber == null ? '—' : `#${order.queueNumber}`}
          </span>
          <StatusBadge status={order.status} />
        </div>
        <span className="flex items-center gap-1 text-[11px] text-muted-foreground">
          <Timer className="size-3" /> {formatTime(order.createdAt)} · {minutesAgo(order.createdAt)}
        </span>
      </div>

      <CardContent className="space-y-2 px-3 py-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate font-semibold">{order.customerName}</p>
            <p className="text-[11px] text-muted-foreground">
              {TYPE_LABEL[order.type]}
              {order.table ? ` · Meja ${order.table.code}` : ''} · {order.source === 'qr_table' ? 'QR meja' : order.source === 'whatsapp' ? 'WhatsApp' : 'Kasir'}
            </p>
          </div>
          <span className={cn('tabular text-sm font-bold', order.paid ? 'text-success' : 'text-destructive')}>
            {order.paid ? 'Lunas' : 'Belum bayar'}
          </span>
        </div>

        <ul className="space-y-1 text-sm">
          {order.items.map((item) => (
            <li key={item.id} className="flex justify-between gap-2">
              <span>
                <span className="tabular font-semibold">{num(item.quantity)}×</span> {item.menuName}
                {item.note ? <em className="ml-1 text-xs text-muted-foreground">({item.note})</em> : null}
              </span>
              <span className="tabular text-xs text-muted-foreground">{rupiah(item.subtotal)}</span>
            </li>
          ))}
        </ul>

        {order.notes ? (
          <p className="rounded-md bg-accent px-2 py-1 text-xs font-medium text-accent-foreground">
            Catatan: {order.notes}
          </p>
        ) : null}

        {pendingPayment?.qrContent ? (
          <div className="rounded-md border border-dashed p-2">
            <p className="mb-1 flex items-center gap-1 text-[11px] font-semibold">
              <QrCode className="size-3" /> QRIS online menunggu bayar
            </p>
            <QrImage value={pendingPayment.qrContent} className="mx-auto size-40 rounded-md bg-white" />
          </div>
        ) : null}

        {order.condiments.length > 0 ? (
          <div className="rounded-md border p-2">
            <p className="mb-1 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
              Pelengkap bungkus
            </p>
            <div className="grid grid-cols-2 gap-1">
              {order.condiments.map((item) => (
                <label key={item.condimentId} className="flex items-center gap-1.5 text-xs">
                  <Checkbox
                    checked={Boolean(item.packedAt)}
                    onCheckedChange={(checked) =>
                      condiment.mutate({ condimentId: item.condimentId, packed: checked === true })
                    }
                  />
                  {item.name}
                </label>
              ))}
            </div>
          </div>
        ) : null}

        {order.cancelledAt ? (
          <p className="text-xs text-destructive">Dibatalkan: {order.cancelReason ?? '—'}</p>
        ) : null}

        <Separator />

        <div className="flex flex-wrap gap-1.5">
          {!order.paid && order.status !== 'cancelled' ? (
            <>
              <Button size="sm" disabled={pay.isPending} onClick={() => pay.mutate('cash')}>
                <Banknote /> Tunai
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={pay.isPending}
                onClick={() => pay.mutate('qris_manual')}
              >
                QRIS
              </Button>
            </>
          ) : null}

          {next ? (
            <Button
              size="sm"
              variant={next.stage === 'completed' ? 'default' : 'outline'}
              disabled={stage.isPending || (next.stage === 'completed' && !order.paid)}
              onClick={() => stage.mutate(next.stage)}
            >
              {next.stage === 'processing' ? <Flame /> : <Check />} {next.label}
            </Button>
          ) : null}

          {order.queueNumber != null ? (
            <QrDialog value={orderLink(order.id)} title={`Antrean #${order.queueNumber}`} />
          ) : null}

          <Button
            size="sm"
            variant="ghost"
            onClick={() =>
              navigator.clipboard
                .writeText(orderLink(order.id))
                .then(() => toast.success('Link disalin'), () => toast.error('Gagal menyalin'))
            }
          >
            <Copy /> Link
          </Button>

          {canCancel ? (
            <Button size="sm" variant="ghost" className="text-destructive" onClick={() => setCancelOpen(true)}>
              <X /> Batal
            </Button>
          ) : null}
        </div>
      </CardContent>

      <Dialog open={cancelOpen} onOpenChange={setCancelOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <TriangleAlert className="size-4 text-destructive" /> Batalkan pesanan?
            </DialogTitle>
            <DialogDescription>
              Pembatalan tidak bisa dibatalkan. Alasan wajib diisi dan tercatat di laporan.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor={`reason-${order.id}`}>Alasan</Label>
            <Input
              id={`reason-${order.id}`}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="mis. pembeli batal / salah input"
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCancelOpen(false)}>
              Kembali
            </Button>
            <Button
              variant="destructive"
              disabled={reason.trim().length < 3 || cancel.isPending}
              onClick={() => cancel.mutate()}
            >
              Batalkan pesanan
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  )
}

