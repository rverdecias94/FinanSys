/* eslint-disable react/prop-types */
import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { CheckCheck, Clock, Receipt, ShoppingBag, TrendingUp, Hourglass, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { isMissingStatsRpc, listStoreOrdersForStats } from '@/services/salesStats'
import { buildStoreStats } from '@/utils/storeStats'
import { formatDuration } from '@/utils/statsCommon'
import { formatCatalogPrice } from '@/utils/publicCatalog'
import {
  HOUR_AXIS, dayAxis, dayLabel, hourLabel, peakHour, percent, plural,
} from '@/utils/statsLabels'
import {
  BarList, Columns, CurrencyLines, KpiCard, PeriodPicker, StatsCard,
} from '@/components/stats/StatsParts'

/** Estadísticas del Sitio Web: qué se pide, cuándo y cómo se entrega, para decidir qué reponer y cuándo atender. */
export default function StoreStatsPanel({ businessId, isOwner = true }) {
  const [days, setDays] = useState(30)
  const query = useQuery({
    queryKey: ['store-stats', businessId, days, isOwner],
    queryFn: () => listStoreOrdersForStats({ businessId, days, isOwner }),
    retry: false,
    enabled: Boolean(businessId),
    staleTime: 60_000,
    refetchOnMount: 'always',
  })

  const stats = useMemo(
    () => (query.data ? buildStoreStats(query.data.orders, { days }) : null),
    [query.data, days],
  )

  if (query.isLoading) {
    return (
      <div className="flex h-40 items-center justify-center">
        <Loader2 className="h-7 w-7 animate-spin text-muted-foreground" aria-hidden="true" />
      </div>
    )
  }
  if (query.isError) {
    return (
      <div className="space-y-2">
        <p className="text-sm text-destructive">
          {isMissingStatsRpc(query.error)
            ? 'Las estadísticas del Sitio Web para administradores aún no están activas. Pídele al titular que las vea o que active la actualización.'
            : 'No se pudieron cargar las estadísticas.'}
        </p>
        <Button variant="outline" size="sm" onClick={() => query.refetch()}>Reintentar</Button>
      </div>
    )
  }

  if (!stats) return null

  const peak = peakHour(stats.perHour)
  const deliveryRows = [
    { label: 'Recogen en el local', value: stats.delivery.pickup, display: stats.delivery.pickup },
    { label: 'Envío a domicilio', value: stats.delivery.shipping, display: stats.delivery.shipping },
  ].filter((r) => r.value > 0)

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">Pedidos recibidos en los últimos {days} días.</p>
        <PeriodPicker value={days} onChange={setDays} />
      </div>

      {stats.total === 0 ? (
        <div className="rounded-xl border border-dashed py-12 text-center">
          <ShoppingBag className="mx-auto mb-3 h-8 w-8 text-muted-foreground/40" aria-hidden="true" />
          <p className="font-medium text-muted-foreground">Aún no hay pedidos en este periodo</p>
          <p className="mt-1 text-sm text-muted-foreground">Cuando lleguen pedidos de tu tienda, verás aquí las cifras.</p>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
            <KpiCard icon={ShoppingBag} label="Pedidos recibidos" value={stats.total} />
            <KpiCard
              icon={Hourglass}
              label="Pendientes"
              value={stats.pending}
              hint={stats.pending > 0 ? 'Esperan tu respuesta' : 'Todo al día'}
            />
            <KpiCard
              icon={CheckCheck}
              label="Aceptación"
              value={percent(stats.acceptanceRate)}
              hint={stats.accepted + stats.rejected > 0
                ? `${stats.accepted} aceptados de ${stats.accepted + stats.rejected} resueltos`
                : 'Aún sin resolver'}
            />
            <KpiCard
              icon={Clock}
              label="Tiempo de respuesta"
              value={formatDuration(stats.medianResponseMinutes)}
              hint="Lo típico (mediana) hasta aceptar o no aceptar"
            />
            <KpiCard
              icon={TrendingUp}
              label="Ventas aceptadas"
              value={<CurrencyLines entries={stats.sales} />}
              hint="Productos de pedidos aceptados"
            />
            <KpiCard
              icon={Receipt}
              label="Ticket promedio"
              value={<CurrencyLines entries={stats.sales} pick="average" />}
              hint="Por pedido aceptado"
            />
          </div>

          <StatsCard title="Pedidos por día" subtitle="Cuántos pedidos llegan cada día">
            <Columns
              data={stats.perDay}
              labelOf={dayLabel}
              axis={dayAxis(stats.perDay)}
              summary={`Pedidos por día en los últimos ${days} días: ${stats.total} en total`}
            />
          </StatsCard>

          <div className="grid gap-4 lg:grid-cols-2">
            <StatsCard title="Productos más pedidos" subtitle="Unidades en pedidos aceptados">
              <BarList
                rows={stats.topProducts.map((p) => ({
                  label: p.label,
                  value: p.value,
                  display: `${p.value} u.`,
                  sub: p.revenue.map((r) => formatCatalogPrice(r.value, r.currency)).join(' + '),
                }))}
                empty="Aún no hay pedidos aceptados."
              />
            </StatsCard>

            <StatsCard
              title="Horas con más pedidos"
              subtitle={peak ? `Hora con más pedidos: ${hourLabel(peak.key)} (${plural(peak.value, 'pedido', 'pedidos')})` : undefined}
            >
              <Columns
                data={stats.perHour}
                labelOf={hourLabel}
                axis={HOUR_AXIS}
                summary={peak ? `Hora pico: ${hourLabel(peak.key)}` : 'Sin datos'}
              />
            </StatsCard>

            <StatsCard title="Recogida o envío" subtitle="Cómo piden recibir sus pedidos">
              <BarList rows={deliveryRows} />
            </StatsCard>

            <StatsCard title="Zonas con más envíos" subtitle="Dónde entregas más">
              <BarList rows={stats.topZones} empty="Aún no hay pedidos con envío." />
            </StatsCard>
          </div>
        </>
      )}

      {query.data?.truncated && (
        <p className="text-xs text-muted-foreground">
          Hay muchos pedidos: se muestran los más recientes del periodo. Elige menos días para ver el detalle completo.
        </p>
      )}
    </div>
  )
}
