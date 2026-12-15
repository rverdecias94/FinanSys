import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  Activity, AlertTriangle, CircleDollarSign, Lightbulb, Rocket, Store, TrendingUp, Users, Zap,
} from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { KpiCard } from '@/components/stats/StatsParts'
import { getAdminBusinessMetrics } from '@/services/adminMetrics'
import { buildAdminMetrics } from '@/utils/adminMetrics'
import { cn } from '@/lib/utils'

const TONE = {
  action: { icon: AlertTriangle, cls: 'border-warning/40 bg-warning/5', iconCls: 'text-warning', tag: 'Actuar' },
  opportunity: { icon: Zap, cls: 'border-success/40 bg-success/5', iconCls: 'text-success', tag: 'Oportunidad' },
  info: { icon: Lightbulb, cls: 'border-border bg-muted/30', iconCls: 'text-muted-foreground', tag: 'Idea' },
}

const usd = (n) => `US$ ${n.toLocaleString('es', { maximumFractionDigits: 0 })}`

/** Lista corta de negocios: correo (recortado), plan y un detalle. */
function BusinessList({ items, empty = 'Ninguno por ahora.', max = 8 }) {
  if (!items.length) return <p className="text-sm text-muted-foreground">{empty}</p>
  return (
    <ul className="divide-y divide-border">
      {items.slice(0, max).map((i) => (
        <li key={i.id} className="flex items-center justify-between gap-3 py-2 text-sm">
          <span className="min-w-0 truncate font-medium">{i.email}</span>
          <span className="shrink-0 text-right text-xs text-muted-foreground">
            {i.detail || (i.days != null ? `${i.days} d` : i.plan)}
          </span>
        </li>
      ))}
      {items.length > max && (
        <li className="py-2 text-xs text-muted-foreground">y {items.length - max} más…</li>
      )}
    </ul>
  )
}

