import { describe, expect, it } from 'vitest'
import { NAV_GROUPS, isNavItemVisible, isSingleRouteGroup, mobileCategoryTabs, visibleGroupItems } from './navConfig'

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

describe('Notificaciones como menú propio', () => {
  it('ya no es un ítem de Cuenta y vive en su grupo /notificaciones', () => {
    expect(NAV_GROUPS.flatMap((g) => g.items).some((i) => i.to === '/cuenta/notificaciones')).toBe(false)
    expect(group('notificaciones').items.map((i) => i.to)).toEqual(['/notificaciones'])
  })

  it('sale en el sheet «Más» móvil con su propia etiqueta e icono', () => {
    const tab = mobileCategoryTabs().find((t) => t.id === 'notificaciones')
    expect(tab).toMatchObject({ to: '/notificaciones', label: 'Avisos' })
    expect(tab.icon).toBeTruthy()
  })

  it('el titular siempre la ve', () => {
    const items = visibleGroupItems(group('notificaciones'), { isOwner: true, hasPermission: () => false })
    expect(items).toHaveLength(1)
  })

  it('un miembro sin ningún permiso notifications.* no la ve', () => {
    expect(visibleGroupItems(group('notificaciones'), editorCtx)).toEqual([])
  })

  it('un miembro con un solo notifications.* la ve (anyPermission)', () => {
    for (const code of ['notifications.finance', 'notifications.warehouse', 'notifications.store', 'notifications.team']) {
      const items = visibleGroupItems(group('notificaciones'), {
        isOwner: false,
        hasPermission: (c) => c === code,
      })
      expect(items.map((i) => i.to)).toEqual(['/notificaciones'])
    }
  })

  it('mientras cargan los permisos se muestra (el menú no se vacía un instante)', () => {
    expect(visibleGroupItems(group('notificaciones'), {
      isOwner: false, hasPermission: () => false, permissionsLoading: true,
    })).toHaveLength(1)
  })
})

describe('anyPermission', () => {
  const item = { to: '/x', anyPermission: ['a.view', 'b.view'] }
  it('basta con tener uno', () => {
    expect(isNavItemVisible(item, { isOwner: false, hasPermission: (c) => c === 'b.view' })).toBe(true)
    expect(isNavItemVisible(item, { isOwner: false, hasPermission: () => false })).toBe(false)
  })
  it('el titular pasa siempre', () => {
    expect(isNavItemVisible(item, { isOwner: true, hasPermission: () => false })).toBe(true)
  })
  it('ownerOnly sigue mandando sobre anyPermission', () => {
    expect(isNavItemVisible({ ...item, ownerOnly: true }, { isOwner: false, hasPermission: () => true })).toBe(false)
  })
})

describe('grupo de una sola ruta', () => {
  it('Notificaciones es de una sola ruta para el titular', () => {
    const owner = { isOwner: true, hasPermission: () => true }
    expect(isSingleRouteGroup(group('notificaciones'), owner)).toBe(true)
  })

  it('Tienda agrupa Sitio Web, Mostrador y Estadísticas; un cajero solo ve el Mostrador', () => {
    const owner = { isOwner: true, hasPermission: () => true }
    expect(group('mostrador')).toBeUndefined()
    expect(visibleGroupItems(group('tienda'), owner).map((i) => i.label)).toEqual(['Sitio Web', 'Mostrador', 'Estadísticas'])
    // Un administrador (team.manage) no es titular: ve Mostrador y Estadísticas, no Sitio Web.
    const admin = { isOwner: false, hasPermission: (c) => ['team.manage', 'pos.use'].includes(c) }
    expect(visibleGroupItems(group('tienda'), admin).map((i) => i.to)).toEqual(['/mostrador', '/estadisticas'])
    expect(isSingleRouteGroup(group('tienda'), owner)).toBe(false)
    const cajero = { isOwner: false, hasPermission: (c) => c === 'pos.use' }
    expect(visibleGroupItems(group('tienda'), cajero).map((i) => i.to)).toEqual(['/mostrador'])
    expect(isSingleRouteGroup(group('tienda'), cajero)).toBe(true)
  })

  it('Dinero tiene varias rutas, pero con permisos parciales puede quedar en una sola', () => {
    expect(isSingleRouteGroup(group('dinero'), editorCtx)).toBe(false)
    expect(isSingleRouteGroup(group('acceso'), {
      isOwner: false, hasPermission: (c) => c === 'logs.view',
    })).toBe(true)
  })

  it('un grupo sin ítems visibles no cuenta como de una sola ruta', () => {
    expect(isSingleRouteGroup(group('cuenta'), editorCtx)).toBe(false)
  })
})

describe('Cajero (solo pos.use)', () => {
  const cajeroCtx = { isOwner: false, hasPermission: (code) => code === 'pos.use' }

  it('no ve Panel General ni la pestaña Inicio, y sí el Mostrador', () => {
    expect(visibleGroupItems(group('inicio'), cajeroCtx)).toEqual([])
    expect(isNavItemVisible(mobileCategoryTabs()[0], cajeroCtx)).toBe(false)
    const all = NAV_GROUPS.flatMap((g) => visibleGroupItems(g, cajeroCtx).map((i) => i.to))
    expect(all).toEqual(['/mostrador'])
  })

  it('el titular y quien tiene dashboard.view siguen viendo Panel General', () => {
    expect(visibleGroupItems(group('inicio'), { isOwner: true })).toHaveLength(1)
    expect(visibleGroupItems(group('inicio'), editorCtx)).toHaveLength(1)
  })
})
