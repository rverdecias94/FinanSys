import { addToCurrencyMap, currencyEntries, periodWindow, salesTrend, splitByPeriod } from '@/utils/statsCommon'
import { parseDateOnlyLocal } from '@/utils/periodLock'

// Ganancia real: lo vendido menos lo que costó la mercancía, con el costo que quedó guardado en
// cada venta (`sale_items.unit_cost`). Importes SIEMPRE por moneda. No resta sueldos ni alquiler.

/** Precio y costo que difieren más de esto casi seguro están escritos en monedas distintas. */
export const DOUBTFUL_RATIO = 20

export const CHANNEL_LABELS = { mostrador: 'Mostrador', tienda: 'Sitio Web', otras: 'Otras ventas' }

const num = (v) => Number(v) || 0
const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100
const upper = (v) => String(v || 'USD').toUpperCase()
const isVoid = (t) => t.status === 'void'

/** `sold_at` es un instante; `date` es un día de calendario (no se convierte de zona horaria). */
export function soldOn(tx) {
  return tx?.details?.sold_at || parseDateOnlyLocal(tx?.date)
}

/** Estado del costo: 'ok', 'missing' (sin costo) o 'doubtful' (parece de otra moneda). */
export function costStatus(price, cost) {
  const p = num(price)
  const c = num(cost)
  if (c <= 0) return 'missing'
  if (p > 0 && (p / c > DOUBTFUL_RATIO || c / p > DOUBTFUL_RATIO)) return 'doubtful'
  return 'ok'
}

const channelOf = (tx) => (CHANNEL_LABELS[tx?.details?.source] ? tx.details.source : 'otras')

function linesOf(transactions) {
  return transactions.filter((t) => !isVoid(t)).flatMap((t) => (t.sale_items || []).map((it) => {
    const currency = upper(t.currency)
    return {
      key: `${it.product_id}|${currency}`,
      productId: it.product_id,
      name: it.products?.name || 'Producto',
      currency,
      channel: channelOf(t),
      qty: num(it.qty),
      price: num(it.unit_price),
      cost: num(it.unit_cost),
      currentCost: num(it.products?.avg_cost),
      status: costStatus(it.unit_price, it.unit_cost),
    }
  })).filter((l) => l.qty > 0)
}

const marginOf = (profit, revenue) => (revenue > 0 ? profit / revenue : null)

function sumLines(lines) {
  let revenue = 0
  let cost = 0
  for (const l of lines) {
    revenue += l.qty * l.price
    cost += l.qty * l.cost
  }
  const profit = revenue - cost
  return { revenue: round2(revenue), cost: round2(cost), profit: round2(profit), margin: marginOf(profit, revenue) }
}

function groupBy(list, keyOf) {
  const map = new Map()
  for (const item of list) {
    const k = keyOf(item)
    if (!map.has(k)) map.set(k, [])
    map.get(k).push(item)
  }
  return map
}

/** Una fila por producto y moneda, con lo mínimo para avisar. */
function summarize(lines) {
  return [...groupBy(lines, (l) => l.key).values()].map((group) => ({
    key: group[0].key,
    name: group[0].name,
    currency: group[0].currency,
    qty: round2(group.reduce((s, l) => s + l.qty, 0)),
    price: group[group.length - 1].price,
    cost: group[group.length - 1].cost,
    revenue: round2(group.reduce((s, l) => s + l.qty * l.price, 0)),
    lost: round2(group.reduce((s, l) => s + l.qty * Math.max(l.cost - l.price, 0), 0)),
  }))
}

/**
 * `rows` = ventas con sus líneas (`listSalesForProfit`); puede traer el periodo anterior, que solo
 * sirve para comparar. Las líneas sin costo o con costo dudoso NO entran en la ganancia: se avisan.
 */
