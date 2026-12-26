import { describe, expect, it } from 'vitest'
import { lineNet, netTotals, orderDiscounts } from './orderLines'

const items = [
  { quantity: 1, unit_price: 800, list_price: 1000, currency: 'CUP', discount: 0 },
  { quantity: 2, unit_price: 900, currency: 'CUP', discount: 180 },
  { quantity: 0.733, unit_price: 2.2, currency: 'USD', discount: '0.16' },
]

describe('importe neto de las líneas de un pedido', () => {
  it('resta la parte del cupón', () => {
    expect(items.map(lineNet)).toEqual([800, 1620, 1.45])
  })
  it('sin la columna de descuento (pedido anterior) es cantidad × precio', () => {
    expect(lineNet({ quantity: 3, unit_price: 2 })).toBe(6)
    expect(lineNet({})).toBe(0)
  })
  it('suma por moneda sin mezclar y redondea UNA vez, como el servidor', () => {
    expect(netTotals(items)).toEqual([{ currency: 'CUP', amount: 2420 }, { currency: 'USD', amount: 1.45 }])
    // Tres líneas de 0.333 × 0.10 = 0.0999 → 0.10; redondeando cada una daría 0.09.
    expect(netTotals([1, 2, 3].map(() => ({ quantity: 0.333, unit_price: 0.1, currency: 'USD' }))))
      .toEqual([{ currency: 'USD', amount: 0.1 }])
  })
  it('descuento del cupón por moneda; vacío si no hubo', () => {
    expect(orderDiscounts(items)).toEqual([{ currency: 'CUP', amount: 180 }, { currency: 'USD', amount: 0.16 }])
    expect(orderDiscounts([{ quantity: 1, unit_price: 5, currency: 'CUP' }])).toEqual([])
    expect(orderDiscounts(undefined)).toEqual([])
  })
})
