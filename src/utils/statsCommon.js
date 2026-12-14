// Utilidades compartidas por las estadísticas de Sitio Web y Mostrador.
// Todas las fechas se agrupan por día/hora LOCAL del dispositivo (Cuba UTC-5), no por UTC.

export const STATS_PERIODS = [7, 30, 90]

const pad = (n) => String(n).padStart(2, '0')

export function localDateKey(date) {
  const d = date instanceof Date ? date : new Date(date)
  if (Number.isNaN(d.getTime())) return null
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** Inicio (00:00 local) del primer día de un periodo de `days` días que termina hoy. */
export function periodStart(days, now = new Date()) {
  const d = new Date(now)
  d.setHours(0, 0, 0, 0)
  d.setDate(d.getDate() - (Math.max(1, days) - 1))
  return d
}

/** Lista de claves 'YYYY-MM-DD' de cada día del periodo, de más antiguo a hoy. */
export function periodDayKeys(days, now = new Date()) {
  const start = periodStart(days, now)
  return Array.from({ length: Math.max(1, days) }, (_, i) => {
    const d = new Date(start)
    d.setDate(start.getDate() + i)
    return localDateKey(d)
  })
}

export function median(values) {
  const v = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b)
  if (v.length === 0) return null
  const mid = Math.floor(v.length / 2)
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2
}

/** 45 → «45 min», 200 → «3 h 20 min», 3000 → «2 d 2 h». */
export function formatDuration(minutes) {
  if (minutes == null || !Number.isFinite(minutes)) return '—'
  const m = Math.round(minutes)
  if (m < 1) return 'menos de 1 min'
  if (m < 60) return `${m} min`
  if (m < 1440) {
    const h = Math.floor(m / 60)
    const r = m % 60
    return r ? `${h} h ${r} min` : `${h} h`
  }
  const d = Math.floor(m / 1440)
  const h = Math.round((m % 1440) / 60)
  return h ? `${d} d ${h} h` : `${d} d`
}

/** Suma `amount` en un mapa { moneda: total }. */
export function addToCurrencyMap(map, currency, amount) {
  const cur = String(currency || 'USD').toUpperCase()
  const n = Number(amount)
  if (!Number.isFinite(n)) return
  map[cur] = (map[cur] || 0) + n
}

/** Mapa { moneda: n } → [{ currency, value }] de mayor a menor. */
export function currencyEntries(map) {
  return Object.entries(map || {})
    .map(([currency, value]) => ({ currency, value }))
    .sort((a, b) => b.value - a.value)
}

/** Reparte conteos por día: devuelve [{ key, value }] con TODOS los días del periodo (ceros incluidos). */
export function countsPerDay(dates, days, now = new Date()) {
  const keys = periodDayKeys(days, now)
  const bucket = Object.fromEntries(keys.map((k) => [k, 0]))
  for (const date of dates) {
    const k = localDateKey(date)
    if (k in bucket) bucket[k] += 1
  }
  return keys.map((key) => ({ key, value: bucket[key] }))
}

/** 24 posiciones con los conteos por hora local del día. */
export function countsPerHour(dates) {
  const hours = Array.from({ length: 24 }, (_, h) => ({ key: h, value: 0 }))
  for (const date of dates) {
    const d = new Date(date)
    if (!Number.isNaN(d.getTime())) hours[d.getHours()].value += 1
  }
  return hours
}

/** Top N de un mapa nombre → número, de mayor a menor. */
export function topN(map, n = 5) {
  return Object.entries(map)
    .map(([label, value]) => ({ label, value }))
    .sort((a, b) => b.value - a.value || a.label.localeCompare(b.label))
    .slice(0, n)
}

/**
 * Separa filas en «periodo actual» (últimos `days` días) y «periodo anterior» (los `days` previos).
 * `getDate(row)` devuelve la fecha de la fila. Fuera de ambos rangos se descarta.
 */
export function splitByPeriod(rows, getDate, days, now = new Date()) {
  const start = periodStart(days, now).getTime()
  const prevStart = periodStart(days * 2, now).getTime()
  const current = []
  const previous = []
  for (const row of Array.isArray(rows) ? rows : []) {
    const t = new Date(getDate(row)).getTime()
    if (!Number.isFinite(t)) continue
    if (t >= start) current.push(row)
    else if (t >= prevStart) previous.push(row)
  }
  return { current, previous }
}

/**
 * Cambio de ventas frente al periodo anterior, por moneda.
 * `pct` es null cuando antes no había ventas (no se puede calcular un porcentaje).
 */
export function salesTrend(currentMap, previousMap) {
  const currencies = [...new Set([...Object.keys(currentMap || {}), ...Object.keys(previousMap || {})])]
  return currencies
    .map((currency) => {
      const current = currentMap?.[currency] || 0
      const previous = previousMap?.[currency] || 0
      return { currency, current, previous, pct: previous > 0 ? (current - previous) / previous : null }
    })
    .sort((a, b) => b.current - a.current || a.currency.localeCompare(b.currency))
}
