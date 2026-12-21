/**
 * Días de la semana de un pago recurrente «Cada día».
 * Formato ISO: 1 = lunes … 7 = domingo. `null`/vacío/los 7 = todos los días.
 */

export const WEEKDAY_OPTIONS = [
  { value: 1, short: 'L', name: 'Lunes', abbr: 'lun' },
  { value: 2, short: 'M', name: 'Martes', abbr: 'mar' },
  { value: 3, short: 'X', name: 'Miércoles', abbr: 'mié' },
  { value: 4, short: 'J', name: 'Jueves', abbr: 'jue' },
  { value: 5, short: 'V', name: 'Viernes', abbr: 'vie' },
  { value: 6, short: 'S', name: 'Sábado', abbr: 'sáb' },
  { value: 7, short: 'D', name: 'Domingo', abbr: 'dom' },
]

export const WEEKDAYS_MON_FRI = [1, 2, 3, 4, 5]

/** Ordena, quita repetidos/inválidos. Todos los días o ninguno → null. */
export function normalizeWeekdays(list) {
  if (!Array.isArray(list)) return null
  const set = [...new Set(list.map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= 7))].sort((a, b) => a - b)
  if (set.length === 0 || set.length === 7) return null
  return set
}

/** ISO weekday de una fecha local (1 = lunes … 7 = domingo). */
export function isoWeekday(date) {
  const d = date.getDay()
  return d === 0 ? 7 : d
}

/** Primer día permitido a partir de `date` (inclusive). Sin restricción devuelve la misma fecha. */
export function snapToWeekday(date, weekdays) {
  const wd = normalizeWeekdays(weekdays)
  const x = new Date(date.getFullYear(), date.getMonth(), date.getDate())
  if (!wd) return x
  for (let i = 0; i < 7 && !wd.includes(isoWeekday(x)); i += 1) x.setDate(x.getDate() + 1)
  return x
}

/** Texto corto: «Lunes a viernes», «Fines de semana», «lun, mié y vie»… (null si son todos). */
export function weekdaysLabel(list) {
  const wd = normalizeWeekdays(list)
  if (!wd) return null
  const key = wd.join('')
  if (key === '12345') return 'Lunes a viernes'
  if (key === '67') return 'Fines de semana'
  const names = wd.map((n) => WEEKDAY_OPTIONS[n - 1].abbr)
  return names.length === 1 ? WEEKDAY_OPTIONS[wd[0] - 1].name : `${names.slice(0, -1).join(', ')} y ${names[names.length - 1]}`
}
