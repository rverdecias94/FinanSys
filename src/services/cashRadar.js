import { getDashboardStats, listAllOpenAccounts } from '@/services/finanzas'
import { getExchangeRates } from '@/services/exchangeRates'
import { listRecurringTransactions } from '@/services/recurringTransactions'
import { listStockLevels } from '@/services/almacen'
import { buildCashRadar } from '@/utils/cashRadar'

async function listLowStockProducts(userId, businessId) {
  return (await listStockLevels(userId, businessId))
    .filter((p) => Number(p.stock) <= Number(p.min_stock ?? 5))
    .sort((a, b) => Number(a.stock) - Number(b.stock))
    .slice(0, 15)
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

  const [stats, recurring, receivables, payables, lowStock, rates] = await Promise.all([
    getDashboardStats(userId, businessId),
    listRecurringTransactions({ userId, businessId }).catch(() => []),
    listAllOpenAccounts({ direction: 'receivable', userId, businessId }).catch(() => []),
    listAllOpenAccounts({ direction: 'payable', userId, businessId }).catch(() => []),
    listLowStockProducts(userId, businessId).catch(() => []),
    getExchangeRates(userId, businessId).catch(() => ({})),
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
  })
}
