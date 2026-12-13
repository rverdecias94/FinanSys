import { describe, it, expect } from 'vitest'
import { normalizeWebsite, isValidWebsite, safeWebsiteHref } from '@/utils/contactFields'
import { contactSchema } from '@/utils/formSchemas'

describe('normalizeWebsite', () => {
  it('vacío → cadena vacía (campo opcional)', () => {
    expect(normalizeWebsite('')).toBe('')
    expect(normalizeWebsite('   ')).toBe('')
    expect(normalizeWebsite(null)).toBe('')
    expect(normalizeWebsite(undefined)).toBe('')
  })
  it('sin protocolo → https://', () => {
    expect(normalizeWebsite('ejemplo.com')).toBe('https://ejemplo.com')
    expect(normalizeWebsite('  www.ejemplo.com/tienda ')).toBe('https://www.ejemplo.com/tienda')
  })
  it('respeta http/https existente', () => {
    expect(normalizeWebsite('http://ejemplo.com')).toBe('http://ejemplo.com')
    expect(normalizeWebsite('HTTPS://Ejemplo.com/x?y=1')).toBe('HTTPS://Ejemplo.com/x?y=1')
  })
  it('rechaza lo que no es un sitio web razonable', () => {
    expect(normalizeWebsite('hola')).toBeNull()
    expect(normalizeWebsite('no es una url')).toBeNull()
    expect(normalizeWebsite('javascript:alert(1)')).toBeNull()
    expect(normalizeWebsite('ftp://ejemplo.com')).toBeNull()
    expect(normalizeWebsite('mailto:a@b.com')).toBeNull()
    expect(normalizeWebsite('a'.repeat(250) + '.com')).toBeNull()
  })
})

describe('isValidWebsite / safeWebsiteHref', () => {
  it('isValidWebsite acepta vacío y normalizables', () => {
    expect(isValidWebsite('')).toBe(true)
    expect(isValidWebsite('ejemplo.com')).toBe(true)
    expect(isValidWebsite('hola')).toBe(false)
  })
  it('safeWebsiteHref solo devuelve http(s)', () => {
    expect(safeWebsiteHref('ejemplo.com')).toBe('https://ejemplo.com')
    expect(safeWebsiteHref('javascript:alert(1)')).toBeNull()
    expect(safeWebsiteHref('')).toBeNull()
    expect(safeWebsiteHref(null)).toBeNull()
  })
})

describe('contactSchema — website y address', () => {
  const base = { name: 'Ana', kind: 'cliente', phone: '', email: '', notes: '' }
  it('acepta sin website/address (retrocompatible)', () => {
    expect(contactSchema.safeParse(base).success).toBe(true)
  })
  it('acepta website sin protocolo y address', () => {
    expect(contactSchema.safeParse({ ...base, website: 'ejemplo.com', address: 'Calle 1 #2\nHabana' }).success).toBe(true)
  })
  it('rechaza website inválido', () => {
    const r = contactSchema.safeParse({ ...base, website: 'hola' })
    expect(r.success).toBe(false)
    expect(r.error.issues[0].path[0]).toBe('website')
  })
  it('limita address a 300 caracteres', () => {
    expect(contactSchema.safeParse({ ...base, address: 'x'.repeat(301) }).success).toBe(false)
  })
})
