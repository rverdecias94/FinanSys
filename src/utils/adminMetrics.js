// Métricas y recomendaciones para el super admin. Lógica pura (testeable): recibe lo que
// devuelve `admin_business_metrics` y calcula grupos, listas de negocios y sugerencias.
// Solo usa conteos y fechas; nunca importes ni datos de clientes de los negocios.

const DAY = 86_400_000
export const PAID_PLANS = ['premium', 'ultra']
export const PLAN_LABEL = { free: 'Inicial', premium: 'Negocio', ultra: 'Élite' }

const toTime = (v) => {
  if (!v) return null
  const t = new Date(v).getTime()
  return Number.isNaN(t) ? null : t
}

/** Días desde `value` hasta `now` (positivo = pasado). null si no hay fecha. */
export function daysSince(value, now = new Date()) {
  const t = toTime(value)
  return t == null ? null : Math.floor((now.getTime() - t) / DAY)
}

const isPaid = (b) => PAID_PLANS.includes(b.plan_id) && b.status === 'active' && b.account_status === 'active'
const total = (b) => b.tx_30d + b.movements_30d + b.sales_30d + b.orders_30d
const isEmpty = (b) =>
  b.tx_total === 0 && b.products === 0 && b.prepared_products === 0 &&
  b.movements_30d === 0 && b.sales_30d === 0 && b.orders_30d === 0

/** Uso de un tope: 0..1+ o null si ilimitado (-1) / sin tope. */
export function usage(count, limit) {
  if (!limit || limit < 0) return null
  return count / limit
}

const pct = (n, d) => (d > 0 ? Math.round((n / d) * 100) : 0)

const lite = (b, extra = {}) => ({
  id: b.business_id,
  email: b.email || 'Sin correo',
  plan: PLAN_LABEL[b.plan_id] || b.plan_id,
  ...extra,
})

