/* eslint-disable react/prop-types */
import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { AlertTriangle, Coins, Loader2, Percent, Sparkles, TrendingUp, Wallet } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useCurrency } from '@/context/CurrencyContext'
import { cn } from '@/lib/utils'
import { getReplacementRates, listSalesForProfit } from '@/services/salesStats'
import { buildProfitStats, buildReplacementProfit } from '@/utils/profitStats'
import { formatClosedThroughLabel as formatDay } from '@/utils/periodLock'
import { periodPhrase, previousPhrase } from '@/utils/statsCommon'
import { percent, plural } from '@/utils/statsLabels'
import { exportStatsWorkbook, profitStatsSheets, statsFilename } from '@/utils/statsExport'
import { formatCatalogPrice } from '@/utils/publicCatalog'
import { CurrencyLines, KpiCard, StatsCard, StatsToolbar, TrendLines } from '@/components/stats/StatsParts'

const PRODUCTS_SHOWN = 10

/** Importe con signo y color: verde «+» si se gana, rojo «−» si se pierde. */
function SignedMoney({ value, currency, className }) {
  const tone = value > 0 ? 'text-success' : value < 0 ? 'text-destructive' : ''
  const sign = value > 0 ? '+' : value < 0 ? '−' : ''
  return (
    <span className={cn('tabular-nums', tone, className)}>
      {sign}{formatCatalogPrice(Math.abs(value), currency)}
    </span>
  )
}

function MoneyRow({ name, sub, value, currency }) {
  return (
    <li className="flex items-start justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
      <div className="min-w-0">
        <p className="break-words text-sm font-medium">{name}</p>
        <p className="text-xs leading-snug text-muted-foreground">{sub}</p>
      </div>
      <SignedMoney value={value} currency={currency} className="shrink-0 text-sm font-semibold" />
    </li>
  )
}

const soldAndMargin = (t, currency) => `Vendido ${formatCatalogPrice(t.revenue, currency)} · margen ${percent(t.margin)}`

function ProductProfits({ total }) {
  const [showAll, setShowAll] = useState(false)
  const list = showAll ? total.products : total.products.slice(0, PRODUCTS_SHOWN)
  return (
    <StatsCard title={`Ganancia por producto (${total.currency})`} subtitle="De lo que más te deja a lo que menos">
      <ul className="divide-y">
        {list.map((p) => (
          <MoneyRow key={p.key} name={p.name} sub={soldAndMargin(p, total.currency)} value={p.profit} currency={total.currency} />
        ))}
      </ul>
      {total.products.length > PRODUCTS_SHOWN && (
        <Button type="button" variant="outline" className="mt-3 h-11 w-full" onClick={() => setShowAll((v) => !v)}>
          {showAll ? 'Ver menos' : `Ver los ${total.products.length} productos`}
        </Button>
      )}
    </StatsCard>
  )
}

/** Aviso con su lista de productos. */
function Warning({ title, help, items, render }) {
  const [showAll, setShowAll] = useState(false)
  if (!items.length) return null
  const list = showAll ? items : items.slice(0, 5)
  return (
    <section className="rounded-xl border border-warning/50 bg-warning/5 p-4">
      <h3 className="flex items-start gap-2 text-sm font-semibold">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
        {title}
      </h3>
      <p className="mt-1 text-xs leading-snug text-muted-foreground">{help}</p>
      <ul className="mt-3 space-y-2">
        {list.map((p) => (
          <li key={p.key} className="text-sm">
            <span className="break-words font-medium">{p.name}</span>
            <span className="block text-xs text-muted-foreground">{render(p)}</span>
          </li>
        ))}
      </ul>
      {items.length > list.length && (
        <Button type="button" variant="ghost" size="sm" className="mt-2 h-10 px-2" onClick={() => setShowAll(true)}>
          Ver {items.length - list.length} más
        </Button>
      )}
    </section>
  )
}

const priceVsCost = (p) => `Precio ${formatCatalogPrice(p.price, p.currency)} · costo ${formatCatalogPrice(p.cost, p.currency)}`

