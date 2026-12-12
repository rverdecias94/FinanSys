import { describe, it, expect } from 'vitest'
import {
  FX_CATEGORY,
  FX_DIFF_CATEGORY,
  FX_CATEGORIES,
  isFxCategory,
  fxExclusionFilter,
} from './finanzas'

describe('categorías mecánicas de divisa', () => {
  it('agrupa «Cambio de moneda» y «Diferencia de cambio»', () => {
    expect(FX_CATEGORIES).toEqual([FX_CATEGORY, FX_DIFF_CATEGORY])
    expect(FX_CATEGORY).toBe('Cambio de moneda')
    expect(FX_DIFF_CATEGORY).toBe('Diferencia de cambio')
  })

  it('isFxCategory reconoce ambas categorías', () => {
    expect(isFxCategory('Cambio de moneda')).toBe(true)
    expect(isFxCategory('Diferencia de cambio')).toBe(true)
  })

  it('isFxCategory no marca operaciones reales ni nulos', () => {
    expect(isFxCategory('Ventas')).toBe(false)
    expect(isFxCategory('Alquileres')).toBe(false)
    expect(isFxCategory(null)).toBe(false)
    expect(isFxCategory(undefined)).toBe(false)
    expect(isFxCategory('')).toBe(false)
  })

  it('fxExclusionFilter conserva las filas sin categoría y excluye las de divisa', () => {
    const filter = fxExclusionFilter()
    // Conserva category NULL (movimientos sin categoría siguen contando)
    expect(filter).toContain('category.is.null')
    // Excluye ambas categorías mecánicas con comillas (tienen espacios)
    expect(filter).toContain('and(category.neq."Cambio de moneda",category.neq."Diferencia de cambio")')
  })
})
