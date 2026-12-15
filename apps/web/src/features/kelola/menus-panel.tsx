import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Pencil, Plus, Search, UtensilsCrossed } from 'lucide-react'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { ApiError, api, unwrap } from '@/lib/api/client'
import { num, rupiah } from '@/lib/format'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { ErrorBox, Loading } from '@/components/app/states'

interface EditingMenu {
  id: string
  name: string
  categoryId: string
  price: string
  active: boolean
  updatedAt: string
}

export function MenusPanel() {
  const queryClient = useQueryClient()

  const categories = useQuery({
    queryKey: ['categories'],
    queryFn: () => unwrap(api.GET('/v1/menu-categories')),
  })
  const menus = useQuery({
    queryKey: ['menus', 'all'],
    queryFn: () => unwrap(api.GET('/v1/menus', { params: { query: { includeInactive: true } } })),
  })

  const [catName, setCatName] = useState('')
  const [catSort, setCatSort] = useState('0')

  const [form, setForm] = useState({ name: '', categoryId: '', price: '' })
  const [filterCategory, setFilterCategory] = useState('all')
  const [search, setSearch] = useState('')
  const [editing, setEditing] = useState<EditingMenu | null>(null)

  const categoryList = categories.data?.data ?? []
  const effectiveCategoryId = form.categoryId || categoryList[0]?.id || ''

  const invalidateMenus = () => {
    void queryClient.invalidateQueries({ queryKey: ['menus'] })
  }

  const createCategory = useMutation({
    mutationFn: () =>
      unwrap(
        api.POST('/v1/menu-categories', {
          body: {
            name: catName.trim(),
            sortOrder: Math.max(0, Math.min(100, Math.round(Number(catSort) || 0))),
          },
        }),
      ),
    onSuccess: () => {
      setCatName('')
      setCatSort('0')
      toast.success('Kategori ditambahkan')
      void queryClient.invalidateQueries({ queryKey: ['categories'] })
    },
    onError: (error) =>
      toast.error(error instanceof ApiError ? error.message : 'Gagal menambah kategori'),
  })

  const createMenu = useMutation({
    mutationFn: () =>
      unwrap(
        api.POST('/v1/menus', {
          body: {
            name: form.name.trim(),
            categoryId: effectiveCategoryId,
            price: Math.round(Number(form.price)),
          },
        }),
      ),
    onSuccess: () => {
      setForm((prev) => ({ ...prev, name: '', price: '' }))
      toast.success('Menu ditambahkan')
      invalidateMenus()
    },
    onError: (error) => toast.error(error instanceof ApiError ? error.message : 'Gagal menambah menu'),
  })

  const updateMenu = useMutation({
    mutationFn: ({
      id,
      body,
    }: {
      id: string
      body: {
        name?: string
        categoryId?: string
        price?: number
        active?: boolean
        expectedUpdatedAt?: string
      }
      silent?: boolean
    }) => unwrap(api.PATCH('/v1/menus/{id}', { params: { path: { id } }, body })),
    onSuccess: (_data, variables) => {
      if (!variables.silent) {
        toast.success('Menu diperbarui')
      }
      setEditing(null)
      invalidateMenus()
    },
    onError: (error) => {
      if (error instanceof ApiError && error.code === 'STALE_STATE') {
        toast.warning('Menu sudah diubah pengguna lain. Data dimuat ulang.')
        setEditing(null)
        invalidateMenus()
        return
      }
      toast.error(error instanceof ApiError ? error.message : 'Gagal memperbarui menu')
    },
  })

  const filtered = useMemo(() => {
    const keyword = search.trim().toLowerCase()
    return (menus.data?.data ?? []).filter(
      (menu) =>
        (filterCategory === 'all' || menu.categoryId === filterCategory) &&
        (!keyword || menu.name.toLowerCase().includes(keyword)),
    )
  }, [menus.data, filterCategory, search])

  return (
    <div className="space-y-3">
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">Kategori menu</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault()
              if (catName.trim()) createCategory.mutate()
            }}
          >
            <label className="text-xs font-medium text-muted-foreground">
              Nama kategori
              <Input
                className="mt-1 w-48"
                required
                maxLength={40}
                placeholder="Minuman, Tambahan, …"
                value={catName}
                onChange={(e) => setCatName(e.target.value)}
              />
            </label>
            <label className="text-xs font-medium text-muted-foreground">
              Urutan
              <Input
                className="mt-1 w-24"
                type="number"
                min={0}
                max={100}
                value={catSort}
                onChange={(e) => setCatSort(e.target.value)}
              />
            </label>
            <Button type="submit" size="sm" disabled={createCategory.isPending || !catName.trim()}>
              <Plus /> Tambah
            </Button>
          </form>

          <div className="flex flex-wrap gap-1.5">
            {categoryList.map((cat) => (
              <Badge key={cat.id} variant="outline" className="gap-1.5 font-normal">
                <span className="font-medium">{cat.name}</span>
                <span className="tabular text-[11px] text-muted-foreground">#{num(cat.sortOrder)}</span>
              </Badge>
            ))}
            {categoryList.length === 0 && !categories.isLoading ? (
              <p className="text-xs text-muted-foreground">Belum ada kategori.</p>
            ) : null}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">Tambah menu</CardTitle>
        </CardHeader>
        <CardContent>
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault()
              if (form.name.trim() && effectiveCategoryId && Number(form.price) >= 1) {
                createMenu.mutate()
              }
            }}
          >
            <label className="text-xs font-medium text-muted-foreground">
              Nama menu
              <Input
                className="mt-1 w-52"
                required
                maxLength={60}
                placeholder="Taichan Mozzarella"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </label>
            <label className="text-xs font-medium text-muted-foreground">
              Kategori
              <Select
                value={effectiveCategoryId}
                onValueChange={(categoryId) => setForm({ ...form, categoryId })}
                disabled={categoryList.length === 0}
              >
                <SelectTrigger className="mt-1 w-40">
                  <SelectValue placeholder="Pilih kategori" />
                </SelectTrigger>
                <SelectContent>
                  {categoryList.map((cat) => (
                    <SelectItem key={cat.id} value={cat.id}>
                      {cat.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </label>
            <label className="text-xs font-medium text-muted-foreground">
              Harga (Rp)
              <Input
                className="mt-1 w-32"
                type="number"
                required
                min={1}
                max={1000000}
                placeholder="25000"
                value={form.price}
                onChange={(e) => setForm({ ...form, price: e.target.value })}
              />
            </label>
            <Button
              type="submit"
              size="sm"
              disabled={createMenu.isPending || categoryList.length === 0}
            >
              <UtensilsCrossed /> Simpan
            </Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-2">
          <CardTitle className="text-sm">Daftar menu ({filtered.length})</CardTitle>
          <div className="flex flex-wrap items-center gap-2">
            <Select value={filterCategory} onValueChange={setFilterCategory}>
              <SelectTrigger className="h-8 w-36">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Semua kategori</SelectItem>
                {categoryList.map((cat) => (
                  <SelectItem key={cat.id} value={cat.id}>
                    {cat.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <div className="relative">
              <Search className="absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                className="h-8 w-44 pl-8 text-xs"
                placeholder="Cari menu…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
          </div>
        </CardHeader>
        <CardContent className="px-0">
          {menus.isLoading ? (
            <div className="px-4 py-4">
              <Loading label="Memuat daftar menu…" rows={4} />
            </div>
          ) : menus.error ? (
            <div className="px-4 py-4">
              <ErrorBox error={menus.error} onRetry={() => menus.refetch()} />
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Menu</TableHead>
                  <TableHead>Kategori</TableHead>
                  <TableHead className="text-right">Harga</TableHead>
                  <TableHead>Aktif</TableHead>
                  <TableHead className="text-right">Aksi</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.map((menu) => (
                  <TableRow key={menu.id}>
                    <TableCell
                      className={
                        menu.active ? 'font-medium' : 'text-muted-foreground line-through'
                      }
                    >
                      {menu.name}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">{menu.category}</TableCell>
                    <TableCell className="tabular text-right font-medium">
                      {rupiah(menu.price)}
                    </TableCell>
                    <TableCell>
                      <Switch
                        checked={menu.active}
                        disabled={updateMenu.isPending}
                        onCheckedChange={(active) =>
                          updateMenu.mutate({
                            id: menu.id,
                            body: { active, expectedUpdatedAt: menu.updatedAt },
                            silent: true,
                          })
                        }
                      />
                    </TableCell>
                    <TableCell className="text-right">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() =>
                          setEditing({
                            id: menu.id,
                            name: menu.name,
                            categoryId: menu.categoryId,
                            price: String(num(menu.price)),
                            active: menu.active,
                            updatedAt: menu.updatedAt,
                          })
                        }
                      >
                        <Pencil className="size-3.5" /> Edit
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
                {filtered.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={5} className="py-8 text-center text-muted-foreground">
                      Tidak ada menu yang cocok.
                    </TableCell>
                  </TableRow>
                ) : null}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Dialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Edit menu</DialogTitle>
            <DialogDescription>
              Perubahan harga hanya berlaku untuk pesanan baru setelah disimpan.
            </DialogDescription>
          </DialogHeader>
          {editing ? (
            <form
              className="space-y-4"
              onSubmit={(event) => {
                event.preventDefault()
                const price = Math.round(Number(editing.price))
                if (!editing.name.trim() || price < 1) return
                updateMenu.mutate({
                  id: editing.id,
                  body: {
                    name: editing.name.trim(),
                    categoryId: editing.categoryId,
                    price,
                    active: editing.active,
                    expectedUpdatedAt: editing.updatedAt,
                  },
                })
              }}
            >
              <div className="space-y-1.5">
                <Label htmlFor="edit-menu-name">Nama menu</Label>
                <Input
                  id="edit-menu-name"
                  required
                  maxLength={60}
                  value={editing.name}
                  onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label>Kategori</Label>
                  <Select
                    value={editing.categoryId}
                    onValueChange={(categoryId) => setEditing({ ...editing, categoryId })}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {categoryList.map((cat) => (
                        <SelectItem key={cat.id} value={cat.id}>
                          {cat.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="edit-menu-price">Harga (Rp)</Label>
                  <Input
                    id="edit-menu-price"
                    type="number"
                    required
                    min={1}
                    max={1000000}
                    value={editing.price}
                    onChange={(e) => setEditing({ ...editing, price: e.target.value })}
                  />
                </div>
              </div>

              <div className="flex items-center justify-between rounded-lg border px-3 py-2">
                <div>
                  <p className="text-sm font-medium">Status aktif</p>
                  <p className="text-xs text-muted-foreground">
                    Menu nonaktif tidak tampil di kasir dan QR meja.
                  </p>
                </div>
                <Switch
                  checked={editing.active}
                  onCheckedChange={(active) => setEditing({ ...editing, active })}
                />
              </div>

              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setEditing(null)}>
                  Batal
                </Button>
                <Button type="submit" disabled={updateMenu.isPending}>
                  {updateMenu.isPending ? 'Menyimpan…' : 'Simpan perubahan'}
                </Button>
              </DialogFooter>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  )
}
