/**
 * Respuestas del Asistente sin IA (fase 1).
 *
 * Recibe una intención de assistantIntents.detectIntent y el snapshot del negocio
 * que ya arma services/businessSnapshot.js, y escribe la respuesta con plantillas.
 * Todos los números salen del snapshot o de businessCalculator; nunca de la IA.
 * Si falta el dato, devuelve null y la pregunta sigue a la IA.
 */

import { runAffordability, runFx, runMargin, runCollection } from './businessCalculator'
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
  if (year == null || month == null) {
    const verb = kind === 'income' ? 'facturé' : kind === 'expense' ? 'gasté' : 'ingresé y gasté'
    const tail = currency ? ` en ${currency}` : ''
    return clarify('¿De qué mes?', [
      { label: 'Este mes', question: `¿Cuánto ${verb} este mes${tail}?` },
      { label: 'El mes pasado', question: `¿Cuánto ${verb} el mes pasado${tail}?` },
    ])
  }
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
  const { amount } = params
  const balances = Object.fromEntries(
    Object.entries(snap.balances).map(([c, v]) => [String(c).toUpperCase(), num(v)]),
  )
  let { currency } = params
  if (!currency) {
    const withMoney = nonZeroEntries(balances).map(([c]) => c)
    if (withMoney.length === 1) currency = withMoney[0]
    else {
      const codes = withMoney.length ? withMoney : Object.keys(balances)
      if (!codes.length) return null
      return clarify(
        `¿En qué moneda son los ${formatMoney(amount)}?`,
        codes.slice(0, 4).map((c) => ({ label: `${formatMoney(amount)} ${c}`, question: `¿Me alcanzan ${amount} ${c}?` })),
      )
    }
  }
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

function clarify(answer, choices) {
  return { answer, sources: [], next_step: null, choices, clarify: true }
}

function capitalize(text) {
  return text ? `${text[0].toUpperCase()}${text.slice(1)}` : text
}

function pct(n) {
  return `${new Intl.NumberFormat('es-ES', { maximumFractionDigits: 1 }).format(n)} %`
}

const KIND_LABEL = { income: 'Ingresos', expense: 'Gastos' }

function answerCompareMonths(params, snap, now) {
  if (snap.finanzas_error) return null
  const { a, b, kind, currency } = params
  const da = monthData(snap, a.year, a.month, now)
  const db = monthData(snap, b.year, b.month, now)
  if (!da || !db) return null
  const la = periodLabel(a.year, a.month)
  const lb = periodLabel(b.year, b.month)
  const kinds = kind === 'both' ? ['income', 'expense'] : [kind]
  const lines = []
  for (const k of kinds) {
    const ma = Object.fromEntries(nonZeroEntries(da[k], currency))
    const mb = Object.fromEntries(nonZeroEntries(db[k], currency))
    const codes = [...new Set([...Object.keys(ma), ...Object.keys(mb)])]
    if (!codes.length) {
      lines.push(`• ${KIND_LABEL[k]}: sin movimientos en ninguno de los dos meses${currency ? ` en ${currency}` : ''}.`)
      continue
    }
    for (const c of codes) {
      const va = ma[c] || 0
      const vb = mb[c] || 0
      const diff = va - vb
      const change = vb !== 0 ? ` (${diff >= 0 ? '+' : '−'}${pct(Math.abs(diff / vb) * 100)})` : ''
      const trend = diff === 0 ? 'lo mismo' : diff > 0 ? `${formatMoney(diff, c)} más${change}` : `${formatMoney(-diff, c)} menos${change}`
      lines.push(`• ${KIND_LABEL[k]} en ${c}: ${formatMoney(va, c)} en ${la} y ${formatMoney(vb, c)} en ${lb}, ${trend}.`)
    }
  }
  return {
    answer: `${capitalize(la)} frente a ${lb}:\n${lines.join('\n')}`,
    sources: ['finanzas', 'reportes'],
    next_step: 'Para ver qué categorías cambiaron, abre Reportes.',
  }
}

function answerByCategory(params, extra) {
  const summary = extra?.monthSummary
  if (!summary) return null
  const { year, month, kind } = params
  const label = periodLabel(year, month)
  const byCategory = summary[kind]?.byCategory || {}
  const perCurrency = {}
  for (const [cat, amounts] of Object.entries(byCategory)) {
    for (const [code, amount] of Object.entries(amounts || {})) {
      const v = num(amount)
      if (!v) continue
      const c = String(code).toUpperCase()
      ;(perCurrency[c] ||= []).push([cat || 'Sin categoría', v])
    }
  }
  const codes = Object.keys(perCurrency)
  const what = kind === 'income' ? 'ingresos' : 'gastos'
  if (!codes.length) {
    return { answer: `En ${label} no hay ${what} registrados.`, sources: ['finanzas'], next_step: null }
  }
  const blocks = codes.map((c) => {
    const list = perCurrency[c].sort((x, y) => y[1] - x[1])
    const total = list.reduce((t, [, v]) => t + v, 0)
    const top = list.slice(0, 5).map(([cat, v]) => `• ${cat}: ${formatMoney(v, c)} (${pct((v / total) * 100)})`)
    const rest = list.length > 5 ? `\n• Otras ${list.length - 5}: ${formatMoney(list.slice(5).reduce((t, [, v]) => t + v, 0), c)}` : ''
    return `${codes.length > 1 ? `En ${c}:\n` : ''}${top.join('\n')}${rest}`
  })
  return {
    answer: `${capitalize(what)} de ${label} por categoría:\n${blocks.join('\n\n')}`,
    sources: ['finanzas', 'reportes'],
    next_step: 'El detalle de cada categoría está en Reportes.',
  }
}

