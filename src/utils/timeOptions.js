const pad = (n) => String(n).padStart(2, '0')

/** Paso de los minutos en el selector de hora (igual que el reloj del teléfono). */
export const MINUTE_STEP = 5

/** "HH:mm" (o "HH:mm:ss" de Postgres) → { hour, minute } como texto; vacío si no es válida. */
export function splitTime(value) {
  const m = /^(\d{2}):(\d{2})/.exec(String(value || ''))
  return m ? { hour: m[1], minute: m[2] } : { hour: '', minute: '' }
}

/** Minutos elegibles para una hora, desde `min`. Conserva `current` si no cae en el paso. */
export function minuteOptions(hour, { min = '', current = '' } = {}) {
  const all = Array.from({ length: 60 / MINUTE_STEP }, (_, i) => pad(i * MINUTE_STEP))
  if (current && !all.includes(current)) all.push(current)
  return all.sort().filter((m) => !min || !hour || `${hour}:${m}` >= min)
}

/** Horas (24 h) que tienen al menos un minuto elegible desde `min`. */
export function hourOptions({ min = '' } = {}) {
  return Array.from({ length: 24 }, (_, h) => pad(h)).filter((h) => minuteOptions(h, { min }).length > 0)
}

/** Al cambiar la hora se conserva el minuto si sigue siendo válido; si no, el primero posible. */
export function withHour(value, hour, { min = '' } = {}) {
  const { minute } = splitTime(value)
  const options = minuteOptions(hour, { min, current: minute })
  return `${hour}:${options.includes(minute) ? minute : options[0]}`
}
