import { describe, it, expect } from 'vitest'
import { canAccessStats, statsTabsFor } from './statsAccess'

const as = (codes, isOwner = false) => ({ isOwner, hasPermission: (c) => codes.includes(c) })

describe('acceso a Estadísticas', () => {
  it('el titular entra y ve las dos pestañas', () => {
    expect(canAccessStats(as([], true))).toBe(true)
    expect(statsTabsFor(as([], true))).toEqual(['store', 'pos'])
  })
  it('un administrador (team.manage + finanzas.view) ve las dos', () => {
    expect(statsTabsFor(as(['team.manage', 'finanzas.view']))).toEqual(['store', 'pos'])
  })
  it('team.manage sin finanzas.view: solo Sitio Web (los datos del Mostrador salen de Finanzas)', () => {
    expect(statsTabsFor(as(['team.manage']))).toEqual(['store'])
  })
  it('sin team.manage no entra, aunque tenga finanzas.view o pos.use', () => {
    expect(canAccessStats(as(['finanzas.view', 'pos.use', 'reports.view']))).toBe(false)
    expect(statsTabsFor(as(['finanzas.view']))).toEqual([])
  })
})