function formatRate(rate) {
  return new Intl.NumberFormat('es-ES', { maximumFractionDigits: rate < 1 ? 6 : 2 }).format(rate)
}

function answerConvert(params, extra) {
  if (!extra?.rates || !extra?.baseCurrency) return null
  const { amount, from, to } = params
  const r = runFx({ amount, fromCurrency: from, toCurrency: to, rates: extra.rates, baseCurrency: extra.baseCurrency })
  if (!r.ok) {
    return {
      answer: `No tengo la tasa para convertir ${from} a ${to}.`,
      sources: ['finanzas'],
      next_step: 'Puedes ponerla en Configuración → Monedas.',
    }
  }
  return {
    answer: `${formatMoney(amount, from)} son ${formatMoney(r.converted, to)}, con la tasa de hoy en Gestia: 1 ${from} = ${formatRate(r.rate)} ${to}.`,
    sources: ['finanzas'],
    next_step: null,
  }
}

function answerMargin(params) {
  const { cost, price, quantity, currency } = params
  const r = runMargin({ cost, sellPrice: price, quantity, currency: currency || '' })
  const cur = currency || null
  const unit = formatMoney(Math.abs(r.unitProfit), cur)
  const head = r.unitProfit >= 0
    ? `Ganas ${unit} por unidad, un margen de ${pct(r.marginPct)} sobre el precio de venta.`
    : `Pierdes ${unit} por unidad: vendes por debajo de lo que te cuesta.`
  const total = r.quantity > 1
    ? ` Con ${r.quantity} unidades, ${r.totalProfit >= 0 ? 'ganas' : 'pierdes'} ${formatMoney(Math.abs(r.totalProfit), cur)} en total.`
    : ''
  return { answer: `${head}${total}`, sources: [], next_step: null }
}

function answerCollection(params, snap) {
  const rows = snap.accounts_receivable
  if (!Array.isArray(rows)) return null
  const aging = {}
  for (const r of rows) {
    const c = String(r.currency || '').toUpperCase()
    if (c) aging[c] = { overdue: num(r.overdue), total: num(r.total) }
  }
  let { currency } = params
  const { percent } = params
  if (!currency) {
    const withOverdue = Object.keys(aging).filter((c) => aging[c].overdue > 0)
    if (withOverdue.length === 1) currency = withOverdue[0]
    else if (withOverdue.length === 0) {
      return { answer: 'No tienes nada vencido por cobrar ahora mismo.', sources: ['cxc'], next_step: null }
    } else {
      return clarify(
        '¿En qué moneda?',
        withOverdue.slice(0, 4).map((c) => ({
          label: c,
          question: `¿Cuánto entra si cobro el ${percent}% de lo vencido en ${c}?`,
        })),
      )
    }
  }
  const r = runCollection({ percent, currency, agingByCurrency: { [currency]: { overdue: aging[currency]?.overdue || 0 } } })
  if (r.overdue <= 0) {
    return { answer: `No tienes nada vencido por cobrar en ${currency}.`, sources: ['cxc'], next_step: null }
  }
  return {
    answer: `Tienes ${formatMoney(r.overdue, currency)} vencido. Si cobras el ${pct(r.percent)}, entran ${formatMoney(r.collectable, currency)}.`,
    sources: ['cxc'],
    next_step: 'Los cobros vencidos están en Por cobrar.',
  }
}

function answerProjection(params, extra) {
  const radar = extra?.radar
  if (!radar) return null
  const c = radar.baseCurrency
  const parts = [
    `En los próximos ${radar.horizonDays} días, tu caja en ${c} pasaría de ${formatMoney(radar.startBalance, c)} a ${formatMoney(radar.endBalance, c)}.`,
  ]
  if (radar.firstNegativeDay) {
    parts.push(`Ojo: bajaría de cero el ${formatDay(radar.firstNegativeDay)}.`)
  } else if (radar.minBalance < radar.startBalance) {
    parts.push(`El punto más bajo sería ${formatMoney(radar.minBalance, c)} el ${formatDay(radar.minBalanceDay)}.`)
  }
  if (extra.horizonNote) parts.push(extra.horizonNote)
  if (radar.unconvertedCurrencies?.length) {
    parts.push(`No incluye lo que está en ${radar.unconvertedCurrencies.join(', ')} porque falta su tasa.`)
  }
  return { answer: parts.join(' '), sources: ['finanzas', 'cxc', 'cxp'], next_step: 'El detalle día a día está en el Radar.' }
}

