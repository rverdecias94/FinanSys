import { describe, expect, it } from 'vitest'
import { isDateInClosedPeriod } from '@/utils/periodLock'
import {
  alignResultMessage,
  planRecurringPostingAlign,
  recurringIdOf,
} from './recurringPostingAlign'

const accounts = [
  { id: 1, name: 'Efectivo USD', currency_code: 'USD', is_active: true },
  { id: 2, name: 'Efectivo CUP', currency_code: 'CUP', is_active: true },
]

const template = {
  id: 9,
  amount: 9500,
  currency: 'CUP',
  account_id: 2,
}

describe('planRecurringPostingAlign', () => {
  it('pasa un sueldo generado en USD a CUP y a la caja de esa moneda', () => {
    const plan = planRecurringPostingAlign(template, {
      id: 40,
      date: '2026-11-10',
      amount: 9500,
      currency: 'USD',
      paid_amount: 9500,
      status: 'paid',
      account_id: 1,
      details: { recurring_id: 9 },
    }, { accounts, closedThrough: '2026-10-31', isDateLocked: isDateInClosedPeriod })

    expect(plan.action).toBe('update')
    expect(plan.patch).toEqual({
      amount: 9500,
      currency: 'CUP',
      paid_amount: 9500,
      account_id: 2,
    })
  })

  it('no toca un pago que ya coincide con la plantilla', () => {
    const plan = planRecurringPostingAlign(template, {
      amount: '9500.00',
      currency: 'cup',
      paid_amount: 9500,
      status: 'paid',
    }, { accounts, isDateLocked: isDateInClosedPeriod })
    expect(plan.action).toBe('skip')
  })

  it('no reescribe un pago de un período cerrado', () => {
    const plan = planRecurringPostingAlign(template, {
      date: '2026-10-15',
      amount: 9500,
      currency: 'USD',
      paid_amount: 9500,
      status: 'paid',
      account_id: 1,
    }, { accounts, closedThrough: '2026-10-31', isDateLocked: isDateInClosedPeriod })
    expect(plan.action).toBe('locked')
  })

  it('en el arreglo automático no pisa un pago cuyo monto ya se cambió a mano', () => {
    const plan = planRecurringPostingAlign(template, {
      date: '2026-11-10',
      amount: 10000,
      currency: 'USD',
      paid_amount: 10000,
      status: 'paid',
      account_id: 1,
    }, { accounts, closedThrough: null, isDateLocked: isDateInClosedPeriod, currencyOnly: true })
    expect(plan.action).toBe('skip')
  })

  it('corrige el monto y conserva la caja si la moneda no cambió', () => {
    const plan = planRecurringPostingAlign(
      { ...template, amount: 8000 },
      {
        date: '2026-11-10',
        amount: 9500,
        currency: 'CUP',
        paid_amount: 9500,
        status: 'paid',
        account_id: 2,
      },
      { accounts, closedThrough: null, isDateLocked: isDateInClosedPeriod },
    )
    expect(plan.action).toBe('update')
    expect(plan.patch).toEqual({
      amount: 8000,
      currency: 'CUP',
      paid_amount: 8000,
    })
  })
})

describe('recurringIdOf', () => {
  it('lee el id aunque venga como número dentro del JSON', () => {
    expect(recurringIdOf({ details: { recurring_id: 9 } })).toBe('9')
    expect(recurringIdOf({ details: '{"recurring_id":"9"}' })).toBe('9')
  })
})

describe('alignResultMessage', () => {
  it('explica que hay que mirar la moneda corregida en el panel', () => {
    expect(alignResultMessage({ updated: 2, locked: 0, currencies: ['CUP'] })).toBe(
      'Se corrigieron 2 pagos que seguían con la moneda o el monto anterior. Elige CUP en el panel de inicio para verlos en las gráficas.',
    )
  })

  it('no avisa si no hubo nada que corregir', () => {
    expect(alignResultMessage({ updated: 0, locked: 0, currencies: [] })).toBeNull()
  })
})
