import { describe, expect, it } from 'vitest'
import {
  formatCatalogPrice,
  isValidCatalogSlug,
  slugifyCatalogName,
  summarizeCatalogCart,
} from './publicCatalog'

describe('public catalog utilities', () => {
  it('creates and validates URL-safe slugs', () => {
    expect(slugifyCatalogName('Café El Niño')).toBe('cafe-el-nino')
    expect(isValidCatalogSlug('cafe-el-nino')).toBe(true)
    expect(isValidCatalogSlug('cafe/el-nino')).toBe(false)
  })

  it('keeps cart totals separate by currency', () => {
    const summary = summarizeCatalogCart([
      { id: '1', unit_price: 250, currency: 'CUP' },
      { id: '2', unit_price: 3, currency: 'USD' },
      { id: '3', unit_price: 75, currency: 'CUP' },
    ], { 1: 2, 2: 1, 3: 0 })

    expect(summary.productCount).toBe(2)
    expect(summary.itemCount).toBe(3)
    expect(summary.totals).toEqual([
      { currency: 'CUP', amount: 500 },
      { currency: 'USD', amount: 3 },
    ])
  })

  it('formats prices and retains unknown currency codes', () => {
    expect(formatCatalogPrice(5, 'USD')).toContain('5')
    expect(formatCatalogPrice(5, 'CUP')).toContain('CUP')
    expect(formatCatalogPrice(5, 'X-UNKNOWN')).toContain('X-UNKNOWN')
  })
})
