import { format } from 'date-fns'

/**
 * Formateo determinista para los informes de GESTIA (sección Reportes).
 *
 * Por qué existe: `Intl.NumberFormat` con `style:'currency'` coloca el código o el
 * símbolo según el locale/ICU (y varía entre Node y el navegador): es-ES da «2.000,50 US$»
 * para USD pero «2.000,50 CUP» para CUP; es-CU da «USD 2.000,50» (código delante). Para
 * cumplir SIEMPRE la regla dura del producto (CLAUDE.md §8 — el CÓDIGO va al final, punto
 * de miles / coma decimal: «2.000,00 CUP») formateamos el NÚMERO y añadimos el código a
 * mano, sin depender de la colocación del locale.
 *
 * Locale `de-DE`: tiene los MISMOS separadores que el español (punto de miles, coma
 * decimal) pero agrupa desde el millar, así que 2000 → «2.000,00», como pide el ejemplo
 * de la regla. Con `es-ES` el número de 4 cifras sale «2000,00» (la RAE omite el separador
 * en 4 dígitos), lo que dentro de un informe choca con «256.906,32» y se ve inconsistente.
 *
 * TODAS las cifras del informe (dinero, cantidades, porcentajes, ratios, costos) pasan por
 * aquí para que el documento tenga un único signo decimal. No mezclar monedas: el importe
 * siempre va con su código.
 */

const NUMBER_FORMATTER = new Intl.NumberFormat('de-DE', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})

const QTY_FORMATTER = new Intl.NumberFormat('de-DE', {
  maximumFractionDigits: 3,
})

// Costo unitario: 2 a 4 decimales (los costos pueden ser sub-céntimo), nunca el float
// crudo de la BD («307,6923076923077»). Sin código: el llamador lo añade aparte.
const COST_FORMATTER = new Intl.NumberFormat('de-DE', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 4,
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

/** Costo unitario sin código (el código de moneda lo añade el llamador): 2–4 decimales. */
export function formatReportCost(value) {
  const n = Number(value)
  const safe = Number.isFinite(n) ? n : 0
  return COST_FORMATTER.format(safe)
}

/**
 * Porcentaje con coma decimal (es/de): «14,8%». Toma el número YA en porcentaje (14.8),
 * no una fracción. Así los % no salen con punto mientras el dinero usa coma.
 */
export function formatReportPercent(value, decimals = 1) {
  const n = Number(value)
  const safe = Number.isFinite(n) ? n : 0
  const nf = new Intl.NumberFormat('de-DE', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })
  return `${nf.format(safe)}%`
}

/** Ratio «x» con coma decimal: «1,17x». */
export function formatReportRatio(value, decimals = 2) {
  const n = Number(value)
  const safe = Number.isFinite(n) ? n : 0
  const nf = new Intl.NumberFormat('de-DE', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })
  return `${nf.format(safe)}x`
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
