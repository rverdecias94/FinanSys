// Textos y marcas de eje compartidos por las gráficas de estadísticas.

export function dayLabel(key) {
  const d = new Date(`${key}T00:00:00`)
  return Number.isNaN(d.getTime()) ? String(key) : d.toLocaleDateString('es', { day: 'numeric', month: 'short' })
}

export const hourLabel = (h) => `${h}:00`

/** Marcas bajo el eje de días: primero, medio y último. */
export function dayAxis(data) {
  if (!data.length) return []
  const last = data.length - 1
  const idx = last === 0 ? [0] : [...new Set([0, Math.floor(last / 2), last])]
  return idx.map((at) => ({ at, text: dayLabel(data[at].key) }))
}

export const HOUR_AXIS = [0, 6, 12, 18].map((h) => ({ at: h, text: hourLabel(h) }))

/** Hora con más actividad, o null si no hay datos. */
export function peakHour(perHour) {
  const best = perHour.reduce((a, b) => (b.value > a.value ? b : a), { key: null, value: 0 })
  return best.value > 0 ? best : null
}

export const percent = (ratio) => (ratio == null ? '—' : `${Math.round(ratio * 100)} %`)

/** «3 pedidos» / «1 pedido». */
export const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`
