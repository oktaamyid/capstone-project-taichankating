/**
 * Payment gateway Ngonlenin (https://api.ngonlenin.id/docs) + provider `mock` untuk dev & test.
 *
 * Endpoint Ngonlenin yang dipakai (autentikasi `Authorization: Bearer <NGONLENIN_API_KEY>`):
 * - `POST /merchants/{merchantId}/external/payments/`  buat pembayaran QRIS
 *   body `{ orderReference, amount: "25000", method: "qris", customer: { name, email, phone? } }`.
 *   Kirim ulang dengan `orderReference` + nominal yang sama mengembalikan pembayaran yang sama.
 * - `GET  /merchants/{merchantId}/external/payments/{orderReference}`  status terkini.
 *
 * Webhook (`payment.paid`, `payment.expired`) ditandatangani dengan secret endpoint di header
 * `x-ngonlenin-signature`; saat rotasi secret (24 jam) header `x-ngonlenin-signature-next`
 * ditandatangani secret baru. KEAMANAN: status lunas tidak pernah diambil dari isi webhook.
 * Webhook hanya pemicu; status selalu dikonfirmasi ulang lewat `GET` di atas memakai API key kita.
 */
import type { PaymentEventOutcome } from '@taichan/shared'
import { AppError } from './errors.ts'
import { hmacSha256, safeEqual } from './security.ts'

export type FetchFn = (input: string, init?: RequestInit) => Promise<Response>

/** Status pembayaran dari sisi gateway (sudah dinormalisasi). */
export interface GatewayPayment {
  id: string | null
  orderReference: string
  amount: number | null
  status: string
  qrCode: string | null
  paymentUrl: string | null
  expiresAt: Date | null
}

export interface ChargeInput {
  /** = payments.gateway_ref (payment_id kita). */
  ref: string
  amount: number
  customerName: string
  customerEmail?: string
  customerPhone?: string | null
}

export interface WebhookEvent {
  ref: string
  eventId: string | null
  eventType: string | null
}

export interface PaymentGateway {
  provider: 'ngonlenin' | 'mock'
  createCharge(input: ChargeInput): Promise<GatewayPayment>
  getPayment(ref: string): Promise<GatewayPayment | null>
  verifySignature(rawBody: string, headers: Headers, now?: number): boolean
  parseWebhook(json: unknown): WebhookEvent | null
  mapStatus(status: string): PaymentEventOutcome
  /** Hanya mock: ubah status pembayaran (simulasi pembeli membayar). */
  simulate?(ref: string, status: 'paid' | 'expired' | 'failed'): GatewayPayment | null
}

// ------------------------------------------------------------------ util

const SIGNATURE_TOLERANCE_SECONDS = 300

/**
 * Nama pembeli untuk Ngonlenin. Ngonlenin membalas `status: failed` tanpa QR kalau nama memuat
 * karakter non-ASCII (mis. "WA ••1234" dari bot atau "Budi Ä"), jadi huruf beraksen diubah ke
 * bentuk dasarnya dan simbol lain dibuang. Nama yang tersisa kosong → nama default.
 */
export function gatewayCustomerName(name: string, fallback = 'Pembeli Taichan Kating'): string {
  const ascii = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7e]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100)
  return /[a-z0-9]/i.test(ascii) ? ascii : fallback
}

function obj(val: unknown): Record<string, unknown> | null {
  return val && typeof val === 'object' && !Array.isArray(val)
    ? (val as Record<string, unknown>)
    : null
}
function str(val: unknown): string | null {
  return typeof val === 'string' && val.trim() ? val.trim() : null
}
function amountOf(val: unknown): number | null {
  if (typeof val === 'number' && Number.isInteger(val)) return val
  if (typeof val === 'string' && /^\d{1,12}$/.test(val.trim())) return Number(val.trim())
  return null
}
function dateOf(val: unknown): Date | null {
  const s = str(val)
  if (!s) return null
  const d = new Date(s)
  return Number.isNaN(d.getTime()) ? null : d
}

/** Status Ngonlenin → outcome `apply_payment_event`. Status tak dikenal = pending (aman). */
export function mapNgonleninStatus(status: string): PaymentEventOutcome {
  switch (status.trim().toLowerCase()) {
    case 'paid':
    case 'payment.paid':
      return 'paid'
    case 'expired':
    case 'payment.expired':
      return 'expired'
    case 'failed':
    case 'reversed':
      return 'failed'
    case 'superseded':
    case 'refunded':
    case 'cancelled':
      return 'cancelled'
    default:
      return 'pending'
  }
}

