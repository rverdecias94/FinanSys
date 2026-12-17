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

/**
 * Disponible por moneda separado en efectivo (type 'cash') y transferencia/banco (type 'bank').
 * `rows` = cuentas con `balance` (listAccountBalances*). ? [{ currency, cash, bank, total }]
 */
export function balancesByKind(rows = []) {
  const by = {}
  for (const a of rows) {
    const cur = a.currency_code
    by[cur] ||= { currency: cur, cash: 0, bank: 0, total: 0 }
    const bal = Number(a.balance) || 0
    if (a.type === 'bank') by[cur].bank += bal
    else by[cur].cash += bal
    by[cur].total += bal
  }
  return Object.values(by).sort((x, y) => x.currency.localeCompare(y.currency))
}

// ─── Cajas agrupadas (accounts.box_group) ────────────────────────────────

export const MAIN_BOX_NAME = 'Caja Principal'
export const BOX_GROUP_MAX = 60
export const SECTION_NAME_MAX = 40
export const MAX_SECTIONS = 8

/** Nombre de grupo limpio (espacios colapsados, ≤60). Vacío → null (= sin grupo). */
export function normalizeBoxGroup(value) {
  const s = String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, BOX_GROUP_MAX)
  return s || null
}

const lower = (s) => String(s ?? '').toLocaleLowerCase('es')
const upperCode = (s) => String(s ?? '').trim().toUpperCase()

/** ¿Las filas traen la columna? (listAccounts hace select('*'): sin migración la clave no existe.) */
export function hasBoxGroupColumn(rows) {
  return Array.isArray(rows) && rows.some((r) => r && Object.prototype.hasOwnProperty.call(r, 'box_group'))
}

/** Saldo por moneda de un conjunto de cuentas ACTIVAS. Nunca mezcla monedas distintas. */
export function balancesByCurrency(accounts = []) {
  const by = {}
  for (const a of accounts) {
    if (a?.is_active === false) continue
    const cur = upperCode(a.currency_code)
    by[cur] ||= { currency: cur, balance: 0, cash: 0, bank: 0 }
    const bal = Number(a.balance) || 0
    by[cur].balance += bal
    if (a.type === 'bank') by[cur].bank += bal
    else by[cur].cash += bal
  }
  const round = (n) => Math.round(n * 100) / 100
  return Object.values(by)
    .map((e) => ({ ...e, balance: round(e.balance), cash: round(e.cash), bank: round(e.bank) }))
    .sort((x, y) => x.currency.localeCompare(y.currency))
}

/**
 * Agrupa cuentas por `box_group` (sin distinguir mayúsculas). Cada grupo → una entrada con sus
 * monedas; cada cuenta sin grupo → su propia entrada (como antes). Primero los grupos (A–Z), luego
 * las sueltas en el orden recibido. `byCurrency` suma por moneda, jamás entre monedas.
 * @returns {Array<{ key, name, grouped, accounts, byCurrency }>}
 */
export function groupAccounts(rows = []) {
  const groups = new Map()
  const loose = []
  for (const a of rows) {
    const g = normalizeBoxGroup(a?.box_group)
    if (!g) {
      loose.push({ key: `a:${a.id}`, name: a.name, grouped: false, accounts: [a], byCurrency: balancesByCurrency([a]) })
      continue
    }
    const k = lower(g)
    let entry = groups.get(k)
    if (!entry) {
      entry = { key: `g:${k}`, name: g, grouped: true, accounts: [] }
      groups.set(k, entry)
    }
    entry.accounts.push(a)
  }
  const grouped = [...groups.values()]
    .map((g) => ({ ...g, byCurrency: balancesByCurrency(g.accounts) }))
    .sort((x, y) => x.name.localeCompare(y.name, 'es'))
  return [...grouped, ...loose]
}

/** Nombres de grupo distintos ya usados (para sugerir en «Pertenece a caja»). */
export function existingBoxGroups(rows = []) {
  const seen = new Map()
  for (const a of rows) {
    const g = normalizeBoxGroup(a?.box_group)
    if (g && !seen.has(lower(g))) seen.set(lower(g), g)
  }
  return [...seen.values()].sort((x, y) => x.localeCompare(y, 'es'))
}

/** «Tienda, Cafetería» → ['Tienda','Cafetería'] (sin repetidos, ≤40 car., ≤8). */
export function parseSectionNames(text) {
  const out = []
  const seen = new Set()
  for (const raw of String(text ?? '').split(/[,;\n]/)) {
    const s = raw.replace(/\s+/g, ' ').trim().slice(0, SECTION_NAME_MAX)
    if (!s || seen.has(lower(s))) continue
    seen.add(lower(s))
    out.push(s)
    if (out.length >= MAX_SECTIONS) break
  }
  return out
}

/**
 * Plan del asistente de cajas: solo CREA cuentas nuevas (nunca renombra ni mueve las existentes).
 * mode: 'single' (Caja Principal {MON} agrupadas) · 'per_currency' (Efectivo {MON}, sin grupo,
 * solo si la moneda aún no tiene caja) · 'sections' ({Sección} {MON}, un grupo por sección).
 * @returns {{ toCreate: Array<{name,type,currency_code,box_group}>, skipped: number }}
 */
export function planAccountsWizard({ mode, currencies = [], sections = [], existing = [] } = {}) {
  const curs = [...new Set(currencies.map(upperCode).filter(Boolean))]
  const taken = new Set(existing.map((a) => `${lower(a.name)}|${upperCode(a.currency_code)}`))
  const withCash = new Set(existing.map((a) => upperCode(a.currency_code)))
  const wanted = []
  if (mode === 'single') {
    for (const c of curs) wanted.push({ name: `${MAIN_BOX_NAME} ${c}`, currency_code: c, box_group: MAIN_BOX_NAME })
  } else if (mode === 'per_currency') {
    for (const c of curs) {
      if (withCash.has(c)) { wanted.push({ skip: true }); continue }
      wanted.push({ name: defaultCashAccountName(c), currency_code: c, box_group: null })
    }
  } else if (mode === 'sections') {
    for (const s of sections) {
      for (const c of curs) wanted.push({ name: `${s} ${c}`, currency_code: c, box_group: s })
    }
  }
  const toCreate = []
  let skipped = 0
  for (const w of wanted) {
    if (w.skip || taken.has(`${lower(w.name)}|${w.currency_code}`)) { skipped += 1; continue }
    toCreate.push({ ...w, type: 'cash' })
  }
  return { toCreate, skipped }
}
