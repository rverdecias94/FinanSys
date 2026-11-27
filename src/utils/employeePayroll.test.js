import { describe, it, expect } from 'vitest'
import { filterNominaTransactions, sumPaidInRange } from '@/utils/employeePayroll'

describe('employeePayroll', () => {
  const txs = [
    { type: 'expense', category: 'Nómina', amount: 100, currency: 'USD', contact_id: 1, date: '2026-11-10' },
    { type: 'expense', category: 'Servicios', amount: 50, currency: 'USD', contact_id: 1, date: '2026-11-12' },
    { type: 'income', category: 'Nómina', amount: 20, currency: 'USD', contact_id: 1, date: '2026-11-15' },
  ]

  it('filtra nómina por contacto', () => {
    expect(filterNominaTransactions(txs, 1)).toHaveLength(1)
    expect(filterNominaTransactions(txs, 2)).toHaveLength(0)
  })

  it('suma pagado en rango', () => {
    const sum = sumPaidInRange(txs, '2026-11-01', '2026-11-30', 1)
    expect(sum.USD).toBe(100)
  })
})