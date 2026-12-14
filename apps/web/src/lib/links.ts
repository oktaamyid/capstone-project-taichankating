import { SITE_URL } from './api/client'

/** Link publik yang dibagikan ke pembeli untuk memantau antrean. */
export function orderLink(orderId: string): string {
  return `${SITE_URL}/antrean?order=${encodeURIComponent(orderId)}`
}

/** Link QR meja yang dicetak/ditempel di meja. */
export function qrLink(qrToken: string): string {
  return `${SITE_URL}/qr/${qrToken}`
}

/** Token dari path `/qr/<token>`. Dipakai di hosting statis (Cloudflare Pages) yang tidak punya SSR. */
export function qrTokenFromPath(pathname: string): string {
  const segment = pathname.split('/qr/')[1]?.split('/')[0] ?? ''
  try {
    return decodeURIComponent(segment)
  } catch {
    return ''
  }
}

/** Hilangkan garis miring penutup agar `/kasir/` dan `/kasir` cocok di dev maupun Cloudflare Pages. */
export function normalizePath(pathname: string): string {
  const trimmed = pathname.replace(/\/+$/, '')
  return trimmed || '/'
}
