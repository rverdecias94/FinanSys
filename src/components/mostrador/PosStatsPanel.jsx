/* eslint-disable react/prop-types */
import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Ban, Loader2, Receipt, ShoppingCart, TrendingUp } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { listPosSalesForStats } from '@/services/salesStats'
import { buildPosStats } from '@/utils/posStats'
import { formatCatalogPrice } from '@/utils/publicCatalog'
import {
  HOUR_AXIS, dayAxis, dayLabel, hourLabel, peakHour, plural,
} from '@/utils/statsLabels'
import {
  BarList, Columns, CurrencyLines, KpiCard, PeriodPicker, StatsCard,
} from '@/components/stats/StatsParts'

/**
 * Estadísticas del Mostrador (solo titular o con permiso de Finanzas): ventas, ticket promedio,
 * horas fuertes, medios de cobro y lo más vendido. Importes siempre separados por moneda.
 */
export default function PosStatsPanel({ open, onOpenChange, businessId }) {
  const [days, setDays] = useState(30)
  const query = useQuery({
    queryKey: ['pos-stats', businessId, days],
    queryFn: () => listPosSalesForStats({ businessId, days }),
    enabled: Boolean(open && businessId),
    staleTime: 60_000,
    refetchOnMount: 'always',
  })
  const stats = useMemo(
    () => (query.data ? buildPosStats(query.data.rows, { days }) : null),
    [query.data, days],
  )
  const peak = stats ? peakHour(stats.perHour) : null

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] w-[calc(100vw-1.5rem)] overflow-y-auto sm:max-w-3xl">
        <DialogHeader className="pr-6 text-left">
          <DialogTitle>Estadísticas del Mostrador</DialogTitle>
          <DialogDescription>Ventas cobradas en el mostrador en los últimos {days} días.</DialogDescription>
        </DialogHeader>

        <PeriodPicker value={days} onChange={setDays} />

        {query.isLoading ? (
          <div className="flex h-40 items-center justify-center">
            <Loader2 className="h-7 w-7 animate-spin text-muted-foreground" aria-hidden="true" />
          </div>
        ) : query.isError ? (
          <div className="space-y-2">
            <p className="text-sm text-destructive">No se pudieron cargar las estadísticas.</p>
            <Button variant="outline" size="sm" onClick={() => query.refetch()}>Reintentar</Button>
          </div>
        ) : !stats ? null : stats.tickets === 0 ? (
          <div className="rounded-xl border border-dashed py-10 text-center">
            <ShoppingCart className="mx-auto mb-3 h-8 w-8 text-muted-foreground/40" aria-hidden="true" />
            <p className="font-medium text-muted-foreground">Aún no hay ventas en este periodo</p>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <KpiCard icon={Receipt} label="Ventas (tickets)" value={stats.tickets} />
              <KpiCard
                icon={Ban}
                label="Anuladas"
                value={stats.voidedTickets}
                hint={stats.voidedTickets > 0 ? 'No suman en las cifras' : 'Ninguna'}
              />
              <KpiCard icon={TrendingUp} label="Vendido" value={<CurrencyLines entries={stats.sales} />} />
              <KpiCard icon={Receipt} label="Ticket promedio" value={<CurrencyLines entries={stats.sales} pick="average" />} />
            </div>

            <StatsCard title="Ventas por día" subtitle="Cuántos tickets se cobran cada día">
              <Columns
                data={stats.perDay}
                labelOf={dayLabel}
                axis={dayAxis(stats.perDay)}
                unit="ventas"
                unitOne="venta"
                summary={`Ventas por día en los últimos ${days} días: ${stats.tickets} en total`}
              />
            </StatsCard>

            <div className="grid gap-4 md:grid-cols-2">
              <StatsCard
                title="Horas con más ventas"
                subtitle={peak ? `Hora fuerte: ${hourLabel(peak.key)} (${plural(peak.value, 'venta', 'ventas')})` : undefined}
              >
                <Columns
                  data={stats.perHour}
                  labelOf={hourLabel}
                  axis={HOUR_AXIS}
                  unit="ventas"
                unitOne="venta"
                  summary={peak ? `Hora fuerte: ${hourLabel(peak.key)}` : 'Sin datos'}
                />
              </StatsCard>

              <StatsCard title="Cómo te pagan" subtitle="Tickets por medio de cobro">
                <BarList rows={stats.payments.map((p) => ({ ...p, display: plural(p.value, 'ticket', 'tickets') }))} />
              </StatsCard>
            </div>

            <StatsCard title="Productos más vendidos" subtitle="Unidades vendidas en el periodo">
              <BarList
                rows={stats.topProducts.map((p) => ({
                  label: p.label,
                  value: p.value,
                  display: `${p.value} u.`,
                  sub: p.revenue.map((r) => formatCatalogPrice(r.value, r.currency)).join(' + '),
                }))}
                empty="Aún no hay ventas con productos."
              />
            </StatsCard>

            {query.data?.truncated && (
              <p className="text-xs text-muted-foreground">
                Hay muchas ventas: se muestran las más recientes del periodo. Elige menos días para ver el detalle completo.
              </p>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
