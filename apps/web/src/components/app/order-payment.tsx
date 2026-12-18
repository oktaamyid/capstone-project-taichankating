import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { api, unwrap, ApiError } from '@/lib/api/client'
import type { Order } from '@/lib/api/types'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import {
  QRIS_HINT,
  QrisDialogHeader,
  QrisPayment,
  isUsableQris,
} from '@/components/app/qris-payment'

const errorMessage = (error: unknown, fallback: string) =>
  error instanceof ApiError ? error.message : fallback

/** Detail pesanan staf; cek tiap 3 dtk selama `poll` dan pesanan belum lunas. */
export function useOrder(initial: Order, poll: boolean) {
  const query = useQuery({
    queryKey: ['order', initial.id],
    queryFn: () => unwrap(api.GET('/v1/orders/{id}', { params: { path: { id: initial.id } } })),
    initialData: initial,
    refetchInterval: (q) => (poll && !q.state.data?.paid ? 3_000 : false),
  })
  return { order: query.data ?? initial, refetch: query.refetch }
}

/**
 * Pembayaran pesanan oleh staf (kasir & dapur): QRIS online yang sama dengan pesanan meja,
 * plus cadangan "sudah dibayar tunai / via QRIS stiker". QRIS dibuat otomatis saat panel tampil
 * kalau belum ada yang masih berlaku (API memakai ulang QRIS yang menunggu).
 */
export function OrderPayment({ order, onChanged }: { order: Order; onChanged: () => void }) {
  const queryClient = useQueryClient()
  const pendingQris = order.payments.find(isUsableQris)
  const changed = () => {
    onChanged()
    void queryClient.invalidateQueries({ queryKey: ['orders'] })
  }

  const startQris = useMutation({
    mutationFn: () =>
      unwrap(
        api.POST('/v1/orders/{id}/payments', {
          params: { path: { id: order.id } },
          body: { method: 'gateway' },
        }),
      ),
    onSuccess: changed,
    onError: (error) => toast.error(errorMessage(error, 'QRIS gagal dibuat')),
  })

  const syncQris = useMutation({
    mutationFn: (paymentId: string) =>
      unwrap(api.POST('/v1/payments/{id}/sync', { params: { path: { id: paymentId } } })),
    onSettled: changed,
    onError: (error) => toast.error(errorMessage(error, 'Status pembayaran belum bisa dicek')),
  })

  const payManual = useMutation({
    mutationFn: (method: 'cash' | 'qris_manual') =>
      unwrap(
        api.POST('/v1/orders/{id}/payments', {
          params: { path: { id: order.id } },
          body: { method },
        }),
      ),
    onSuccess: changed,
    onError: (error) => toast.error(errorMessage(error, 'Pembayaran gagal dicatat')),
  })

  const started = useRef(false)
  useEffect(() => {
    if (started.current || order.paid || order.status === 'cancelled') return
    started.current = true
    if (!order.payments.some(isUsableQris)) startQris.mutate()
  }, [order, startQris])

  const [showManual, setShowManual] = useState(false)

  return (
    <QrisPayment
      items={order.items}
      total={order.totalAmount}
      qrContent={pendingQris?.qrContent}
      expiresAt={pendingQris?.expiresAt}
      paymentUrl={pendingQris?.paymentUrl}
      creating={startQris.isPending}
      onCheck={pendingQris ? () => syncQris.mutate(pendingQris.id) : undefined}
      checking={syncQris.isPending}
      onRenew={() => startQris.mutate()}
    >
      <div className="text-center">
        <Button size="sm" variant="ghost" onClick={() => setShowManual((v) => !v)}>
          Bayar tanpa QRIS ini?
        </Button>
      </div>
      {showManual ? (
        <div className="space-y-2 rounded-lg border border-dashed p-3">
          <p className="text-xs text-muted-foreground">
            Pakai kalau pembeli tidak memindai QRIS di atas. Pastikan uang sudah masuk sebelum
            menandai lunas.
          </p>
          <div className="grid grid-cols-2 gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={payManual.isPending}
              onClick={() => payManual.mutate('cash')}
            >
              Sudah dibayar tunai
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={payManual.isPending}
              onClick={() => payManual.mutate('qris_manual')}
            >
              Sudah via QRIS stiker
            </Button>
          </div>
        </div>
      ) : null}
    </QrisPayment>
  )
}

/** Modal pembayaran untuk pesanan yang sudah ada (mis. dari kartu dapur). */
export function OrderPaymentDialog({
  order: initial,
  open,
  onOpenChange,
}: {
  order: Order
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const queryClient = useQueryClient()
  const { order, refetch } = useOrder(initial, open)
  const waiting = !order.paid && order.status !== 'cancelled'

  // Lunas terdeteksi lewat polling → segarkan daftar pesanan (kartu dapur, dll.) saat itu juga.
  useEffect(() => {
    if (order.paid) void queryClient.invalidateQueries({ queryKey: ['orders'] })
  }, [order.paid, queryClient])

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <QrisDialogHeader
          waiting={waiting}
          description={
            waiting
              ? QRIS_HINT
              : order.queueNumber == null
                ? 'Pembayaran tercatat.'
                : `Lunas. Nomor antrean #${order.queueNumber}.`
          }
        />
        {waiting ? <OrderPayment order={order} onChanged={() => void refetch()} /> : null}
        <Button variant="outline" onClick={() => onOpenChange(false)}>
          {waiting ? 'Tutup, bayar nanti' : 'Tutup'}
        </Button>
      </DialogContent>
    </Dialog>
  )
}
