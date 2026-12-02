/**
 * Saldo de una cuenta de caja/banco.
 * opening + cobrado (paid_amount) con signo: income +, expense −
 * + transferencias internas (entradas − salidas, sin las anuladas).
 */

export function signedPaidAmount(tx) {
  const paid = Number(tx?.paid_amount)
  if (!Number.isFinite(paid) || paid === 0) return 0
  if (tx?.type === 'income') return paid
  if (tx?.type === 'expense') return -paid
  return 0
}

/** Efecto de una transferencia sobre una cuenta: + si entra, − si sale; 0 si está anulada. */
export function signedTransferAmount(transfer, accountId) {
  if (!transfer || transfer.status === 'void') return 0
  const amount = Number(transfer.amount)
  if (!Number.isFinite(amount) || amount <= 0) return 0
  const id = String(accountId)
  if (String(transfer.to_account_id) === id) return amount
  if (String(transfer.from_account_id) === id) return -amount
  return 0
}

/**
 * @param {{ id?: number|string, opening_balance?: number|string }} account
 * @param {Array<{ account_id?: number|string, type?: string, paid_amount?: number|string }>} transactions
 * @param {Array<{ from_account_id: number|string, to_account_id: number|string, amount: number|string, status?: string }>} transfers
 */
export function balanceForAccount(account, transactions = [], transfers = []) {
  const opening = Number(account?.opening_balance) || 0
  const id = account?.id
  if (id == null) return opening
  let sum = 0
  for (const tx of transactions || []) {
    if (String(tx?.account_id) !== String(id)) continue
    sum += signedPaidAmount(tx)
  }
  for (const tr of transfers || []) sum += signedTransferAmount(tr, id)
  return Math.round((opening + sum) * 100) / 100
}

/** Valida un borrador de transferencia. Devuelve el error en español o null. */
export function validateTransferDraft({ fromId, toId, amount, accounts = [] }) {
  if (!fromId || !toId) return 'Elige la cuenta de origen y la de destino'
  if (String(fromId) === String(toId)) return 'Elige dos cuentas distintas'
  const from = accounts.find((a) => String(a.id) === String(fromId))
  const to = accounts.find((a) => String(a.id) === String(toId))
  if (!from || !to) return 'Cuenta no encontrada'
  if (String(from.currency_code).toUpperCase() !== String(to.currency_code).toUpperCase()) {
    return 'Solo puedes transferir entre cuentas de la misma moneda'
  }
  const n = Number(String(amount ?? '').replace(',', '.'))
  if (!Number.isFinite(n) || n <= 0) return 'El monto debe ser mayor que cero'
  return null
}

export function defaultCashAccountName(currencyCode) {
  return `Efectivo ${String(currencyCode || '').toUpperCase()}`
}
