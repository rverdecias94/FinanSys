// Mostrador offline (Fase 5): efectos locales de una venta en cola. Sin red no se puede
// validar el stock en el servidor, así que el catálogo en caché se descuenta aquí para que el
// cajero no venda dos veces lo mismo; al sincronizar, el refetch de `pos-context` trae lo real.

import { formatLineQty } from '@/utils/posTicket'

/** Resumen legible de la venta, viaja en las variables para poder explicar un fallo al sincronizar. */
export function buildPosSaleSummary(lines = [], totals = []) {
  const items = lines.map((l) => `${formatLineQty(l)} × ${l.name}`).join(', ')
  const total = totals.map((t) => `${Number(t.amount).toFixed(2)} ${t.currency}`).join(' + ')
  return total ? `${items} (${total})` : items
}

/** Texto corto de una venta en cola (para avisos). */
export function describePosSale(vars) {
  if (vars?.summary) return vars.summary
  const n = Array.isArray(vars?.items) ? vars.items.length : 0
  return n === 1 ? 'Venta de 1 producto' : `Venta de ${n} productos`
}

/**
 * Descuenta del catálogo en caché (`['pos-context', businessId]`) lo vendido sin conexión.
 * Devuelve true si tocó la caché.
 */
export function applyOptimisticPosStock(queryClient, businessId, items = []) {
  const key = ['pos-context', businessId]
  const current = queryClient.getQueryData(key)
  if (!current || !Array.isArray(current.products)) return false
  const sold = new Map()
  for (const it of items) {
    sold.set(String(it.product_id), (sold.get(String(it.product_id)) || 0) + Number(it.quantity || 0))
  }
  queryClient.setQueryData(key, {
    ...current,
    products: current.products.map((p) => {
      const qty = sold.get(String(p.id))
      if (!qty) return p
      return { ...p, stock: Math.max(0, Number(p.stock || 0) - qty) }
    }),
  })
  return true
}
