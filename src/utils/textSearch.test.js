import { describe, it, expect } from 'vitest'
import { normalizeSearch, matchesSearch } from './textSearch'

describe('normalizeSearch', () => {
  it('quita acentos y pasa a minúsculas', () => {
    expect(normalizeSearch('Nómina')).toBe('nomina')
    expect(normalizeSearch('ALQUÍLER')).toBe('alquiler')
    expect(normalizeSearch('Niño ')).toBe('nino')
  })

  it('tolera valores nulos', () => {
    expect(normalizeSearch(null)).toBe('')
    expect(normalizeSearch(undefined)).toBe('')
  })
})

describe('matchesSearch', () => {
  it('encuentra ignorando acentos y mayúsculas', () => {
    expect(matchesSearch('Nómina', 'nomina')).toBe(true)
    expect(matchesSearch('Nómina', 'NÓM')).toBe(true)
    expect(matchesSearch('Alquiler', 'quil')).toBe(true)
  })

  it('devuelve false cuando no hay coincidencia', () => {
    expect(matchesSearch('Nómina', 'internet')).toBe(false)
  })

  it('una búsqueda vacía coincide con todo', () => {
    expect(matchesSearch('Lo que sea', '')).toBe(true)
    expect(matchesSearch('Lo que sea', '   ')).toBe(true)
  })
})
