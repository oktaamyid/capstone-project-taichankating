import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { KeyRound, Plus, UserPlus } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { ApiError, api, unwrap } from '@/lib/api/client'
import { formatTime, rupiah } from '@/lib/format'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { ErrorBox, Loading } from '@/components/app/states'
import { MenusPanel } from './menus-panel'

export function KelolaApp() {
  return (
    <Tabs defaultValue="users" className="space-y-3">
      <TabsList className="no-scrollbar w-full justify-start overflow-x-auto sm:w-auto">
        <TabsTrigger value="users">Pengguna</TabsTrigger>
        <TabsTrigger value="menus">Menu &amp; Kategori</TabsTrigger>
        <TabsTrigger value="condiments">Pelengkap</TabsTrigger>
        <TabsTrigger value="payments">Masalah bayar</TabsTrigger>
        <TabsTrigger value="password">Password saya</TabsTrigger>
      </TabsList>
      <TabsContent value="users">
        <UsersPanel />
      </TabsContent>
      <TabsContent value="menus">
        <MenusPanel />
      </TabsContent>
      <TabsContent value="condiments">
        <CondimentsPanel />
      </TabsContent>
      <TabsContent value="payments">
        <IssuesPanel />
      </TabsContent>
      <TabsContent value="password">
        <PasswordPanel />
      </TabsContent>
    </Tabs>
  )
}

