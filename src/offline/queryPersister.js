import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister'
import { get, set, del } from 'idb-keyval'

// Capa B (offline): persiste la caché de React Query en IndexedDB para poder VER
// los datos ya cargados sin conexión tras recargar la app.
// Ver docs/PLAN_OFFLINE_PWA.md.
const IDB_KEY = 'gestia-react-query-cache'

export const queryPersister = createAsyncStoragePersister({
  key: IDB_KEY,
  // Más frecuente: al cortar red justo tras cargar, la copia ya suele estar en IDB.
  throttleTime: 500,
  storage: {
    getItem: (key) => get(key),
    setItem: (key, value) => set(key, value),
    removeItem: (key) => del(key),
  },
})

// Versión de la caché persistida. SUBIR este valor si cambia la FORMA de los datos
// de alguna query (invalida la caché vieja y evita rehidratar estructuras incompatibles).
// v3: dateKey estable en Finanzas (sin label) + defaults de lectura offline.
// v4: purga cachés con consultas infinitas ('rl-infinite') sin `pages` ({data,count}
//     sembrado por error) que hacían caer Finanzas con «Algo salió mal».
// v5: el panel/Finanzas/Reportes ya no cuentan las categorías mecánicas de divisa
//     («Cambio de moneda», «Diferencia de cambio»); invalida la caché que aún las incluía.
// v6: purga listados de ['contacts'] cacheados que podían traer empleados mezclados
//     (los empleados solo viven en Personal) y sin website/address.
// v7: el listado de productos y el contexto del Mostrador cambian de forma
//     (cupo de venta al cliente `sale_quota`; `stock` del Mostrador = stock ofrecido).
// v9: se purga un `['prepared-support']` = false que quedó guardado antes de aplicar la
//     migración de elaborados (ese «no» se rehidrataba y ocultaba la función para siempre).
// v12: el Radar de caja (['cash-radar']) cambia de forma: la serie ahora lleva
//      `committed`/`expected` y campos de ventas típicas/meta; invalida la caché vieja.
export const CACHE_BUSTER = 'gestia-rq-v12'

// Queries que se vuelven a consultar siempre al abrir la app (nunca rehidratar su valor).
// 'store-quote': cotización de la tienda con cupón; 'purchase-rows': páginas de «Qué comprar»
// (ambas se recalculan). 'customers': datos personales de compradores, no se dejan en el dispositivo.
// 'my-sessions'/'security-settings'/'admin-sessions'…: estado de sesiones y cupos, siempre fresco.
const NEVER_PERSIST = new Set([
  'prepared-support', 'store-quote', 'purchase-rows', 'customers', 'loyalty-customers', 'profit-stats', 'profit-rates',
  'my-sessions', 'my-sessions-list', 'security-settings',
  'admin-security-settings', 'admin-sessions', 'admin-sessions-list',
])

/**
 * ¿Es seguro persistir esta query? Solo si terminó bien y, si es un listado infinito,
 * sus datos tienen la forma { pages: [], pageParams: [] } (si no, rehidratarla rompe la app).
 */
export function shouldPersistQuery(query) {
  if (query.state.status !== 'success') return false
  const key = query.queryKey
  if (Array.isArray(key) && NEVER_PERSIST.has(key[0])) return false
  if (Array.isArray(key) && key.includes('rl-infinite')) {
    return Array.isArray(query.state.data?.pages)
  }
  return true
}

// Cuánto tiempo se considera válida la caché persistida (y cuánto sobrevive en
// memoria: gcTime). 7 días: suficiente para trabajar offline varios días.
export const CACHE_MAX_AGE = 1000 * 60 * 60 * 24 * 7
