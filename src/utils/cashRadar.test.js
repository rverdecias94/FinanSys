import { describe, expect, it } from 'vitest'
import {
  buildCashRadar,
  expandRecurringOccurrences,
  scheduleOpenAccounts,
} from '@/utils/cashRadar'

describe('cashRadar', () => {
  const today = new Date(2026, 9, 28) // 28 oct 2026

  it('expande recurrentes mensuales dentro del horizonte', () => {
    const occ = expandRecurringOccurrences(
      {
        id: 1,
        is_active: true,
        type: 'expense',
        amount: 100,
        currency: 'USD',
        description: 'Alquiler',
        frequency: 'monthly',
        next_run: '2026-11-01',
      },
      today,
      new Date(2026, 11, 28), // +60d approx
    )
    expect(occ.length).toBeGreaterThanOrEqual(1)
    expect(occ[0].date).toBe('2026-11-01')
    expect(occ[0].amount).toBe(100)
  })

  it('pone CxC vencidas en el día de inicio', () => {
    const scheduled = scheduleOpenAccounts(
      [{
        id: 9,
        amount: 800,
        paid_amount: 0,
        currency: 'USD',
        due_date: '2026-10-01',
        contact: { name: 'Cliente A' },
        description: 'Factura',
      }],
      today,
      'receivable',
    )
    expect(scheduled).toHaveLength(1)
    expect(scheduled[0].date).toBe('2026-10-28')
    expect(scheduled[0].overdue).toBe(true)
    expect(scheduled[0].type).toBe('income')
  })

  it('acepta horizonte de 15 días (plan Negocio)', () => {
    const radar = buildCashRadar({
      today,
      baseCurrency: 'USD',
      horizonDays: 15,
      balances: { USD: 100 },
      recurring: [],
      receivables: [],
      payables: [],
    })
    expect(radar.horizonDays).toBe(15)
    expect(radar.series).toHaveLength(16)
  })

  it('proyecta saldo y detecta primer día negativo', () => {
    const radar = buildCashRadar({
      today,
      baseCurrency: 'USD',
      horizonDays: 30,
      balances: { USD: 50 },
      recurring: [{
        id: 1,
        is_active: true,
        type: 'expense',
        amount: 200,
        currency: 'USD',
        description: 'Nómina',
        frequency: 'monthly',
        next_run: '2026-10-30',
      }],
      receivables: [],
      payables: [],
      lowStock: [{ id: 3, name: 'Tortillas', stock: 2, min_stock: 20 }],
    })

    expect(radar.startBalance).toBe(50)
    expect(radar.firstNegativeDay).toBe('2026-10-30')
    expect(radar.endBalance).toBe(-150)
    expect(radar.actions.some((a) => a.kind === 'cash')).toBe(true)
    expect(radar.actions.some((a) => a.kind === 'stock')).toBe(true)
    expect(radar.series).toHaveLength(31)
  })

  it('15 y 90 días dejan de coincidir cuando el gasto recurrente está en CUP', () => {
    const today = new Date(2026, 10, 27)
    const recurring = [{
      id: 5,
      is_active: true,
      type: 'expense',
      amount: 1500,
      currency: 'CUP',
      description: 'Pago de custodio',
      frequency: 'daily',
      next_run: '2026-11-28',
    }]
    const rates = { CUP: { units_per_base: 980 } }
    const shared = {
      today,
      baseCurrency: 'USD',
      balances: { USD: 2004.6 },
      recurring,
      rates,
      receivables: [],
      payables: [],
    }
    const short = buildCashRadar({ ...shared, horizonDays: 15 })
    const long = buildCashRadar({ ...shared, horizonDays: 90 })
    expect(short.convertedCurrencies).toEqual(['CUP'])
    expect(short.totalOut).toBeGreaterThan(0)
    expect(long.totalOut).toBeGreaterThan(short.totalOut)
    expect(long.endBalance).toBeLessThan(short.endBalance)
    expect(short.startBalance).toBe(2004.6)
    expect(short.actions.some((a) => a.id === 'cash-down')).toBe(true)
    expect(short.firstNegativeDay).toBeNull()
  })

  it('suma entradas típicas en la línea esperado y calcula la meta de equilibrio', () => {
    const radar = buildCashRadar({
      today,
      baseCurrency: 'USD',
      horizonDays: 30,
      balances: { USD: 300 },
      recurring: [{
        id: 1,
        is_active: true,
        type: 'expense',
        amount: 200,
        currency: 'USD',
        description: 'Nómina',
        frequency: 'monthly',
        next_run: '2026-10-30',
      }],
      receivables: [],
      payables: [],
      dailyIncomeByCurrency: { USD: 10 },
    })

    expect(radar.hasIncomeSignal).toBe(true)
    expect(radar.dailyIncome).toBe(10)
    // Comprometido: 300 − 200 = 100. Baja 200 en 30 días → 200/30 = 6,67/día.
    expect(radar.series.at(-1).committed).toBe(100)
    expect(radar.series.at(-1).expected).toBe(400) // 100 + 10×30
    expect(radar.series.at(-1).balance).toBe(100)  // compat: balance = comprometido
    expect(radar.breakEvenPerDay).toBe(6.67)
    expect(radar.expectedEndBalance).toBe(400)
    // Entradas proyectadas incluyen las ventas típicas: 0 comprometidas + 10×30.
    expect(radar.projectedIn).toBe(300)
    // Con ventas típicas el esperado queda por encima de hoy → sin alarma de "la caja baja".
    expect(radar.actions.some((a) => a.id === 'cash-down')).toBe(false)
  })

  it('sin ingresos, hasIncomeSignal es false y esperado = comprometido', () => {
    const radar = buildCashRadar({
      today,
      baseCurrency: 'USD',
      horizonDays: 15,
      balances: { USD: 500 },
      recurring: [],
      receivables: [],
      payables: [],
    })
    expect(radar.hasIncomeSignal).toBe(false)
    expect(radar.dailyIncome).toBe(0)
    expect(radar.projectedIn).toBe(radar.totalIn)
    expect(radar.series.every((s) => s.expected === s.committed)).toBe(true)
  })

  it('convierte las entradas típicas de otra moneda a la base', () => {
    const radar = buildCashRadar({
      today,
      baseCurrency: 'USD',
      horizonDays: 30,
      balances: { USD: 1000 },
      recurring: [],
      receivables: [],
      payables: [],
      rates: { CUP: { units_per_base: 980 } },
      dailyIncomeByCurrency: { CUP: 9800 },
    })
    expect(radar.dailyIncome).toBe(10) // 9800 / 980
    expect(radar.hasIncomeSignal).toBe(true)
  })

  it('la meta de equilibrio es 0 cuando la caja no baja', () => {
    const radar = buildCashRadar({
      today,
      baseCurrency: 'USD',
      horizonDays: 30,
      balances: { USD: 1000 },
      recurring: [],
      receivables: [],
      payables: [],
      dailyIncomeByCurrency: { USD: 5 },
    })
    expect(radar.breakEvenPerDay).toBe(0)
    expect(radar.expectedEndBalance).toBe(1150) // 1000 + 5×30
  })

  it('no cuenta dos veces CxC pendiente ya metida en el ledger', () => {
    // Ledger 1000 incluye CxC pendiente 800; caja usable = 200
    const radar = buildCashRadar({
      today,
      baseCurrency: 'USD',
      horizonDays: 30,
      balances: { USD: 1000 },
      recurring: [],
      receivables: [{
        id: 1,
        amount: 800,
        paid_amount: 0,
        currency: 'USD',
        due_date: '2026-11-10',
        contact: { name: 'Cliente' },
      }],
      payables: [],
      lowStock: [],
    })
    expect(radar.startBalance).toBe(200)
    expect(radar.series.find((s) => s.date === '2026-11-10')?.balance).toBe(1000)
    expect(radar.openRecvTotal).toBe(800)
  })
})
