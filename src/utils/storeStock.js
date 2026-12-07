// Disponibilidad de la tienda pública (lógica pura, sin React).
//
// El servidor (get_store) publica por producto la disponibilidad REAL
// (stock − unidades reservadas por pedidos pendientes) sin exponer el stock:
//   · sold_out       → agotado
//   · low_stock_qty  → lo que queda, solo cuando es poco (para «Quedan N»)
//   · max_qty        → tope de compra = LEAST(disponible, 99)
// Compatibilidad: si el payload es antiguo (sin max_qty) se cae en
// low_stock_qty y, en su defecto, en el tope general.

export const MAX_ORDER_QTY = 99

// Cantidad máxima que se puede pedir de un producto (0 = agotado).
export function productMaxQty(product) {
  if (!product || product.sold_out) return 0
  const fromServer = product.max_qty != null ? Number(product.max_qty) : null
  const fromLow = product.low_stock_qty != null ? Number(product.low_stock_qty) : null
  const raw = Number.isFinite(fromServer) ? fromServer : (Number.isFinite(fromLow) ? fromLow : MAX_ORDER_QTY)
  return Math.max(0, Math.min(raw, MAX_ORDER_QTY))
}

// ¿Queda poco? (el servidor solo manda low_stock_qty cuando es así)
export function lowStockQty(product) {
  if (!product || product.sold_out || product.low_stock_qty == null) return null
  const n = Number(product.low_stock_qty)
  return Number.isFinite(n) && n > 0 ? n : null
}

// ¿Ya se pidió todo lo disponible? Solo cuando el tope es real (< tope general).
export function isAtMax(product, quantity) {
  const max = productMaxQty(product)
  return max > 0 && max < MAX_ORDER_QTY && Number(quantity) >= max
}

// Recorta el carrito a lo disponible tras refrescar la tienda.
// cart: { [productId]: cantidad }. Devuelve el carrito nuevo y los cambios.
export function reconcileCart(cart, products) {
  const byId = new Map((products || []).map((p) => [String(p.id), p]))
  const next = {}
  const changes = []
  for (const [id, rawQty] of Object.entries(cart || {})) {
    const qty = Number(rawQty)
    if (!Number.isFinite(qty) || qty <= 0) continue
    const product = byId.get(String(id))
    const max = productMaxQty(product)
    if (!product || max <= 0) {
      changes.push({ id, name: product?.name || 'Un producto', kind: 'removed', from: qty, to: 0 })
    } else if (qty > max) {
      next[id] = max
      changes.push({ id, name: product.name, kind: 'reduced', from: qty, to: max })
    } else {
      next[id] = qty
    }
  }
  return { cart: next, changes }
}

// Texto claro para el cliente final sobre lo que se ajustó en su carrito.
export function describeCartChanges(changes) {
  if (!changes?.length) return ''
  const parts = changes.map((c) => (
    c.kind === 'removed'
      ? `${c.name} ya no está disponible y se quitó`
      : `de ${c.name} solo quedan ${c.to}`
  ))
  return `Ajustamos tu carrito: ${parts.join('; ')}.`
}

// Los errores de negocio de la RPC (P0001 / 22023) ya vienen en español y
// pensados para el cliente final: se muestran tal cual. El resto, genérico.
export function storeOrderErrorMessage(error, fallback) {
  const code = error?.code
  if ((code === 'P0001' || code === '22023') && error?.message) return error.message
  return typeof fallback === 'function' ? fallback(error) : (fallback || 'No se pudo enviar el pedido.')
}
