/**
 * Saldo de una cuenta de caja/banco.
 * opening + cobrado (paid_amount) con signo: income +, expense −.
 */

export function signedPaidAmount(tx) {
  const paid = Number(tx?.paid_amount)
  if (!Number.isFinite(paid) || paid === 0) return 0
  if (tx?.type === 'income') return paid
  if (tx?.type === 'expense') return -paid
  return 0
}

/**
 * @param {{ opening_balance?: number|string }} account
 * @param {Array<{ account_id?: number|string, type?: string, paid_amount?: number|string }>} transactions
 */
export function balanceForAccount(account, transactions = []) {
  const opening = Number(account?.opening_balance) || 0
  const id = account?.id
  if (id == null) return opening
  let sum = 0
  for (const tx of transactions || []) {
    if (String(tx?.account_id) !== String(id)) continue
    sum += signedPaidAmount(tx)
  }
  return Math.round((opening + sum) * 100) / 100
}

export function defaultCashAccountName(currencyCode) {
  return `Efectivo ${String(currencyCode || '').toUpperCase()}`
}
