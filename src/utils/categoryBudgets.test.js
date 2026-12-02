import { describe, expect, it } from 'vitest'
import { buildCategoryBudgetStatus, getMonthBounds } from './categoryBudgets'

describe('category budgets', () => {
  it('calculates paid spending and flags exceeded limits', () => {
    const status = buildCategoryBudgetStatus(
      [{ category: 'Alimentación', currency_code: 'CUP', amount: 100, is_enabled: true }],
      [
        { type: 'expense', category: 'Alimentación', currency: 'CUP', amount: 60, paid_amount: 60, status: 'paid' },
        { type: 'expense', category: 'Alimentación', currency: 'CUP', amount: 50, paid_amount: 50, status: 'partial' },
        { type: 'expense', category: 'Alimentación', currency: 'CUP', amount: 900, paid_amount: 0, status: 'pending' },
        { type: 'expense', category: 'Alimentación', currency: 'CUP', amount: 900, paid_amount: 900, status: 'void' },
      ],
    )

    expect(status[0].spentAmount).toBe(110)
    expect(status[0].remainingAmount).toBe(-10)
    expect(status[0].percentage).toBe(110)
    expect(status[0].exceeded).toBe(true)
  })

  it('ignores disabled budgets', () => {
    const status = buildCategoryBudgetStatus(
      [{ category: 'Alimentación', currency_code: 'CUP', amount: 100, is_enabled: false }],
      [],
    )
    expect(status).toEqual([])
  })

  it('returns date-only month bounds', () => {
    expect(getMonthBounds('2026-02-01')).toEqual({
      start: '2026-02-01',
      end: '2026-02-28',
    })
  })
})
