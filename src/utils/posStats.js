import {
  addToCurrencyMap, countsPerDay, countsPerHour, currencyEntries, periodWindow, salesTrend, splitByPeriod, topN,
} from '@/utils/statsCommon'

const soldAt = (tx) => tx?.details?.sold_at || tx?.date

/**
 * Estadísticas del Mostrador a partir de las filas de `transactions` con
 * `details.source = 'mostrador'` (con sus `sale_items`). Un ticket = un folio:
 * una venta cobrada en varias monedas genera una fila por moneda con el mismo folio.
 * Las anuladas (`status = 'void'`) no suman y se cuentan aparte.
 */
export function buildPosStats(rows, { days = 30, period = days, now = new Date() } = {}) {
  const pos = (Array.isArray(rows) ? rows : []).filter((t) => t?.details?.source === 'mostrador')
  const { current: all, previous } = splitByPeriod(pos, soldAt, period, now)
  const spanDays = periodWindow(period, now).days
  const live = all.filter((t) => t.status !== 'void')
  const voided = all.filter((t) => t.status === 'void')

  const key = (t) => t.document_folio || `tx-${t.id}`
  const ticketTimes = new Map()
  for (const t of live) if (!ticketTimes.has(key(t))) ticketTimes.set(key(t), soldAt(t))
  const times = [...ticketTimes.values()]
  const voidedTickets = new Set(voided.map(key)).size

  const totals = {}
  const rowCounts = {}
  for (const t of live) {
    addToCurrencyMap(totals, t.currency, t.amount)
    const cur = String(t.currency || 'USD').toUpperCase()
    rowCounts[cur] = (rowCounts[cur] || 0) + 1
  }
  const sales = currencyEntries(totals).map((e) => ({ ...e, average: e.value / rowCounts[e.currency] }))

  // Medio de cobro por ticket (se toma la primera fila del folio).
  const payments = {}
  const seenPay = new Set()
  for (const t of live) {
    if (seenPay.has(key(t))) continue
    seenPay.add(key(t))
    const method = t.details?.payment_method || 'cash'
    const label = method === 'cash' ? 'Efectivo' : (t.details?.payment_label || 'Otro medio')
    payments[label] = (payments[label] || 0) + 1
  }

  const units = {}
  const revenue = {}
  for (const t of live) {
    for (const it of t.sale_items || []) {
      const name = it.products?.name || 'Producto'
      units[name] = (units[name] || 0) + (Number(it.qty) || 0)
      revenue[name] ||= {}
      addToCurrencyMap(revenue[name], t.currency, (Number(it.qty) || 0) * (Number(it.unit_price) || 0))
    }
  }

  const previousTotals = {}
  for (const t of previous.filter((x) => x.status !== 'void')) addToCurrencyMap(previousTotals, t.currency, t.amount)

  return {
    trend: salesTrend(totals, previousTotals),
    tickets: ticketTimes.size,
    voidedTickets,
    sales,
    perDay: countsPerDay(times, spanDays, now),
    perHour: countsPerHour(times),
    payments: topN(payments, 5),
    topProducts: topN(units, 5).map((p) => ({ ...p, revenue: currencyEntries(revenue[p.label]) })),
  }
}
