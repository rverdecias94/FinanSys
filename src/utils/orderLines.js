// Importes de las líneas de un pedido web. Neto de una línea = cantidad × precio − parte del cupón
// (`discount`). Los pedidos anteriores a ofertas/cupones no traen `discount`: cuenta como 0.
// El total de cada moneda se redondea UNA sola vez, igual que en el servidor.

const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100

const rawNet = (item) => (Number(item?.quantity) || 0) * (Number(item?.unit_price) || 0) - (Number(item?.discount) || 0)

/** Importe neto de una línea (para mostrarlo). Para sumar, usa `netTotals`. */
export function lineNet(item) {
  return round2(rawNet(item))
}

function sumBy(items, valueOf) {
  const totals = new Map()
  for (const item of items || []) {
    const currency = item.currency || 'USD'
    totals.set(currency, (totals.get(currency) || 0) + valueOf(item))
  }
  return [...totals.entries()].map(([currency, amount]) => ({ currency, amount: round2(amount) }))
}

/** Total neto por moneda: [{ currency, amount }]. Nunca mezcla monedas. */
export function netTotals(items) {
  return sumBy(items, rawNet)
}

/** Descuento del cupón por moneda (solo las monedas que lo tienen). */
export function orderDiscounts(items) {
  return sumBy(items, (item) => Number(item.discount) || 0).filter((d) => d.amount > 0)
}
