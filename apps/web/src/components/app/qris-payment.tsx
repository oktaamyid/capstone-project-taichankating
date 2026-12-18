import { CheckCircle2, ExternalLink, Loader2, QrCode, RefreshCw } from 'lucide-react'
import type { ReactNode } from 'react'
import { formatTime, num, rupiah } from '@/lib/format'
import { Button } from '@/components/ui/button'
import { DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { QrImage } from '@/components/app/qr-image'

type Money = string | number

export type QrisLine = { menuName: string; quantity: Money; unitPrice: Money; subtotal: Money }

/** QRIS online yang masih bisa dibayar: menunggu, punya isi QR, belum lewat masa berlaku. */
export function isUsableQris(
  p: { method?: string; status: string; qrContent?: string | null; expiresAt?: string | null } | null | undefined,
): boolean {
  if (!p || p.status !== 'pending' || !p.qrContent) return false
  if (p.method && p.method !== 'gateway') return false
  return !p.expiresAt || new Date(p.expiresAt).getTime() > Date.now()
}

/**
 * Tampilan pembayaran QRIS yang sama untuk kasir dan pesanan dari meja:
 * QR, rincian harga per item, total, masa berlaku, dan aksi (cek status / QRIS baru).
 * `children` untuk aksi tambahan khusus halaman (mis. cadangan bayar manual di kasir).
 */
export function QrisPayment({
  items,
  total,
  qrContent,
  expiresAt,
  paymentUrl,
  creating = false,
  onCheck,
  checking = false,
  onRenew,
  renewing = false,
  children,
}: {
  items: QrisLine[]
  total: Money
  /** Isi QRIS; kosong = belum ada / sudah kedaluwarsa. */
  qrContent?: string | null
  expiresAt?: string | null
  paymentUrl?: string | null
  creating?: boolean
  onCheck?: () => void
  checking?: boolean
  onRenew: () => void
  renewing?: boolean
  children?: ReactNode
}) {
  const busy = creating || renewing

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border bg-white p-3">
        {qrContent ? (
          <QrImage value={qrContent} className="mx-auto aspect-square w-full max-w-64" />
        ) : (
          <div className="mx-auto flex aspect-square w-full max-w-64 flex-col items-center justify-center gap-3 text-center text-sm text-muted-foreground">
            {busy ? (
              <>
                <Loader2 className="size-6 animate-spin" /> Membuat QRIS…
              </>
            ) : (
              <>
                <p>QRIS belum tersedia atau sudah kedaluwarsa.</p>
                <Button size="sm" onClick={onRenew}>
                  <RefreshCw /> Buat QRIS baru
                </Button>
              </>
            )}
          </div>
        )}
      </div>

      <div className="text-center">
        <p className="text-xs text-muted-foreground">Total yang dibayar</p>
        <p className="tabular font-display text-3xl font-bold">{rupiah(total)}</p>
        {qrContent && expiresAt ? (
          <p className="text-xs text-muted-foreground">QRIS berlaku sampai {formatTime(expiresAt)} WIB</p>
        ) : null}
      </div>

      <div className="rounded-xl border bg-muted/30 text-sm">
        <p className="border-b px-3 py-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
          Rincian pesanan
        </p>
        <ul className="divide-y">
          {items.map((item, index) => (
            <li key={`${item.menuName}-${index}`} className="flex items-start justify-between gap-3 px-3 py-2">
              <span className="min-w-0">
                <span className="block truncate font-medium">{item.menuName}</span>
                <span className="tabular text-xs text-muted-foreground">
                  {num(item.quantity)} × {rupiah(item.unitPrice)}
                </span>
              </span>
              <span className="tabular shrink-0 font-medium">{rupiah(item.subtotal)}</span>
            </li>
          ))}
        </ul>
        <div className="flex items-center justify-between border-t px-3 py-2 font-semibold">
          <span>Total</span>
          <span className="tabular">{rupiah(total)}</span>
        </div>
      </div>

      {qrContent ? (
        <div className="flex flex-wrap justify-center gap-2">
          {onCheck ? (
            <Button size="sm" variant="outline" disabled={checking} onClick={onCheck}>
              <RefreshCw className={checking ? 'animate-spin' : ''} /> Cek pembayaran
            </Button>
          ) : null}
          {paymentUrl ? (
            <Button size="sm" variant="outline" onClick={() => window.open(paymentUrl, '_blank')}>
              <ExternalLink /> Halaman bayar
            </Button>
          ) : null}
          <Button size="sm" variant="ghost" disabled={busy} onClick={onRenew}>
            <RefreshCw className={renewing ? 'animate-spin' : ''} /> QRIS baru
          </Button>
        </div>
      ) : null}

      {children}
    </div>
  )
}

/** Pengingat saat modal QRIS ditutup sebelum dibayar, dengan tombol untuk membukanya lagi. */
export function PendingQrisBanner({
  total,
  itemCount,
  label = 'Menunggu pembayaran QRIS',
  name,
  onOpen,
}: {
  total: Money
  itemCount: number
  label?: string
  /** Nama pembeli (kasir), tampil di baris kedua. */
  name?: string
  onOpen: () => void
}) {
  return (
    <div className="flex items-center gap-3 rounded-xl border border-primary/40 bg-secondary px-3 py-2.5">
      <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
        <QrCode className="size-4" />
      </span>
      <div className="min-w-0 flex-1 leading-tight">
        <p className="truncate text-sm font-semibold">{label}</p>
        <p className="tabular text-xs text-muted-foreground">
          {name ? `${name} · ` : ''}
          {rupiah(total)} · {itemCount} item
        </p>
      </div>
      <Button size="sm" onClick={onOpen}>
        Buka QRIS
      </Button>
    </div>
  )
}

/** Judul + keterangan dialog pembayaran yang sama untuk kasir dan meja. */
export function QrisDialogHeader({
  waiting,
  doneTitle = 'Pembayaran diterima',
  description,
}: {
  /** true = QRIS menunggu dibayar. */
  waiting: boolean
  doneTitle?: string
  description: string
}) {
  return (
    <DialogHeader>
      <DialogTitle className="flex items-center gap-2">
        {waiting ? (
          <QrCode className="size-5 text-primary" />
        ) : (
          <CheckCircle2 className="size-5 text-primary" />
        )}
        {waiting ? 'Bayar dengan QRIS' : doneTitle}
      </DialogTitle>
      <DialogDescription>{description}</DialogDescription>
    </DialogHeader>
  )
}

export const QRIS_HINT = 'Pindai QR di bawah dengan aplikasi bank/e-wallet. Status diperbarui otomatis.'