function UsersPanel() {
  const queryClient = useQueryClient()
  const [form, setForm] = useState<{
    username: string
    fullName: string
    password: string
    role: 'cashier' | 'owner'
  }>({ username: '', fullName: '', password: '', role: 'cashier' })

  const users = useQuery({ queryKey: ['users'], queryFn: () => unwrap(api.GET('/v1/users')) })

  const create = useMutation({
    mutationFn: () => unwrap(api.POST('/v1/users', { body: form })),
    onSuccess: () => {
      setForm({ username: '', fullName: '', password: '', role: 'cashier' })
      toast.success('Pengguna dibuat')
      void queryClient.invalidateQueries({ queryKey: ['users'] })
    },
    onError: (error) => toast.error(error instanceof ApiError ? error.message : 'Gagal membuat pengguna'),
  })

  const update = useMutation({
    mutationFn: ({ id, body }: { id: string; body: { active?: boolean; role?: 'owner' | 'cashier' } }) =>
      unwrap(api.PATCH('/v1/users/{id}', { params: { path: { id } }, body })),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['users'] }),
    onError: (error) => toast.error(error instanceof ApiError ? error.message : 'Gagal memperbarui'),
  })

  return (
    <div className="space-y-3">
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">Tambah pengguna</CardTitle>
        </CardHeader>
        <CardContent>
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault()
              create.mutate()
            }}
          >
            <label className="text-xs font-medium text-muted-foreground">
              Username
              <Input
                className="mt-1 w-40"
                required
                minLength={3}
                maxLength={30}
                pattern="[a-z0-9._]+"
                value={form.username}
                onChange={(e) => setForm({ ...form, username: e.target.value.toLowerCase() })}
              />
            </label>
            <label className="text-xs font-medium text-muted-foreground">
              Nama lengkap
              <Input
                className="mt-1 w-48"
                required
                value={form.fullName}
                onChange={(e) => setForm({ ...form, fullName: e.target.value })}
              />
            </label>
            <label className="text-xs font-medium text-muted-foreground">
              Password
              <Input
                className="mt-1 w-40"
                type="password"
                required
                minLength={8}
                value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
              />
            </label>
            <label className="text-xs font-medium text-muted-foreground">
              Peran
              <Select
                value={form.role}
                onValueChange={(role) => setForm({ ...form, role: role as 'cashier' | 'owner' })}
              >
                <SelectTrigger className="mt-1 w-32">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="cashier">Kasir</SelectItem>
                  <SelectItem value="owner">Pemilik</SelectItem>
                </SelectContent>
              </Select>
            </label>
            <Button type="submit" size="sm" disabled={create.isPending}>
              <UserPlus /> Simpan
            </Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">Pengguna ({users.data?.data.length ?? 0})</CardTitle>
        </CardHeader>
        <CardContent className="px-0">
          {users.isLoading ? (
            <div className="px-4 py-4">
              <Loading label="Memuat pengguna…" rows={3} />
            </div>
          ) : users.error ? (
            <div className="px-4 py-4">
              <ErrorBox error={users.error} onRetry={() => users.refetch()} />
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Nama</TableHead>
                  <TableHead className="hidden sm:table-cell">Username</TableHead>
                  <TableHead>Peran</TableHead>
                  <TableHead>Aktif</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(users.data?.data ?? []).map((user) => (
                  <TableRow key={user.id}>
                    <TableCell className="whitespace-normal">
                      <p className="font-medium">{user.fullName}</p>
                      {/* HP: username pindah ke bawah nama */}
                      <p className="font-mono text-xs text-muted-foreground sm:hidden">{user.username}</p>
                    </TableCell>
                    <TableCell className="hidden font-mono text-xs text-muted-foreground sm:table-cell">
                      {user.username}
                    </TableCell>
                    <TableCell>
                      <Select
                        value={user.role}
                        onValueChange={(role) =>
                          update.mutate({ id: user.id, body: { role: role as 'owner' | 'cashier' } })
                        }
                      >
                        <SelectTrigger className="h-8 w-26 sm:w-32">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="cashier">Kasir</SelectItem>
                          <SelectItem value="owner">Pemilik</SelectItem>
                        </SelectContent>
                      </Select>
                    </TableCell>
                    <TableCell>
                      <Switch
                        checked={user.active}
                        disabled={user.role === 'owner' && user.active}
                        onCheckedChange={(active) => update.mutate({ id: user.id, body: { active } })}
                      />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
      <p className="text-xs text-muted-foreground">
        Akun pemilik aktif tidak bisa dinonaktifkan dari sini untuk mencegah terkunci di luar sistem.
      </p>
    </div>
  )
}

function CondimentsPanel() {
  const queryClient = useQueryClient()
  const [name, setName] = useState('')

  const condiments = useQuery({
    queryKey: ['condiments'],
    queryFn: () =>
      unwrap(api.GET('/v1/condiments', { params: { query: { includeInactive: true } } })),
  })

  const create = useMutation({
    mutationFn: () => unwrap(api.POST('/v1/condiments', { body: { name: name.trim() } })),
    onSuccess: () => {
      setName('')
      toast.success('Pelengkap ditambahkan')
      void queryClient.invalidateQueries({ queryKey: ['condiments'] })
    },
    onError: (error) => toast.error(error instanceof ApiError ? error.message : 'Gagal menambah'),
  })

  const toggle = useMutation({
    mutationFn: ({ id, active }: { id: string; active: boolean }) =>
      unwrap(api.PATCH('/v1/condiments/{id}', { params: { path: { id } }, body: { active } })),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['condiments'] }),
    onError: (error) => toast.error(error instanceof ApiError ? error.message : 'Gagal mengubah'),
  })

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm">Pelengkap bungkus</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <form
          className="flex items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            if (name.trim()) create.mutate()
          }}
        >
          <label className="text-xs font-medium text-muted-foreground">
            Nama pelengkap
            <Input
              className="mt-1 w-56"
              maxLength={40}
              placeholder="Sambal, lontong, …"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <Button type="submit" size="sm" disabled={create.isPending}>
            <Plus /> Tambah
          </Button>
        </form>

        <div className="divide-y">
          {(condiments.data?.data ?? []).map((condiment) => (
            <div key={condiment.id} className="flex items-center justify-between py-2 text-sm">
              <span className={condiment.active ? '' : 'text-muted-foreground line-through'}>
                {condiment.name}
              </span>
              <Switch
                checked={condiment.active}
                onCheckedChange={(active) => toggle.mutate({ id: condiment.id, active })}
              />
            </div>
          ))}
          {(condiments.data?.data ?? []).length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">Belum ada pelengkap.</p>
          ) : null}
        </div>
      </CardContent>
    </Card>
  )
}

