/** Una venta de almacén se puede anular solo si ya está guardada, el período sigue abierto y hay red. */
export function canVoidSale(tx, { periodLocked = false, online = true } = {}) {
  if (!tx?.details?.sale) return false
  if (tx.status === 'void' || tx.details?.reversed === true) return false
  if (tx.id == null || String(tx.id).startsWith('pending-')) return false
  if (periodLocked) return false
  if (!online) return false
  return true
}
