import { describe, expect, it } from 'vitest'
import {
  buildLines, defaultAccountId, findProductByCode, maxQty, setLineQty, totalsByCurrency,
} from './posTicket'

const products = [
  { id: 1, name: 'Refresco', unit_price: 100, currency: 'CUP', stock: 3, barcode: '7501', sku: 'REF-1' },
  { id: 2, name: 'Pan', unit_price: 2.5, currency: 'USD', stock: 10, barcode: null, sku: null },
  { id: 3, name: 'Pan de gloria', unit_price: 5, currency: 'USD', stock: 0, barcode: null, sku: null },
  { id: 4, name: 'Agua', unit_price: 50, currency: 'CUP', stock: 4, barcode: null, sku: null },
]

describe('posTicket', () => {
  it('limita la cantidad al stock y quita en 0', () => {
    let cart = setLineQty({}, products[0], 99)
    expect(cart).toEqual({ 1: 3 })
    cart = setLineQty(cart, products[0], 0)
    expect(cart).toEqual({})
    expect(maxQty(products[2])).toBe(0)
    expect(setLineQty({}, products[2], 1)).toEqual({})
  })

  it('agrupa subtotales por moneda sin mezclar', () => {
    const lines = buildLines({ 1: 2, 2: 4, 4: 1 }, products)
    expect(totalsByCurrency(lines)).toEqual([
      { currency: 'CUP', amount: 250 },
      { currency: 'USD', amount: 10 },
    ])
  })

  it('descarta líneas de productos agotados o inexistentes', () => {
    expect(buildLines({ 3: 1, 99: 2 }, products)).toEqual([])
  })

  it('resuelve el código escaneado a un único producto', () => {
    expect(findProductByCode(products, '7501').id).toBe(1)
    expect(findProductByCode(products, 'ref-1').id).toBe(1)
    expect(findProductByCode(products, 'pan').id).toBe(2) // nombre exacto gana a parcial
    expect(findProductByCode(products, 'glor').id).toBe(3) // parcial único
    expect(findProductByCode(products, 'a')).toBeNull() // ambiguo
    expect(findProductByCode(products, 'xyz')).toBeNull()
    expect(findProductByCode(products, '  ')).toBeNull()
  })

  it('elige caja por defecto: configurada → Efectivo → null', () => {
    const accounts = [
      { id: 10, name: 'Banco', currency_code: 'CUP' },
      { id: 11, name: 'Efectivo CUP', currency_code: 'CUP' },
      { id: 12, name: 'Efectivo USD', currency_code: 'USD' },
    ]
    expect(defaultAccountId('CUP', accounts, { CUP: '10' })).toBe(10)
    expect(defaultAccountId('CUP', accounts, { CUP: 999 })).toBe(11)
    expect(defaultAccountId('USD', accounts, {})).toBe(12)
    expect(defaultAccountId('EUR', accounts, {})).toBeNull()
  })
})
