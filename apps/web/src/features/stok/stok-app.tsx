import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronLeft, ChevronRight, Save, Trash2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { api, unwrap, ApiError } from '@/lib/api/client'
import { addDays, num, todayWib } from '@/lib/format'
import { cn } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { ErrorBox, Loading } from '@/components/app/states'

export function StokApp() {
  const queryClient = useQueryClient()
  const [date, setDate] = useState(todayWib())
  const [draft, setDraft] = useState<Record<string, string>>({})

  const stocks = useQuery({
    queryKey: ['stocks', date],
    queryFn: () => unwrap(api.GET('/v1/stocks/{date}', { params: { path: { date } } })),
  })

  const rows = stocks.data?.data ?? []
  const changed = useMemo(
    () =>
      Object.entries(draft).filter(([menuId, value]) => {
        const row = rows.find((item) => item.menuId === menuId)
        return value !== '' && Number(value) !== Number(row?.initialStock ?? 0)
      }),
    [draft, rows],
  )

  const save = useMutation({
    mutationFn: () =>
      unwrap(
        api.PUT('/v1/stocks/{date}', {
          params: { path: { date } },
          body: {
            items: changed.map(([menuId, value]) => ({ menuId, initialStock: Number(value) })),
          },
        }),
      ),
    onSuccess: () => {
      setDraft({})
      toast.success('Stok harian disimpan')
      void queryClient.invalidateQueries({ queryKey: ['stocks', date] })
    },
    onError: (error) =>
      toast.error(error instanceof ApiError ? error.message : 'Gagal menyimpan stok'),
  })

  const removeLimit = useMutation({
    mutationFn: (menuId: string) =>
      unwrap(
        api.DELETE('/v1/stocks/{date}/{menuId}', {
          params: { path: { date, menuId } },
        }),
      ),
    onSuccess: () => {
      toast.success('Batas stok dihapus')
      void queryClient.invalidateQueries({ queryKey: ['stocks', date] })
    },
    onError: (error) => toast.error(error instanceof ApiError ? error.message : 'Gagal menghapus batas'),
  })

  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-display text-lg font-bold">Stok harian</h1>
        <p className="text-xs text-muted-foreground">
          Atur batas porsi harian per menu. Kosongkan jika dijual tanpa batas.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="icon-sm" onClick={() => setDate(addDays(date, -1))}>
          <ChevronLeft />
        </Button>
        <Input
          type="date"
          className="w-44"
          value={date}
          onChange={(e) => {
            setDraft({})
            setDate(e.target.value || todayWib())
          }}
        />
        <Button variant="outline" size="icon-sm" onClick={() => setDate(addDays(date, 1))}>
          <ChevronRight />
        </Button>
        <Button variant="ghost" size="sm" onClick={() => setDate(todayWib())}>
          Hari ini
        </Button>
        <Button
          className="ml-auto"
          size="sm"
          disabled={changed.length === 0 || save.isPending}
          onClick={() => save.mutate()}
        >
          <Save /> Simpan {changed.length > 0 ? `(${changed.length})` : ''}
        </Button>
      </div>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">Stok harian {date}</CardTitle>
        </CardHeader>
        <CardContent className="px-0">
          {stocks.isLoading ? (
            <div className="px-4 py-6">
              <Loading label="Memuat stok…" rows={4} />
            </div>
          ) : stocks.error ? (
            <div className="px-4 py-4">
              <ErrorBox error={stocks.error} onRetry={() => stocks.refetch()} />
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Menu</TableHead>
                  <TableHead className="hidden sm:table-cell">Kategori</TableHead>
                  <TableHead className="text-center sm:w-44">Stok awal</TableHead>
                  <TableHead className="text-center sm:w-24">Sisa</TableHead>
                  <TableHead className="hidden w-36 pl-4 sm:table-cell">Status</TableHead>
                  <TableHead className="w-10" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => {
                  const draftValue = draft[row.menuId] ?? ''
                  const isDirty =
                    draftValue !== '' && Number(draftValue) !== Number(row.initialStock ?? 0)
                  return (
                    <TableRow key={row.menuId}>
                      <TableCell>
                        <p className="font-medium">{row.menuName}</p>
                        {/* HP: kategori & status pindah ke bawah nama */}
                        <p className="text-xs text-muted-foreground sm:hidden">
                          {row.category} · {row.soldOut ? 'Habis' : row.limited ? 'Terbatas' : 'Tanpa batas'}
                        </p>
                      </TableCell>
                      <TableCell className="hidden text-muted-foreground sm:table-cell">
                        {row.category}
                      </TableCell>
                      <TableCell className="text-center sm:w-44">
                        <Input
                          type="number"
                          min={0}
                          className={cn(
                            'tabular mx-auto h-9 w-20 rounded-lg text-center sm:w-36',
                            isDirty && 'border-primary/60 bg-secondary/30',
                          )}
                          placeholder={row.limited ? String(row.initialStock ?? 0) : '∞'}
                          value={draftValue}
                          onChange={(e) =>
                            setDraft((current) => ({ ...current, [row.menuId]: e.target.value }))
                          }
                        />
                      </TableCell>
                      <TableCell className="tabular text-center sm:w-24">
                        {row.limited ? (
                          <span className="font-semibold">{num(row.remainingStock)}</span>
                        ) : (
                          <span className="text-muted-foreground">∞</span>
                        )}
                      </TableCell>
                      <TableCell className="hidden w-36 pl-4 sm:table-cell">
                        {row.soldOut ? (
                          <Badge variant="dibatalkan">Habis</Badge>
                        ) : row.limited ? (
                          <Badge variant="antre">Terbatas</Badge>
                        ) : (
                          <Badge variant="muted">Tanpa batas</Badge>
                        )}
                      </TableCell>
                      <TableCell>
                        {row.limited ? (
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label="Hapus batas stok"
                            disabled={removeLimit.isPending}
                            onClick={() => removeLimit.mutate(row.menuId)}
                          >
                            <Trash2 />
                          </Button>
                        ) : null}
                      </TableCell>
                    </TableRow>
                  )
                })}
                {rows.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={6} className="py-8 text-center text-muted-foreground">
                      Tidak ada menu aktif.
                    </TableCell>
                  </TableRow>
                ) : null}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <p className="text-xs text-muted-foreground">
        Isi angka pada kolom stok awal untuk membatasi porsi hari ini. Kosongkan lalu hapus batas
        untuk menjual tanpa batas.
      </p>
    </div>
  )
}
