import { describe, it, expect } from 'vitest'
import { canAccessStats, statsTabsFor } from './statsAccess'

const as = (codes, { isOwner = false, isElite = false } = {}) => ({
  isOwner, isElite, hasPermission: (c) => codes.includes(c),
})

describe('acceso a Estadísticas', () => {
  it('el titular Élite ve las dos pestañas', () => {
    expect(canAccessStats(as([], { isOwner: true }))).toBe(true)
    expect(statsTabsFor(as([], { isOwner: true, isElite: true }))).toEqual(['store', 'pos'])
  })
  it('el titular Negocio solo ve Mostrador (no tiene Sitio Web)', () => {
    expect(statsTabsFor(as([], { isOwner: true }))).toEqual(['pos'])
  })
  it('un administrador Élite (team.manage + finanzas.view) ve las dos', () => {
    expect(statsTabsFor(as(['team.manage', 'finanzas.view'], { isElite: true }))).toEqual(['store', 'pos'])
  })
  it('un administrador Negocio (team.manage + finanzas.view) solo ve Mostrador', () => {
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
