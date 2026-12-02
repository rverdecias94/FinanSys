import { describe, expect, it } from 'vitest'
import {
  categoryBreakdown, filterDrilldownRows, matchesStatus, openAmount, summarizeByCurrency,
} from './drilldown'

const rows = [
  { id: 1, type: 'income', currency: 'CUP', amount: 126000, status: 'pending', paid_amount: 0, category: 'Alquileres' },
  { id: 2, type: 'expense', currency: 'CUP', amount: 1500, status: 'paid', paid_amount: 1500, category: 'Servicios' },
  { id: 3, type: 'expense', currency: 'CUP', amount: 6500, status: 'pending', paid_amount: 0, category: 'Impuestos' },
  { id: 4, type: 'income', currency: 'CUP', amount: 4000, status: 'partial', paid_amount: 1000, category: 'Ventas' },
  { id: 5, type: 'income', currency: 'USD', amount: 100, status: 'paid', paid_amount: 100, category: 'Ventas' },
  { id: 6, type: 'income', currency: 'CUP', amount: 999, status: 'void', paid_amount: 0, category: 'Ventas' },
  { id: 7, type: 'transfer', currency: 'CUP', amount: 500, status: 'paid', paid_amount: 500, category: 'Transferencia' },
]

describe('drilldown', () => {
  it('calculates only the open amount for pending and partial transactions', () => {
    expect(openAmount(rows[0])).toBe(126000)
    expect(openAmount(rows[3])).toBe(3000)
    expect(openAmount(rows[1])).toBe(0)
    expect(openAmount({ amount: 10 })).toBe(0)
  })

  it('summarizes all rows by currency without including voids or transfers', () => {
    const summary = summarizeByCurrency(rows)

    expect(summary.CUP).toMatchObject({
      income: 130000,
      expense: 8000,
      pendingIncome: 129000,
      pendingExpense: 6500,
      settledIncome: 1000,
      settledExpense: 1500,
      net: 122000,
      settledNet: -500,
    })
    expect(summary.USD.income).toBe(100)
    expect(summary.USD.pendingIncome).toBe(0)
  })

  it('groups categories by currency and sorts by amount', () => {
    const categories = categoryBreakdown(rows, 'income')

    expect(categories.CUP.map((entry) => entry.category)).toEqual(['Alquileres', 'Ventas'])
    expect(categories.CUP[0].pct).toBeCloseTo((126000 / 130000) * 100)
    expect(categories.USD).toEqual([{ category: 'Ventas', amount: 100, count: 1, pct: 100 }])
  })

  it('groups blank category names as Sin categoría', () => {
    const categories = categoryBreakdown([
      { type: 'expense', currency: 'CUP', amount: 5, status: 'paid', category: ' ' },
    ], 'expense')

    expect(categories.CUP[0].category).toBe('Sin categoría')
  })

  it('filters by type and status, excluding voids and transfers', () => {
    expect(filterDrilldownRows(rows).map((transaction) => transaction.id)).toEqual([1, 2, 3, 4, 5])
    expect(filterDrilldownRows(rows, { type: 'income', status: 'pending' }).map((transaction) => transaction.id)).toEqual([1, 4])
    expect(filterDrilldownRows(rows, { type: 'expense', status: 'settled' }).map((transaction) => transaction.id)).toEqual([2])
    expect(matchesStatus(rows[3], 'settled')).toBe(false)
  })
})
