import { describe, it, expect } from 'vitest'
import { calcFxDiff, txHasFxDiff } from './fxDiff'

describe('calcFxDiff', () => {
  it('ganancia: tasa sube (menos unidades por base = se recibe más base)', () => {
    // base=USD, transacción en CUP
    // factura: 42000 CUP / 420 = 100 USD
    // cobro: 42000 CUP / 400 = 105 USD → ganancia 5 USD
    const r = calcFxDiff(42000, 420, 400)
    expect(r.type).toBe('income')
    expect(r.amountBase).toBeCloseTo(5, 1)
    expect(r.diff).toBeGreaterThan(0)
  })

  it('pérdida: tasa baja', () => {
    // factura: 42000 / 420 = 100 USD
    // cobro: 42000 / 450 = 93.33 USD → pérdida 6.67 USD
    const r = calcFxDiff(42000, 420, 450)
    expect(r.type).toBe('expense')
    expect(r.amountBase).toBeCloseTo(6.67, 1)
    expect(r.diff).toBeLessThan(0)
  })

  it('tasa igual → sin diferencia', () => {
    const r = calcFxDiff(42000, 420, 420)
    expect(r.type).toBeNull()
    expect(r.diff).toBe(0)
  })

  it('datos inválidos → sin diferencia', () => {
    expect(calcFxDiff(0, 420, 400).type).toBeNull()
    expect(calcFxDiff(100, null, 400).type).toBeNull()
    expect(calcFxDiff(100, 420, 0).type).toBeNull()
  })

  it('abono parcial: diferencia proporcional', () => {
    // Si pago 21000 CUP (mitad), la diff debe ser la mitad también
    const full = calcFxDiff(42000, 420, 400)
    const half = calcFxDiff(21000, 420, 400)
    expect(half.amountBase).toBeCloseTo(full.amountBase / 2, 2)
  })
})

describe('txHasFxDiff', () => {
  const baseTx = { currency: 'CUP', fx_units_per_base: 420 }

  it('devuelve true para moneda no-base con tasa', () => {
    expect(txHasFxDiff(baseTx, 'USD')).toBe(true)
  })

  it('devuelve false si la moneda es la base', () => {
    expect(txHasFxDiff({ currency: 'USD', fx_units_per_base: 1 }, 'USD')).toBe(false)
  })

  it('devuelve false si no hay tasa de factura', () => {
    expect(txHasFxDiff({ currency: 'CUP', fx_units_per_base: null }, 'USD')).toBe(false)
  })

  it('devuelve false si no hay tx o base', () => {
    expect(txHasFxDiff(null, 'USD')).toBe(false)
    expect(txHasFxDiff(baseTx, null)).toBe(false)
  })
})
