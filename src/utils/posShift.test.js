import { describe, expect, it } from 'vitest'
import {
  canReverseSales, groupSalesByFolio, shiftSinceIso, ticketItemsText, totalsByShiftCurrency,
} from './posShift'

const sales = [
  { id: 12, folio: 'R-000002', currency: 'USD', amount: 5, status: 'paid', mine: true, payment_method: 'cash', description: 'Venta mostrador R-000002 · Cola ×1' },
  { id: 11, folio: 'R-000001', currency: 'CUP', amount: 800, status: 'paid', mine: true, payment_method: 'cash', description: 'Venta mostrador R-000001 · Pan ×2' },
  { id: 10, folio: 'R-000001', currency: 'USD', amount: 3, status: 'paid', mine: true, payment_method: 'cash', description: 'Venta mostrador R-000001 · Cola ×1' },
  { id: 9, folio: 'R-000000', currency: 'CUP', amount: 100, status: 'void', mine: true, description: '' },
]

describe('cierre de turno del mostrador', () => {
  it('agrupa por ticket y detecta anulados', () => {
    const t = groupSalesByFolio(sales)
    expect(t.map((x) => x.folio)).toEqual(['R-000002', 'R-000001', 'R-000000'])
    expect(t[1].rows).toHaveLength(2)
    expect(t[1].reversibleIds).toEqual([11, 10])
    expect(t[2].voided).toBe(true)
    expect(t[2].reversibleIds).toEqual([])
  })

  it('extrae el texto de productos de la descripción', () => {
    expect(ticketItemsText('Venta mostrador R-000001 · Pan ×2, Cola ×1')).toBe('Pan ×2, Cola ×1')
    expect(ticketItemsText('Venta mostrador R-000001')).toBe('')
  })

  it('suma las cajas de una misma moneda', () => {
    const r = totalsByShiftCurrency([
      { currency: 'CUP', total: 100, cash_total: 100, other_total: 0 },
      { currency: 'CUP', total: 50, cash_total: 20, other_total: 30 },
      { currency: 'USD', total: 8, cash_total: 8, other_total: 0 },
    ])
    expect(r).toEqual([
      { currency: 'CUP', total: 150, cash_total: 120, other_total: 30 },
      { currency: 'USD', total: 8, cash_total: 8, other_total: 0 },
    ])
  })

  it('shiftSinceIso: vacío = todo el día; hora = instante local', () => {
    expect(shiftSinceIso('2026-12-10', '')).toBeNull()
    expect(shiftSinceIso('2026-12-10', '14:30')).toBe(new Date(2026, 11, 10, 14, 30).toISOString())
  })

  it('anular exige titular o finanzas.edit + warehouse.move', () => {
    const has = (set) => (c) => set.includes(c)
    expect(canReverseSales({ isOwner: true, hasPermission: has([]) })).toBe(true)
    expect(canReverseSales({ isOwner: false, hasPermission: has(['pos.use']) })).toBe(false)
    expect(canReverseSales({ isOwner: false, hasPermission: has(['finanzas.edit']) })).toBe(false)
    expect(canReverseSales({ isOwner: false, hasPermission: has(['finanzas.edit', 'warehouse.move']) })).toBe(true)
  })
})
