// F5·A — Mensajería «de paso» de un pedido de tienda. Lógica pura (sin Supabase ni React).
// Dinero de paso = ni ingreso ni gasto: se cobra al cliente y se entrega al mensajero. Las dos filas
// ('in' / 'out') viven en `transactions` con la categoría mecánica de `PASS_THROUGH_CATEGORY`.

export const PASS_THROUGH_CATEGORY = 'Mensajería (de paso)'

/** ¿Se puede registrar mensajería? Solo pedidos ACEPTADOS con entrega por mensajería. */
export function canRegisterCourier(order) {
  return Boolean(order && order.status === 'accepted' && order.delivery_method === 'shipping')
}

/** Monto sugerido: la tarifa congelada en el pedido (si la hay) como texto editable. */
export function suggestedCourierAmount(order) {
  const fee = Number(order?.shipping_fee)
  return Number.isFinite(fee) && fee > 0 ? String(Number(fee.toFixed(2))) : ''
}

/** Importe tecleado → número con 2 decimales, o null si no es válido (> 0). Acepta coma o punto. */
export function parseCourierAmount(text) {
  const t = String(text ?? '').trim().replace(',', '.')
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(t)) return null
  const n = Number(t)
  return n > 0 ? n : null
}

/**
 * Cajas para elegir: las de la moneda de la tarifa primero (si se conoce), luego el resto,
 * ordenadas por moneda y nombre.
 */
export function courierAccountOptions(accounts = [], preferredCurrency = null) {
  const pref = (preferredCurrency || '').toUpperCase()
  return [...accounts].sort((a, b) => {
    const pa = pref && a.currency_code === pref ? 0 : 1
    const pb = pref && b.currency_code === pref ? 0 : 1
    return pa - pb
      || String(a.currency_code).localeCompare(String(b.currency_code))
      || String(a.name).localeCompare(String(b.name))
  })
}

/** Resume las filas de un pedido: { collected, paid, pending } con {amount, currency, accountId} | null. */
export function courierSummary(rows = []) {
  const pick = (type) => {
    const r = rows.find((x) => x.type === type)
    return r ? { amount: Number(r.amount), currency: r.currency, accountId: r.account_id ?? null } : null
  }
  const collected = pick('income')
  const paid = pick('expense')
  // Lo que el negocio aún tiene del mensajero (cobrado − pagado) solo es comparable en la misma moneda.
  const pending = collected && !paid ? collected : null
  const diff = collected && paid && collected.currency === paid.currency
    ? Number((collected.amount - paid.amount).toFixed(2))
    : null
  return { collected, paid, pending, diff }
}
