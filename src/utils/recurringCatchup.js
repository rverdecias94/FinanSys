const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']

/** 'YYYY-MM-DD' → { d, m } sin pasar por Date (evita desfases de zona horaria). */
function parts(ymd) {
  const [, m, d] = String(ymd).split('-')
  return { d: Number(d), m: Number(m) - 1 }
}

/** ['2026-12-18','2026-12-19','2026-12-20'] → '18, 19 y 20 dic.' (agrupa por mes). */
export function formatCatchupDates(dates) {
  const list = (dates || []).filter(Boolean)
  if (list.length === 0) return ''
  const groups = []
  for (const ymd of list) {
    const { d, m } = parts(ymd)
    const last = groups[groups.length - 1]
    if (last && last.m === m) last.days.push(d)
    else groups.push({ m, days: [d] })
  }
  const text = groups.map(({ m, days }) => {
    const days_ = days.length > 1 ? `${days.slice(0, -1).join(', ')} y ${days[days.length - 1]}` : String(days[0])
    return `${days_} ${MONTHS[m]}.`
  })
  return text.length > 1 ? `${text.slice(0, -1).join(', ')} y ${text[text.length - 1]}` : text[0]
}

/**
 * Texto del aviso tras registrar un recordatorio con run_recurring_catchup.
 * Devuelve { kind: 'success'|'info', text }.
 */
export function catchupMessage(result) {
  const created = Number(result?.created) || 0
  if (created === 0) return { kind: 'info', text: 'Ese movimiento ya estaba anotado.' }
  if (created === 1) return { kind: 'success', text: 'Pago registrado' }
  const more = result?.more ? ' Quedan más días por recuperar: te avisaremos.' : ''
  return {
    kind: 'success',
    text: `${created} pagos registrados (${formatCatchupDates(result.dates)}), uno por cada día que faltaba.${more}`,
  }
}
