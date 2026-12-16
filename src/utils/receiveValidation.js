// Validación de «Recibir mercancía» (criterio Odoo: una recepción = al menos una línea
// con producto y cantidad; el proveedor es opcional salvo que se indique documento).
// Además, el costo es obligatorio por línea: una entrada sin costo no diluye el costo
// promedio (ECO-14). Costo 0 solo si se marca «regalo o donación».

const num = (v) => (v === '' || v == null ? NaN : Number(String(v).replace(',', '.')))

/** Errores de una línea: { product, qty, cost } (null = sin error). */
export function validateReceiveLine(l) {
  const product = l.mode === 'new'
    ? (l.new_name.trim() ? null : 'Escribe el nombre del producto nuevo')
    : (l.product_id ? null : 'Elige un producto')
  const q = num(l.qty)
  const qty = Number.isFinite(q) && q > 0 ? null : 'La cantidad recibida debe ser mayor que cero'
  let cost = null
  if (!l.gift) {
    const c = num(l.unit_cost)
    if (!Number.isFinite(c)) cost = 'Indica el costo (si fue un regalo, márcalo abajo)'
    else if (c < 0) cost = 'El costo no puede ser negativo'
    else if (c === 0) cost = 'Con costo 0 marca «Es un regalo o donación»'
  }
  return { product, qty, cost }
}

/** Proveedor y número de documento van juntos. */
export function validateReceiveHeader({ partner_name, source_ref }) {
  const hasPartner = !!partner_name.trim()
  const hasRef = !!source_ref.trim()
  return {
    partner: hasRef && !hasPartner ? 'Indica el proveedor del documento' : null,
    ref: hasPartner && !hasRef ? 'Indica el número del documento del proveedor' : null,
  }
}
