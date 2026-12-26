import { isMeasureUnit, stockUnitPlural, stockUnitShort } from '@/utils/stockUnit'

/**
 * «Qué comprar» (Élite): lo que sale al día × los días a cubrir − lo que queda.
 * Los HECHOS (existencias, salidas, días con existencias) vienen de la RPC
 * `get_purchase_suggestions`; aquí solo se decide qué recomendar. Nunca toca stock.
 */
export const COVER_OPTIONS = [7, 15, 30]
export const DEFAULT_COVER_DAYS = 15
// Con menos historia que esto no se recomienda una cantidad: se pide a la persona.
const MIN_STOCK_DAYS = 7
const MIN_OUT_DAYS = 3
// Mismo mínimo por defecto que list_reorder_alerts.
const DEFAULT_MIN_STOCK = 5
const MAX_COST_JUMP = 20
export const SOON_DAYS = 7
export const ALL_SUPPLIERS = 'all'
const NO_SUPPLIER = 'none'

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0)
const positive = (v) => (num(v) > 0 ? num(v) : null)
const fmt = (n, decimals = 3) => new Intl.NumberFormat('es-ES', { maximumFractionDigits: decimals }).format(n)
const cleanName = (s) => String(s ?? '').trim().replace(/\s+/g, ' ')

export function normalizeCoverDays(value) {
  const n = Number(value)
  return COVER_OPTIONS.includes(n) ? n : DEFAULT_COVER_DAYS
}

// Hacia arriba, limpiando antes el ruido binario (3 / 30 × 30 no debe dar 4).
function ceilTo(value, decimals) {
  const f = 10 ** decimals
  return Math.ceil(Number((value * f).toFixed(6))) / f
}

/**
 * Último costo de entrada o, si falta, el promedio. Las entradas no guardan moneda: si el producto
 * cambió de moneda después (0,35 USD frente a 2 750 CUP), el último costo ya no sirve y vale el promedio.
 */
function estimateUnitCost(row) {
  const last = positive(row.last_cost)
  const avg = positive(row.avg_cost)
  if (last == null || avg == null) return last ?? avg
  const ratio = last / avg
  return ratio > MAX_COST_JUMP || ratio < 1 / MAX_COST_JUMP ? avg : last
}

function roundPurchase(need, unit, packFactor) {
  if (packFactor) return Number((ceilTo(need / packFactor, 0) * packFactor).toFixed(3))
  return ceilTo(need, isMeasureUnit(unit) ? 1 : 0)
}

function toItem(row, coverDays) {
  const stock = num(row.stock)
  const unit = row.stock_unit
  const out = num(row.qty_sold) + num(row.qty_internal)
  const stockDays = num(row.days_with_stock)
  const outDays = num(row.out_days)
  const enough = stockDays >= MIN_STOCK_DAYS && outDays >= MIN_OUT_DAYS && out > 0
  const packFactor = row.purchase_unit ? positive(row.purchase_factor) : null
  const supplier = cleanName(row.last_supplier)
  const base = {
    id: row.product_id,
    name: row.name,
    stock,
    unit,
    outQty: out,
    internalQty: num(row.qty_internal),
    outDays,
    periodFrom: row.period_from || null,
    periodTo: row.period_to || null,
    pack: packFactor ? { unit: row.purchase_unit, factor: packFactor } : null,
    unitCost: estimateUnitCost(row),
    currency: row.currency || 'USD',
    supplier,
    supplierKey: supplier ? `s:${supplier.toLocaleLowerCase('es')}` : NO_SUPPLIER,
  }
  if (enough) {
    const need = (out * coverDays) / stockDays - stock
    const suggestedQty = need > 0 ? roundPurchase(need, unit, packFactor) : 0
    if (!(suggestedQty > 0)) return null
    const rate = out / stockDays
    return {
      ...base,
      group: 'buy',
      status: stock <= 0 ? 'out' : 'days',
      rate,
      daysLeft: Math.max(0, Math.floor(Number((stock / rate).toFixed(6)))),
      suggestedQty,
    }
  }
  const min = row.min_stock == null ? DEFAULT_MIN_STOCK : num(row.min_stock)
  if (stock <= 0 || stock <= min) {
    return { ...base, group: 'decide', status: stock <= 0 ? 'out' : 'low', rate: null, daysLeft: null, suggestedQty: null }
  }
  return { noData: true }
}

