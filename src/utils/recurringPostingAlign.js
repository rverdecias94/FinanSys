/**
 * El panel de inicio suma `transactions`, no la plantilla recurrente.
 * Si un sueldo se guardó en la moneda equivocada, hay que corregir los pagos
 * ya generados (período abierto) para que las gráficas cambien.
 */

function moneyEqual(a, b) {
  const x = Number(a)
  const y = Number(b)
  if (!Number.isFinite(x) || !Number.isFinite(y)) return false
  return Math.abs(x - y) < 0.005
}

function normCurrency(value) {
  return String(value || '').trim().toUpperCase()
}

export function recurringIdOf(tx) {
  const details = tx?.details
  if (details == null || details === '') return ''
  let obj = details
  if (typeof details === 'string') {
    try { obj = JSON.parse(details) } catch { return '' }
  }
  if (!obj || typeof obj !== 'object') return ''
  const id = obj.recurring_id
  if (id == null || id === '') return ''
  return String(id)
}

function accountForCurrency(accounts, template) {
  const code = normCurrency(template?.currency)
  const list = accounts || []
  const preferred = list.find((a) => String(a.id) === String(template?.account_id))
  if (
    preferred
    && preferred.is_active !== false
    && normCurrency(preferred.currency_code) === code
  ) {
    return preferred.id
  }
  const pool = list.filter((a) => a.is_active !== false && normCurrency(a.currency_code) === code)
  const named = pool.find((a) => a.name === `Efectivo ${code}`)
  return (named || pool[0])?.id ?? null
}

/**
 * @returns {{ action: 'skip' | 'locked' | 'update', patch?: object }}
 */
export function planRecurringPostingAlign(template, tx, { closedThrough = null, accounts = [], isDateLocked, currencyOnly = false } = {}) {
  if (!template || !tx) return { action: 'skip' }
  const amount = Number(template.amount)
  if (!Number.isFinite(amount)) return { action: 'skip' }
  const sameAmount = moneyEqual(tx.amount, amount)
  const sameCurrency = normCurrency(tx.currency) === normCurrency(template.currency)
  if (sameAmount && sameCurrency) return { action: 'skip' }
  // En el arreglo automático solo se corrige la moneda si el monto sigue igual.
  // Un pago con otro monto se dejó así a propósito y no se pisa al abrir la app.
  if (currencyOnly && !sameAmount) return { action: 'skip' }

  const locked = typeof isDateLocked === 'function'
    ? isDateLocked(tx.date, closedThrough)
    : false
  if (locked) return { action: 'locked' }

  const wasFullyPaid = tx.status === 'paid' || moneyEqual(tx.paid_amount, tx.amount)
  const paid = wasFullyPaid ? amount : Math.min(Number(tx.paid_amount) || 0, amount)
  const patch = {
    amount,
    currency: String(template.currency || '').trim(),
    paid_amount: paid,
  }
  if (!sameCurrency) {
    patch.account_id = accountForCurrency(accounts, template)
  }
  return { action: 'update', patch }
}

export function alignResultMessage(result) {
  if (!result?.updated) return null
  const n = Number(result.updated)
  const head = n === 1
    ? 'Se corrigió 1 pago que seguía con la moneda o el monto anterior.'
    : `Se corrigieron ${n} pagos que seguían con la moneda o el monto anterior.`
  const monedas = (result.currencies || []).filter(Boolean)
  const where = monedas.length
    ? ` Elige ${monedas.join(' o ')} en el panel de inicio para verlos en las gráficas.`
    : ''
  const locked = Number(result.locked) || 0
  const closed = locked > 0
    ? (locked === 1
      ? ' 1 pago está en un período cerrado y no se modificó.'
      : ` ${locked} pagos están en un período cerrado y no se modificaron.`)
    : ''
  return `${head}${where}${closed}`
}
