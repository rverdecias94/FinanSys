// Cobro por moneda en la tienda web (F3b). Cada moneda del carrito se paga en su propia moneda:
// efectivo al recibir o transferencia con SU comprobante. No hay pago cruzado entre monedas.

export const PAY_CASH = 'cash'
export const PAY_TRANSFER = 'transfer'

/** Monedas del carrito (orden estable) a partir de los totales por moneda. */
export function cartCurrencies(totals = []) {
  return [...new Set((totals || []).map((t) => String(t.currency || '').toUpperCase()).filter(Boolean))]
}

/** Método elegido para una moneda (por defecto efectivo). */
export function methodFor(methods, currency) {
  return methods?.[currency] === PAY_TRANSFER ? PAY_TRANSFER : PAY_CASH
}

/** Monedas que se pagan por transferencia y, por tanto, exigen foto del comprobante. */
export function transferCurrencies(currencies, methods) {
  return currencies.filter((c) => methodFor(methods, c) === PAY_TRANSFER)
}

/** Falta algún comprobante entre las monedas en transferencia. */
export function missingProofCurrencies(currencies, methods, proofs) {
  return transferCurrencies(currencies, methods).filter((c) => !proofs?.[c])
}

/**
 * Qué se manda a la RPC.
 *  · Una sola moneda (o varias todas en efectivo): el formato de siempre (`legacy`), que funciona
 *    aunque la migración F3b no esté aplicada.
 *  · Varias monedas con alguna transferencia: `payments` por moneda, cada transferencia con su URL.
 */
export function buildOrderPayment(currencies, methods, proofUrls) {
  const transfers = transferCurrencies(currencies, methods)
  if (!transfers.length) return { payments: null, paymentMethod: null, paymentProofUrl: null }
  if (currencies.length === 1) {
    return { payments: null, paymentMethod: PAY_TRANSFER, paymentProofUrl: proofUrls?.[currencies[0]] ?? null }
  }
  return {
    payments: currencies.map((currency) => {
      const method = methodFor(methods, currency)
      return method === PAY_TRANSFER
        ? { currency, method, proof_url: proofUrls?.[currency] ?? null }
        : { currency, method }
    }),
    paymentMethod: null,
    paymentProofUrl: null,
  }
}

/**
 * Cobros de un pedido ya guardado: [{ currency|null, method, proofUrl|null }].
 * Pedidos anteriores a F3b (sin `payments`) usan payment_method / payment_proof_url para todo el pedido.
 */
export function orderPaymentEntries(order) {
  const list = Array.isArray(order?.payments) ? order.payments : null
  if (list?.length) {
    return list.map((p) => ({
      currency: p.currency || null,
      method: p.method === PAY_TRANSFER ? PAY_TRANSFER : PAY_CASH,
      proofUrl: p.proof_url || null,
    }))
  }
  if (order?.payment_method === PAY_TRANSFER) {
    return [{ currency: null, method: PAY_TRANSFER, proofUrl: order.payment_proof_url || null }]
  }
  return []
}

/** El pedido tiene al menos un cobro por transferencia. */
export function hasTransferPayment(order) {
  return orderPaymentEntries(order).some((p) => p.method === PAY_TRANSFER)
}

/** Texto legible de los cobros por moneda: «CUP: Transferencia · USD: Efectivo». */
export function describePaymentPlan(entries) {
  return entries
    .map((p) => `${p.currency ? `${p.currency}: ` : ''}${p.method === PAY_TRANSFER ? 'Transferencia' : 'Efectivo'}`)
    .join(' · ')
}

/** Líneas para el mensaje de WhatsApp del cliente. */
export function paymentWhatsappLines(snapshotPayment) {
  const entries = snapshotPayment?.entries || []
  const transfers = entries.filter((e) => e.method === PAY_TRANSFER)
  if (!transfers.length) return []
  if (entries.length === 1) {
    return [`Pago: Transferencia (comprobante: ${transfers[0].proofUrl})`]
  }
  const lines = [`Pago por moneda: ${describePaymentPlan(entries)}`]
  transfers.forEach((e) => {
    lines.push(`Comprobante${e.currency ? ` ${e.currency}` : ''}: ${e.proofUrl}`)
  })
  return lines
}
