import { describe, it, expect } from 'vitest'
import { canAccessStats, statsTabsFor } from './statsAccess'

const as = (codes, { isOwner = false, isElite = false, isPaid = isElite } = {}) => ({
  isOwner, isElite, isPaid, hasPermission: (c) => codes.includes(c),
})

describe('acceso a Estadísticas', () => {
  it('el titular Élite ve las tres pestañas', () => {
    expect(canAccessStats(as([], { isOwner: true }))).toBe(true)
    expect(statsTabsFor(as([], { isOwner: true, isElite: true }))).toEqual(['store', 'pos', 'profit'])
  })
  it('el titular Negocio ve Mostrador y Ganancia (no tiene Sitio Web)', () => {
    expect(statsTabsFor(as([], { isOwner: true, isPaid: true }))).toEqual(['pos', 'profit'])
  })
  it('un administrador Élite (team.manage + finanzas.view) ve las tres', () => {
    expect(statsTabsFor(as(['team.manage', 'finanzas.view'], { isElite: true }))).toEqual(['store', 'pos', 'profit'])
  })
  it('el plan Inicial no ve Ganancia', () => {
    expect(statsTabsFor(as(['team.manage', 'finanzas.view']))).toEqual(['pos'])
  })
  it('team.manage sin finanzas.view en Élite: solo Sitio Web', () => {
    expect(statsTabsFor(as(['team.manage'], { isElite: true }))).toEqual(['store'])
  })
  it('sin team.manage no entra, aunque tenga finanzas.view o pos.use', () => {
    expect(canAccessStats(as(['finanzas.view', 'pos.use', 'reports.view']))).toBe(false)
    expect(statsTabsFor(as(['finanzas.view'], { isElite: true }))).toEqual([])
  })
})
