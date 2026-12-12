import { describe, it, expect } from 'vitest'
import { isPayrollConfigured } from './employeePayroll'

describe('isPayrollConfigured', () => {
  it('es false cuando no hay nada configurado ni datos', () => {
    expect(
      isPayrollConfigured({ employeeCount: 0, activeTemplates: 0, projected: 0, paidTotal: 0 }),
    ).toBe(false)
  })

  it('es false con snapshot nulo o indefinido', () => {
    expect(isPayrollConfigured(null)).toBe(false)
    expect(isPayrollConfigured(undefined)).toBe(false)
  })

  it('es true si hay empleados activos', () => {
    expect(
      isPayrollConfigured({ employeeCount: 2, activeTemplates: 0, projected: 0, paidTotal: 0 }),
    ).toBe(true)
  })

  it('es true si hay plantillas de nómina activas', () => {
    expect(
      isPayrollConfigured({ employeeCount: 0, activeTemplates: 1, projected: 0, paidTotal: 0 }),
    ).toBe(true)
  })

  it('es true si hay proyección aunque falten empleados/plantillas', () => {
    expect(
      isPayrollConfigured({ employeeCount: 0, activeTemplates: 0, projected: 500, paidTotal: 0 }),
    ).toBe(true)
  })

  it('es true si ya se pagó nómina este mes', () => {
    expect(
      isPayrollConfigured({ employeeCount: 0, activeTemplates: 0, projected: 0, paidTotal: 350 }),
    ).toBe(true)
  })

  it('tolera campos ausentes tratándolos como cero', () => {
    expect(isPayrollConfigured({})).toBe(false)
    expect(isPayrollConfigured({ employeeCount: 1 })).toBe(true)
  })
})
