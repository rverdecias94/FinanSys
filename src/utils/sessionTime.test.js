import { describe, it, expect } from 'vitest'
import { sessionLastSeen } from './sessionTime'

const NOW = Date.parse('2026-12-26T12:00:00Z')
const MIN = 60_000
const ago = (ms) => new Date(NOW - ms).toISOString()

describe('sessionLastSeen', () => {
  it.each([
    ['reloj del teléfono atrasado', -5 * MIN, 'Activo ahora'],
    ['justo ahora', 0, 'Activo ahora'],
    ['menos de 2 min', 2 * MIN - 1, 'Activo ahora'],
    ['2 min', 2 * MIN, 'Hace 2 min'],
    ['59 min', 60 * MIN - 1, 'Hace 59 min'],
    ['1 h', 60 * MIN, 'Hace 1 h'],
    ['23 h', 24 * 60 * MIN - 1, 'Hace 23 h'],
    ['1 d', 24 * 60 * MIN, 'Hace 1 d'],
  ])('%s', (_name, ms, expected) => {
    expect(sessionLastSeen(ago(ms), NOW)).toBe(expected)
  })

  it.each([null, undefined, 'no-es-fecha'])('sin fecha válida (%s) → vacío', (iso) => {
    expect(sessionLastSeen(iso, NOW)).toBe('')
  })
})
