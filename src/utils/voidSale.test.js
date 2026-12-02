import { describe, expect, it } from 'vitest'
import { canVoidSale } from './voidSale'

const sale = { id: 12, status: 'paid', details: { sale: true } }

describe('canVoidSale', () => {
  it('permite anular una venta guardada en período abierto', () => {
    expect(canVoidSale(sale)).toBe(true)
  })

  it('rechaza una venta ya anulada, pendiente de subir o de período cerrado', () => {
    expect(canVoidSale({ ...sale, status: 'void' })).toBe(false)
    expect(canVoidSale({ ...sale, details: { sale: true, reversed: true } })).toBe(false)
    expect(canVoidSale({ ...sale, id: 'pending-1' })).toBe(false)
    expect(canVoidSale(sale, { periodLocked: true })).toBe(false)
    expect(canVoidSale(sale, { online: false })).toBe(false)
    expect(canVoidSale({ id: 3, status: 'paid', details: {} })).toBe(false)
  })
})
