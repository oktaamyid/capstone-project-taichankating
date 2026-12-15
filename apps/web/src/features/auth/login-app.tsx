import { AlertCircle, Eye, EyeOff, KeyRound, Loader2, LogIn, UserRound } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { api, unwrap, ApiError } from '@/lib/api/client'
import { writeSession } from '@/lib/session'

export function LoginApp() {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      const result = await unwrap(api.POST('/v1/auth/login', { body: { username, password } }))
      writeSession({
        token: result.token,
        expiresAt: result.expiresAt,
        user: {
          id: result.user.id,
          username: result.user.username,
          fullName: result.user.fullName,
          role: result.user.role,
        },
      })
      toast.success(`Selamat datang, ${result.user.fullName}`)
      const next = new URLSearchParams(location.search).get('next')
      location.replace(next && next.startsWith('/') ? next : '/kasir')
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Tidak bisa menghubungi server')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="grid min-h-dvh lg:grid-cols-2">
      <section className="relative hidden flex-col justify-between bg-charcoal p-10 text-charcoal-foreground lg:flex">
        <div className="flex items-center gap-3">
          <img src="/favicon.svg" alt="" className="size-9" />
          <span className="font-display text-lg font-bold">Taichan Kating</span>
        </div>
        <div className="space-y-6">
          <div className="relative mx-auto w-full max-w-sm">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-6 rounded-full bg-accent/15 blur-3xl"
            />
            <img src="/logo-login.svg" alt="Ilustrasi sate taichan" className="relative w-full" />
          </div>
          <div className="space-y-2">
            <h1 className="font-display text-3xl leading-tight font-bold">
              Satu layar untuk kasir, dapur, dan laporan.
            </h1>
            <p className="max-w-md text-sm text-charcoal-foreground/70">
              Pesanan, antrean, QR meja, pembayaran QRIS, sampai rekap harian warung — semuanya dari
              sini.
            </p>
          </div>
        </div>
        <p className="text-xs text-charcoal-foreground/50">Dramaga, Bogor · Buka 18.00–23.59 WIB</p>
      </section>

      <section className="flex items-center justify-center p-6">
        <form
          onSubmit={submit}
          className="w-full max-w-sm space-y-5 rounded-2xl border bg-card/95 p-6 shadow-sm sm:p-7"
        >
          <div className="space-y-1 lg:hidden">
            <img src="/favicon.svg" alt="" className="size-10" />
            <h1 className="font-display text-2xl font-bold">Taichan Kating</h1>
          </div>
          <div className="space-y-1">
            <h2 className="font-display text-xl font-bold">Masuk staf</h2>
            <p className="text-sm text-muted-foreground">
              Gunakan akun yang diberikan owner warung.
            </p>
          </div>

          <div className="space-y-2">
            <Label htmlFor="username">Username</Label>
            <div className="relative">
              <UserRound className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                id="username"
                autoComplete="username"
                className="pl-9"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                required
              />
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="password">Password</Label>
            <div className="relative">
              <KeyRound className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                id="password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                className="pr-10 pl-9"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
              <button
                type="button"
                aria-label={showPassword ? 'Sembunyikan password' : 'Lihat password'}
                onClick={() => setShowPassword((prev) => !prev)}
                className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded p-1 text-muted-foreground transition-colors hover:text-foreground"
              >
                {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
              </button>
            </div>
          </div>

          {error ? (
            <div className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm font-medium text-destructive">
              <AlertCircle className="mt-0.5 size-4 shrink-0" />
              <span>{error}</span>
            </div>
          ) : null}

          <Button type="submit" size="lg" className="w-full" disabled={busy}>
            {busy ? <Loader2 className="animate-spin" /> : <LogIn />}
            {busy ? 'Memeriksa…' : 'Masuk'}
          </Button>

          <p className="text-center text-xs text-muted-foreground">
            Lupa password? Hubungi owner untuk reset dari halaman Kelola.
          </p>
        </form>
      </section>
    </div>
  )
}
