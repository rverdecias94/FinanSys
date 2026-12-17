import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Loader2, Undo2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import ShiftCloseCard from '@/components/mostrador/ShiftCloseCard'
import { usePermissions } from '@/context/PermissionContext'
import { reverseSale } from '@/services/finanzas'
import { getSupabaseErrorMessage, notify } from '@/services/notifications'
import { getPosShiftReport } from '@/services/store'
import { todayLocalIso } from '@/utils/dailyFxReminder'
import {
  canReverseSales, groupSalesByFolio, shiftSinceIso, ticketItemsText, totalsByShiftCurrency,
} from '@/utils/posShift'
import { formatCatalogPrice } from '@/utils/publicCatalog'

const timeLabel = (iso) => {
  if (!iso) return ''
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' })
}

function Money({ value, currency, className = '' }) {
  return <span className={`tabular-nums ${className}`}>{formatCatalogPrice(value, currency)}</span>
}

/**
 * Cierre de turno del mostrador (solo lectura) + anulación de ventas recientes.
 * Los totales salen de `pos_shift_report` (transactions con source 'mostrador'); sirve para
 * cuadrar el efectivo por caja y moneda. Anular reutiliza `reverse_sale` (repone stock y caja).
 */
export default function ShiftPanel({ open, onOpenChange, businessId }) {
  const { isOwner, hasPermission } = usePermissions()
  const queryClient = useQueryClient()
  const today = todayLocalIso()
  const [fromTime, setFromTime] = useState('')
  const [allSales, setAllSales] = useState(false)
  const [toReverse, setToReverse] = useState(null) // ticket agrupado

  const canSeeAll = isOwner || hasPermission('finanzas.view')
  const canReverse = canReverseSales({ isOwner, hasPermission })
  const since = shiftSinceIso(today, fromTime)
  const wantAll = canSeeAll && allSales

  const reportQuery = useQuery({
    queryKey: ['pos-shift', businessId, today, since, wantAll],
    queryFn: () => getPosShiftReport({ date: today, since, all: wantAll }),
    enabled: Boolean(open && businessId),
    staleTime: 0,
  })

  const report = reportQuery.data
  const totals = useMemo(() => report?.totals || [], [report])
  const currencyTotals = useMemo(() => totalsByShiftCurrency(totals), [totals])
  const tickets = useMemo(() => groupSalesByFolio(report?.sales || []), [report])

  const reverseMutation = useMutation({
    mutationFn: async (ticket) => {
      // Un ticket multimoneda son varias transacciones: se anulan todas (reverse_sale es idempotente).
      for (const id of ticket.reversibleIds) await reverseSale(id)
    },
    onSuccess: () => {
      notify.success('Venta anulada: se repuso el stock y se revirtió la caja')
      setToReverse(null)
      for (const key of ['pos-shift', 'pos-context', 'pos-products', 'dashboard', 'transactions', 'products', 'accounts']) {
        queryClient.invalidateQueries({ queryKey: [key] })
      }
    },
    onError: (err) => {
      notify.error(getSupabaseErrorMessage(err))
      queryClient.invalidateQueries({ queryKey: ['pos-shift'] })
    },
  })

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-h-[90dvh] w-[calc(100vw-1.5rem)] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>Cierre de turno</DialogTitle>
            <DialogDescription>
              Movimiento de cada caja por las ventas de hoy (incluye los vueltos en CUP de los cobros en otra moneda). Al final cuenta el efectivo y guarda el cierre.
            </DialogDescription>
          </DialogHeader>

          <div className="grid min-w-0 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="shift-from">Desde la hora (opcional)</Label>
              <Input
                id="shift-from"
                type="time"
                value={fromTime}
                onChange={(e) => setFromTime(e.target.value)}
                className="h-10"
              />
            </div>
            {canSeeAll && (
              <div className="flex min-h-10 items-center justify-between gap-3 self-end rounded-lg border px-3">
                <Label htmlFor="shift-all" className="text-sm">Todo el mostrador</Label>
                <Switch id="shift-all" checked={allSales} onCheckedChange={setAllSales} />
              </div>
            )}
          </div>
          <p className="-mt-1 text-xs text-muted-foreground">
            {wantAll ? 'Ventas de todos los cajeros.' : 'Solo tus ventas.'}
          </p>

          {reportQuery.isLoading ? (
            <div className="flex h-32 items-center justify-center" role="status">
              <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-label="Cargando" />
            </div>
          ) : reportQuery.isError ? (
            <p className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
              {getSupabaseErrorMessage(reportQuery.error)}
            </p>
          ) : (
            <>
              <section aria-label="Totales por caja" className="space-y-2">
                {totals.length === 0 ? (
                  <p className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">
                    Aún no hay ventas en este turno.
                  </p>
                ) : (
                  totals.map((t) => (
                    <div key={`${t.account_id}-${t.currency}`} className="rounded-xl border bg-card p-3">
                      <div className="flex items-baseline justify-between gap-3">
                        <p className="min-w-0 truncate text-sm font-semibold">{t.account_name}</p>
                        <Money value={t.total} currency={t.currency} className={`shrink-0 text-lg font-bold ${Number(t.total) < 0 ? 'text-destructive' : 'text-success'}`} />
                      </div>
                      <div className="mt-1 flex flex-wrap justify-between gap-x-4 text-xs text-muted-foreground">
                        <span>Efectivo: <Money value={t.cash_total} currency={t.currency} className="font-medium text-foreground" /></span>
                        {Number(t.other_total) > 0 && (
                          <span>Otros medios: <Money value={t.other_total} currency={t.currency} className="font-medium text-foreground" /></span>
                        )}
                        <span>{t.tickets} {Number(t.tickets) === 1 ? 'ticket' : 'tickets'}</span>
                      </div>
                    </div>
                  ))
                )}
                {currencyTotals.length > 0 && totals.length > currencyTotals.length && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/50 px-3 py-2 text-sm">
                    <span className="font-medium">Total del turno</span>
                    <span className="flex flex-wrap gap-x-3">
                      {currencyTotals.map((c) => (
                        <Money key={c.currency} value={c.total} currency={c.currency} className="font-semibold" />
                      ))}
                    </span>
                  </div>
                )}
              </section>

              <ShiftCloseCard key={`${today}|${since}|${wantAll}`} totals={totals} date={today} since={since} all={wantAll} />

              {tickets.length > 0 && (
                <section aria-label="Ventas del turno" className="space-y-2">
                  <h3 className="text-sm font-semibold">Ventas</h3>
                  <ul className="space-y-2">
                    {tickets.map((t) => (
                      <li
                        key={t.folio || t.rows[0].id}
                        className={`flex min-w-0 items-start justify-between gap-3 rounded-lg border p-3 ${t.voided ? 'opacity-60' : ''}`}
                      >
                        <div className="min-w-0">
                          <p className="flex flex-wrap items-center gap-x-2 text-sm font-medium">
                            <span>{t.folio || 'Venta'}</span>
                            <span className="text-xs font-normal text-muted-foreground">{timeLabel(t.soldAt)}</span>
                            {t.voided && (
                              <span className="rounded bg-destructive/10 px-1.5 py-0.5 text-[11px] font-medium text-destructive">Anulada</span>
                            )}
                          </p>
                          <p className="truncate text-xs text-muted-foreground">{ticketItemsText(t.description)}</p>
                          {t.payCurrency && t.payTendered != null && (
                            <p className="text-xs text-muted-foreground">
                              Pagó <Money value={t.payTendered} currency={t.payCurrency} className="font-medium text-foreground" />
                              {t.changeCup != null && (
                                <> · vuelto <Money value={t.changeCup} currency="CUP" className="font-medium text-foreground" /></>
                              )}
                            </p>
                          )}
                        </div>
                        <div className="flex shrink-0 flex-col items-end gap-1.5">
                          <div className="text-right text-sm font-semibold">
                            {t.amounts.map((a) => (
                              <div key={a.currency} className={a.void ? 'line-through' : 'text-success'}>
                                {a.void ? '' : '+'}<Money value={a.amount} currency={a.currency} />
                              </div>
                            ))}
                          </div>
                          {canReverse && !t.voided && (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="gap-1.5"
                              onClick={() => setToReverse(t)}
                            >
                              <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
                              Anular
                            </Button>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                  {!canReverse && (
                    <p className="text-xs text-muted-foreground">
                      Para anular una venta pide a un responsable con permiso de edición.
                    </p>
                  )}
                </section>
              )}
            </>
          )}
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(toReverse)}
        onOpenChange={(v) => { if (!v && !reverseMutation.isPending) setToReverse(null) }}
        title={`¿Anular la venta ${toReverse?.folio || ''}?`}
        description="Se repondrá el stock de los productos y se revertirá el cobro de la caja. Esta acción no se puede deshacer."
        confirmText="Anular venta"
        tone="destructive"
        loading={reverseMutation.isPending}
        onConfirm={() => toReverse && reverseMutation.mutate(toReverse)}
      />
    </>
  )
}
