// Historial de ventas del Mostrador (Fase 3): agrupa las filas de `transactions`
// (source 'mostrador') en tickets por folio y arma el comprobante para reimprimir.
import { addToCurrencyMap, currencyEntries } from '@/utils/statsCommon'
import { buildReceipt } from '@/utils/posReceipt'

const soldAt = (tx) => tx?.details?.sold_at || tx?.date

/**
 * Agrupa las filas de ventas del Mostrador en tickets (un ticket = un folio).
 * Una venta cobrada en varias monedas tiene una fila por moneda con el mismo folio;
 * las líneas de cada moneda se toman de los `sale_items` de su fila. Las filas con
 * `status = 'void'` no suman en los totales y marcan la moneda como anulada.
 * Devuelve los tickets de más reciente a más antiguo.
 */
export function groupCounterSales(rows) {
  const byFolio = new Map()
  for (const tx of Array.isArray(rows) ? rows : []) {
    const key = tx.document_folio || `tx-${tx.id}`
    let t = byFolio.get(key)
    if (!t) {
      t = {
        key,
        folio: tx.document_folio || '',
        date: soldAt(tx),
        customer: tx.details?.customer_name || tx.details?.customer?.name || '',
        method: tx.details?.payment_method || 'cash',
        label: tx.details?.payment_label || '',
        payments: Array.isArray(tx.details?.payments) ? tx.details.payments : null,
        legs: [],
        lines: [],
        _totals: {},
      }
      byFolio.set(key, t)
    }
    t.legs.push({ id: tx.id, currency: tx.currency, status: tx.status })
    if (tx.status !== 'void') addToCurrencyMap(t._totals, tx.currency, tx.amount)
    for (const it of tx.sale_items || []) {
      const qty = Number(it.qty) || 0
      const unitPrice = Number(it.unit_price) || 0
      t.lines.push({
        name: it.products?.name || 'Producto',
        quantity: qty,
        stock_unit: it.products?.stock_unit || 'unit',
        unit_price: unitPrice,
        currency: tx.currency,
        amount: qty * unitPrice,
      })
    }
  }
  return [...byFolio.values()]
    .map((t) => ({
      key: t.key,
      folio: t.folio,
      date: t.date,
      customer: t.customer,
      method: t.method,
      label: t.label,
      payments: t.payments,
      lines: t.lines,
      totals: currencyEntries(t._totals).map(({ currency, value }) => ({ currency, amount: value })),
      // Anulada solo si TODAS sus monedas están anuladas (anular una moneda no anula el resto).
      voided: t.legs.length > 0 && t.legs.every((l) => l.status === 'void'),
      // Ids de las filas aún vivas: anular recorre una por moneda (reverse_sale anula toda la moneda).
      activeLegIds: t.legs.filter((l) => l.status !== 'void').map((l) => l.id),
    }))
    .sort((a, b) => new Date(b.date) - new Date(a.date))
}

// --- Filtro por fecha (todo en fecha LOCAL del dispositivo, Cuba UTC-5) ---
const startOfDay = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x }
const endOfDay = (d) => { const x = new Date(d); x.setHours(23, 59, 59, 999); return x }
// Lunes como primer día de la semana.
const startOfWeek = (d) => { const x = startOfDay(d); const dow = (x.getDay() + 6) % 7; x.setDate(x.getDate() - dow); return x }
const startOfMonth = (d) => { const x = startOfDay(d); x.setDate(1); return x }
const parseLocalDate = (s) => { const [y, m, d] = String(s).split('-').map(Number); return new Date(y, (m || 1) - 1, d || 1) }

export const SALE_PERIODS = [
  { key: 'day', label: 'Hoy' },
  { key: 'week', label: 'Semana' },
  { key: 'month', label: 'Mes' },
  { key: 'range', label: 'Rango' },
  { key: 'all', label: 'Todo' },
]

/**
 * ¿La fecha del ticket cae dentro del periodo elegido?
 * - day/week/month: desde el inicio de hoy / la semana (lunes) / el mes hasta ahora.
 * - range: entre `range.from` y `range.to` ('YYYY-MM-DD', inclusive, fecha local).
 * - all: siempre.
 */
export function withinSalePeriod(dateValue, period = 'all', range = null, now = new Date()) {
  if (!period || period === 'all') return true
  const t = dateValue ? new Date(dateValue) : null
  if (!t || Number.isNaN(t.getTime())) return false
  if (period === 'day') return t >= startOfDay(now)
  if (period === 'week') return t >= startOfWeek(now)
  if (period === 'month') return t >= startOfMonth(now)
  if (period === 'range') {
    const from = range?.from ? startOfDay(parseLocalDate(range.from)) : null
    const to = range?.to ? endOfDay(parseLocalDate(range.to)) : null
    if (from && t < from) return false
    if (to && t > to) return false
    return true
  }
  return true
}

/** Arma el modelo de comprobante (posReceipt) a partir de un ticket del historial. */
export function buildSaleReceipt(ticket, { businessName, storeWhatsapp = '' } = {}) {
  return buildReceipt({
    folio: ticket.folio,
    lines: ticket.lines,
    totals: ticket.totals,
    paid: null,
    method: ticket.method,
    label: ticket.label,
    customer: ticket.customer ? { name: ticket.customer } : null,
    note: '',
    businessName,
    storeWhatsapp,
    date: ticket.date ? new Date(ticket.date) : new Date(),
    payments: ticket.payments,
  })
}
