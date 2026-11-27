import { describe, it, expect } from 'vitest'
import { monthlySalaryProjection } from '@/utils/salaryProjection'

describe('monthlySalaryProjection', () => {
  it('suma quincenales ×2 y mensuales ×1; ignora inactivos y no-nómina', () => {
    const total = monthlySalaryProjection([
      { category: 'Nómina', amount: 1000, frequency: 'biweekly', is_active: true },
      { category: 'Nómina', amount: 500, frequency: 'monthly', is_active: true },
      { category: 'Nómina', amount: 999, frequency: 'monthly', is_active: false },
      { category: 'Alquiler', amount: 800, frequency: 'monthly', is_active: true },
    ])
    expect(total).toBe(2500)
  })

  it('devuelve 0 con lista vacía', () => {
    expect(monthlySalaryProjection([])).toBe(0)
    expect(monthlySalaryProjection()).toBe(0)
  })
})
