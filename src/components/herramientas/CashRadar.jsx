/* eslint-disable react/prop-types */
import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  CalendarRange,
  Package,
  Radar,
  Target,
  TrendingDown,
  Wallet,
} from 'lucide-react'
import {
  Area,
  AreaChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { useSession } from '@/hooks/useSession'
import { useBusiness } from '@/context/BusinessContext'
import { useCurrency } from '@/context/CurrencyContext'
import { getCashRadar } from '@/services/cashRadar'
import { getPayrollMonthSnapshot } from '@/services/employeePayroll'
import { cn } from '@/lib/utils'

const HORIZONS = [
  { days: 15, label: '15 días', eliteOnly: false },
  { days: 30, label: '30 días', eliteOnly: true },
  { days: 60, label: '60 días', eliteOnly: true },
  { days: 90, label: '90 días', eliteOnly: true },
]

function severityStyles(severity) {
  if (severity === 'critical') return 'border-destructive/40 bg-destructive/5'
  if (severity === 'high') return 'border-warning/40 bg-warning/5'
  return 'border-border bg-background'
}

function ActionIcon({ kind }) {
  if (kind === 'collect') return <ArrowUpRight className="h-4 w-4 text-success" />
  if (kind === 'pay') return <ArrowDownRight className="h-4 w-4 text-destructive" />
  if (kind === 'trend') return <TrendingDown className="h-4 w-4 text-warning" />
  if (kind === 'stock') return <Package className="h-4 w-4 text-muted-foreground" />
  return <AlertTriangle className="h-4 w-4 text-destructive" />
}

export function CashRadar({ isElite = false }) {
  const { session } = useSession()
  const { businessId } = useBusiness()
  const { businessCurrencies, formatCurrency } = useCurrency()
  const userId = session?.user?.id
  const [horizonDays, setHorizonDays] = useState(isElite ? 30 : 15)
  const [eliteHint, setEliteHint] = useState(null)

  const baseCurrency = useMemo(
    () => businessCurrencies?.find((c) => c.is_default)?.code || businessCurrencies?.[0]?.code || 'USD',
    [businessCurrencies]
  )

  const radarQuery = useQuery({
    queryKey: ['cash-radar', userId, businessId, baseCurrency, horizonDays],
    queryFn: () => getCashRadar({
      userId,
      businessId,
      baseCurrency,
      horizonDays,
    }),
    enabled: !!userId,
    staleTime: 60_000,
  })

  const payrollQuery = useQuery({
    queryKey: ['payroll-month-snapshot', userId, businessId, baseCurrency],
    queryFn: () => getPayrollMonthSnapshot({ userId, businessId, currency: baseCurrency }),
    enabled: !!userId && !!baseCurrency,
    staleTime: 60_000,
  })

  const radar = radarQuery.data
  const chartData = radar?.series || []
  const hasIncome = Boolean(radar?.hasIncomeSignal)
  // Con ventas típicas, la cifra realista es el "esperado"; el comprometido queda de referencia.
  const endValue = radar ? (hasIncome ? radar.expectedEndBalance : radar.endBalance) : 0
  const dip = Boolean(radar?.firstNegativeDay) && !(hasIncome && (radar?.expectedMinBalance ?? 0) >= 0)
  const endTone = !radar
    ? 'text-foreground'
    : endValue < 0
      ? 'text-destructive'
      : endValue < radar.startBalance
        ? 'text-warning'
        : 'text-success'
  // Meta de ventas: ¿tus entradas típicas cubren la bajada del comprometido?
  const breakEven = radar?.breakEvenPerDay || 0
  const coversBreakEven = hasIncome && radar && radar.dailyIncome >= breakEven

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <CardTitle className="flex items-center gap-2 text-base">
                <Radar className="h-4 w-4 shrink-0" />
                Radar de caja
              </CardTitle>
              <CardDescription className="space-y-1">
                <span className="block">
                  Proyección con tu saldo, recurrentes y lo que tienes por cobrar y por pagar.
                  Sin costos externos: solo los datos de tu negocio.
                </span>
                {radar?.convertedCurrencies?.length > 0 && (
                  <span className="block text-xs">
                    Los movimientos en {radar.convertedCurrencies.join(', ')} entran convertidos a {baseCurrency} con la tasa de hoy.
                  </span>
                )}
                {payrollQuery.data ? (
                  <span className="block text-xs">
                    Nómina este mes:{' '}
                    <span className="font-medium text-destructive tabular-nums">
                      − {formatCurrency(payrollQuery.data.projected || 0, baseCurrency)} proyectado
                    </span>
                    {' · '}
                    <span className="font-medium text-destructive tabular-nums">
                      − {formatCurrency(payrollQuery.data.paidTotal || 0, baseCurrency)} pagado
                    </span>
                    .{' '}
                    <Link to="/cuenta/personal" className="text-primary underline-offset-2 hover:underline">
                      Plantilla y Nómina
                    </Link>
                  </span>
                ) : null}
              </CardDescription>
            </div>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Horizonte">
              {HORIZONS.map((h) => {
                const locked = h.eliteOnly && !isElite
                const active = horizonDays === h.days && !locked
                return (
                  <Button
                    key={h.days}
                    type="button"
                    size="sm"
                    variant={active ? 'default' : 'outline'}
                    className={cn(
                      'h-8 text-xs',
                      locked && 'opacity-70 border-dashed'
                    )}
                    aria-disabled={locked}
                    title={locked ? 'Función del plan Élite' : undefined}
                    onClick={() => {
                      if (locked) {
                        setEliteHint(h.days)
                        return
                      }
                      setEliteHint(null)
                      setHorizonDays(h.days)
                    }}
                  >
                    {h.label}
                    {locked ? <span className="ml-1 text-[10px] font-semibold text-primary">Élite</span> : null}
                  </Button>
                )
              })}
            </div>
          </div>
          {eliteHint != null && !isElite && (
            <p className="rounded-md border border-primary/25 bg-primary/5 px-3 py-2 text-xs text-foreground">
              La proyección a <strong>{eliteHint} días</strong> es una función del{' '}
              <strong>plan Élite</strong>. Con Negocio puedes ver{' '}
              <strong>15 días</strong>.{' '}
              <Link to="/cuenta/plan" className="font-semibold text-primary underline-offset-2 hover:underline">
                Ver plan Élite
              </Link>
            </p>
          )}
        </CardHeader>

        <CardContent className="space-y-4">
          {radarQuery.isLoading && (
            <div className="space-y-4" role="status" aria-label="Calculando proyección">
              <div className="grid gap-3 sm:grid-cols-3">
                <Skeleton className="h-24 w-full rounded-xl" />
                <Skeleton className="h-24 w-full rounded-xl" />
                <Skeleton className="h-24 w-full rounded-xl" />
              </div>
              <Skeleton className="h-[200px] w-full rounded-xl" />
            </div>
          )}

          {radarQuery.isError && (
            <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm">
              No se pudo armar el radar.
              <span className="mt-1 block text-muted-foreground">
                {radarQuery.error?.message || 'Revisa tu conexión e intenta de nuevo.'}
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="mt-3"
                onClick={() => radarQuery.refetch()}
              >
                Reintentar
              </Button>
            </div>
          )}

          {radar && !radarQuery.isLoading && (
            <>
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="rounded-xl border bg-muted/20 p-3">
                  <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                    Caja usable hoy
                  </p>
                  <p className="mt-1 flex items-center gap-1.5 text-lg font-semibold tabular-nums">
                    <Wallet className="h-4 w-4 text-muted-foreground" />
                    {formatCurrency(radar.startBalance, baseCurrency)}
                  </p>
                  {(radar.openRecvTotal > 0 || radar.openPayTotal > 0) && (
                    <p className="mt-1 text-[11px] text-muted-foreground leading-snug">
                      Libro {formatCurrency(radar.ledgerBalance ?? 0, baseCurrency)}
                      {radar.openRecvTotal > 0 ? ` − CxC ${formatCurrency(radar.openRecvTotal, baseCurrency)}` : ''}
                      {radar.openPayTotal > 0 ? ` + CxP ${formatCurrency(radar.openPayTotal, baseCurrency)}` : ''}
                    </p>
                  )}
                </div>
                <div className="rounded-xl border bg-muted/20 p-3">
                  <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                    En {horizonDays} días{hasIncome ? ' (esperado)' : ''}
                  </p>
                  <p className={cn('mt-1 text-lg font-semibold tabular-nums', endTone)}>
                    {formatCurrency(endValue, baseCurrency)}
                  </p>
                  {hasIncome && (
                    <p className="mt-1 text-[11px] text-muted-foreground leading-snug">
                      Con tus ventas típicas incluidas
                    </p>
                  )}
                </div>
                <div className="rounded-xl border bg-muted/20 p-3">
                  <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                    {hasIncome ? 'Sin tus ventas' : 'Punto más bajo'}
                  </p>
                  <p className={cn(
                    'mt-1 text-lg font-semibold tabular-nums',
                    radar.minBalance < 0 ? 'text-destructive' : 'text-foreground'
                  )}
                  >
                    {formatCurrency(radar.minBalance, baseCurrency)}
                  </p>
                  <p className="mt-0.5 text-[11px] text-muted-foreground flex items-center gap-1">
                    <CalendarRange className="h-3 w-3" />
                    {hasIncome ? 'Si dejaras de vender · ' : ''}{radar.minBalanceDay}
                  </p>
                </div>
              </div>

              {dip && (
                <div className="flex gap-2 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2.5 text-sm">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
                  <div>
                    <p className="font-medium text-foreground">
                      Atención: la proyección cruza a negativo el {radar.firstNegativeDay}
                    </p>
                    <p className="text-muted-foreground text-xs mt-0.5">
                      Prioriza cobros o revisa pagos programados antes de esa fecha.
                    </p>
                  </div>
                </div>
              )}

              <div className="h-[220px] w-full sm:h-[280px]">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={chartData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                    <defs>
                      <linearGradient id="radarFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="hsl(var(--primary))" stopOpacity={0.35} />
                        <stop offset="100%" stopColor="hsl(var(--primary))" stopOpacity={0.02} />
                      </linearGradient>
                      <linearGradient id="radarFillExpected" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="hsl(var(--success))" stopOpacity={0.32} />
                        <stop offset="100%" stopColor="hsl(var(--success))" stopOpacity={0.02} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" className="stroke-border" />
                    <XAxis
                      dataKey="label"
                      tick={{ fontSize: 11 }}
                      interval="preserveStartEnd"
                      minTickGap={28}
                    />
                    <YAxis
                      tick={{ fontSize: 11 }}
                      width={56}
                      domain={[
                        (dataMin) => {
                          const n = Number(dataMin)
                          return n >= 0 ? Math.floor(n * 0.97) : Math.floor(n * 1.05)
                        },
                        (dataMax) => Math.ceil(Number(dataMax) * 1.02),
                      ]}
                      tickFormatter={(v) => {
                        const n = Number(v)
                        if (Math.abs(n) >= 1000) return `${(n / 1000).toFixed(1)}k`
                        return String(Math.round(n))
                      }}
                    />
                    <RechartsTooltip
                      contentStyle={{
                        borderRadius: 8,
                        border: '1px solid hsl(var(--border))',
                        background: 'hsl(var(--card))',
                        fontSize: 12,
                      }}
                      formatter={(value, name) => [formatCurrency(Number(value) || 0, baseCurrency), name]}
                      labelFormatter={(label, payload) => payload?.[0]?.payload?.date || label}
                    />
                    {hasIncome && (
                      <Legend
                        verticalAlign="top"
                        height={24}
                        iconType="plainline"
                        wrapperStyle={{ fontSize: 11 }}
                      />
                    )}
                    {hasIncome ? (
                      <>
                        <Area
                          type="monotone"
                          dataKey="committed"
                          name="Comprometido"
                          stroke="hsl(var(--muted-foreground))"
                          fill="transparent"
                          strokeWidth={1.5}
                          strokeDasharray="4 4"
                          dot={false}
                          isAnimationActive
                          animationDuration={700}
                        />
                        <Area
                          type="monotone"
                          dataKey="expected"
                          name="Esperado"
                          stroke="hsl(var(--success))"
                          fill="url(#radarFillExpected)"
                          strokeWidth={2}
                          dot={false}
                          isAnimationActive
                          animationDuration={700}
                        />
                      </>
                    ) : (
                      <Area
                        type="monotone"
                        dataKey="committed"
                        name="Comprometido"
                        stroke="hsl(var(--primary))"
                        fill="url(#radarFill)"
                        strokeWidth={2}
                        dot={false}
                        isAnimationActive
                        animationDuration={700}
                      />
                    )}
                  </AreaChart>
                </ResponsiveContainer>
              </div>

              {hasIncome ? (
                <div className={cn(
                  'flex items-start gap-2 rounded-lg border px-3 py-2.5 text-sm',
                  coversBreakEven ? 'border-success/40 bg-success/5' : 'border-warning/40 bg-warning/5'
                )}>
                  <Target className={cn('mt-0.5 h-4 w-4 shrink-0', coversBreakEven ? 'text-success' : 'text-warning')} />
                  <div className="min-w-0">
                    {breakEven > 0 ? (
                      <>
                        <p className="font-medium text-foreground">
                          Vendes ~{formatCurrency(radar.dailyIncome, baseCurrency)} al día.
                          Para no bajar la caja necesitas ~{formatCurrency(breakEven, baseCurrency)} al día.
                        </p>
                        <p className="mt-0.5 text-xs text-muted-foreground">
                          {coversBreakEven
                            ? 'Tus ventas típicas cubren tus salidas en este plazo.'
                            : 'Tus ventas típicas no alcanzan a cubrir las salidas: prioriza cobros o ventas.'}
                        </p>
                      </>
                    ) : (
                      <p className="font-medium text-foreground">
                        Tus entradas típicas (~{formatCurrency(radar.dailyIncome, baseCurrency)} al día)
                        cubren tus salidas en este plazo.
                      </p>
                    )}
                  </div>
                </div>
              ) : (
                <p className="rounded-lg border bg-muted/20 px-3 py-2.5 text-xs text-muted-foreground">
                  Aún no hay suficiente historial de ventas para estimar tus entradas típicas.
                  La línea muestra solo tus compromisos; registra tus ventas para afinar la proyección.
                </p>
              )}

              <div className="grid grid-cols-2 gap-3 text-sm">
                <div className="rounded-lg border px-3 py-2">
                  <p className="text-[11px] text-muted-foreground">
                    Entradas proyectadas{hasIncome ? ' (con ventas)' : ''}
                  </p>
                  <p className="font-semibold tabular-nums text-success">
                    +{formatCurrency(radar.projectedIn ?? radar.totalIn, baseCurrency)}
                  </p>
                </div>
                <div className="rounded-lg border px-3 py-2">
                  <p className="text-[11px] text-muted-foreground">Salidas proyectadas</p>
                  <p className="font-semibold tabular-nums text-destructive">
                    −{formatCurrency(radar.totalOut, baseCurrency)}
                  </p>
                </div>
              </div>

              <div className="space-y-2">
                <h3 className="text-sm font-medium">Qué atender</h3>
                {radar.actions.length === 0 ? (
                  <p className="text-sm text-muted-foreground rounded-lg border bg-muted/20 px-3 py-3">
                    Sin alertas urgentes en este horizonte. Sigue registrando recurrentes y vencimientos
                    para afinar la proyección.
                  </p>
                ) : (
                  <ul className="space-y-2">
                    {radar.actions.slice(0, 8).map((a) => (
                      <li key={a.id}>
                        <Link
                          to={a.href}
                          className={cn(
                            'flex items-start gap-3 rounded-lg border px-3 py-2.5 transition-colors hover:bg-muted/40',
                            severityStyles(a.severity)
                          )}
                        >
                          <span className="mt-0.5 shrink-0">
                            <ActionIcon kind={a.kind} />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block text-sm font-medium text-foreground">{a.title}</span>
                            <span className="block text-xs text-muted-foreground">{a.detail}</span>
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <p className="text-[11px] text-muted-foreground leading-relaxed">
                Gráfica en {baseCurrency}, tu moneda principal. Si hay pagos en otra moneda, entran
                convertidos con la tasa de hoy ({radar.eventCount} movimientos programados).
                {hasIncome
                  ? ' «Esperado» suma tus entradas típicas de las últimas 4 semanas (un estimado, no ventas garantizadas); «Sin tus ventas» es el peor caso si dejaras de vender.'
                  : ''}
                {' '}Sirve para orientarte; no es un presupuesto ni un consejo fiscal.
              </p>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