function IssuesPanel() {
  const issues = useQuery({
    queryKey: ['payment-issues'],
    queryFn: () => unwrap(api.GET('/v1/payments/issues')),
    refetchInterval: 60_000,
  })

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm">
          Masalah pembayaran terbuka ({issues.data?.data.length ?? 0})
        </CardTitle>
      </CardHeader>
      <CardContent className="px-0">
        {issues.isLoading ? (
          <div className="px-4 py-4">
            <Loading label="Memuat masalah pembayaran…" rows={3} />
          </div>
        ) : issues.error ? (
          <div className="px-4 py-4">
            <ErrorBox error={issues.error} onRetry={() => issues.refetch()} />
          </div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Masalah</TableHead>
                <TableHead>Referensi</TableHead>
                <TableHead className="text-right">Nominal</TableHead>
                <TableHead>Waktu</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {(issues.data?.data ?? []).map((issue, index) => (
                <TableRow key={`${issue.paymentId ?? issue.gatewayRef ?? 'issue'}-${index}`}>
                  <TableCell>
                    <Badge variant="dibatalkan">{issue.label}</Badge>
                    {issue.note ? (
                      <span className="block text-xs text-muted-foreground">{issue.note}</span>
                    ) : null}
                  </TableCell>
                  <TableCell className="font-mono text-xs text-muted-foreground">
                    {issue.gatewayRef ?? issue.orderId ?? '—'}
                  </TableCell>
                  <TableCell className="tabular text-right">
                    {rupiah(issue.amount)}
                    {issue.reportedAmount != null && issue.reportedAmount !== issue.amount ? (
                      <span className="block text-xs text-primary">
                        dilaporkan {rupiah(issue.reportedAmount)}
                      </span>
                    ) : null}
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {formatTime(issue.occurredAt)}
                  </TableCell>
                </TableRow>
              ))}
              {(issues.data?.data ?? []).length === 0 ? (
                <TableRow>
                  <TableCell colSpan={4} className="py-8 text-center text-muted-foreground">
                    Tidak ada masalah pembayaran. Aman.
                  </TableCell>
                </TableRow>
              ) : null}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  )
}

function PasswordPanel() {
  const [form, setForm] = useState({ currentPassword: '', newPassword: '', confirm: '' })

  const change = useMutation({
    mutationFn: () =>
      unwrap(
        api.POST('/v1/auth/change-password', {
          body: { currentPassword: form.currentPassword, newPassword: form.newPassword },
        }),
      ),
    onSuccess: () => {
      setForm({ currentPassword: '', newPassword: '', confirm: '' })
      toast.success('Password diganti')
    },
    onError: (error) => toast.error(error instanceof ApiError ? error.message : 'Gagal mengganti password'),
  })

  const mismatch = form.confirm.length > 0 && form.newPassword !== form.confirm

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm">Ganti password saya</CardTitle>
      </CardHeader>
      <CardContent>
        <form
          className="grid max-w-sm gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            if (!mismatch) change.mutate()
          }}
        >
          <Input
            type="password"
            placeholder="Password sekarang"
            required
            value={form.currentPassword}
            onChange={(e) => setForm({ ...form, currentPassword: e.target.value })}
          />
          <Input
            type="password"
            placeholder="Password baru (min. 8 karakter)"
            required
            minLength={8}
            maxLength={72}
            value={form.newPassword}
            onChange={(e) => setForm({ ...form, newPassword: e.target.value })}
          />
          <Input
            type="password"
            placeholder="Ulangi password baru"
            required
            value={form.confirm}
            onChange={(e) => setForm({ ...form, confirm: e.target.value })}
          />
          {mismatch ? <p className="text-xs text-primary">Konfirmasi tidak sama.</p> : null}
          <Button type="submit" size="sm" disabled={change.isPending || mismatch}>
            <KeyRound /> Simpan password
          </Button>
        </form>
      </CardContent>
    </Card>
  )
}