function Section({ icon: Icon, title, hint, children }) {
  return (
    <Card className="min-w-0">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <Icon className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
          <span className="min-w-0">{title}</span>
        </CardTitle>
        {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      </CardHeader>
      <CardContent className="space-y-4">{children}</CardContent>
    </Card>
  )
}

function SubTitle({ children, count }) {
  return (
    <h4 className="mb-1 flex items-center justify-between gap-2 text-sm font-semibold">
      <span>{children}</span>
      {count != null && <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">{count}</span>}
    </h4>
  )
}

function Bar({ label, count, pct }) {
  return (
    <div className="space-y-1">
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span className="min-w-0 truncate">{label}</span>
        <span className="shrink-0 tabular-nums text-muted-foreground">{count} · {pct} %</span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-muted" role="presentation">
        <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${Math.min(100, pct)}%` }} />
      </div>
    </div>
  )
}

function weekLabel(iso) {
  const [, m, d] = String(iso).split('-')
  return `${d}/${m}`
}

export function BusinessMetricsPanel() {
  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['admin-business-metrics'],
    queryFn: getAdminBusinessMetrics,
    staleTime: 60_000,
  })
  const m = useMemo(() => (data ? buildAdminMetrics(data) : null), [data])

  if (isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-24 w-full" />
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-24" />)}
        </div>
      </div>
    )
  }
  if (isError) {
    const missing = /admin_business_metrics|function/i.test(error?.message || '')
    return (
      <Card>
        <CardContent className="p-4 text-sm text-muted-foreground">
          {missing
            ? 'Las métricas aún no están activas en esta base de datos (falta la migración 20261219).'
            : `No se pudieron cargar las métricas: ${error?.message || 'error desconocido'}`}
        </CardContent>
      </Card>
    )
  }

  const { health, conversion, activation, opportunities, modules, store, recommendations } = m
  const maxWeek = Math.max(1, ...health.signupsByWeek.map((w) => w.count))

  return (
    <div className="space-y-6">
      {/* Recomendaciones */}
      <section aria-label="Recomendaciones" className="space-y-3">
        <h2 className="flex items-center gap-2 text-base font-semibold">
          <Lightbulb className="h-4 w-4 text-primary" aria-hidden="true" /> Qué haría hoy
        </h2>
        <div className="grid gap-3 lg:grid-cols-2">
          {recommendations.map((r) => {
            const t = TONE[r.tone] || TONE.info
            const Icon = t.icon
            return (
              <div key={r.id} className={cn('flex min-w-0 gap-3 rounded-lg border p-3.5', t.cls)}>
                <Icon className={cn('mt-0.5 h-4 w-4 shrink-0', t.iconCls)} aria-hidden="true" />
                <div className="min-w-0 space-y-0.5">
                  <p className="text-sm font-semibold leading-snug">{r.title}</p>
                  <p className="break-words text-sm leading-snug text-muted-foreground">{r.detail}</p>
                </div>
              </div>
            )
          })}
        </div>
        <p className="text-xs text-muted-foreground">
          Se calculan solo con conteos y fechas de uso; nunca se muestran importes ni datos de clientes de los negocios.
        </p>
      </section>

      {/* 1. Salud */}
      <Section icon={Activity} title="Salud de Gestia" hint="Negocios titulares (sin superadmins ni miembros de equipo).">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <KpiCard label="Negocios" value={health.total} hint={`${health.new7} nuevos en 7 días · ${health.new30} en 30`} icon={Users} />
          <KpiCard label="Ingreso mensual (MRR)" value={usd(health.mrr)} hint={`${health.paid} cuentas de pago`} icon={CircleDollarSign} />
          <KpiCard label="Activos 7 días" value={health.active7} hint={`${health.active30} en 30 días`} icon={Activity} />
          <KpiCard label="Pagan" value={`${conversion.pct} %`} hint={`${health.free} en plan Inicial`} icon={TrendingUp} />
        </div>
        <div className="grid gap-5 sm:grid-cols-2">
          <div className="space-y-2">
            <SubTitle>Por plan</SubTitle>
            {health.byPlan.map((p) => (
              <Bar key={p.id} label={p.label} count={p.count} pct={health.total ? Math.round((p.count / health.total) * 100) : 0} />
            ))}
          </div>
          <div className="space-y-2">
            <SubTitle>Altas por semana (8 semanas)</SubTitle>
            {health.signupsByWeek.length === 0 ? (
              <p className="text-sm text-muted-foreground">Sin altas en las últimas 8 semanas.</p>
            ) : (
              <div className="flex h-24 items-end gap-2" role="img" aria-label="Altas por semana">
                {health.signupsByWeek.map((w) => (
                  <div key={w.week} className="flex min-w-0 flex-1 flex-col items-center justify-end gap-1">
                    <span className="text-xs tabular-nums text-muted-foreground">{w.count}</span>
                    <div className="w-full rounded-t bg-primary" style={{ height: `${Math.max(8, (w.count / maxWeek) * 56)}px` }} />
                    <span className="text-[10px] text-muted-foreground">{weekLabel(w.week)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </Section>

      {/* 2. Conversión y vencimientos */}
      <Section icon={CircleDollarSign} title="Conversión y vencimientos">
        <div className="grid gap-5 sm:grid-cols-2">
          <div>
            <SubTitle count={conversion.dueSoon.length}>Vencen en 14 días</SubTitle>
            <BusinessList items={conversion.dueSoon.map((i) => ({ ...i, detail: i.days === 0 ? 'Hoy' : `en ${i.days} d` }))} />
          </div>
          <div>
            <SubTitle count={conversion.overdue.length}>Vencidos</SubTitle>
            <BusinessList items={conversion.overdue.map((i) => ({ ...i, detail: `hace ${i.days} d` }))} />
          </div>
        </div>
      </Section>

      {/* 3. Activación */}
      <Section icon={Rocket} title="Activación" hint="Cuentas que ya cargaron algo (movimientos, productos, ventas o pedidos).">
        <KpiCard label="Negocios activados" value={`${activation.activatedPct} %`} hint="Del total de negocios" icon={Rocket} />
        <div className="grid gap-5 sm:grid-cols-2">
          <div>
            <SubTitle count={activation.stalled.length}>Sin arrancar (3 días o más)</SubTitle>
            <BusinessList items={activation.stalled.map((i) => ({ ...i, detail: `hace ${i.days} d` }))} />
          </div>
          <div>
            <SubTitle count={activation.fresh.length}>Recién llegados (menos de 3 días)</SubTitle>
            <BusinessList items={activation.fresh.map((i) => ({ ...i, detail: i.days === 0 ? 'hoy' : `hace ${i.days} d` }))} />
          </div>
        </div>
      </Section>

      {/* 4. Ofertas y bonos */}
      <Section icon={Zap} title="Candidatos a oferta o bono">
        <div className="grid gap-5 sm:grid-cols-2">
          <div>
            <SubTitle count={opportunities.nearLimit.length}>Cerca del tope de su plan</SubTitle>
            <BusinessList items={opportunities.nearLimit} />
          </div>
          <div>
            <SubTitle count={opportunities.engagedFree.length}>Gratuitos muy activos</SubTitle>
            <BusinessList items={opportunities.engagedFree} />
          </div>
          <div>
            <SubTitle count={opportunities.atRisk.length}>De pago con riesgo de abandono</SubTitle>
            <BusinessList items={opportunities.atRisk} />
          </div>
          <div>
            <SubTitle count={opportunities.dormant.length}>Dormidos (más de 30 días)</SubTitle>
            <BusinessList items={opportunities.dormant} />
          </div>
        </div>
      </Section>

      {/* 5. Módulos */}
      <Section icon={Activity} title="Uso por módulo" hint="Cuántos negocios usan cada parte del sistema.">
        <div className="space-y-3">
          {modules.map((x) => <Bar key={x.id} label={x.label} count={x.count} pct={x.pct} />)}
        </div>
      </Section>

      {/* 6. Tienda */}
      <Section icon={Store} title="Tienda web">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <KpiCard label="Publicadas" value={store.published} icon={Store} />
          <KpiCard label="Con pedidos (30 d)" value={store.withOrders} hint={`de ${store.published} tiendas`} />
          <KpiCard label="Pedidos (30 d)" value={store.orders} />
          <KpiCard label="Aceptados" value={`${store.acceptedPct} %`} hint={`${store.accepted} de ${store.orders}`} />
        </div>
        <div>
          <SubTitle count={store.noOrders.length}>Publicadas sin pedidos</SubTitle>
          <BusinessList items={store.noOrders.map((i) => ({ ...i, detail: i.plan }))} />
        </div>
      </Section>
    </div>
  )
}
