import { describe, it, expect } from 'vitest'
import {
  computeTaxAmount,
  buildTaxPersist,
  baseAmountFromTransaction,
  taxBreakdownFromForm,
} from '@/utils/transactionTax'

describe('transactionTax', () => {
  it('computeTaxAmount redondea a 2 decimales', () => {
    expect(computeTaxAmount(100, 10)).toBe(10)
    expect(computeTaxAmount(33.33, 12)).toBe(4)
    expect(computeTaxAmount(100, 0)).toBe(0)
    expect(computeTaxAmount(0, 15)).toBe(0)
  })

  it('buildTaxPersist con tasa 0 deja amount = base', () => {
    expect(buildTaxPersist({ baseAmount: 250, taxRate: 0 })).toEqual({
      tax_rate: 0,
      tax_amount: 0,
      amount: 250,
    })
  })

  it('buildTaxPersist con tasa guarda total en amount', () => {
    expect(buildTaxPersist({ baseAmount: 1000, taxRate: 16 })).toEqual({
      tax_rate: 16,
      tax_amount: 160,
      amount: 1160,
    })
  })

  it('baseAmountFromTransaction resta tax_amount', () => {
    expect(baseAmountFromTransaction({ amount: 1160, tax_amount: 160 })).toBe(1000)
    expect(baseAmountFromTransaction({ amount: 500, tax_amount: 0 })).toBe(500)
  })

  it('taxBreakdownFromForm expone base/impuesto/total', () => {
    expect(taxBreakdownFromForm({ baseAmount: 200, taxRate: 10 })).toEqual({
      base: 200,
      taxRate: 10,
      taxAmount: 20,
      total: 220,
    })
  })
})
