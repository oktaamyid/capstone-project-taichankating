import { useMutation, useQuery } from '@tanstack/react-query'
import { Printer } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { api, unwrap, ApiError } from '@/lib/api/client'
import type { Order } from '@/lib/api/types'
import { TYPE_LABEL, formatTime, rupiah } from '@/lib/format'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { Separator } from '@/components/ui/separator'
import { QrDialog } from '@/components/app/qr-dialog'
import {
  QRIS_HINT,
  QrisDialogHeader,
  QrisPayment,
  isUsableQris,
} from '@/components/app/qris-payment'

const usableQris = (order: Order) => order.payments.find(isUsableQris)

const errorMessage = (error: unknown, fallback: string) =>
  error instanceof ApiError ? error.message : fallback

export function OrderSuccess({
  order: initial,
  qris = false,
  link,
  onClose,
}: {
  order: Order
  /** Kasir memilih QRIS: buat QRIS online dan tampilkan sampai lunas. */
  qris?: boolean
  link: string
  /** Dipanggil dengan data pesanan terbaru, supaya kasir tahu kalau QRIS belum dibayar. */
  onClose: (latest: Order) => void
}) {
  const detail = useQuery({
    queryKey: ['order', initial.id],
    queryFn: () =>
      unwrap(api.GET('/v1/orders/{id}', { params: { path: { id: initial.id } } })),
    initialData: initial,
    // Selama QRIS menunggu dibayar, cek status tiap 3 detik.
    refetchInterval: (query) => (qris && !query.state.data?.paid ? 3_000 : false),
  })
  const order = detail.data ?? initial
  const pendingQris = usableQris(order)

  const startQris = useMutation({
    mutationFn: () =>
      unwrap(
        api.POST('/v1/orders/{id}/payments', {
          params: { path: { id: order.id } },
          body: { method: 'gateway' },
        }),
      ),
    onSuccess: () => void detail.refetch(),
    onError: (error) => toast.error(errorMessage(error, 'QRIS gagal dibuat')),
  })

  const syncQris = useMutation({
    mutationFn: (paymentId: string) =>
      unwrap(api.POST('/v1/payments/{id}/sync', { params: { path: { id: paymentId } } })),
    onSettled: () => void detail.refetch(),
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
    onSuccess: () => void detail.refetch(),
    onError: (error) => toast.error(errorMessage(error, 'Pembayaran gagal dicatat')),
  })

  // Buat QRIS sekali saat dialog dibuka (API memakai ulang QRIS yang masih menunggu).
  const started = useRef(false)
  useEffect(() => {
    if (!qris || started.current || order.paid || order.status === 'cancelled') return
    started.current = true
    if (!usableQris(order)) startQris.mutate()
  }, [qris, order, startQris])

  const [showManual, setShowManual] = useState(false)
  const waiting = qris && !order.paid && order.status !== 'cancelled'
  const justPaid = qris && order.paid

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose(order))}>
      <DialogContent className="sm:max-w-md">
        <QrisDialogHeader
          waiting={waiting}
          doneTitle={justPaid ? 'Pembayaran diterima' : 'Pesanan dibuat'}
          description={
            waiting
              ? QRIS_HINT
              : order.status === 'awaiting_payment'
                ? 'Pesanan menunggu pembayaran. Nomor antrean terbit setelah lunas.'
                : 'Bagikan QR ke pembeli agar bisa memantau antrean.'
          }
        />

        {waiting ? (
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
                  Pakai kalau pembeli tidak memindai QRIS di atas. Pastikan uang sudah masuk
                  sebelum menandai lunas.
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
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3 text-sm">
              <div className="rounded-lg border p-3">
                <p className="text-xs text-muted-foreground">Nomor antrean</p>
                <p className="tabular font-display text-2xl font-bold">
                  {order.queueNumber == null ? '—' : `#${order.queueNumber}`}
                </p>
              </div>
              <div className="rounded-lg border p-3">
                <p className="text-xs text-muted-foreground">Total</p>
                <p className="tabular font-display text-2xl font-bold">{rupiah(order.totalAmount)}</p>
              </div>
            </div>

            <div className="space-y-1 text-sm">
              <p className="font-semibold">{order.customerName}</p>
              <p className="text-muted-foreground">
                {TYPE_LABEL[order.type]} · {formatTime(order.createdAt)} · {order.items.length} item
                {order.paid ? ' · Lunas' : ''}
              </p>
            </div>
          </>
        )}

        <Separator />
        <div className="flex flex-wrap gap-2">
          <QrDialog
            value={link}
            description="Pindai untuk memantau posisi antrean."
            trigger={
              <Button variant={waiting ? 'outline' : 'default'} className="flex-1">
                <Printer /> QR antrean
              </Button>
            }
          />
          <Button variant="outline" onClick={() => onClose(order)} className="flex-1">
            {waiting ? 'Tutup, bayar nanti' : 'Pesanan berikutnya'}
          </Button>
        </div>
        <a href={`/antrean?order=${order.id}`} className="text-center text-xs text-primary underline">
          Buka halaman pantau antrean
        </a>
      </DialogContent>
    </Dialog>
  )
}
