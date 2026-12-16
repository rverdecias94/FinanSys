// Periodo anterior para comparar en los informes. Trabaja con días de calendario a 00:00Z,
// igual que `calendarStartIso`/`calendarEndIso` (los filtros ya vienen así).
// Restar la misma duración en milisegundos fallaba con meses de distinto largo:
// diciembre (31 días) hacía arrancar el «anterior» a finales de octubre.

const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']
const DAY_MS = 86400000

const iso = (ms) => new Date(ms).toISOString()
const startOfDayUtc = (y, m, d) => Date.UTC(y, m, d)
const endOfDayUtc = (y, m, d) => Date.UTC(y, m, d, 23, 59, 59, 999)
const dmy = (ms) => {
  const d = new Date(ms)
  return `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()}`
}

export function getPreviousRange(filter) {
  const s = new Date(filter.startDate)
  const e = new Date(filter.endDate)
  const y = s.getUTCFullYear()
  const m = s.getUTCMonth()

  let start; let end; let name
  switch (filter.type) {
    case 'month': {
      start = startOfDayUtc(y, m - 1, 1)
      const p = new Date(start)
      end = endOfDayUtc(p.getUTCFullYear(), p.getUTCMonth() + 1, 0)
      name = `${MONTHS[p.getUTCMonth()]} ${p.getUTCFullYear()}`
      break
    }
    case 'year':
      start = startOfDayUtc(y - 1, 0, 1)
      end = endOfDayUtc(y - 1, 11, 31)
      name = String(y - 1)
      break
    case 'quarter': {
      const q0 = Math.floor(m / 3) * 3
      start = startOfDayUtc(y, q0 - 3, 1)
      const p = new Date(start)
      end = endOfDayUtc(p.getUTCFullYear(), p.getUTCMonth() + 3, 0)
      name = `Trimestre ${Math.floor(p.getUTCMonth() / 3) + 1} ${p.getUTCFullYear()}`
      break
    }
    case 'day': {
      start = s.getTime() - DAY_MS
      end = endOfDayUtc(new Date(start).getUTCFullYear(), new Date(start).getUTCMonth(), new Date(start).getUTCDate())
      name = dmy(start)
      break
    }
    default: {
      // Rango libre: los mismos días justo antes.
      const days = Math.max(1, Math.round((e.getTime() - s.getTime()) / DAY_MS))
      start = s.getTime() - days * DAY_MS
      end = s.getTime() - 1
      name = `${dmy(start)} - ${dmy(end)}`
    }
  }
  return { startDate: iso(start), endDate: iso(end), label: `Periodo anterior (${name})` }
}