/** Élite: lo que queda de esas ventas si se vuelve a comprar la mercancía con la tasa actual. */
function ReplacementCard({ replacement, rates }) {
  if (!replacement) return null
  const eaten = replacement.recorded - replacement.profit
  return (
    <StatsCard
      title="Si repones hoy"
      subtitle={`Con 1 ${rates.foreign} = ${formatCatalogPrice(rates.currentRate, 'CUP')}, tasa del ${formatDay(rates.rateDate)}`}
    >
      <SignedMoney value={replacement.profit} currency="CUP" className="text-xl font-bold sm:text-2xl" />
      <p className="mt-1 text-sm text-muted-foreground">
        {eaten > 0
          ? `Volver a comprar lo vendido en CUP te costaría más: de ${formatCatalogPrice(replacement.recorded, 'CUP')} de ganancia, ${formatCatalogPrice(eaten, 'CUP')} se van en reponer.`
          : 'Reponer lo vendido en CUP no te quita ganancia con la tasa actual.'}
      </p>
      {replacement.withoutRate > 0 && (
        <p className="mt-2 text-xs text-muted-foreground">
          {replacement.withoutRate === replacement.products
            ? 'No se conoce la tasa del día en que compraste estos productos, así que se usó su costo tal cual.'
            : `En ${plural(replacement.withoutRate, 'producto', 'productos')} no se conoce la tasa del día de la compra: se usó su costo tal cual.`}
        </p>
      )}
    </StatsCard>
  )
}

/**
 * Ganancia real (/estadisticas → Ganancia). Negocio: ganancia, margen, productos y avisos.
 * Élite: además por canal y «si repones hoy». Usa el costo guardado en cada venta.
 */
