import { getDashboardStats, listAllOpenAccounts, fetchTransactionSums } from '@/services/finanzas'
import { getExchangeRates } from '@/services/exchangeRates'
import { listRecurringTransactions } from '@/services/recurringTransactions'
import { listStockLevels } from '@/services/almacen'
import { buildCashRadar } from '@/utils/cashRadar'

// Ventana para estimar las "entradas típicas por día" desde el historial real.
const INCOME_WINDOW_DAYS = 28

async function listLowStockProducts(userId, businessId) {
  return (await listStockLevels(userId, businessId))
    .filter((p) => Number(p.stock) <= Number(p.min_stock ?? 5))
    .sort((a, b) => Number(a.stock) - Number(b.stock))
    .slice(0, 15)
}

function localDateIso(d) {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

/**
 * Promedio de entradas reales por día y por moneda, de los últimos INCOME_WINDOW_DAYS días.
 * Usa la RPC de sumas (sin el corte de 1.000 filas) y excluye FX/mensajería/transferencias.
 * Dividir entre la ventana completa es conservador (subestima en negocios que no venden a diario).
 */
async function getTypicalDailyIncome(userId, businessId) {
  const now = new Date()
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const start = new Date(today)
  start.setDate(start.getDate() - INCOME_WINDOW_DAYS)

  const rows = await fetchTransactionSums({
    from: localDateIso(start),
    before: localDateIso(today), // exclusivo → últimos 28 días completos, sin el parcial de hoy
    type: 'income',
    excludeFx: true,
    userId,
    businessId,
  }).catch(() => [])

  const perCurrency = {}
  for (const r of rows || []) {
    if (r?.status === 'void' || r?.type !== 'income') continue
    const cur = String(r.currency || '').toUpperCase()
    if (!cur) continue
    perCurrency[cur] = (perCurrency[cur] || 0) + Number(r.amount || 0)
  }
  const daily = {}
  for (const [cur, total] of Object.entries(perCurrency)) {
    const avg = total / INCOME_WINDOW_DAYS
    if (avg > 0) daily[cur] = avg
  }
  return daily
}

/**
 * Carga datos del negocio y arma el Radar Ultra (proyección de caja).
 * Sin APIs de pago ni modelos externos.
 */
export async function getCashRadar({
  userId,
  businessId,
  baseCurrency = 'USD',
  horizonDays = 30,
} = {}) {
  if (!userId) throw new Error('Se requiere sesión')

  const [stats, recurring, receivables, payables, lowStock, rates, dailyIncomeByCurrency] = await Promise.all([
    getDashboardStats(userId, businessId),
    listRecurringTransactions({ userId, businessId }).catch(() => []),
    listAllOpenAccounts({ direction: 'receivable', userId, businessId }).catch(() => []),
    listAllOpenAccounts({ direction: 'payable', userId, businessId }).catch(() => []),
    listLowStockProducts(userId, businessId).catch(() => []),
    getExchangeRates(userId, businessId).catch(() => ({})),
    getTypicalDailyIncome(userId, businessId).catch(() => ({})),
  ])

  return buildCashRadar({
    balances: stats?.balance || {},
    baseCurrency,
    horizonDays,
    rates: rates || {},
    recurring: (recurring || []).filter((r) => r.is_active !== false),
    receivables,
    payables,
    lowStock,
    dailyIncomeByCurrency,
  })
}
