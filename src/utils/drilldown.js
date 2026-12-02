// Drill-down de los totales de Finanzas (A.3 / S11).
// Lógica pura: a partir de las filas que componen un total (mismos filtros que
// getFilteredTotals, sin anuladas) arma el resumen por moneda, el desglose por
// categoría y la lista filtrada por estado. Nunca mezcla monedas.

const num = (v) => {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}

/** Saldo abierto (por cobrar / por pagar) de una fila. 0 si está pagada. */
export function openAmount(tx) {
  const status = tx?.status || 'paid'
  if (status !== 'pending' && status !== 'partial') return 0
  return Math.max(0, num(tx?.amount) - num(tx?.paid_amount))
}

/** Solo filas que cuentan en los totales: ingreso/gasto y no anuladas. */
export function isCountable(tx) {
  if (!tx) return false
  if (tx.status === 'void') return false
  return tx.type === 'income' || tx.type === 'expense'
}

/**
 * Filtro de estado del drill-down.
 * 'all' | 'settled' (ya cobrada/pagada por completo) | 'pending' (queda saldo).
 */
export function matchesStatus(tx, status = 'all') {
  if (status === 'pending') return openAmount(tx) > 0
  if (status === 'settled') return openAmount(tx) === 0
  return true
}

/**
 * Resumen por moneda: { CUP: { income, expense, pendingIncome, pendingExpense,
 * settledIncome, settledExpense, net, settledNet } }.
 */
export function summarizeByCurrency(rows = []) {
  const out = {}
  for (const tx of rows) {
    if (!isCountable(tx)) continue
    const code = tx.currency || 'USD'
    if (!out[code]) {
      out[code] = { income: 0, expense: 0, pendingIncome: 0, pendingExpense: 0 }
    }
    const b = out[code]
    const amount = num(tx.amount)
    const open = openAmount(tx)
    if (tx.type === 'income') {
      b.income += amount
      b.pendingIncome += open
    } else {
      b.expense += amount
      b.pendingExpense += open
    }
  }
  for (const b of Object.values(out)) {
    b.settledIncome = b.income - b.pendingIncome
    b.settledExpense = b.expense - b.pendingExpense
    b.net = b.income - b.expense
    b.settledNet = b.settledIncome - b.settledExpense
  }
  return out
}

/**
 * Desglose por categoría de UN tipo, agrupado por moneda y ordenado de mayor a
 * menor: { CUP: [{ category, amount, count, pct }] }. pct es 0–100 sobre el
 * total de esa moneda.
 */
export function categoryBreakdown(rows = [], type) {
  const byCurrency = {}
  for (const tx of rows) {
    if (!isCountable(tx) || tx.type !== type) continue
    const code = tx.currency || 'USD'
    const cat = (tx.category && String(tx.category).trim()) || 'Sin categoría'
    if (!byCurrency[code]) byCurrency[code] = new Map()
    const m = byCurrency[code]
    const prev = m.get(cat) || { category: cat, amount: 0, count: 0 }
    prev.amount += num(tx.amount)
    prev.count += 1
    m.set(cat, prev)
  }
  const out = {}
  for (const [code, m] of Object.entries(byCurrency)) {
    const list = [...m.values()]
    const total = list.reduce((s, c) => s + c.amount, 0)
    out[code] = list
      .map((c) => ({ ...c, pct: total > 0 ? (c.amount / total) * 100 : 0 }))
      .sort((a, b) => b.amount - a.amount || a.category.localeCompare(b.category, 'es'))
  }
  return out
}

/** Lista para la ventana: tipo ('income'|'expense'|'all') + estado. */
export function filterDrilldownRows(rows = [], { type = 'all', status = 'all' } = {}) {
  return rows.filter((tx) => (
    isCountable(tx)
    && (type === 'all' || tx.type === type)
    && matchesStatus(tx, status)
  ))
}