/**
 * Cocokkan tanda tangan HMAC-SHA256. Format yang diterima (hex atau base64):
 * - `<sig>` atau `sha256=<sig>` atas raw body;
 * - `t=<unix>,v1=<sig>` atas `<unix>.<raw body>` (timestamp dicek ±5 menit);
 * - `<sig>` atas `<timestamp>.<raw body>` bila ada header `x-ngonlenin-timestamp`.
 */
export function verifyHmacSignature(
  rawBody: string,
  header: string | null,
  secrets: string[],
  timestampHeader: string | null,
  now = Date.now(),
): boolean {
  if (!header || secrets.length === 0) return false
  const fresh = (ts: string) =>
    /^\d{9,13}$/.test(ts) &&
    Math.abs(now / 1000 - Number(ts.length > 10 ? Number(ts) / 1000 : ts)) <=
      SIGNATURE_TOLERANCE_SECONDS

  const candidates: { sig: string; payload: string }[] = []
  const parts = Object.fromEntries(
    header.split(',').map((p) => {
      const i = p.indexOf('=')
      return i > 0 ? [p.slice(0, i).trim(), p.slice(i + 1).trim()] : ['', p.trim()]
    }),
  ) as Record<string, string>
  if (parts.t && parts.v1) {
    if (!fresh(parts.t)) return false
    candidates.push({ sig: parts.v1, payload: `${parts.t}.${rawBody}` })
  } else {
    const sig = header.trim().replace(/^sha256=/i, '')
    candidates.push({ sig, payload: rawBody })
    // Pola berbasis timestamp hanya dicoba kalau timestamp masih segar (anti-replay).
    if (timestampHeader && fresh(timestampHeader)) {
      candidates.push({ sig, payload: `${timestampHeader}.${rawBody}` })
    }
  }
  return secrets.some((secret) =>
    candidates.some(({ sig, payload }) => {
      const mac = hmacSha256(secret, payload)
      return (
        safeEqual(mac.toString('hex'), sig.toLowerCase()) || safeEqual(mac.toString('base64'), sig)
      )
    }),
  )
}

/** Ambil `orderReference` dari payload webhook (bentuk `legacy` maupun `v1`). */
export function parseNgonleninWebhook(json: unknown): WebhookEvent | null {
  const root = obj(json)
  if (!root) return null
  const layers = [
    obj(root.data),
    obj(root.payload),
    obj(obj(root.data)?.payment),
    obj(root.payment),
    root,
  ]
  let ref: string | null = null
  for (const layer of layers) {
    if (!layer) continue
    ref =
      str(layer.orderReference) ??
      str(layer.externalOrderReference) ??
      str(layer.order_reference) ??
      str(layer.reference)
    if (ref) break
  }
  if (!ref || ref.length > 128 || !/^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(ref)) return null
  return {
    ref,
    eventId: str(root.eventId) ?? str(root.id),
    eventType: str(root.type) ?? str(root.event) ?? str(root.eventType),
  }
}

// ------------------------------------------------------------------ Ngonlenin

export interface NgonleninOptions {
  apiUrl: string
  merchantId?: string
  apiKey?: string
  webhookSecret?: string
  webhookSecretNext?: string
  customerEmail: string
  fetchFn?: FetchFn
  timeoutMs?: number
}

