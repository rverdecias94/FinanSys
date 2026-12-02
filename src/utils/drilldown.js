function amount(value) {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : 0
}

export function openAmount(transaction) {
  if (!['pending', 'partial'].includes(transaction?.status)) return 0
  return Math.max(0, amount(transaction.amount) - amount(transaction.paid_amount))
}

export function isCountable(transaction) {
  return Boolean(
    transaction
    && transaction.status !== 'void'
    && ['income', 'expense'].includes(transaction.type),
  )
}

export function matchesStatus(transaction, status = 'all') {
  if (status === 'pending') return openAmount(transaction) > 0
  if (status === 'settled') return openAmount(transaction) === 0
  return true
}

export function summarizeByCurrency(rows = []) {
  const totals = {}

  for (const transaction of rows) {
    if (!isCountable(transaction)) continue
    const currency = transaction.currency || 'USD'
    const summary = totals[currency] || (totals[currency] = {
      income: 0,
      expense: 0,
      pendingIncome: 0,
      pendingExpense: 0,
    })
    const open = openAmount(transaction)
    summary[transaction.type] += amount(transaction.amount)
    summary[transaction.type === 'income' ? 'pendingIncome' : 'pendingExpense'] += open
  }

  for (const summary of Object.values(totals)) {
    summary.settledIncome = summary.income - summary.pendingIncome
    summary.settledExpense = summary.expense - summary.pendingExpense
    summary.net = summary.income - summary.expense
    summary.settledNet = summary.settledIncome - summary.settledExpense
  }

  return totals
}

export function categoryBreakdown(rows = [], type) {
  const categories = {}

  for (const transaction of rows) {
    if (!isCountable(transaction) || transaction.type !== type) continue
    const currency = transaction.currency || 'USD'
    const name = String(transaction.category || '').trim() || 'Sin categoría'
    const byName = categories[currency] || (categories[currency] = new Map())
    const current = byName.get(name) || { category: name, amount: 0, count: 0 }
    current.amount += amount(transaction.amount)
    current.count += 1
    byName.set(name, current)
  }

  return Object.fromEntries(
    Object.entries(categories).map(([currency, byName]) => {
      const entries = [...byName.values()]
      const total = entries.reduce((sum, entry) => sum + entry.amount, 0)
      return [
        currency,
        entries
          .map((entry) => ({ ...entry, pct: total > 0 ? (entry.amount / total) * 100 : 0 }))
          .sort((a, b) => b.amount - a.amount || a.category.localeCompare(b.category, 'es')),
      ]
    }),
  )
}

export function filterDrilldownRows(rows = [], { type = 'all', status = 'all' } = {}) {
  return rows.filter((transaction) => (
    isCountable(transaction)
    && (type === 'all' || transaction.type === type)
    && matchesStatus(transaction, status)
  ))
}
