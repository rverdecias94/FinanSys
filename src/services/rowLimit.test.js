import { beforeEach, describe, expect, it, vi } from 'vitest'

// Simula la API de Supabase: NUNCA devuelve más de 1.000 filas y no avisa al recortar.
const mocks = vi.hoisted(() => ({ tables: {}, rpc: vi.fn(), requests: [] }))

vi.mock('@/config/supabase', () => ({
  supabase: {
    rpc: mocks.rpc,
    from: (table) => {
      let rows = [...(mocks.tables[table] || [])]
      let cap = 1000
      const q = {
        select: () => q,
        neq: (c, v) => { rows = rows.filter((r) => r[c] !== v); return q },
        eq: (c, v) => { if (c !== 'user_id') rows = rows.filter((r) => r[c] === v); return q },
        in: (c, v) => { rows = rows.filter((r) => v.includes(r[c])); return q },
        gt: (c, v) => { rows = rows.filter((r) => r[c] > v); return q },
        gte: (c, v) => { rows = rows.filter((r) => r[c] >= v); return q },
        lte: (c, v) => { rows = rows.filter((r) => r[c] <= v); return q },
        lt: (c, v) => { rows = rows.filter((r) => r[c] < v); return q },
        or: () => q,
        order: (c, { ascending } = {}) => {
          if (c === 'id') rows.sort((a, b) => (ascending ? a.id - b.id : b.id - a.id))
          return q
        },
        limit: (n) => { cap = Math.min(n, 1000); return q },
        then: (ok, ko) => {
          mocks.requests.push(table)
          return Promise.resolve({ data: rows.slice(0, cap), error: null }).then(ok, ko)
        },
      }
      return q
    },
  },
}))
vi.mock('@/services/notifyWrap', () => ({ withCrud: async (_m, fn) => fn() }))
vi.mock('@/services/auditLogger', () => ({ logAction: vi.fn() }))
vi.mock('@/services/exchangeRates', () => ({ getRateForDate: vi.fn(async () => null) }))
vi.mock('@/services/team', () => ({ getEffectiveUserId: () => 'owner' }))

import { listAccountBalancesWithTransfers } from './accounts'
import { fetchAllRows } from './fetchAllRows'
import {
  computeTotals, fetchSettledCashSources, getDashboardStats, getFilteredTotals,
  getFinancialDistribution, getMonthlySummary, getYearlySummary,
} from './finanzas'
import { listOfferProducts } from './storeOffers'
import { supabase } from '@/config/supabase'

const now = new Date()
const year = now.getFullYear()
const month = now.getMonth() + 1
const thisMonth = new Date(Date.UTC(year, month - 1, 1, 5)).toISOString()
const MISSING = { data: null, error: { code: 'PGRST202' } }

const sales = (n, extra = {}) => Array.from({ length: n }, (_, i) => ({
  id: i + 1, type: 'income', currency: 'CUP', category: 'Ventas', status: 'paid',
  amount: 2, paid_amount: 2, date: thisMonth, account_id: 7, ...extra,
}))

beforeEach(() => {
  mocks.requests.length = 0
  mocks.rpc.mockReset().mockResolvedValue(MISSING)
  mocks.tables = {
    accounts: [{ id: 7, name: 'Efectivo CUP', currency_code: 'CUP', opening_balance: 100, is_active: true }],
    transactions: sales(2500),
  }
})

describe('fetchAllRows', () => {
  it.each([0, 999, 1000, 1001, 2500])('trae las %i filas, sin repetir', async (n) => {
    mocks.tables.transactions = sales(n)
    const rows = await fetchAllRows(() => supabase.from('transactions').select('id'))
    expect(new Set(rows.map((r) => r.id)).size).toBe(n)
    expect(rows).toHaveLength(n)
  })
})

describe('más de 1.000 movimientos, sin la función de servidor', () => {
  it('saldo de caja completo, con transferencias', async () => {
    mocks.tables.account_transfers = [
      { id: 1, from_account_id: 7, to_account_id: 8, amount: 50, status: 'posted' },
      { id: 2, from_account_id: 7, to_account_id: 8, amount: 999, status: 'void' },
    ]
    expect((await listAccountBalancesWithTransfers({ userId: 'u' }))[0].balance).toBe(5050)
  })

  it('panel, resúmenes, distribución y totales filtrados', async () => {
    expect((await getDashboardStats('u')).income.current.CUP).toBe(5000)
    expect((await getMonthlySummary('u', null, year, month)).income.byCategory.Ventas.CUP).toBe(5000)
    expect((await getYearlySummary('u', null, year))[month].income.CUP).toBe(5000)
    expect((await getFinancialDistribution('u'))[0].value).toBe(5000)
    expect((await getFilteredTotals({ userId: 'u' })).income.CUP).toBe(5000)
  })

  it('flujo liquidado: todas las ventas y sus abonos', async () => {
    mocks.tables.account_payments = [{ id: 1, transaction_id: 2400, paid_at: '2000-01-01', amount: 1 }]
    const res = await fetchSettledCashSources({ from: `${year}-01-01`, userId: 'u' })
    expect(res.transactions).toHaveLength(2500)
    expect(res.paymentCountsByTx[2400]).toBe(1)
    expect(res.paymentCountsByTx[1]).toBe(0)
  })
})

describe('con la función de servidor', () => {
  it('usa las sumas ya hechas y no descarga movimientos', async () => {
    mocks.rpc.mockResolvedValue({
      data: [{
        date: thisMonth, type: 'income', currency: 'CUP', category: 'Ventas', status: 'partial',
        amount: 90000, paid_amount: 60000, open_amount: 30000,
      }],
      error: null,
    })
    expect((await getYearlySummary('u', null, year))[month].income.CUP).toBe(90000)
    const totals = await getFilteredTotals({ userId: 'u' })
    expect(totals.income.CUP).toBe(90000)
    expect(totals.pending.income.CUP).toBe(30000)
    expect(mocks.requests).not.toContain('transactions')
  })

  it('un saldo pagado de más no resta de lo pendiente de otra cuenta', () => {
    const t = computeTotals([{ type: 'income', currency: 'CUP', status: 'partial', amount: 10, paid_amount: 12, open_amount: 3 }])
    expect(t.pending.income.CUP).toBe(3)
  })

  it('saldo de caja = apertura + neto del servidor', async () => {
    mocks.rpc.mockResolvedValue({ data: [{ account_id: 7, net: 5000.1 }], error: null })
    expect((await listAccountBalancesWithTransfers({ userId: 'u' }))[0].balance).toBe(5100.1)
    expect(mocks.requests).toEqual(['accounts'])
  })

  it('otro error no se disfraza de saldo', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code: '57014' } })
    await expect(getDashboardStats('u')).rejects.toMatchObject({ code: '57014' })
    await expect(listAccountBalancesWithTransfers({ userId: 'u' })).rejects.toMatchObject({ code: '57014' })
  })
})

describe('catálogo del Sitio Web', () => {
  it('ofrece todos los productos para las ofertas, en orden alfabético', async () => {
    mocks.tables = {
      products: Array.from({ length: 1500 }, (_, i) => ({
        id: i + 1, name: `P${String(1500 - i).padStart(4, '0')}`, is_for_sale: true, sale_channel: 'all',
      })),
    }
    const list = await listOfferProducts('owner')
    expect(list).toHaveLength(1500)
    expect(list[0].name).toBe('P0001')
  })
})
