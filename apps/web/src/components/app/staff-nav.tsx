import {
  BarChart3,
  ChefHat,
  LogOut,
  Package,
  QrCode,
  Receipt,
  Settings,
  ShoppingBag,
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

  useEffect(() => {
    setSession(readSession())
    setPath(normalizePath(location.pathname))
  }, [])

  const owner = session?.user.role === 'owner'

  return (
    <header className="sticky top-0 z-30 border-b bg-card/95 backdrop-blur">
      <div className="mx-auto flex max-w-7xl items-center gap-3 px-4 py-2.5">
        <a href="/kasir" className="flex shrink-0 items-center gap-2">
          <img src="/favicon.svg" alt="" className="size-8" />
          <span className="font-display hidden text-sm font-bold whitespace-nowrap sm:inline">
            Taichan Kating
          </span>
        </a>

        <nav className="no-scrollbar -mx-1 flex flex-1 items-center gap-1 overflow-x-auto px-1 pr-4 [mask-image:linear-gradient(to_right,black_calc(100%-14px),transparent)]">
          {LINKS.filter((link) => !link.owner || owner).map((link) => {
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

        <div className="flex shrink-0 items-center gap-2 border-l pl-3">
          <div className="hidden text-right leading-tight sm:block">
            <p className="max-w-[10rem] truncate text-xs font-semibold">{session?.user.fullName ?? '—'}</p>
            <p className="text-[11px] text-muted-foreground">
              {session?.user.role === 'owner' ? 'Owner' : 'Kasir / Dapur'}
            </p>
          </div>
          <Button
            variant="ghost"
            size="icon-sm"
            title="Keluar"
            onClick={() => {
              writeSession(null)
              location.assign('/login')
            }}
          >
            <LogOut />
          </Button>
        </div>
      </div>
    </header>
  )
}
