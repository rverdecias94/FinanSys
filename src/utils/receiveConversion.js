// Conversión al recibir: la mercancía llega en una presentación (saco, caja…)
// pero el producto se cuenta y se vende en su unidad base (lb, unidad…).
// Stock, costo y movimientos SIEMPRE se guardan en la unidad base; la
// presentación solo existe en la pantalla de Recibir. Único punto de conversión.

const MAX_DECIMALS_QTY = 3

function toNum(v) {
  if (v == null || (typeof v === 'string' && v.trim() === '')) return null
  const n = Number(String(v).replace(',', '.'))
  return Number.isFinite(n) ? n : null
}

const roundTo = (n, d) => {
  const f = 10 ** d
  return Math.round((n + Number.EPSILON) * f) / f
}

/** Factor válido (> 0) o null. */
export function parseFactor(raw) {
  const n = toNum(raw)
  return n != null && n > 0 ? n : null
}

/**
 * Convierte una línea de recepción de la presentación a la unidad base.
 * - qty y qtyDocumented se multiplican por el factor (hasta 3 decimales).
 * - unitCost (costo por presentación) se DIVIDE entre el factor y NO se redondea
 *   (el costo se guarda sin escala; redondearlo distorsiona el costo promedio).
 * Sin factor (o 1) devuelve los valores tal cual.
 */
export function convertReceiptLine({ qty, unitCost, qtyDocumented, factor }) {
  const f = parseFactor(factor) ?? 1
  const q = toNum(qty)
  const c = toNum(unitCost)
  const d = toNum(qtyDocumented)
  return {
    qty: q == null ? null : roundTo(q * f, MAX_DECIMALS_QTY),
    unitCost: c == null ? null : c / f,
    qtyDocumented: d == null ? null : roundTo(d * f, MAX_DECIMALS_QTY),
    factor: f,
  }
}

/** «5 sacos × 100 lb = 500 lb» para mostrar en vivo. */
export function describeConversion({ qty, factor, packPlural, basePlural }) {
  const f = parseFactor(factor)
  const q = toNum(qty)
  if (f == null || q == null || q <= 0) return ''
  const total = roundTo(q * f, MAX_DECIMALS_QTY)
  return `${q} ${packPlural} × ${f} ${basePlural} = ${total} ${basePlural}`
}
