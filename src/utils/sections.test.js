import { describe, it, expect, beforeEach } from 'vitest'
import {
  addSection, aggregateBySection, normalizeChannelSections, normalizeSections, reactivateSection,
  removeSection, renameSection, rememberSection, sectionExportRows, sectionOptions, slugifySection, suggestSection,
} from '@/utils/sections'

const S = [{ key: 'cafeteria', name: 'Cafetería' }, { key: 'tienda', name: 'Tienda' }]

describe('secciones: lista', () => {
  it('slug estable y sin repetidos', () => {
    expect(slugifySection('Cafetería Norte')).toBe('cafeteria-norte')
    expect(slugifySection('Tienda', ['tienda'])).toBe('tienda-2')
    expect(slugifySection('***')).toBe('seccion')
  })
  it('normaliza descartando basura y repetidos', () => {
    expect(normalizeSections([{ key: 'a', name: ' A ' }, { key: 'a', name: 'B' }, { key: '', name: 'x' }, null]))
      .toEqual([{ key: 'a', name: 'A' }])
    expect(normalizeSections(undefined)).toEqual([])
  })
  it('agrega, valida nombre repetido/vacío y tope', () => {
    expect(addSection(S, 'Eventos').sections.map((s) => s.key)).toEqual(['cafeteria', 'tienda', 'eventos'])
    expect(addSection(S, 'tienda').error).toMatch(/Ya existe/)
    expect(addSection(S, '  ').error).toBeTruthy()
    const full = Array.from({ length: 12 }, (_, i) => ({ key: `s${i}`, name: `S${i}` }))
    expect(addSection(full, 'Otra').error).toMatch(/Máximo/)
  })
  it('renombrar conserva la clave', () => {
    expect(renameSection(S, 'tienda', 'Tienda web').sections[1]).toEqual({ key: 'tienda', name: 'Tienda web' })
    expect(renameSection(S, 'tienda', 'Cafetería').error).toBeTruthy()
  })
  it('quitar: sin movimientos elimina; con movimientos desactiva y se puede reactivar', () => {
    expect(removeSection(S, 'tienda', false)).toEqual([S[0]])
    const off = removeSection(S, 'tienda', true)
    expect(off[1]).toEqual({ key: 'tienda', name: 'Tienda', active: false })
    expect(reactivateSection(off, 'tienda')[1]).toEqual({ key: 'tienda', name: 'Tienda' })
  })
  it('canales solo apuntan a secciones activas', () => {
    const off = removeSection(S, 'tienda', true)
    expect(normalizeChannelSections({ tienda: 'tienda', mostrador: 'cafeteria' }, off))
      .toEqual({ tienda: null, mostrador: 'cafeteria' })
  })
  it('el selector conserva la sección actual aunque esté desactivada', () => {
    const off = removeSection(S, 'tienda', true)
    expect(sectionOptions(off, 'tienda').map((s) => s.key)).toEqual(['cafeteria', 'tienda'])
    expect(sectionOptions(off, null).map((s) => s.key)).toEqual(['cafeteria'])
  })
})

describe('secciones: última usada', () => {
  beforeEach(() => localStorage.clear())
  it('sugiere la última si sigue activa', () => {
    rememberSection('biz', 'cafeteria')
    expect(suggestSection(S, 'biz')).toBe('cafeteria')
    expect(suggestSection([{ key: 'cafeteria', name: 'C', active: false }], 'biz')).toBe('')
    rememberSection('biz', '')
    expect(suggestSection(S, 'biz')).toBe('')
  })
})

describe('aggregateBySection', () => {
  const tx = (o) => ({ type: 'income', status: 'paid', currency: 'CUP', amount: 100, section_key: null, details: {}, ...o })
  it('separa por sección y moneda sin mezclar, con «Sin sección» al final', () => {
    const g = aggregateBySection([
      tx({ section_key: 'cafeteria', amount: 300 }),
      tx({ section_key: 'cafeteria', type: 'expense', amount: 50 }),
      tx({ section_key: 'cafeteria', currency: 'USD', amount: 10 }),
      tx({ section_key: 'tienda', amount: 20 }),
      tx({ amount: 7 }),
    ], S)
    expect(g.map((x) => x.name)).toEqual(['Cafetería', 'Tienda', 'Sin sección'])
    expect(g[0].rows).toEqual([
      { currency: 'CUP', income: 300, expense: 50, net: 250 },
      { currency: 'USD', income: 10, expense: 0, net: 10 },
    ])
    expect(g[2].rows[0]).toEqual({ currency: 'CUP', income: 7, expense: 0, net: 7 })
  })
  it('excluye anuladas, mostrador_fx y categorías de divisa', () => {
    const g = aggregateBySection([
      tx({ section_key: 'tienda', status: 'void' }),
      tx({ section_key: 'tienda', details: { source: 'mostrador_fx' } }),
      tx({ section_key: 'tienda', category: 'Cambio de moneda' }),
      tx({ section_key: 'tienda', category: 'Mensajería (de paso)' }),
      tx({ section_key: 'tienda', amount: 5 }),
    ], S)
    expect(g.find((x) => x.key === 'tienda').rows[0].income).toBe(5)
    expect(g.find((x) => x.key === '')).toBeUndefined()
  })
  it('suma centavos sin deriva y muestra etiquetas huérfanas', () => {
    const g = aggregateBySection([
      tx({ section_key: 'tienda', amount: 0.1 }), tx({ section_key: 'tienda', amount: 0.2 }), tx({ section_key: 'vieja', amount: 1 }),
    ], S)
    expect(g.find((x) => x.key === 'tienda').rows[0].income).toBe(0.3)
    expect(g.find((x) => x.key === 'vieja').inactive).toBe(true)
  })
  it('exporta una fila por sección y moneda', () => {
    const rows = sectionExportRows(aggregateBySection([tx({ section_key: 'tienda', amount: 5 })], S))
    expect(rows).toEqual([{ Sección: 'Tienda', Moneda: 'CUP', Ingresos: 5, Gastos: 0, Neto: 5 }])
  })
})