function formatDay(key) {
  const [y, m, d] = String(key || '').split('-').map(Number)
  if (!y || !m || !d) return String(key || '')
  return `${d} de ${MONTH_NAMES[m - 1]}`
}

function answerSummary(snap, now) {
  const lines = []
  if (!snap.finanzas_error) {
    const cash = nonZeroEntries(snap.balances)
    if (cash.length) lines.push(`• Caja: ${cash.map(([c, a]) => formatMoney(a, c)).join(' y ')}.`)
    const month = monthData(snap, now.getFullYear(), now.getMonth() + 1, now)
    if (month) {
      const codes = [...new Set([...nonZeroEntries(month.income), ...nonZeroEntries(month.expense)].map(([c]) => c))]
      if (codes.length) {
        const parts = codes.map((c) => `${formatMoney(num(month.income[c]), c)} de ingresos y ${formatMoney(num(month.expense[c]), c)} de gastos`)
        lines.push(`• ${capitalize(periodLabel(now.getFullYear(), now.getMonth() + 1))}: ${parts.join('; ')}.`)
      } else {
        lines.push(`• ${capitalize(periodLabel(now.getFullYear(), now.getMonth() + 1))}: sin movimientos todavía.`)
      }
    }
    const accounts = (rows, label) => {
      const list = (rows || []).filter((r) => num(r.total) > 0)
      if (!list.length) return
      const text = list.map((r) => {
        const c = String(r.currency || '').toUpperCase()
        return `${formatMoney(r.total, c)}${num(r.overdue) > 0 ? ` (${formatMoney(r.overdue, c)} vencido)` : ''}`
      }).join(' y ')
      lines.push(`• ${label}: ${text}.`)
    }
    accounts(snap.accounts_receivable, 'Por cobrar')
    accounts(snap.accounts_payable, 'Por pagar')
  }
  const wh = snap.warehouse
  if (wh && !wh.error) {
    const low = Math.max(num(wh.low_stock_count), (wh.low_stock || []).length)
    lines.push(low ? `• Stock bajo: ${low === 1 ? '1 producto' : `${low} productos`}.` : '• Stock: ningún producto bajo el mínimo.')
  }
  if (!lines.length) return null
  return {
    answer: `Así va tu negocio ahora:\n${lines.join('\n')}`,
    sources: ['finanzas', 'cxc', 'cxp', 'almacen'].filter((s) => s !== 'almacen' || (wh && !wh.error)),
    next_step: 'Para los próximos días, mira el Radar.',
  }
}

const NOT_UNDERSTOOD_CHOICES = [
  { label: '¿Cuánto tengo en caja?', question: '¿Cuánto tengo en caja?' },
  { label: '¿Cuánto gasté este mes?', question: '¿Cuánto gasté este mes?' },
  { label: '¿Cuánto me deben?', question: '¿Cuánto me deben?' },
  { label: '¿Cómo va mi negocio?', question: '¿Cómo va mi negocio?' },
]

/**
 * Respuesta cuando ni el detector ni la IA entienden la pregunta (fase 4:
 * ya no hay respuesta libre de la IA). reason 'unavailable' = la IA no respondió.
 */
export function notUnderstoodAnswer(reason = 'unknown') {
  const answer = reason === 'unavailable'
    ? 'Ahora no pude interpretar esa pregunta. Prueba de nuevo en un momento, o elige una de estas, que respondo al instante:'
    : 'Esa pregunta todavía no sé responderla. Puedo contestarte cosas como estas:'
  return {
    answer,
    sources: [],
    next_step: 'También entiendo comparaciones de meses, gastos por categoría, conversiones, margen y la proyección del Radar.',
    choices: NOT_UNDERSTOOD_CHOICES,
    clarify: true,
  }
}

/**
 * @param {{ intent: string, params: object }} match
 * @param {object} snapshot snapshot de services/businessSnapshot.js
 * @param {{ now?: Date, extra?: object }} [opts] extra: datos de services/assistantData.js
 * @returns {{ answer: string, sources: string[], next_step: string|null, choices?: object[], clarify?: boolean } | null}
 */
export function answerIntent(match, snapshot, opts = {}) {
  if (!match || !snapshot) return null
  const now = opts.now || new Date()
  const params = match.params || {}
  const extra = opts.extra || null
  switch (match.intent) {
    case 'comparar_meses': return answerCompareMonths(params, snapshot, now)
    case 'gastos_por_categoria': return answerByCategory(params, extra)
    case 'convertir': return answerConvert(params, extra)
    case 'margen': return answerMargin(params)
    case 'cobro_cxc': return answerCollection(params, snapshot)
    case 'proyeccion_caja': return answerProjection(params, extra)
    case 'resumen': return answerSummary(snapshot, now)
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
  comparar_meses: 'Reportes',
  gastos_por_categoria: 'Reportes',
  convertir: 'Configuración → Monedas',
  margen: 'Escenarios',
  cobro_cxc: 'Por cobrar',
  proyeccion_caja: 'el Radar',
  resumen: 'el Panel General',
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
  if (match.intent === 'movimientos_mes' && match.params?.year != null) {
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
