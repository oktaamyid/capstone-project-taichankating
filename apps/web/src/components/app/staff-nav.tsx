import {
  BarChart3,
  ChefHat,
  LogOut,
  Menu,
  Package,
  QrCode,
  Receipt,
  Settings,
  ShoppingBag,
  X,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { normalizePath } from '@/lib/links'
import { readSession, writeSession, type StaffSession } from '@/lib/session'

const LINKS = [
  { href: '/kasir', label: 'Kasir', icon: ShoppingBag },
  { href: '/dapur', label: 'Dapur', icon: ChefHat },
  { href: '/rekap', label: 'Rekap', icon: Receipt },
  { href: '/dasbor', label: 'Dasbor', owner: true, icon: BarChart3 },
  { href: '/stok', label: 'Stok', owner: true, icon: Package },
  { href: '/meja', label: 'Meja', owner: true, icon: QrCode },
  { href: '/kelola', label: 'Kelola', owner: true, icon: Settings },
]

export function StaffNav() {
  const [session, setSession] = useState<StaffSession | null>(null)
  const [path, setPath] = useState('')
  const [open, setOpen] = useState(false)

  useEffect(() => {
    setSession(readSession())
    setPath(normalizePath(location.pathname))
  }, [])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open])

  const owner = session?.user.role === 'owner'
  const visibleLinks = LINKS.filter((link) => !link.owner || owner)
  const activeLink = visibleLinks.find((link) => link.href === path)

  const logout = () => {
    writeSession(null)
    location.assign('/login')
  }

  return (
    <header className="sticky top-0 z-30 border-b bg-card/95 backdrop-blur">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <a href="/kasir" className="flex shrink-0 items-center gap-2">
            <img src="/favicon.svg" alt="" className="size-8" />
            <span className="font-display text-sm font-bold whitespace-nowrap">Taichan Kating</span>
          </a>
          {activeLink ? (
            <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground md:hidden">
              {activeLink.label}
            </span>
          ) : null}
        </div>

        <nav className="hidden flex-1 items-center gap-1 md:flex">
          {visibleLinks.map((link) => {
            const Icon = link.icon
            return (
              <a
                key={link.href}
                href={link.href}
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-medium whitespace-nowrap transition-colors ${
                  path === link.href
                    ? 'bg-charcoal text-charcoal-foreground'
                    : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                }`}
              >
                <Icon className="size-3.5 shrink-0" />
                {link.label}
              </a>
            )
          })}
        </nav>

        <div className="hidden shrink-0 items-center gap-2 border-l pl-3 md:flex">
          <div className="text-right leading-tight">
            <p className="max-w-[10rem] truncate text-xs font-semibold">{session?.user.fullName ?? '—'}</p>
            <p className="text-[11px] text-muted-foreground">
              {session?.user.role === 'owner' ? 'Owner' : 'Kasir / Dapur'}
            </p>
          </div>
          <Button variant="ghost" size="icon-sm" title="Keluar" onClick={logout}>
            <LogOut />
          </Button>
        </div>

        <Button
          type="button"
          variant="outline"
          size="icon-sm"
          className="md:hidden"
          aria-label={open ? 'Tutup menu' : 'Buka menu'}
          aria-expanded={open}
          onClick={() => setOpen((prev) => !prev)}
        >
          {open ? <X /> : <Menu />}
        </Button>
      </div>

      {open ? (
        <>
          <div
            aria-hidden="true"
            className="fixed inset-0 top-[57px] z-20 bg-black/25 backdrop-blur-[1px] md:hidden"
            onClick={() => setOpen(false)}
          />
          <div className="relative z-30 border-t bg-card px-4 py-3 shadow-lg md:hidden">
            <nav className="grid grid-cols-2 gap-1.5">
              {visibleLinks.map((link) => {
                const Icon = link.icon
                const active = path === link.href
                return (
                  <a
                    key={link.href}
                    href={link.href}
                    onClick={() => setOpen(false)}
                    className={`flex items-center gap-2 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors ${
                      active
                        ? 'bg-charcoal text-charcoal-foreground'
                        : 'bg-muted/50 text-foreground hover:bg-muted'
                    }`}
                  >
                    <Icon className="size-4 shrink-0" />
                    {link.label}
                  </a>
                )
              })}
            </nav>

            <div className="mt-3 flex items-center justify-between border-t pt-3">
              <div className="min-w-0 leading-tight">
                <p className="truncate text-xs font-semibold">{session?.user.fullName ?? '—'}</p>
                <p className="text-[11px] text-muted-foreground">
                  {session?.user.role === 'owner' ? 'Owner' : 'Kasir / Dapur'}
                </p>
              </div>
              <Button variant="outline" size="sm" onClick={logout}>
                <LogOut className="size-3.5" /> Keluar
              </Button>
            </div>
          </div>
        </>
      ) : null}
    </header>
  )
}
