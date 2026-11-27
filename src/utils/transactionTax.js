/** Redondeo monetario a 2 decimales. */
export function roundMoney(n) {
  return Math.round((Number(n) || 0) * 100) / 100
}

/** Impuesto = base × tasa% (0 si base o tasa ≤ 0). */
export function computeTaxAmount(base, ratePct) {
  const b = Number(base) || 0
  const r = Number(ratePct) || 0
  if (b <= 0 || r <= 0) return 0
  return roundMoney((b * r) / 100)
}

/**
 * Persistir: amount = total (base+impuesto); tax_* desglose.
 * Con tasa 0 queda idéntico a “solo monto”.
 */
export function buildTaxPersist({ baseAmount, taxRate }) {
  const rate = Math.max(0, Number(taxRate) || 0)
  const base = roundMoney(baseAmount)
  const taxAmount = computeTaxAmount(base, rate)
  return {
    tax_rate: rate,
    tax_amount: taxAmount,
    amount: roundMoney(base + taxAmount),
  }
}

/** Base editable a partir de fila guardada (amount = total). */
export function baseAmountFromTransaction(tx) {
  const total = Number(tx?.amount) || 0
  const tax = Number(tx?.tax_amount) || 0
  if (tax > 0 && tax <= total) return roundMoney(total - tax)
  return roundMoney(total)
}

export function taxBreakdownFromForm({ baseAmount, taxRate }) {
  const { tax_rate, tax_amount, amount } = buildTaxPersist({ baseAmount, taxRate })
  return {
    base: roundMoney(baseAmount),
    taxRate: tax_rate,
    taxAmount: tax_amount,
    total: amount,
  }
}