export function buildProfitStats(rows, { period = 30, now = new Date() } = {}) {
  const { current, previous } = splitByPeriod(rows, soldOn, period, now)
  const all = linesOf(current)
  const ok = all.filter((l) => l.status === 'ok')

  const totals = [...groupBy(ok, (l) => l.currency)]
    .map(([currency, lines]) => ({
      currency,
      ...sumLines(lines),
      products: [...groupBy(lines, (l) => l.key).values()]
        .map((group) => ({
          key: group[0].key,
          name: group[0].name,
          qty: round2(group.reduce((s, l) => s + l.qty, 0)),
          ...sumLines(group),
        }))
        .sort((a, b) => b.profit - a.profit || a.name.localeCompare(b.name)),
    }))
    .sort((a, b) => b.revenue - a.revenue || a.currency.localeCompare(b.currency))

  const channels = Object.keys(CHANNEL_LABELS)
    .map((key) => ({
      key,
      label: CHANNEL_LABELS[key],
      totals: [...groupBy(ok.filter((l) => l.channel === key), (l) => l.currency)]
        .map(([currency, lines]) => ({ currency, ...sumLines(lines) }))
        .sort((a, b) => b.revenue - a.revenue),
    }))
    .filter((c) => c.totals.length > 0)

  const profitMap = (lines) => {
    const map = {}
    for (const l of lines) addToCurrencyMap(map, l.currency, l.qty * (l.price - l.cost))
    return map
  }
  const excluded = {}
  for (const l of all) if (l.status !== 'ok') addToCurrencyMap(excluded, l.currency, l.qty * l.price)

  return {
    hasSales: all.length > 0,
    days: periodWindow(period, now).days,
    totals,
    channels,
    trend: salesTrend(profitMap(ok), profitMap(linesOf(previous).filter((l) => l.status === 'ok'))),
    belowCost: summarize(ok.filter((l) => l.price < l.cost)).sort((a, b) => b.lost - a.lost),
    doubtful: summarize(all.filter((l) => l.status === 'doubtful')),
    missingCost: summarize(all.filter((l) => l.status === 'missing')),
    excluded: currencyEntries(excluded),
    lines: ok,
  }
}

/** Tasa como «CUP por 1 USD»: con la principal en CUP se guarda al revés (0,00103 → 970). */
export function cupPerUnit(rate) {
  const r = Number(rate)
  if (!Number.isFinite(r) || r <= 0 || r === 1) return null
  return r > 1 ? r : 1 / r
}

/** Última tasa conocida en `day` ('YYYY-MM-DD') o antes. `history` = [{ date, rate }] de reciente a antigua. */
export const rateOn = (history, day) => history.find((h) => h.date <= day)?.rate ?? null

/**
 * Lo que quedaría de esas mismas ventas si hoy se repusiera la mercancía con el dólar actual.
 * Solo cambia lo vendido en CUP: en moneda dura el costo no depende de la tasa.
 * `purchaseRates` = { productId: CUP por USD de la última entrada }.
 */
export function buildReplacementProfit(lines, { purchaseRates = {}, currentRate = null } = {}) {
  const cup = (lines || []).filter((l) => l.currency === 'CUP')
  if (!cup.length || !currentRate) return null
  let revenue = 0
  let soldCost = 0
  let replacement = 0
  const withoutRate = new Set()
  for (const l of cup) {
    const bought = purchaseRates[String(l.productId)]
    if (!bought) withoutRate.add(l.productId)
    const unit = costStatus(l.price, l.currentCost) === 'ok' ? l.currentCost : l.cost
    revenue += l.qty * l.price
    soldCost += l.qty * l.cost
    replacement += l.qty * unit * (bought ? currentRate / bought : 1)
  }
  const profit = revenue - replacement
  return {
    currency: 'CUP',
    revenue: round2(revenue),
    recorded: round2(revenue - soldCost),
    replacement: round2(replacement),
    profit: round2(profit),
    margin: marginOf(profit, revenue),
    withoutRate: withoutRate.size,
    products: new Set(cup.map((l) => l.productId)).size,
  }
}
