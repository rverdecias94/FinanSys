// Pestañas de Mi Tienda. `?tab=` permite abrir directamente una (p. ej. desde una
// notificación de pedido nuevo → Pedidos).
export const STORE_TABS = ['config', 'orders', 'products', 'stats']

export function resolveStoreTab(value) {
  return STORE_TABS.includes(value) ? value : 'config'
}
