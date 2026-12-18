import {
  BarChart3,
  ChefHat,
  ChevronDown,
  Download,
  LogOut,
  Menu,
  Package,
  QrCode,
  Receipt,
  Settings,
  ShoppingBag,
  X,
  type LucideIcon,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { normalizePath } from '@/lib/links'
import { useInstallPrompt } from '@/lib/pwa'
import { readSession, writeSession, type StaffSession } from '@/lib/session'
import { cn } from '@/lib/utils'

type NavLink = { href: string; label: string; icon: LucideIcon }

/** Menu dikelompokkan supaya kasir/dapur langsung melihat menu kerjanya, owner melihat menu kelola. */
const GROUPS: { title: string; owner?: boolean; links: NavLink[] }[] = [
  {
    title: 'Operasional',
    links: [
      { href: '/kasir', label: 'Kasir', icon: ShoppingBag },
      { href: '/dapur', label: 'Dapur', icon: ChefHat },
      { href: '/rekap', label: 'Rekap', icon: Receipt },
    ],
  },
  {
    title: 'Owner',
    owner: true,
    links: [
      { href: '/dasbor', label: 'Dasbor', icon: BarChart3 },
      { href: '/stok', label: 'Stok', icon: Package },
      { href: '/meja', label: 'Meja', icon: QrCode },
      { href: '/kelola', label: 'Kelola', icon: Settings },
    ],
  },
]

function initials(name: string | undefined) {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return '?'
  return (parts[0]![0]! + (parts[1]?.[0] ?? '')).toUpperCase()
}

/** Tutup saat klik di luar `ref` atau tekan Escape. */
function useDismiss(open: boolean, close: () => void, ref: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close()
    }
    const onPointer = (event: PointerEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) close()
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('pointerdown', onPointer)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('pointerdown', onPointer)
    }
  }, [open, close, ref])
}

