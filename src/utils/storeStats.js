import {
  addToCurrencyMap, countsPerDay, countsPerHour, currencyEntries, median, periodWindow, salesTrend, splitByPeriod, topN,
} from '@/utils/statsCommon'
import { orderDiscounts } from '@/utils/orderLines'

// Importe neto: lo que de verdad se cobró, ya sin la parte del cupón.
const itemTotal = (item) => (Number(item.quantity) || 0) * (Number(item.unit_price) || 0) - (Number(item.discount) || 0)

/**
 * Estadísticas del Sitio Web a partir de los pedidos del periodo (con sus `items`).
 * Solo cuentan pedidos de tienda. Los importes van SIEMPRE separados por moneda.
 * `orders` puede traer también los `days` días ANTERIORES: sirven solo para la tendencia.
 */
export function buildStoreStats(orders, { days = 30, period = days, now = new Date() } = {}) {
  const { current: list, previous } = splitByPeriod(orders, (o) => o.created_at, period, now)
  const spanDays = periodWindow(period, now).days
  const accepted = list.filter((o) => o.status === 'accepted')
  const rejected = list.filter((o) => o.status === 'rejected')
  const pending = list.filter((o) => o.status === 'pending')
  const resolved = accepted.length + rejected.length

  // Ventas de pedidos aceptados, por moneda (productos; el envío se coordina aparte).
  const salesByCurrency = {}
  const acceptedCountByCurrency = {}
  for (const order of accepted) {
    const perOrder = {}
    for (const item of order.items || []) addToCurrencyMap(perOrder, item.currency, itemTotal(item))
    for (const [cur, total] of Object.entries(perOrder)) {
      addToCurrencyMap(salesByCurrency, cur, total)
      acceptedCountByCurrency[cur] = (acceptedCountByCurrency[cur] || 0) + 1
    }
  }
  const sales = currencyEntries(salesByCurrency).map((e) => ({
    ...e,
    orders: acceptedCountByCurrency[e.currency],
    average: e.value / acceptedCountByCurrency[e.currency],
  }))

  // Tiempo típico (mediana) entre que llega el pedido y se acepta/rechaza.
  const responseMinutes = [...accepted, ...rejected]
    .map((o) => (new Date(o.updated_at).getTime() - new Date(o.created_at).getTime()) / 60000)
    .filter((m) => Number.isFinite(m) && m >= 0)
  const medianResponse = median(responseMinutes)

  // Productos más pedidos (pedidos aceptados): unidades y venta por moneda.
  const units = {}
  const revenue = {}
  for (const order of accepted) {
    for (const item of order.items || []) {
      const name = item.product_name || 'Producto'
      units[name] = (units[name] || 0) + (Number(item.quantity) || 0)
      revenue[name] ||= {}
      addToCurrencyMap(revenue[name], item.currency, itemTotal(item))
    }
  }
  const topProducts = topN(units, 5).map((p) => ({ ...p, revenue: currencyEntries(revenue[p.label]) }))

  const shipping = list.filter((o) => o.delivery_method === 'shipping')
  const pickup = list.filter((o) => o.delivery_method !== 'shipping')
  const zoneCounts = {}
  for (const o of shipping) {
    const zone = (o.delivery_zone_label || '').trim() || 'Sin zona'
    zoneCounts[zone] = (zoneCounts[zone] || 0) + 1
  }

  const previousSales = {}
  for (const order of previous.filter((o) => o.status === 'accepted')) {
    for (const item of order.items || []) addToCurrencyMap(previousSales, item.currency, itemTotal(item))
  }

  const created = list.map((o) => o.created_at)
  // Lo que se dejó de cobrar por cupones en los pedidos aceptados.
  const couponDiscounts = orderDiscounts(accepted.flatMap((o) => o.items || []))

  return {
    couponDiscounts,
    trend: salesTrend(salesByCurrency, previousSales),
    total: list.length,
    pending: pending.length,
    accepted: accepted.length,
    rejected: rejected.length,
    acceptanceRate: resolved > 0 ? accepted.length / resolved : null,
    sales,
    medianResponseMinutes: medianResponse,
    perDay: countsPerDay(created, spanDays, now),
    perHour: countsPerHour(created),
    topProducts,
    delivery: { pickup: pickup.length, shipping: shipping.length },
    topZones: topN(zoneCounts, 5),
  }
}
