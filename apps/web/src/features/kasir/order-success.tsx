import { Printer } from 'lucide-react'
import type { Order } from '@/lib/api/types'
import { TYPE_LABEL, formatTime, rupiah } from '@/lib/format'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { Separator } from '@/components/ui/separator'
import { QrDialog } from '@/components/app/qr-dialog'
import { OrderPayment, useOrder } from '@/components/app/order-payment'
import { QRIS_HINT, QrisDialogHeader } from '@/components/app/qris-payment'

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
  const { order, refetch } = useOrder(initial, qris)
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
          <OrderPayment order={order} onChanged={() => void refetch()} />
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