export function buildAdminMetrics(data, now = new Date()) {
  const list = (data?.businesses || []).map((b) => ({
    ...b,
    tx_total: Number(b.tx_total || 0),
    tx_month: Number(b.tx_month || 0),
    tx_30d: Number(b.tx_30d || 0),
    products: Number(b.products || 0),
    prepared_products: Number(b.prepared_products || 0),
    movements_30d: Number(b.movements_30d || 0),
    sales_30d: Number(b.sales_30d || 0),
    orders_30d: Number(b.orders_30d || 0),
    orders_accepted_30d: Number(b.orders_accepted_30d || 0),
    members: Number(b.members || 0),
    monthly_usd: Number(b.monthly_usd || 0),
  }))

  const age = (b) => daysSince(b.created_at, now)
  const idle = (b) => daysSince(b.last_activity, now) // null = nunca
  const activeIn = (b, d) => idle(b) != null && idle(b) <= d

  const paid = list.filter(isPaid)
  const free = list.filter((b) => b.plan_id === 'free')

  // 1) Salud
  const health = {
    total: list.length,
    paid: paid.length,
    free: free.length,
    mrr: paid.reduce((s, b) => s + b.monthly_usd, 0),
    active7: list.filter((b) => activeIn(b, 7)).length,
    active30: list.filter((b) => activeIn(b, 30)).length,
    new7: list.filter((b) => age(b) != null && age(b) <= 7).length,
    new30: list.filter((b) => age(b) != null && age(b) <= 30).length,
    byPlan: ['free', 'premium', 'ultra'].map((id) => ({
      id, label: PLAN_LABEL[id], count: list.filter((b) => b.plan_id === id).length,
    })),
    signupsByWeek: (data?.signups_by_week || []).map((w) => ({ week: w.week, count: Number(w.count) })),
  }

  // 2) Conversión y vencimientos (solo cuentas de pago activas con fecha de vencimiento)
  const withEnd = paid
    .map((b) => ({ b, left: toTime(b.current_period_end) == null ? null : Math.ceil((toTime(b.current_period_end) - now.getTime()) / DAY) }))
    .filter((x) => x.left != null)
  const conversion = {
    pct: pct(paid.length, list.length),
    dueSoon: withEnd.filter((x) => x.left >= 0 && x.left <= 14).sort((a, b) => a.left - b.left)
      .map((x) => lite(x.b, { days: x.left })),
    overdue: withEnd.filter((x) => x.left < 0).sort((a, b) => a.left - b.left)
      .map((x) => lite(x.b, { days: -x.left })),
    pendingRequests: Number(data?.requests_pending || 0),
  }

  // 3) Activación: cuentas sin contenido
  const empty = list.filter(isEmpty)
  const activation = {
    activatedPct: pct(list.length - empty.length, list.length),
    stalled: empty.filter((b) => (age(b) ?? 0) >= 3).map((b) => lite(b, { days: age(b) })),
    fresh: empty.filter((b) => (age(b) ?? 0) < 3).map((b) => lite(b, { days: age(b) })),
  }

  // 4) Oportunidades de oferta o bono
  const nearLimit = list
    .filter((b) => b.plan_id !== 'ultra')
    .map((b) => ({ b, tx: usage(b.tx_month, b.tx_limit), pr: usage(b.products, b.products_limit) }))
    .filter((x) => (x.tx ?? 0) >= 0.8 || (x.pr ?? 0) >= 0.8)
    .map((x) => lite(x.b, {
      detail: [
        (x.tx ?? 0) >= 0.8 ? `${Math.round(x.tx * 100)} % de sus movimientos del mes` : null,
        (x.pr ?? 0) >= 0.8 ? `${Math.round(x.pr * 100)} % de sus productos` : null,
      ].filter(Boolean).join(' · '),
    }))
  const engagedFree = free
    .filter((b) => activeIn(b, 14) && total(b) >= 10 && !nearLimit.some((n) => n.id === b.business_id))
    .map((b) => lite(b, { detail: `${total(b)} movimientos en 30 días` }))
  const atRisk = paid
    .filter((b) => idle(b) == null || idle(b) >= 14)
    .map((b) => lite(b, { detail: idle(b) == null ? 'Sin actividad registrada' : `Sin actividad hace ${idle(b)} días` }))
  const dormant = list
    .filter((b) => !isEmpty(b) && idle(b) != null && idle(b) > 30 && !isPaid(b))
    .map((b) => lite(b, { detail: `Sin actividad hace ${idle(b)} días` }))
  const opportunities = { nearLimit, engagedFree, atRisk, dormant }

  // 5) Uso por módulo
  const n = list.length
  const mod = (id, label, count) => ({ id, label, count, pct: pct(count, n) })
  const modules = [
    mod('finance', 'Finanzas (movimientos en 30 días)', list.filter((b) => b.tx_30d > 0).length),
    mod('warehouse', 'Almacén (movimientos en 30 días)', list.filter((b) => b.movements_30d > 0).length),
    mod('sales', 'Ventas y Mostrador (30 días)', list.filter((b) => b.sales_30d > 0).length),
    mod('store', 'Tienda publicada', list.filter((b) => b.store_enabled).length),
    mod('prepared', 'Productos elaborados', list.filter((b) => b.prepared_products > 0).length),
    mod('team', 'Equipo de trabajo', list.filter((b) => b.members > 0).length),
  ].sort((a, b) => b.count - a.count)

  // 6) Tienda
  const stores = list.filter((b) => b.store_enabled)
  const orders = stores.reduce((s, b) => s + b.orders_30d, 0)
  const accepted = stores.reduce((s, b) => s + b.orders_accepted_30d, 0)
  const store = {
    published: stores.length,
    withOrders: stores.filter((b) => b.orders_30d > 0).length,
    orders,
    accepted,
    acceptedPct: pct(accepted, orders),
    noOrders: stores.filter((b) => b.orders_30d === 0).map((b) => lite(b)),
  }

  const recommendations = buildRecommendations({ health, conversion, activation, opportunities, store })
  return { health, conversion, activation, opportunities, modules, store, recommendations }
}

const names = (items, max = 3) => {
  const first = items.slice(0, max).map((i) => i.email)
  return items.length > max ? `${first.join(', ')} y ${items.length - max} más` : first.join(', ')
}

