import { describe, it, expect } from 'vitest'
import { sessionLastSeen, sessionConnectedSince } from './sessionTime'

describe('sessionLastSeen', () => {
  const now = Date.UTC(2026, 11, 30, 12, 0, 0)
  it('«Activo ahora» por debajo de 2 min', () => {
    expect(sessionLastSeen(new Date(now - 30_000).toISOString(), now)).toBe('Activo ahora')
  })
  it('minutos, horas y días', () => {
    expect(sessionLastSeen(new Date(now - 5 * 60_000).toISOString(), now)).toBe('Hace 5 min')
    expect(sessionLastSeen(new Date(now - 3 * 3_600_000).toISOString(), now)).toBe('Hace 3 h')
    expect(sessionLastSeen(new Date(now - 2 * 86_400_000).toISOString(), now)).toBe('Hace 2 d')
  })
  it('vacío si la fecha no es válida', () => {
    expect(sessionLastSeen('nope')).toBe('')
    expect(sessionLastSeen(undefined)).toBe('')
  })
})

describe('sessionConnectedSince', () => {
  it('devuelve una fecha y hora legible', () => {
    const out = sessionConnectedSince('2026-12-30T14:30:00Z')
    expect(out).not.toBe('')
    expect(out).toMatch(/2026/)
  })
  it('vacío si la fecha no es válida', () => {
    expect(sessionConnectedSince('nope')).toBe('')
    expect(sessionConnectedSince(undefined)).toBe('')
    expect(sessionConnectedSince(null)).toBe('')
  })
})
