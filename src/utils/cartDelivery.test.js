import { describe, expect, it } from 'vitest'
import { buildDeliverySummary, cartTotals } from './cartDelivery'

const ZONES = [
  { id: '1', municipio: 'Playa', zona: 'Miramar', fee: 500, currency: 'CUP' },
  { id: '2', municipio: 'Playa', zona: 'Buenavista', fee: 700, currency: 'CUP' },
  { id: '3', municipio: 'Centro Habana', zona: 'Cayo Hueso', fee: 300, currency: 'CUP' },
]

describe('cartTotals', () => {
  it('producto en CUP y envío en USD → dos líneas separadas por moneda', () => {
    const { lines } = cartTotals({
      productTotals: { CUP: 800 },
      shipping: { fee: 5, currency: 'USD' },
    })
    expect(lines).toEqual([
      { currency: 'CUP', amount: 800, kind: 'product' },
      { currency: 'USD', amount: 5, kind: 'shipping' },
    ])
  })

  it('envío en la misma moneda sigue siendo su propia línea (no se suma al subtotal del producto)', () => {
    const { lines } = cartTotals({
      productTotals: { CUP: 800 },
      shipping: { fee: 100, currency: 'CUP' },
    })
    expect(lines).toEqual([
      { currency: 'CUP', amount: 800, kind: 'product' },
      { currency: 'CUP', amount: 100, kind: 'shipping' },
    ])
  })

  it('sin envío → solo líneas de producto', () => {
    const { lines } = cartTotals({ productTotals: { CUP: 800 }, shipping: null })
    expect(lines).toEqual([{ currency: 'CUP', amount: 800, kind: 'product' }])
  })
})

describe('buildDeliverySummary', () => {
  it('sin zonas → municipios vacío, selected null y consultar por defecto', () => {
    const r = buildDeliverySummary({ zones: [], municipio: '', zonaId: '' })
    expect(r.municipios).toEqual([])
    expect(r.zonasForMunicipio).toEqual([])
    expect(r.selected).toBeNull()
    expect(r.consultar).toBe(true)
  })

  it('con zonas → agrupa municipios y resuelve selected por zonaId', () => {
    const r = buildDeliverySummary({ zones: ZONES, municipio: 'Playa', zonaId: '2' })
    expect(r.municipios).toEqual(['Centro Habana', 'Playa'])
    expect(r.zonasForMunicipio).toEqual([
      { id: '1', zona: 'Miramar', fee: 500, currency: 'CUP' },
      { id: '2', zona: 'Buenavista', fee: 700, currency: 'CUP' },
    ])
    expect(r.selected).toEqual({ fee: 700, currency: 'CUP', label: 'Playa — Buenavista' })
    expect(r.consultar).toBe(false)
  })

  it('con zonas pero sin zona elegida → selected null y consultar true', () => {
    const r = buildDeliverySummary({ zones: ZONES, municipio: 'Playa', zonaId: '' })
    expect(r.selected).toBeNull()
    expect(r.consultar).toBe(true)
  })
})
