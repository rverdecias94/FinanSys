const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR

/** Última actividad de una sesión: «Activo ahora» (< 2 min), «Hace N min|h|d». */
export function sessionLastSeen(iso, now = Date.now()) {
  const seen = Date.parse(iso)
  if (Number.isNaN(seen)) return ''
  const ago = now - seen
  if (ago < 2 * MIN) return 'Activo ahora'
  if (ago < HOUR) return `Hace ${Math.floor(ago / MIN)} min`
  if (ago < DAY) return `Hace ${Math.floor(ago / HOUR)} h`
  return `Hace ${Math.floor(ago / DAY)} d`
}

/**
 * Fecha y hora local en que se conectó el dispositivo (created_at), p. ej. «30 dic 2026, 14:30».
 * Distingue equipos con la misma etiqueta («Android · Chrome») conectados en momentos distintos.
 */
export function sessionConnectedSince(iso) {
  const t = Date.parse(iso)
  if (Number.isNaN(t)) return ''
  return new Date(t).toLocaleString('es', {
    day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
  })
}
