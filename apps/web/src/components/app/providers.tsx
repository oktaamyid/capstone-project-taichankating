import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { Toaster } from '@/components/ui/sonner'

/**
 * Satu QueryClient untuk seluruh sesi tab. Dengan navigasi tanpa reload (ClientRouter),
 * modul ini tetap hidup antarhalaman, jadi data yang sudah dimuat (menu, stok, pesanan)
 * langsung tampil saat kembali ke halaman lalu diperbarui di belakang layar.
 */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: 1, refetchOnWindowFocus: false, staleTime: 15_000 },
  },
})

export function Providers({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={queryClient}>
      {children}
      <Toaster position="top-center" richColors />
    </QueryClientProvider>
  )
}
