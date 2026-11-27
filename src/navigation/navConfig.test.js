import { describe, expect, it } from 'vitest'
import { NAV_GROUPS, visibleGroupItems } from './navConfig'

const EDITOR = new Set([
  'dashboard.view',
  'finanzas.view', 'finanzas.create', 'finanzas.edit', 'finanzas.delete', 'finanzas.export',
  'warehouse.view', 'warehouse.create', 'warehouse.edit', 'warehouse.delete', 'warehouse.move',
  'inventory.view', 'inventory.create', 'inventory.edit', 'inventory.delete', 'inventory.move',
  'reports.view', 'reports.export',
])

const editorCtx = {
  isOwner: false,
  hasPermission: (code) => EDITOR.has(code),
}

function group(id) {
  return NAV_GROUPS.find((g) => g.id === id)
}

describe('visibleGroupItems', () => {
  it('oculta Cuenta y Acceso para el rol Editor, que no tiene esos permisos', () => {
    expect(visibleGroupItems(group('cuenta'), editorCtx)).toEqual([])
    expect(visibleGroupItems(group('acceso'), editorCtx)).toEqual([])
  })

  it('mantiene las categorías operativas del Editor', () => {
    expect(visibleGroupItems(group('dinero'), editorCtx).map((i) => i.to)).toEqual([
      '/finanzas', '/contactos', '/cuentas',
    ])
    expect(visibleGroupItems(group('existencias'), editorCtx).map((i) => i.label)).toEqual([
      'Almacén', 'Inventario',
    ])
    expect(visibleGroupItems(group('analisis'), editorCtx).map((i) => i.label)).toEqual([
      'Reportes', 'Copiloto',
    ])
  })

  it('un miembro con config.view ve Cuenta menos Mi plan', () => {
    const items = visibleGroupItems(group('cuenta'), {
      isOwner: false,
      hasPermission: (code) => code === 'config.view',
    })
    expect(items.map((i) => i.to)).toEqual([
      '/cuenta/negocio',
      '/cuenta/monedas',
      '/cuenta/apariencia',
      '/cuenta/personal',
    ])
  })

  it('el propietario ve Mi plan', () => {
    const items = visibleGroupItems(group('cuenta'), {
      isOwner: true,
      hasPermission: () => false,
    })
    expect(items.some((i) => i.to === '/cuenta/plan')).toBe(true)
  })
})
