import { describe, it, expect } from 'vitest'
import { convertReceiptLine, describeConversion, parseFactor } from './receiveConversion'

describe('convertReceiptLine', () => {
  it('5 sacos × 100 lb a 62500 por saco → 500 lb a 625 por lb', () => {
    const r = convertReceiptLine({ qty: '5', unitCost: '62500', qtyDocumented: '5', factor: '100' })
    expect(r).toMatchObject({ qty: 500, unitCost: 625, qtyDocumented: 500, factor: 100 })
  })
  it('no redondea el costo por unidad base', () => {
    expect(convertReceiptLine({ qty: 1, unitCost: 100, factor: 3 }).unitCost).toBeCloseTo(33.3333333, 6)
  })
  it('sin factor deja todo igual y respeta vacíos', () => {
    const r = convertReceiptLine({ qty: '2', unitCost: '', qtyDocumented: '', factor: '' })
    expect(r).toMatchObject({ qty: 2, unitCost: null, qtyDocumented: null, factor: 1 })
  })
  it('acepta coma decimal y limita a 3 decimales', () => {
    expect(convertReceiptLine({ qty: '0,5', factor: '0.3333' }).qty).toBe(0.167)
  })
  it('factor inválido se ignora', () => {
    expect(parseFactor('0')).toBeNull()
    expect(parseFactor('abc')).toBeNull()
    expect(parseFactor('-2')).toBeNull()
  })
})

describe('describeConversion', () => {
  it('muestra el cálculo en vivo', () => {
    expect(describeConversion({ qty: '5', factor: '100', packPlural: 'sacos', basePlural: 'lb' }))
      .toBe('5 sacos × 100 lb = 500 lb')
  })
  it('vacío si faltan datos', () => {
    expect(describeConversion({ qty: '', factor: '100', packPlural: 'sacos', basePlural: 'lb' })).toBe('')
  })
})
