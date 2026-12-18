// @ts-check
import node from '@astrojs/node'
import react from '@astrojs/react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'astro/config'

// Halaman statis + satu halaman dinamis `/qr/[qrToken]` (SSR node) yang butuh
// token dari URL. Jalankan `bun run build && bun run start` untuk produksi.
export default defineConfig({
  site: process.env.PUBLIC_SITE_URL || 'http://localhost:4321',
  output: 'static',
  adapter: node({ mode: 'standalone' }),
  integrations: [react()],
  // Halaman berikutnya diunduh saat link disentuh/di-hover, jadi pindah halaman terasa instan.
  prefetch: { prefetchAll: true, defaultStrategy: 'hover' },
  redirects: {
    '/': '/kasir',
  },
  vite: {
    plugins: [tailwindcss()],
  },
  server: { port: 4321, host: true },
  // Toolbar dev Astro menutupi navigasi bawah di HP
  devToolbar: { enabled: false },
})
