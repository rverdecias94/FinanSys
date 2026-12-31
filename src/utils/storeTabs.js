// Pestañas de Sitio Web. `?tab=` permite abrir directamente una (p. ej. desde una
// notificación de pedido nuevo → Pedidos).
//  - setup: asistente de 3 pasos; solo existe mientras la tienda no esté publicada.
//  - settings: ajustes (antes «config»; el valor viejo sigue funcionando).
//  - offers: ofertas y cupones (Élite), solo con la tienda ya publicada.
export const STORE_TABS = ['setup', 'orders', 'products', 'offers', 'settings']

// La tienda necesita asistente mientras no esté publicada o le falte el enlace.
export function isSetupPending(settings) {
  return !settings?.store_enabled || !settings?.catalog_slug
}

// Pestaña activa: la de la URL si es válida; si no, el asistente (tienda sin publicar)
// o Pedidos (lo que se consulta a diario). `setup` no existe con la tienda ya publicada.
// Plan Negocio (`limited`): solo Catálogo y Ajustes (cajas del Mostrador); por defecto, Catálogo.
export const LIMITED_STORE_TABS = ['products', 'settings']

export function resolveStoreTab(value, { setupPending = false, limited = false } = {}) {
  const tab = value === 'config' ? 'settings' : value
  if (limited) return LIMITED_STORE_TABS.includes(tab) ? tab : 'products'
  if (tab === 'setup') return setupPending ? 'setup' : 'orders'
  if (tab === 'offers' && setupPending) return 'setup'
  if (STORE_TABS.includes(tab)) return tab
  return setupPending ? 'setup' : 'orders'
}
