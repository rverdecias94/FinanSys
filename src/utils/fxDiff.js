/**
 * Diferencia de cambio realizada (A.2).
 *
 * Modelo: `fx_units_per_base` = cuántas unidades de la moneda equivalen a 1 unidad de la moneda base.
 * Ej. base=USD, CUP: units_per_base=420 → 420 CUP = 1 USD.
 * Para convertir: amount_in_currency / units_per_base = amount_in_base.
 *
 * La diferencia de cambio (en moneda base) sobre un pago parcial:
 *   diff = paidAmount / paymentRate - paidAmount / invoiceRate
 * Si diff > 0 → ganancia (ingreso). Si diff < 0 → pérdida (gasto).
 */

/**
 * @param {number} paidAmount  Monto cobrado en la moneda de la transacción.
 * @param {number} invoiceRate fx_units_per_base en el momento de registrar la deuda.
 * @param {number} paymentRate fx_units_per_base en el momento del cobro.
 * @returns {{ diff: number, type: 'income'|'expense'|null, amountBase: number }}
 */
export function calcFxDiff(paidAmount, invoiceRate, paymentRate) {
  const paid = Number(paidAmount)
  const inv = Number(invoiceRate)
  const pay = Number(paymentRate)

  if (!Number.isFinite(paid) || paid <= 0) return { diff: 0, type: null, amountBase: 0 }
  if (!Number.isFinite(inv) || inv <= 0 || !Number.isFinite(pay) || pay <= 0) {
    return { diff: 0, type: null, amountBase: 0 }
  }

  // Redondear a 4 decimales para evitar floating point noise
  const baseAtPayment = paid / pay
  const baseAtInvoice = paid / inv
  const diff = Math.round((baseAtPayment - baseAtInvoice) * 1000) / 1000

  if (Math.abs(diff) < 0.001) return { diff: 0, type: null, amountBase: 0 }

  return {
    diff,
    type: diff > 0 ? 'income' : 'expense',
    amountBase: Math.abs(diff),
  }
}

/** ¿Tiene sentido calcular diferencia de cambio para esta transacción? */
export function txHasFxDiff(tx, baseCurrencyCode) {
  if (!tx || !baseCurrencyCode) return false
  if (!tx.fx_units_per_base) return false
  if (String(tx.currency).toUpperCase() === String(baseCurrencyCode).toUpperCase()) return false
  return true
}
