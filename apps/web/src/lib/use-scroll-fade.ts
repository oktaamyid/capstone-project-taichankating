import { useEffect, useRef } from 'react'

/**
 * Tanda "bisa digeser" untuk wadah yang menggulir ke samping (tab, tabel): menyetel
 * `data-fade-start` / `data-fade-end` saat masih ada isi tersembunyi di kiri/kanan.
 * Pasangkan dengan kelas `SCROLL_FADE` supaya tepi itu memudar.
 */
export function useScrollFade<T extends HTMLElement>(onChange?: (el: T) => void) {
  const ref = useRef<T>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const update = () => {
      const max = el.scrollWidth - el.clientWidth
      el.dataset.fadeStart = String(el.scrollLeft > 2)
      el.dataset.fadeEnd = String(max - el.scrollLeft > 2)
    }
    const changed = () => {
      onChange?.(el)
      update()
    }
    changed()
    const resize = new ResizeObserver(update)
    resize.observe(el)
    const mutation = new MutationObserver(changed)
    mutation.observe(el, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-state'] })
    el.addEventListener('scroll', update, { passive: true })
    return () => {
      resize.disconnect()
      mutation.disconnect()
      el.removeEventListener('scroll', update)
    }
    // onChange sengaja tidak jadi dependensi: cukup dipasang sekali.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return ref
}

/** Memudarkan tepi yang masih menyembunyikan isi (pasangan `useScrollFade`). */
export const SCROLL_FADE = [
  'data-[fade-end=true]:[mask-image:linear-gradient(to_right,black_calc(100%-2.5rem),transparent)]',
  'data-[fade-start=true]:[mask-image:linear-gradient(to_right,transparent,black_2.5rem)]',
  'data-[fade-start=true]:data-[fade-end=true]:[mask-image:linear-gradient(to_right,transparent,black_2.5rem,black_calc(100%-2.5rem),transparent)]',
].join(' ')