/** Sugerencias priorizadas. `tone`: action (hacer ya) · opportunity (oferta/bono) · info. */
export function buildRecommendations({ health, conversion, activation, opportunities, store }) {
  const out = []
  const add = (r) => out.push(r)

  if (conversion.pendingRequests > 0) {
    add({ id: 'requests', tone: 'action',
      title: `Responde ${conversion.pendingRequests} solicitud${conversion.pendingRequests > 1 ? 'es' : ''} de plan pendiente${conversion.pendingRequests > 1 ? 's' : ''}`,
      detail: 'Cada día de espera es dinero y confianza que se enfría. Están en la pestaña Solicitudes.' })
  }
  if (conversion.overdue.length) {
    add({ id: 'overdue', tone: 'action',
      title: `${conversion.overdue.length} pago${conversion.overdue.length > 1 ? 's' : ''} vencido${conversion.overdue.length > 1 ? 's' : ''}`,
      detail: `Escríbeles por WhatsApp antes de que se bloqueen: ${names(conversion.overdue)}.` })
  }
  if (conversion.dueSoon.length) {
    add({ id: 'dueSoon', tone: 'action',
      title: `${conversion.dueSoon.length} renovación${conversion.dueSoon.length > 1 ? 'es' : ''} en los próximos 14 días`,
      detail: `Recuérdales y ofrece el ciclo anual (20 % menos): ${names(conversion.dueSoon)}.` })
  }
  if (opportunities.nearLimit.length) {
    add({ id: 'nearLimit', tone: 'opportunity',
      title: `${opportunities.nearLimit.length} negocio${opportunities.nearLimit.length > 1 ? 's' : ''} cerca del tope de su plan`,
      detail: `Es el mejor momento para ofrecer el plan siguiente, porque ya sienten el límite: ${names(opportunities.nearLimit)}.` })
  }
  if (opportunities.engagedFree.length) {
    add({ id: 'engagedFree', tone: 'opportunity',
      title: `${opportunities.engagedFree.length} negocio${opportunities.engagedFree.length > 1 ? 's' : ''} gratuito${opportunities.engagedFree.length > 1 ? 's' : ''} muy activo${opportunities.engagedFree.length > 1 ? 's' : ''}`,
      detail: `Candidatos a un mes de prueba del plan Negocio como bono: ${names(opportunities.engagedFree)}.` })
  }
  if (opportunities.atRisk.length) {
    add({ id: 'atRisk', tone: 'action',
      title: `${opportunities.atRisk.length} cuenta${opportunities.atRisk.length > 1 ? 's' : ''} de pago con riesgo de abandono`,
      detail: `Pagan pero llevan 14 días o más sin usar el sistema. Pregúntales qué les falta antes de que no renueven: ${names(opportunities.atRisk)}.` })
  }
  if (activation.stalled.length) {
    add({ id: 'stalled', tone: 'action',
      title: `${activation.stalled.length} cuenta${activation.stalled.length > 1 ? 's' : ''} sin arrancar tras 3 días o más`,
      detail: `Se registraron pero no cargaron nada. Un mensaje ofreciendo ayuda con el primer producto o el primer movimiento suele bastar: ${names(activation.stalled)}.` })
  }
  if (store.published > 0 && store.noOrders.length) {
    add({ id: 'storeNoOrders', tone: 'opportunity',
      title: `${store.noOrders.length} tienda${store.noOrders.length > 1 ? 's' : ''} publicada${store.noOrders.length > 1 ? 's' : ''} sin pedidos en 30 días`,
      detail: `Ayúdales a difundir el enlace (WhatsApp, redes). Una tienda con pedidos es un negocio que se queda: ${names(store.noOrders)}.` })
  }
  if (opportunities.dormant.length) {
    add({ id: 'dormant', tone: 'info',
      title: `${opportunities.dormant.length} negocio${opportunities.dormant.length > 1 ? 's' : ''} dormido${opportunities.dormant.length > 1 ? 's' : ''} (más de 30 días)`,
      detail: `Usaron el sistema y lo dejaron. Un aviso de novedades puede reactivarlos: ${names(opportunities.dormant)}.` })
  }
  if (health.total >= 4 && conversion.pct < 25) {
    add({ id: 'lowConversion', tone: 'info',
      title: `Solo el ${conversion.pct} % de los negocios paga`,
      detail: 'Mide qué hacen los que sí pagan (módulos que más usan) y empuja eso en el onboarding de los gratuitos.' })
  }
  if (!out.length) {
    add({ id: 'ok', tone: 'info', title: 'Sin acciones urgentes',
      detail: 'No hay pagos vencidos, solicitudes pendientes ni cuentas en riesgo. Buen momento para captar negocios nuevos.' })
  }
  return out
}
