/**
 * Respuestas del Asistente sin IA (fase 1).
 *
 * Recibe una intención de assistantIntents.detectIntent y el snapshot del negocio
 * que ya arma services/businessSnapshot.js, y escribe la respuesta con plantillas.
 * Todos los números salen del snapshot o de businessCalculator; nunca de la IA.
 * Si falta el dato, devuelve null y la pregunta sigue a la IA.
 */

import { runAffordability } from './businessCalculator'
import { MONTH_NAMES } from './assistantIntents'

function num(v) {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}

export function formatMoney(amount, currency) {
  const value = new Intl.NumberFormat('es-ES', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(num(amount))
  return currency ? `${value} ${currency}` : value
}

function periodLabel(year, month) {
  return `${MONTH_NAMES[month - 1]} de ${year}`
}

/** Entradas de un mapa moneda → monto, sin ceros, ordenadas de mayor a menor. */
function nonZeroEntries(map, currency = null) {
  return Object.entries(map || {})
    .map(([code, amount]) => [String(code).toUpperCase(), num(amount)])
    .filter(([code, amount]) => amount !== 0 && (!currency || code === currency))
    .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
}

function pad(n) {
  return String(n).padStart(2, '0')
}

function formatWhen(iso) {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function sameLocalDay(a, b) {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
}

const ACTION_LABELS = {
  create: 'Creó',
  update: 'Actualizó',
  delete: 'Eliminó',
  invite: 'Invitó',
  register: 'Registró',
  locked: 'Bloqueó',
  skip: 'Omitió',
}

// ── Respuestas por intención ────────────────────────────────────────────────

function answerBalance(params, snap) {
  if (!snap.balances || snap.finanzas_error) return null
  const { currency } = params
  const entries = nonZeroEntries(snap.balances, currency)
  if (!entries.length) {
    return {
      answer: currency ? `No tienes saldo en ${currency} ahora mismo.` : 'No tienes saldo registrado en caja ahora mismo.',
      sources: ['finanzas'],
      next_step: 'Revisa los saldos iniciales en Configuración → Monedas si esperabas ver dinero.',
    }
  }
  const answer = entries.length === 1
    ? `Tienes ${formatMoney(entries[0][1], entries[0][0])} en caja.`
    : `Esto tienes en caja ahora:\n${entries.map(([c, a]) => `• ${formatMoney(a, c)}`).join('\n')}`
  return { answer, sources: ['finanzas'], next_step: 'El detalle por caja está en Finanzas.' }
}

function monthData(snap, year, month, now) {
  const isCurrent = year === now.getFullYear() && month === now.getMonth() + 1
  if (isCurrent && snap.month) {
    return {
      income: snap.month.income_by_currency || {},
      expense: snap.month.expense_by_currency || {},
      current: true,
    }
  }
  const years = snap.history?.years
  if (!Array.isArray(years)) return null
  const y = years.find((h) => Number(h.year) === year)
  const row = y?.by_month?.find((r) => Number(r.month) === month)
  if (!row) return null
  return { income: row.income_by_currency || {}, expense: row.expense_by_currency || {}, current: false }
}

function answerMonthlyMoves(params, snap, now) {
  if (snap.finanzas_error) return null
  const { year, month, kind, currency } = params
  const isFuture = year > now.getFullYear() || (year === now.getFullYear() && month > now.getMonth() + 1)
  if (isFuture) return null
  const data = monthData(snap, year, month, now)
  if (!data) return null

  const label = periodLabel(year, month)
  const sources = data.current ? ['finanzas'] : ['finanzas', 'reportes']
  const next_step = 'Para verlo por categoría, abre Reportes.'
  const inc = nonZeroEntries(data.income, currency)
  const exp = nonZeroEntries(data.expense, currency)
  const tail = currency ? ` en ${currency}` : ''
  const verbPast = data.current ? 'van' : 'hubo'

  if (kind === 'income') {
    if (!inc.length) return { answer: `En ${label} no hay ingresos registrados${tail}.`, sources, next_step }
    const answer = inc.length === 1
      ? `En ${label} ${data.current ? 'llevas facturados' : 'se facturaron'} ${formatMoney(inc[0][1], inc[0][0])}.`
      : `Ingresos de ${label}:\n${inc.map(([c, a]) => `• ${formatMoney(a, c)}`).join('\n')}`
    return { answer, sources, next_step }
  }

  if (kind === 'expense') {
    if (!exp.length) return { answer: `En ${label} no hay gastos registrados${tail}.`, sources, next_step }
    const answer = exp.length === 1
      ? `En ${label} ${data.current ? 'llevas gastados' : 'se gastaron'} ${formatMoney(exp[0][1], exp[0][0])}.`
      : `Gastos de ${label}:\n${exp.map(([c, a]) => `• ${formatMoney(a, c)}`).join('\n')}`
    return { answer, sources, next_step }
  }

  if (!inc.length && !exp.length) {
    return { answer: `En ${label} no hay ingresos ni gastos registrados${tail}.`, sources, next_step }
  }
  const codes = [...new Set([...inc, ...exp].map(([c]) => c))]
  const incMap = Object.fromEntries(inc)
  const expMap = Object.fromEntries(exp)
  if (codes.length === 1) {
    const c = codes[0]
    return {
      answer: `En ${label} ${verbPast} ${formatMoney(incMap[c] || 0, c)} de ingresos y ${formatMoney(expMap[c] || 0, c)} de gastos.`,
      sources,
      next_step,
    }
  }
  const lines = codes.map((c) => `• ${c}: ingresos ${formatMoney(incMap[c] || 0)}, gastos ${formatMoney(expMap[c] || 0)}`)
  return { answer: `${label[0].toUpperCase()}${label.slice(1)}, por moneda:\n${lines.join('\n')}`, sources, next_step }
}

function answerAccounts(rows, direction) {
  if (!Array.isArray(rows)) return null
  const isRecv = direction === 'receivable'
  const source = isRecv ? 'cxc' : 'cxp'
  const list = rows
    .map((r) => ({ currency: String(r.currency || '').toUpperCase(), total: num(r.total), overdue: num(r.overdue) }))
    .filter((r) => r.total > 0)
  if (!list.length) {
    return {
      answer: isRecv ? 'Ahora mismo nadie te debe nada.' : 'Ahora mismo no tienes nada por pagar.',
      sources: [source],
      next_step: null,
    }
  }
  const anyOverdue = list.some((r) => r.overdue > 0)
  const next_step = anyOverdue
    ? (isRecv ? 'Revisa los cobros vencidos en Por cobrar.' : 'Revisa los pagos vencidos en Por pagar.')
    : null
  if (list.length === 1) {
    const r = list[0]
    const who = isRecv ? 'Te deben' : 'Debes'
    const overdue = r.overdue > 0
      ? `y de eso ${formatMoney(r.overdue, r.currency)} ya está vencido.`
      : 'y nada está vencido.'
    return { answer: `${who} ${formatMoney(r.total, r.currency)} en total, ${overdue}`, sources: [source], next_step }
  }
  const head = isRecv ? 'Esto te deben:' : 'Esto debes:'
  const lines = list.map((r) =>
    `• ${formatMoney(r.total, r.currency)} en total, ${r.overdue > 0 ? `${formatMoney(r.overdue, r.currency)} vencido` : 'nada vencido'}`)
  return { answer: `${head}\n${lines.join('\n')}`, sources: [source], next_step }
}

function answerLowStock(snap) {
  const wh = snap.warehouse
  if (!wh || wh.error || !Array.isArray(wh.low_stock)) return null
  const list = wh.low_stock
  if (!list.length) {
    return { answer: 'Ningún producto está por debajo de su stock mínimo.', sources: ['almacen'], next_step: null }
  }
  const shown = list.slice(0, 10)
  const total = Math.max(num(wh.low_stock_count), list.length)
  const lines = shown.map((p) => {
    const stock = num(p.stock)
    const state = stock <= 0 ? 'agotado' : `quedan ${stock}`
    return `• ${p.name}: ${state} (mínimo ${num(p.min_stock)})`
  })
  const rest = total > shown.length ? `\nY ${total - shown.length} más.` : ''
  const head = total === 1 ? 'Tienes 1 producto con stock bajo:' : `Tienes ${total} productos con stock bajo:`
  return { answer: `${head}\n${lines.join('\n')}${rest}`, sources: ['almacen'], next_step: 'Puedes reponerlos desde Almacén.' }
}

function answerActivity(params, snap, now) {
  if (snap.bitacora_error || !Array.isArray(snap.recent_audit)) return null
  const logs = snap.recent_audit
  if (!logs.length) {
    return { answer: 'No hay actividad reciente en Auditoría.', sources: ['bitacora'], next_step: null }
  }
  const line = (l) => {
    const action = ACTION_LABELS[String(l.action || '').toLowerCase()] || l.action || 'Acción'
    const what = [l.resource, l.area].filter(Boolean).join(' · ')
    return `• ${formatWhen(l.at)} · ${action}${what ? ` · ${what}` : ''}`
  }
  const today = logs.filter((l) => {
    const d = new Date(l.at)
    return !Number.isNaN(d.getTime()) && sameLocalDay(d, now)
  })
  if (params.onlyToday) {
    if (!today.length) {
      return {
        answer: `Hoy no hay actividad registrada. Lo último fue:\n${line(logs[0])}`,
        sources: ['bitacora'],
        next_step: 'El historial completo está en Auditoría.',
      }
    }
    return {
      answer: `Hoy hubo ${today.length === 1 ? '1 acción' : `${today.length} acciones`}:\n${today.slice(0, 8).map(line).join('\n')}`,
      sources: ['bitacora'],
      next_step: 'El detalle de cada una está en Auditoría.',
    }
  }
  return {
    answer: `Lo más reciente en Auditoría:\n${logs.slice(0, 8).map(line).join('\n')}`,
    sources: ['bitacora'],
    next_step: 'El detalle de cada una está en Auditoría.',
  }
}

function answerAffordability(params, snap) {
  if (!snap.balances || snap.finanzas_error) return null
  const { amount, currency } = params
  const balances = Object.fromEntries(
    Object.entries(snap.balances).map(([c, v]) => [String(c).toUpperCase(), num(v)]),
  )
  const result = runAffordability({ balances, expenses: [{ label: 'Pago', amount, currency }] })
  const line = result.lines[0]
  const pago = formatMoney(amount, currency)
  if (line.before <= 0) {
    return {
      answer: `No te alcanza: no tienes saldo en ${currency} para pagar ${pago}.`,
      sources: ['finanzas'],
      next_step: 'Revisa si puedes cobrar algo pendiente en Por cobrar.',
    }
  }
  if (result.ok) {
    return {
      answer: `Sí te alcanza. Tienes ${formatMoney(line.before, currency)} en caja y después de pagar ${pago} te quedarían ${formatMoney(line.after, currency)}.`,
      sources: ['finanzas'],
      next_step: 'Para ver los próximos días, mira el Radar.',
    }
  }
  return {
    answer: `No te alcanza. Tienes ${formatMoney(line.before, currency)} en caja y te faltarían ${formatMoney(-line.after, currency)} para pagar ${pago}.`,
    sources: ['finanzas'],
    next_step: 'Revisa si puedes cobrar algo pendiente en Por cobrar.',
  }
}

/**
 * @param {{ intent: string, params: object }} match
 * @param {object} snapshot snapshot de services/businessSnapshot.js
 * @param {{ now?: Date }} [opts]
 * @returns {{ answer: string, sources: string[], next_step: string|null } | null}
 */
export function answerIntent(match, snapshot, opts = {}) {
  if (!match || !snapshot) return null
  const now = opts.now || new Date()
  const params = match.params || {}
  switch (match.intent) {
    case 'saldo_caja': return answerBalance(params, snapshot)
    case 'movimientos_mes': return answerMonthlyMoves(params, snapshot, now)
    case 'me_deben': return answerAccounts(snapshot.accounts_receivable, 'receivable')
    case 'debo': return answerAccounts(snapshot.accounts_payable, 'payable')
    case 'stock_bajo': return answerLowStock(snapshot)
    case 'actividad_reciente': return answerActivity(params, snapshot, now)
    case 'me_alcanza': return answerAffordability(params, snapshot)
    default: return null
  }
}

const FALLBACK_PLACES = {
  saldo_caja: 'Finanzas',
  movimientos_mes: 'Reportes',
  me_deben: 'Por cobrar',
  debo: 'Por pagar',
  stock_bajo: 'Almacén',
  actividad_reciente: 'Auditoría',
  me_alcanza: 'Finanzas',
}

/**
 * Respuesta cuando la intención es válida pero falta el dato (sin permiso,
 * mes fuera del histórico, mes futuro). Evita pasar la pregunta a la IA y
 * gastar una segunda consulta.
 */
export function fallbackAnswer(match, opts = {}) {
  if (!match || !FALLBACK_PLACES[match.intent]) return null
  const now = opts.now || new Date()
  const place = FALLBACK_PLACES[match.intent]
  if (match.intent === 'movimientos_mes') {
    const { year, month } = match.params || {}
    const isFuture = year > now.getFullYear() || (year === now.getFullYear() && month > now.getMonth() + 1)
    if (isFuture) {
      return {
        answer: `${periodLabel(year, month)[0].toUpperCase()}${periodLabel(year, month).slice(1)} todavía no ha llegado, así que no hay movimientos.`,
        sources: [],
        next_step: null,
      }
    }
    return {
      answer: `Aquí solo tengo el detalle mensual de este año y del anterior. Para ${periodLabel(year, month)}, abre Reportes.`,
      sources: [],
      next_step: null,
    }
  }
  return {
    answer: `No pude leer ese dato ahora. Puedes verlo en ${place}.`,
    sources: [],
    next_step: null,
  }
}
