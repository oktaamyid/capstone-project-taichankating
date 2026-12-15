import createClient from 'openapi-fetch'
import type { paths as AnalyticsPaths } from './analytics'
import type { paths as ApiPaths } from './schema'
import { readSession, writeSession } from '../session'

export const API_URL = import.meta.env.PUBLIC_API_URL ?? 'http://localhost:3000'
export const ANALYTICS_URL = import.meta.env.PUBLIC_ANALYTICS_URL ?? 'http://localhost:3001'
export const SITE_URL =
  import.meta.env.PUBLIC_SITE_URL ?? (typeof location === 'undefined' ? '' : location.origin)

export class ApiError extends Error {
  status: number
  code: string
  details: unknown

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.details = details
  }
}

export const api = createClient<ApiPaths>({ baseUrl: API_URL })
export const analytics = createClient<AnalyticsPaths>({ baseUrl: ANALYTICS_URL })

for (const client of [api, analytics]) {
  client.use({
    onRequest({ request }) {
      const token = readSession()?.token
      if (token) request.headers.set('Authorization', `Bearer ${token}`)
      return request
    },
  })
}

type Result<T> = Promise<{ data?: T; error?: unknown; response: Response }>

/** Buka hasil openapi-fetch: sukses → data, gagal → ApiError berisi kode dari server. */
export async function unwrap<T>(result: Result<T>): Promise<T> {
  const res = await result
  if (!res.error && res.response.ok) return res.data as T

  const body = res.error as { error?: { code?: string; message?: string; details?: unknown } } | undefined
  if (
    res.response.status === 401 &&
    typeof location !== 'undefined' &&
    location.pathname.replace(/\/+$/, '') !== '/login'
  ) {
    writeSession(null)
    location.assign('/login')
  }
  throw new ApiError(
    res.response.status,
    body?.error?.code ?? 'UNKNOWN',
    body?.error?.message ?? `Permintaan gagal (HTTP ${res.response.status})`,
    body?.error?.details,
  )
}

/** Unduh berkas CSV dari endpoint yang butuh header Authorization. */
export async function downloadFile(url: string, filename: string) {
  const token = readSession()?.token
  const res = await fetch(url, token ? { headers: { Authorization: `Bearer ${token}` } } : undefined)
  if (!res.ok) throw new ApiError(res.status, 'DOWNLOAD_FAILED', 'Berkas gagal diunduh')
  const blob = await res.blob()
  const href = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = href
  link.download = filename
  link.click()
  URL.revokeObjectURL(href)
}
