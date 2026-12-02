export function getMonthBounds(monthDate) {
  const source = monthDate ? new Date(`${String(monthDate).slice(0, 7)}-01T00:00:00`) : new Date()
  if (Number.isNaN(source.getTime())) return null
  const year = source.getFullYear()
  const month = source.getMonth()
  const end = new Date(year, month + 1, 0)
  const pad = (value) => String(value).padStart(2, '0')
  return {
    start: `${year}-${pad(month + 1)}-01`,
    end: `${year}-${pad(month + 1)}-${pad(end.getDate())}`,
  }
}

export function buildCategoryBudgetStatus(budgets, transactions) {
  const spent = new Map()
  for (const transaction of transactions || []) {
    if (transaction.type !== 'expense' || transaction.status === 'void') continue
    const currency = String(transaction.currency || '').toUpperCase()
    const category = String(transaction.category || '')
    const key = `${category}::${currency}`
    const paid = transaction.status === 'paid'
      ? Number(transaction.amount || 0)
      : Number(transaction.paid_amount || 0)
    spent.set(key, (spent.get(key) || 0) + (Number.isFinite(paid) ? paid : 0))
  }

  return (budgets || [])
    .filter((budget) => budget.is_enabled !== false)
    .map((budget) => {
      const category = String(budget.category || '')
      const currency = String(budget.currency_code || '').toUpperCase()
      const amount = Number(budget.amount || 0)
      const spentAmount = spent.get(`${category}::${currency}`) || 0
      const percentage = amount > 0
        ? Math.round(((spentAmount / amount) * 100 + Number.EPSILON) * 100) / 100
        : 0
      return {
        ...budget,
        spentAmount: Math.round((spentAmount + Number.EPSILON) * 100) / 100,
        remainingAmount: Math.round(((amount - spentAmount) + Number.EPSILON) * 100) / 100,
        percentage,
        exceeded: spentAmount > amount,
      }
    })
}