/** @returns {{items: object[], noDataCount: number}} `items` ya viene ordenado por urgencia. */
export function buildPurchaseList(rows, coverDays) {
  const days = normalizeCoverDays(coverDays)
  const all = (rows || []).map((r) => toItem(r, days)).filter(Boolean)
  const items = all.filter((i) => !i.noData)
  const rank = (i) => (i.group === 'decide' ? 1e9 + (i.status === 'out' ? 0 : 1) : i.daysLeft + (i.status === 'out' ? -1 : 0))
  items.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, 'es'))
  return { items, noDataCount: all.length - items.length }
}

/** Texto → cantidad. Vacío = 0 (fuera de la lista); NaN = no válida. */
export function parsePurchaseQty(text, unit) {
  const raw = String(text ?? '').trim().replace(',', '.')
  if (raw === '') return 0
  const pattern = isMeasureUnit(unit) ? /^\d+(\.\d{1,3})?$/ : /^\d+$/
  return pattern.test(raw) ? Number(raw) : NaN
}

/** Lo que la persona escribió, o lo sugerido si no tocó la línea. */
export function qtyTextFor(item, edits) {
  const edited = edits?.[item.id]
  if (edited !== undefined) return edited
  return item.suggestedQty == null ? '' : String(item.suggestedQty).replace('.', ',')
}

/** Líneas que entran en el pedido (cantidad válida y mayor que cero). */
export function linesToBuy(items, edits) {
  return (items || [])
    .map((item) => ({ item, qty: parsePurchaseQty(qtyTextFor(item, edits), item.unit) }))
    .filter((l) => l.qty > 0)
}

/** Total estimado por moneda (nunca se mezclan). */
export function totalsByCurrency(lines) {
  const map = new Map()
  let withoutCost = 0
  for (const { item, qty } of lines || []) {
    if (item.unitCost == null) { withoutCost += 1; continue }
    map.set(item.currency, (map.get(item.currency) || 0) + item.unitCost * qty)
  }
  const totals = [...map.entries()]
    .map(([currency, amount]) => ({ currency, amount: Math.round((amount + Number.EPSILON) * 100) / 100 }))
    .sort((a, b) => a.currency.localeCompare(b.currency))
  return { totals, withoutCost }
}

export function supplierOptions(items) {
  const map = new Map()
  for (const i of items || []) {
    const cur = map.get(i.supplierKey) || { value: i.supplierKey, label: i.supplier || 'Sin proveedor', count: 0 }
    cur.count += 1
    map.set(i.supplierKey, cur)
  }
  return [...map.values()].sort((a, b) => (
    (a.value === NO_SUPPLIER) - (b.value === NO_SUPPLIER) || a.label.localeCompare(b.label, 'es')
  ))
}

export function filterBySupplier(items, supplierKey) {
  if (!supplierKey || supplierKey === ALL_SUPPLIERS) return items || []
  return (items || []).filter((i) => i.supplierKey === supplierKey)
}

export function unitWord(qty, unit) {
  return qty === 1 ? stockUnitShort(unit) : stockUnitPlural(unit)
}

/** «20 cajas», «2 sacos (200 lb)» cuando son presentaciones completas. */
export function purchaseQtyLabel(item, qty) {
  const plain = `${fmt(qty)} ${unitWord(qty, item.unit)}`
  if (!item.pack) return plain
  const packs = Number((qty / item.pack.factor).toFixed(6))
  if (!Number.isInteger(packs) || packs < 1) return plain
  return `${fmt(packs)} ${unitWord(packs, item.pack.unit)} (${plain})`
}

export function cadenceText({ rate, unit }) {
  if (rate < 1 && !isMeasureUnit(unit)) {
    const every = Math.round(1 / rate)
    return every <= 1
      ? `Sale casi 1 ${stockUnitShort(unit)} al día`
      : `Sale 1 ${stockUnitShort(unit)} cada ${fmt(every)} días`
  }
  const shown = Number(rate.toFixed(rate < 1 ? 2 : 1))
  return `${shown === 1 ? 'Sale' : 'Salen'} ${fmt(shown)} ${unitWord(shown, unit)} al día`
}

/** Mensaje para WhatsApp: agrupado por proveedor y SIN costos. */
export function buildPurchaseMessage(lines, { dateLabel } = {}) {
  const items = (lines || []).map((l) => l.item)
  const blocks = supplierOptions(items).map((s) => {
    const own = (lines || [])
      .filter((l) => l.item.supplierKey === s.value)
      .sort((a, b) => a.item.name.localeCompare(b.item.name, 'es'))
      .map((l) => `• ${l.item.name}: ${purchaseQtyLabel(l.item, l.qty)}`)
    return [`*${s.label}*`, ...own].join('\n')
  })
  return [`*Lista de compra*${dateLabel ? ` · ${dateLabel}` : ''}`, ...blocks].join('\n\n')
}
