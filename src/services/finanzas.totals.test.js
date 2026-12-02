import { describe, expect, it, vi } from 'vitest'

vi.mock('@/config/supabase', () => ({ supabase: {} }))
vi.mock('@/services/notifyWrap', () => ({ withCrud: async (_m, fn) => fn() }))
vi.mock('@/services/auditLogger', () => ({ logAction: vi.fn() }))
vi.mock('@/services/exchangeRates', () => ({ getRateForDate: vi.fn(async () => null) }))

import { computeTotals } from './finanzas'

describe('computeTotals — parte pendiente', () => {
  it('suma el registrado completo y separa el saldo abierto de CxC/CxP', () => {
    const t = computeTotals([
      { type: 'income', currency: 'CUP', amount: 1000, status: 'paid', paid_amount: 1000 },
      { type: 'income', currency: 'CUP', amount: 500, status: 'pending', paid_amount: 0 },
      { type: 'income', currency: 'CUP', amount: 300, status: 'partial', paid_amount: 100 },
      { type: 'expense', currency: 'CUP', amount: 200, status: 'pending', paid_amount: 0 },
      { type: 'expense', currency: 'USD', amount: 50, status: 'paid', paid_amount: 50 },
      { type: 'transfer', currency: 'CUP', amount: 999, status: 'pending', paid_amount: 0 },
    ])
    expect(t.income).toEqual({ CUP: 1800 })
    expect(t.expense).toEqual({ CUP: 200, USD: 50 })
    expect(t.pending.income).toEqual({ CUP: 700 })
    expect(t.pending.expense).toEqual({ CUP: 200 })
  })

  it('filas sin status (legado) se tratan como pagadas', () => {
    const t = computeTotals([{ type: 'income', currency: 'USD', amount: 10 }])
    expect(t.income).toEqual({ USD: 10 })
    expect(t.pending).toEqual({ income: {}, expense: {} })
  })
})