export function createNgonleninGateway(options: NgonleninOptions): PaymentGateway {
  const doFetch = options.fetchFn ?? ((input, init) => fetch(input, init))
  const timeoutMs = options.timeoutMs ?? 10_000

  function config() {
    if (!options.merchantId || !options.apiKey) {
      throw new AppError(503, 'GATEWAY_NOT_CONFIGURED', 'Pembayaran online belum dikonfigurasi')
    }
    return {
      base: `${options.apiUrl}/merchants/${encodeURIComponent(options.merchantId)}/external/payments`,
      auth: `Bearer ${options.apiKey}`,
    }
  }

  function toPayment(json: unknown): GatewayPayment {
    const data = obj(obj(json)?.data)
    const ref = str(data?.orderReference)
    const status = str(data?.status)
    if (!data || !ref || !status) {
      throw new AppError(502, 'GATEWAY_BAD_RESPONSE', 'Respons Ngonlenin tidak dikenali')
    }
    return {
      id: str(data.id),
      orderReference: ref,
      amount: amountOf(data.amount),
      status,
      qrCode: str(data.qrCode),
      paymentUrl: str(data.paymentUrl),
      expiresAt: dateOf(data.expiresAt),
    }
  }

  async function call(url: string, init: RequestInit): Promise<Response> {
    try {
      return await doFetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) })
    } catch {
      throw new AppError(502, 'GATEWAY_UNREACHABLE', 'Layanan pembayaran tidak bisa dihubungi')
    }
  }

  return {
    provider: 'ngonlenin',
    async createCharge(input) {
      const { base, auth } = config()
      const res = await call(`${base}/`, {
        method: 'POST',
        headers: {
          authorization: auth,
          'content-type': 'application/json',
          accept: 'application/json',
        },
        body: JSON.stringify({
          orderReference: input.ref,
          amount: String(input.amount),
          method: 'qris',
          customer: {
            name: gatewayCustomerName(input.customerName),
            email: input.customerEmail ?? options.customerEmail,
            ...(input.customerPhone ? { phone: `+${input.customerPhone.replace(/^\+/, '')}` } : {}),
          },
        }),
      })
      if (!res.ok) {
        await res.body?.cancel().catch(() => {})
        throw new AppError(502, 'GATEWAY_ERROR', 'Gagal membuat pembayaran QRIS', {
          gatewayStatus: res.status,
        })
      }
      const payment = toPayment(await res.json())
      if (
        payment.orderReference !== input.ref ||
        (payment.amount !== null && payment.amount !== input.amount)
      ) {
        throw new AppError(
          502,
          'GATEWAY_BAD_RESPONSE',
          'Data pembayaran dari Ngonlenin tidak cocok',
        )
      }
      return payment
    },
    async getPayment(ref) {
      const { base, auth } = config()
      const res = await call(`${base}/${encodeURIComponent(ref)}`, {
        method: 'GET',
        headers: { authorization: auth, accept: 'application/json' },
      })
      if (res.status === 404) {
        await res.body?.cancel().catch(() => {})
        return null
      }
      if (!res.ok) {
        await res.body?.cancel().catch(() => {})
        throw new AppError(502, 'GATEWAY_ERROR', 'Gagal memeriksa status pembayaran', {
          gatewayStatus: res.status,
        })
      }
      const payment = toPayment(await res.json())
      return payment.orderReference === ref ? payment : null
    },
    verifySignature(rawBody, headers, now) {
      const secrets = [options.webhookSecret, options.webhookSecretNext].filter(Boolean) as string[]
      const ts = headers.get('x-ngonlenin-timestamp')
      return (
        verifyHmacSignature(rawBody, headers.get('x-ngonlenin-signature'), secrets, ts, now) ||
        verifyHmacSignature(rawBody, headers.get('x-ngonlenin-signature-next'), secrets, ts, now)
      )
    },
    parseWebhook: parseNgonleninWebhook,
    mapStatus: mapNgonleninStatus,
  }
}

// ------------------------------------------------------------------ mock (dev & test)

/**
 * Gateway palsu di memori. QR berisi teks biasa; pembayaran disimulasikan lewat
 * `POST /v1/payments/mock/{ref}/pay` (route itu hanya ada kalau provider = mock).
 */
export function createMockGateway(webhookSecret = 'mock-webhook-secret'): PaymentGateway {
  const store = new Map<string, GatewayPayment>()
  return {
    provider: 'mock',
    async createCharge(input) {
      const existing = store.get(input.ref)
      if (existing) return existing
      const payment: GatewayPayment = {
        id: `mock_${input.ref}`,
        orderReference: input.ref,
        amount: input.amount,
        status: 'awaiting_payment',
        qrCode: `MOCK-QRIS|${input.ref}|${input.amount}`,
        paymentUrl: null,
        expiresAt: new Date(Date.now() + 15 * 60_000),
      }
      store.set(input.ref, payment)
      return payment
    },
    async getPayment(ref) {
      return store.get(ref) ?? null
    },
    verifySignature(rawBody, headers, now) {
      return verifyHmacSignature(
        rawBody,
        headers.get('x-ngonlenin-signature'),
        [webhookSecret],
        headers.get('x-ngonlenin-timestamp'),
        now,
      )
    },
    parseWebhook: parseNgonleninWebhook,
    mapStatus: mapNgonleninStatus,
    simulate(ref, status) {
      const payment = store.get(ref)
      if (!payment) return null
      payment.status = status
      return payment
    },
  }
}

export function signMockWebhook(rawBody: string, secret = 'mock-webhook-secret'): string {
  return hmacSha256(secret, rawBody).toString('hex')
}
