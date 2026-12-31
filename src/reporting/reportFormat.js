import { format } from 'date-fns'

/**
 * Formateo determinista para los informes de GESTIA (sección Reportes).
 *
 * Por qué existe: `Intl.NumberFormat` con `style:'currency'` coloca el código o el
 * símbolo según el locale/ICU (y varía entre Node y el navegador): es-ES da «2.000,50 US$»
 * para USD pero «2.000,50 CUP» para CUP; es-CU da «USD 2.000,50» (código delante). Para
 * cumplir SIEMPRE la regla dura del producto (CLAUDE.md §8 — el CÓDIGO va al final, punto
 * de miles / coma decimal: «2.000,00 CUP») formateamos el NÚMERO con es-ES (decimal) y
 * anteponemos/append el código a mano, sin depender de la colocación del locale.
 *
 * Úsalo en TODOS los caminos de informe (narrativo, PDF/Excel rápido, DOCX, preview) para
 * que las cifras se lean igual que en el resto de la app. No mezclar monedas: el importe
 * siempre va con su código.
 */

const NUMBER_FORMATTER = new Intl.NumberFormat('es-ES', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})

const QTY_FORMATTER = new Intl.NumberFormat('es-ES', {
  maximumFractionDigits: 3,
})

/**
 * Importe con el código de moneda SIEMPRE al final: «2.000,00 CUP».
 * @param {number|string} amount
 * @param {string} [currency] - código ISO/3 letras; si falta, solo el número.
 * @returns {string}
 */
export function formatReportMoney(amount, currency) {
  const value = Number(amount)
  const safe = Number.isFinite(value) ? value : 0
  const number = NUMBER_FORMATTER.format(safe)
  const code = currency ? String(currency).toUpperCase().trim() : ''
  return code ? `${number} ${code}` : number
}

/**
 * Cantidad (stock, movimientos): hasta 3 decimales para unidades a granel (kg/lb/litro),
 * sin decimales forzados para unidades enteras. No lleva moneda.
 */
export function formatReportQty(qty) {
  const value = Number(qty)
  const safe = Number.isFinite(value) ? value : 0
  return QTY_FORMATTER.format(safe)
}

/** Fecha corta local es (dd/MM/yyyy), estable entre entornos. '' si no es fecha. */
export function formatReportDate(value) {
  if (!value) return ''
  try {
    return format(new Date(value), 'dd/MM/yyyy')
  } catch {
    return ''
  }
}

/** Fecha y hora local es (dd/MM/yyyy HH:mm), estable entre entornos. */
export function formatReportDateTime(value) {
  if (!value) return ''
  try {
    return format(new Date(value), 'dd/MM/yyyy HH:mm')
  } catch {
    return ''
  }
}

/**
 * Traduce el estado crudo de `transactions.status` (BD, en inglés) a español, para no
 * pintar nunca «pending»/«partial» en un documento entregable (CLAUDE.md §8).
 * @param {string} status
 */
export function translateTxStatus(status) {
  const key = String(status ?? '').toLowerCase().trim()
  const MAP = {
    paid: 'Cobrado/Pagado',
    partial: 'Parcial',
    pending: 'Pendiente',
    void: 'Anulado',
    voided: 'Anulado',
    cancelled: 'Anulado',
    canceled: 'Anulado',
    sin_estado: 'Sin estado',
    '': 'Sin estado',
  }
  return MAP[key] || status
}
