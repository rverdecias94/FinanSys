import { describe, it, expect } from 'vitest'
import { pickArrivals } from './notificationArrivals'

const n = (id, read = false, at = '2026-12-08T10:00:00Z') => ({ id, read, created_at: at })

describe('pickArrivals', () => {
  it('la primera carga no avisa pero registra todo', () => {
    const { arrivals, seen } = pickArrivals([n('a'), n('b')], null)
    expect(arrivals).toEqual([])
    expect([...seen]).toEqual(['a', 'b'])
  })

  it('avisa solo de las nuevas no leídas', () => {
    const first = pickArrivals([n('a')], null)
    const { arrivals, seen } = pickArrivals([n('c', false), n('b', true), n('a')], first.seen)
    expect(arrivals.map((x) => x.id)).toEqual(['c'])
    expect(seen.has('b')).toBe(true) // la leída se registra para no avisar luego
  })

  it('no repite avisos en cargas siguientes', () => {
    const first = pickArrivals([n('a')], null)
    const second = pickArrivals([n('b'), n('a')], first.seen)
    const third = pickArrivals([n('b'), n('a')], second.seen)
    expect(third.arrivals).toEqual([])
  })

  it('ordena las llegadas de la más antigua a la más reciente', () => {
    const first = pickArrivals([], null)
    const { arrivals } = pickArrivals(
      [n('new', false, '2026-12-08T12:00:00Z'), n('old', false, '2026-12-08T11:00:00Z')],
      first.seen,
    )
    expect(arrivals.map((x) => x.id)).toEqual(['old', 'new'])
  })
})