export default function ProfitStatsPanel({ businessId, isElite = false }) {
  const [period, setPeriod] = useState(30)
  const { businessCurrencies } = useCurrency()
  const baseCurrency = (businessCurrencies || []).find((c) => c.is_default)?.code || null

  const query = useQuery({
    queryKey: ['profit-stats', businessId, period],
    queryFn: () => listSalesForProfit({ businessId, period }),
    enabled: Boolean(businessId),
    staleTime: 60_000,
    refetchOnMount: 'always',
  })
  const ratesQuery = useQuery({
    queryKey: ['profit-rates', businessId, baseCurrency],
    queryFn: () => getReplacementRates({ businessId, baseCurrency }),
    enabled: Boolean(businessId && isElite && baseCurrency),
    staleTime: 60_000,
    refetchOnMount: 'always',
  })

  const stats = useMemo(() => (query.data ? buildProfitStats(query.data, { period }) : null), [query.data, period])
  const replacement = useMemo(
    () => (isElite && stats && ratesQuery.data ? buildReplacementProfit(stats.lines, ratesQuery.data) : null),
    [isElite, stats, ratesQuery.data],
  )

  const handleExport = () => {
    if (!stats) return
    exportStatsWorkbook(profitStatsSheets(stats, { period, isElite, replacement }), statsFilename('ganancia', period))
  }

  return (
    <div className="space-y-4">
      <StatsToolbar
        description={`Lo que te dejaron tus ventas de productos ${periodPhrase(period)}.`}
        period={period}
        onPeriod={setPeriod}
        onExport={handleExport}
        exportDisabled={!stats?.hasSales}
      />

      {query.isLoading ? (
        <div className="flex h-40 items-center justify-center">
          <Loader2 className="h-7 w-7 animate-spin text-muted-foreground" aria-hidden="true" />
        </div>
      ) : query.isError ? (
        <div className="space-y-2">
          <p className="text-sm text-destructive">No se pudo calcular la ganancia.</p>
          <Button variant="outline" size="sm" onClick={() => query.refetch()}>Reintentar</Button>
        </div>
      ) : !stats ? null : !stats.hasSales ? (
        <div className="rounded-xl border border-dashed py-10 text-center">
          <Coins className="mx-auto mb-3 h-8 w-8 text-muted-foreground/40" aria-hidden="true" />
          <p className="font-medium text-muted-foreground">Aún no hay ventas de productos en este periodo</p>
        </div>
      ) : (
        <>
          {stats.totals.length > 0 && (
            <div className="grid grid-cols-2 gap-3">
              <KpiCard
                icon={Coins}
                label="Ganancia"
                value={(
                  <div className="space-y-0.5">
                    {stats.totals.map((t) => (
                      <SignedMoney key={t.currency} value={t.profit} currency={t.currency} className="block truncate text-base font-bold sm:text-lg" />
                    ))}
                  </div>
                )}
              />
              <KpiCard
                icon={Percent}
                label="Margen"
                value={(
                  <div className="space-y-0.5">
                    {stats.totals.map((t) => (
                      <div key={t.currency} className="flex items-baseline gap-2 text-base font-bold sm:text-lg">
                        <span className="text-xs font-medium text-muted-foreground">{t.currency}</span>
                        {percent(t.margin)}
                      </div>
                    ))}
                  </div>
                )}
                hint="De cada 100 que vendes, lo que te queda."
              />
              <KpiCard
                icon={Wallet}
                label="Vendido"
                value={<CurrencyLines entries={stats.totals} pick="revenue" />}
                hint={stats.excluded.length > 0
                  ? `Sin contar ${stats.excluded.map((e) => formatCatalogPrice(e.value, e.currency)).join(' + ')} con costo por revisar.`
                  : undefined}
              />
              <KpiCard
                icon={TrendingUp}
                label="Vs. periodo anterior"
                value={<TrendLines entries={stats.trend} />}
                hint={`Ganancia vs ${previousPhrase(period)}.`}
              />
            </div>
          )}

          <Warning
            title="Vendiste por debajo del costo"
            help="En estas ventas cobraste menos de lo que te costó la mercancía. Revisa el precio."
            items={stats.belowCost}
            render={(p) => `${priceVsCost(p)} · perdiste ${formatCatalogPrice(p.lost, p.currency)}`}
          />
          <Warning
            title="Revisa este costo"
            help="El precio y el costo son demasiado distintos: quizás el costo se escribió en otra moneda. Estas ventas no entran en la ganancia. Corrígelo en Almacén para las próximas."
            items={stats.doubtful}
            render={priceVsCost}
          />
          <Warning
            title="Productos sin costo"
            help="Sin saber cuánto te costaron no se puede calcular su ganancia. Ponles costo para que cuenten en las próximas ventas."
            items={stats.missingCost}
            render={(p) => `Vendido ${formatCatalogPrice(p.revenue, p.currency)}`}
          />

          {isElite && stats.channels.length > 0 && (
            <div className={cn('grid gap-4', replacement && 'md:grid-cols-2')}>
              <StatsCard title="Ganancia por canal" subtitle="Dónde te deja más cada venta">
                <ul className="divide-y">
                  {stats.channels.flatMap((c) => c.totals.map((t) => (
                    <MoneyRow key={`${c.key}-${t.currency}`} name={c.label} sub={soldAndMargin(t, t.currency)} value={t.profit} currency={t.currency} />
                  )))}
                </ul>
              </StatsCard>
              <ReplacementCard replacement={replacement} rates={ratesQuery.data} />
            </div>
          )}

          {stats.totals.map((t) => <ProductProfits key={t.currency} total={t} />)}

          {!isElite && (
            <div className="flex flex-col gap-3 rounded-xl border bg-muted/30 p-4 sm:flex-row sm:items-center sm:justify-between">
              <p className="flex items-start gap-2 text-sm">
                <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                Con Élite ves la ganancia por canal y cuánto te queda si repones con el dólar de hoy.
              </p>
              <Button asChild variant="outline" className="h-11 shrink-0">
                <Link to="/cuenta/plan">Ver planes</Link>
              </Button>
            </div>
          )}

          <p className="text-xs leading-snug text-muted-foreground">
            Ganancia = lo vendido menos lo que te costó la mercancía el día de la venta. Incluye ventas por cobrar.
            No resta sueldos, alquiler ni otros gastos.
          </p>
        </>
      )}
    </div>
  )
}