export function StaffNav() {
  const [session, setSession] = useState<StaffSession | null>(null)
  const [path, setPath] = useState('')
  const [menuOpen, setMenuOpen] = useState(false)
  const [userOpen, setUserOpen] = useState(false)
  const headerRef = useRef<HTMLElement>(null)
  const userRef = useRef<HTMLDivElement>(null)
  const { canInstall, install } = useInstallPrompt()

  useEffect(() => {
    // Header dipertahankan saat pindah halaman (transition:persist), jadi perbarui menu
    // aktif dan tutup panel setiap kali halaman berganti.
    const sync = () => {
      setSession(readSession())
      setPath(normalizePath(location.pathname))
      setMenuOpen(false)
      setUserOpen(false)
    }
    sync()
    document.addEventListener('astro:after-swap', sync)
    return () => document.removeEventListener('astro:after-swap', sync)
  }, [])

  useDismiss(menuOpen, () => setMenuOpen(false), headerRef)
  useDismiss(userOpen, () => setUserOpen(false), userRef)

  const owner = session?.user.role === 'owner'
  const roleLabel = owner ? 'Owner' : 'Kasir / Dapur'
  const groups = GROUPS.filter((group) => !group.owner || owner)
  const active = groups.flatMap((group) => group.links).find((link) => link.href === path)

  const logout = () => {
    writeSession(null)
    location.assign('/login')
  }

  return (
    <header ref={headerRef} className="sticky top-0 z-30 border-b bg-card/95 backdrop-blur">
      <div className="mx-auto flex h-14 max-w-7xl items-center gap-3 px-4">
        {/* Merek */}
        <a href="/kasir" className="flex shrink-0 items-center gap-2" aria-label="Taichan Kating">
          <img src="/favicon.svg" alt="" className="size-8" />
          <span className="font-display text-sm font-bold whitespace-nowrap lg:hidden xl:inline">
            Taichan Kating
          </span>
        </a>

        {/* < lg: nama halaman aktif */}
        {active ? (
          <span className="flex min-w-0 items-center gap-1.5 rounded-full bg-muted px-2.5 py-1 text-xs font-medium lg:hidden">
            <active.icon className="size-3.5 shrink-0" />
            <span className="truncate">{active.label}</span>
          </span>
        ) : null}

        {/* ≥ lg: menu lengkap, per grup */}
        <nav aria-label="Menu utama" className="hidden min-w-0 flex-1 items-center justify-center lg:flex">
          {groups.map((group, index) => (
            <div key={group.title} className="flex items-center">
              {index > 0 ? <span aria-hidden="true" className="mx-2 h-5 w-px bg-border" /> : null}
              <div className="flex items-center gap-0.5" role="group" aria-label={group.title}>
                {group.links.map((link) => {
                  const current = path === link.href
                  return (
                    <a
                      key={link.href}
                      href={link.href}
                      aria-current={current ? 'page' : undefined}
                      className={cn(
                        'inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-sm font-medium whitespace-nowrap transition-colors',
                        current
                          ? 'bg-charcoal text-charcoal-foreground'
                          : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                      )}
                    >
                      <link.icon className="size-4 shrink-0" />
                      {link.label}
                    </a>
                  )
                })}
              </div>
            </div>
          ))}
        </nav>

        <div className="ml-auto flex shrink-0 items-center gap-2 lg:ml-0">
          {/* ≥ lg: akun */}
          <div ref={userRef} className="relative hidden lg:block">
            <button
              type="button"
              aria-haspopup="menu"
              aria-expanded={userOpen}
              onClick={() => setUserOpen((prev) => !prev)}
              className="flex h-9 items-center gap-2 rounded-full border bg-card pr-2 pl-1 transition-colors hover:bg-muted"
            >
              <span className="flex size-7 items-center justify-center rounded-full bg-primary text-[11px] font-bold text-primary-foreground">
                {initials(session?.user.fullName)}
              </span>
              <span className="hidden max-w-[9rem] text-left leading-tight xl:block">
                <span className="block truncate text-xs font-semibold">
                  {session?.user.fullName ?? '—'}
                </span>
                <span className="block text-[11px] text-muted-foreground">{roleLabel}</span>
              </span>
              <ChevronDown
                className={cn('size-4 text-muted-foreground transition-transform', userOpen && 'rotate-180')}
              />
            </button>
            {userOpen ? (
              <div
                role="menu"
                className="absolute top-full right-0 mt-2 w-56 overflow-hidden rounded-xl border bg-card shadow-lg"
              >
                <div className="border-b px-3 py-2.5 leading-tight">
                  <p className="truncate text-sm font-semibold">{session?.user.fullName ?? '—'}</p>
                  <p className="text-xs text-muted-foreground">{roleLabel}</p>
                </div>
                {canInstall ? (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setUserOpen(false)
                      void install()
                    }}
                    className="flex w-full items-center gap-2 px-3 py-2.5 text-sm transition-colors hover:bg-muted"
                  >
                    <Download className="size-4" /> Pasang aplikasi
                  </button>
                ) : null}
                <button
                  type="button"
                  role="menuitem"
                  onClick={logout}
                  className="flex w-full items-center gap-2 px-3 py-2.5 text-sm text-destructive transition-colors hover:bg-destructive/10"
                >
                  <LogOut className="size-4" /> Keluar
                </button>
              </div>
            ) : null}
          </div>

          {/* < lg: tombol menu */}
          <Button
            type="button"
            variant="outline"
            size="icon-sm"
            className="lg:hidden"
            aria-label={menuOpen ? 'Tutup menu' : 'Buka menu'}
            aria-expanded={menuOpen}
            aria-controls="staff-menu"
            onClick={() => setMenuOpen((prev) => !prev)}
          >
            {menuOpen ? <X /> : <Menu />}
          </Button>
        </div>
      </div>

      {/* < lg: panel menu */}
      {menuOpen ? (
        <>
          <div
            id="staff-menu"
            className="absolute inset-x-0 top-full z-30 max-h-[calc(100dvh-3.5rem)] overflow-y-auto border-b bg-card shadow-lg lg:hidden"
          >
            <div className="mx-auto max-w-7xl space-y-4 px-4 py-4">
              {groups.map((group) => (
                <section key={group.title} aria-label={group.title}>
                  <p className="mb-2 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
                    {group.title}
                  </p>
                  <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                    {group.links.map((link) => {
                      const current = path === link.href
                      return (
                        <a
                          key={link.href}
                          href={link.href}
                          aria-current={current ? 'page' : undefined}
                          onClick={() => setMenuOpen(false)}
                          className={cn(
                            'flex items-center gap-2 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors',
                            current
                              ? 'bg-charcoal text-charcoal-foreground'
                              : 'bg-muted/50 text-foreground hover:bg-muted',
                          )}
                        >
                          <link.icon className="size-4 shrink-0" />
                          {link.label}
                        </a>
                      )
                    })}
                  </div>
                </section>
              ))}

              {canInstall ? (
                <Button
                  variant="outline"
                  className="w-full"
                  onClick={() => {
                    setMenuOpen(false)
                    void install()
                  }}
                >
                  <Download /> Pasang aplikasi di HP ini
                </Button>
              ) : null}

              <div className="flex items-center justify-between gap-3 border-t pt-4">
                <div className="flex min-w-0 items-center gap-2.5">
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground">
                    {initials(session?.user.fullName)}
                  </span>
                  <div className="min-w-0 leading-tight">
                    <p className="truncate text-sm font-semibold">{session?.user.fullName ?? '—'}</p>
                    <p className="text-xs text-muted-foreground">{roleLabel}</p>
                  </div>
                </div>
                <Button variant="outline" size="sm" onClick={logout}>
                  <LogOut className="size-3.5" /> Keluar
                </Button>
              </div>
            </div>
          </div>
        </>
      ) : null}
    </header>
  )
}
