// Ancho del sidebar de escritorio: porcentaje de la ventana, ajustable por el usuario.
export const SIDEBAR_PCT_MIN = 20
export const SIDEBAR_PCT_MAX = 30
export const SIDEBAR_PCT_DEFAULT = 20
export const SIDEBAR_MIN_PX = 240
export const SIDEBAR_WIDTH_KEY = 'gestia:sidebar-width-pct'

export function clampSidebarPct(value) {
  const n = Number(value)
  if (!Number.isFinite(n)) return SIDEBAR_PCT_DEFAULT
  return Math.min(SIDEBAR_PCT_MAX, Math.max(SIDEBAR_PCT_MIN, Math.round(n * 10) / 10))
}

/** Porcentaje que corresponde a una posición X del puntero en una ventana de ancho `viewport`. */
export function pctFromPointer(clientX, viewport) {
  if (!viewport) return SIDEBAR_PCT_DEFAULT
  return clampSidebarPct((clientX / viewport) * 100)
}

export function readSidebarPct() {
  try {
    const raw = localStorage.getItem(SIDEBAR_WIDTH_KEY)
    return raw == null ? SIDEBAR_PCT_DEFAULT : clampSidebarPct(raw)
  } catch {
    return SIDEBAR_PCT_DEFAULT
  }
}

// El contenido nunca queda por debajo de este ancho por culpa del sidebar ensanchado.
export const CONTENT_MIN_PX = 880

/**
 * Valor CSS de la columna: mínimo 240 px (no cortar el menú) y, si la ventana es justa,
 * el ensanche se detiene para que el contenido conserve al menos 880 px.
 */
export function sidebarColumnWidth(pct) {
  return `max(${SIDEBAR_MIN_PX}px, min(${clampSidebarPct(pct)}vw, calc(100vw - ${CONTENT_MIN_PX}px)))`
}
