import { describe, expect, test } from 'bun:test'
import { clientIp, RateLimiter, safeEqual } from '../src/lib/security.ts'
import { gatewayCustomerName } from '../src/lib/payment-gateway.ts'

const server = { requestIP: () => ({ address: '10.0.0.9' }) }
const req = (headers: Record<string, string>) => new Request('http://x/', { headers })

describe('clientIp', () => {
  test('ignores proxy headers unless TRUST_PROXY', () => {
    expect(clientIp(req({ 'cf-connecting-ip': '1.1.1.1' }), server, false)).toBe('10.0.0.9')
  })

  test('behind Cloudflare: cf-connecting-ip wins over a spoofed x-forwarded-for', () => {
    const headers = { 'x-forwarded-for': '6.6.6.6, 1.1.1.1', 'cf-connecting-ip': '1.1.1.1' }
    expect(clientIp(req(headers), server, true)).toBe('1.1.1.1')
    expect(
      clientIp(req({ 'x-real-ip': '2.2.2.2', 'x-forwarded-for': '6.6.6.6' }), server, true),
    ).toBe('2.2.2.2')
    expect(clientIp(req({ 'x-forwarded-for': '3.3.3.3, 10.0.0.1' }), server, true)).toBe('3.3.3.3')
  })
})

describe('helpers', () => {
  test('rate limiter blocks after the limit and reports wait seconds', () => {
    const limiter = new RateLimiter(2, 60_000)
    expect(limiter.hit('a', 0)).toBe(0)
    expect(limiter.hit('a', 1)).toBe(0)
    expect(limiter.hit('a', 2)).toBeGreaterThan(0)
    expect(limiter.hit('a', 60_002)).toBe(0)
  })

  test('safeEqual compares secrets exactly', () => {
    expect(safeEqual('rahasia', 'rahasia')).toBe(true)
    expect(safeEqual('rahasia', 'rahasiA')).toBe(false)
    expect(safeEqual('a', 'ab')).toBe(false)
  })
})

describe('gatewayCustomerName', () => {
  test('keeps plain names, strips symbols and accents, falls back when nothing is left', () => {
    expect(gatewayCustomerName('Pelanggan')).toBe('Pelanggan')
    expect(gatewayCustomerName('WA ••8111')).toBe('WA 8111')
    expect(gatewayCustomerName('TG ••1234')).toBe('TG 1234')
    expect(gatewayCustomerName('Budi Ä Çé')).toBe('Budi A Ce')
    expect(gatewayCustomerName('🍢🔥')).toBe('Pembeli Taichan Kating')
    expect(gatewayCustomerName('')).toBe('Pembeli Taichan Kating')
    expect(gatewayCustomerName('x'.repeat(150))).toHaveLength(100)
  })
})
