import { useEffect, useState } from 'react'

type InstallPrompt = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> }

declare global {
  interface Window {
    __installPrompt?: InstallPrompt | null
  }
}

/** Sudah dibuka sebagai aplikasi terpasang (bukan tab browser)? */
export const isStandalone = () =>
  typeof window !== 'undefined' &&
  (window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true)

/**
 * Tombol "Pasang aplikasi": `canInstall` true kalau browser menawarkan pemasangan
 * (event `beforeinstallprompt` ditangkap lebih awal di BaseLayout, sebelum React jalan).
 */
export function useInstallPrompt() {
  const [prompt, setPrompt] = useState<InstallPrompt | null>(null)

  useEffect(() => {
    const sync = () => setPrompt(isStandalone() ? null : (window.__installPrompt ?? null))
    sync()
    window.addEventListener('pwa-installable', sync)
    window.addEventListener('appinstalled', sync)
    return () => {
      window.removeEventListener('pwa-installable', sync)
      window.removeEventListener('appinstalled', sync)
    }
  }, [])

  const install = async () => {
    if (!prompt) return
    await prompt.prompt()
    await prompt.userChoice
    window.__installPrompt = null
    setPrompt(null)
  }

  return { canInstall: prompt != null, install }
}
