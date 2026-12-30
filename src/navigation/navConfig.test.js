import { describe, expect, it } from 'vitest'
import { NAV_GROUPS, isNavItemVisible, isSingleRouteGroup, mobileCategoryTabs, visibleGroupItems } from './navConfig'

const EDITOR = new Set([
  'dashboard.view',
  'finanzas.view', 'finanzas.create', 'finanzas.edit', 'finanzas.delete', 'finanzas.export',
  'warehouse.view', 'warehouse.create', 'warehouse.edit', 'warehouse.delete', 'warehouse.move',
  'inventory.view', 'inventory.create', 'inventory.edit', 'inventory.delete',
  'reports.view', 'reports.export',
])

const editorCtx = {
  isOwner: false,
  hasPermission: (code) => EDITOR.has(code),
}

function group(id) {
  return NAV_GROUPS.find((g) => g.id === id)
}

describe('estructura: 5 grupos fijos', () => {
  it('Inicio, Dinero, Almacén, Tienda y Cuenta, sin grupos sueltos', () => {
    expect(NAV_GROUPS.map((g) => g.id)).toEqual(['inicio', 'dinero', 'almacen', 'tienda', 'cuenta'])
  })

  it('ninguna ruta aparece dos veces', () => {
    const tos = NAV_GROUPS.flatMap((g) => g.items.map((i) => i.to))
    expect(new Set(tos).size).toBe(tos.length)
  })

  it('Mostrador queda a 2 toques en móvil: pestaña Tienda → Mostrador', () => {
    const tab = mobileCategoryTabs().find((t) => t.id === 'tienda')
    expect(tab.siblings.some((i) => i.to === '/mostrador')).toBe(true)
    expect(mobileCategoryTabs().map((t) => t.id)).toEqual(['inicio', 'dinero', 'almacen', 'tienda', 'cuenta'])
  })
})

describe('visibleGroupItems', () => {
  it('el rol Editor, sin permisos de cuenta, solo ve Dispositivos (enlace directo)', () => {
    expect(visibleGroupItems(group('cuenta'), editorCtx).map((i) => i.to)).toEqual(['/cuenta/dispositivos'])
    expect(isSingleRouteGroup(group('cuenta'), editorCtx)).toBe(true)
  })

  it('el titular también ve Dispositivos, también en el plan Negocio', () => {
    for (const ctx of [{ isOwner: true }, { isOwner: true, isNegocio: true }]) {
      expect(visibleGroupItems(group('cuenta'), ctx).map((i) => i.to)).toContain('/cuenta/dispositivos')
    }
  })

  it('mantiene las categorías operativas del Editor', () => {
    expect(visibleGroupItems(group('dinero'), editorCtx).map((i) => i.to)).toEqual([
      '/finanzas', '/cuentas', '/contactos', '/reportes', '/herramientas',
    ])
    expect(visibleGroupItems(group('almacen'), editorCtx).map((i) => i.label)).toEqual([
      'Almacén', 'Inventario',
    ])
  })

  it('un miembro con config.view ve Cuenta menos Mi plan y Equipo', () => {
    const items = visibleGroupItems(group('cuenta'), {
      isOwner: false,
      hasPermission: (code) => code === 'config.view',
    })
    expect(items.map((i) => i.to)).toEqual([
      '/cuenta/negocio',
      '/cuenta/monedas',
      '/cuenta/apariencia',
      '/cuenta/dispositivos',
    ])
  })

  it('el propietario ve Mi plan, Equipo, Actividad y Notificaciones', () => {
    const items = visibleGroupItems(group('cuenta'), { isOwner: true, hasPermission: () => false })
    expect(items.map((i) => i.to)).toEqual([
      '/cuenta/negocio', '/cuenta/equipo', '/cuenta/plan', '/cuenta/monedas',
      '/cuenta/apariencia', '/logs', '/notificaciones', '/cuenta/dispositivos',
    ])
  })
})

describe('Notificaciones dentro de Cuenta', () => {
  const notif = () => group('cuenta').items.find((i) => i.to === '/notificaciones')

  it('conserva contador y comportamiento de abrir panel', () => {
    expect(notif()).toMatchObject({ badge: 'unread', opensPanel: true })
  })

  it('el titular siempre la ve', () => {
    expect(isNavItemVisible(notif(), { isOwner: true, hasPermission: () => false })).toBe(true)
  })

  it('un miembro sin ningún permiso notifications.* no la ve', () => {
    expect(isNavItemVisible(notif(), editorCtx)).toBe(false)
  })

  it('un miembro con un solo notifications.* la ve junto a Dispositivos', () => {
    for (const code of ['notifications.finance', 'notifications.warehouse', 'notifications.store', 'notifications.team']) {
      const ctx = { isOwner: false, hasPermission: (c) => c === code }
      expect(visibleGroupItems(group('cuenta'), ctx).map((i) => i.to)).toEqual(['/notificaciones', '/cuenta/dispositivos'])
    }
  })

  it('mientras cargan los permisos se muestra (el menú no se vacía un instante)', () => {
    expect(isNavItemVisible(notif(), { isOwner: false, hasPermission: () => false, permissionsLoading: true })).toBe(true)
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
  it('el grupo de ventas se llama «Ventas»', () => {
    expect(group('tienda').label).toBe('Ventas')
    expect(group('tienda').mobileLabel).toBe('Ventas')
  })

  it('Ventas agrupa Sitio Web, Mostrador y Estadísticas; un cajero solo ve el Mostrador', () => {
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

  it('un titular Negocio NO ve «Sitio Web» (su catálogo y cajas van en el Mostrador)', () => {
    const negocio = { isOwner: true, hasPermission: () => true, isNegocio: true }
    expect(visibleGroupItems(group('tienda'), negocio).map((i) => i.to)).toEqual(['/mostrador', '/estadisticas'])
    // Élite (e Inicial, como gancho) sí ven «Sitio Web».
    const elite = { isOwner: true, hasPermission: () => true }
    expect(visibleGroupItems(group('tienda'), elite).map((i) => i.to)).toEqual(['/sitio-web', '/mostrador', '/estadisticas'])
  })

  it('«Clientes» solo lo ve el titular con plan Élite', () => {
    const paths = (ctx) => visibleGroupItems(group('tienda'), ctx).map((i) => i.to)
    expect(paths({ isOwner: true, hasPermission: () => true, isElite: true }))
      .toEqual(['/sitio-web', '/mostrador', '/clientes', '/estadisticas'])
    expect(paths({ isOwner: false, hasPermission: () => true, isElite: true })).not.toContain('/clientes')
    expect(paths({ isOwner: true, hasPermission: () => true, isNegocio: true })).not.toContain('/clientes')
    expect(paths({ isOwner: true, permissionsLoading: true })).not.toContain('/clientes')
  })

  it('Dinero tiene varias rutas, pero con permisos parciales puede quedar en una sola', () => {
    expect(isSingleRouteGroup(group('dinero'), editorCtx)).toBe(false)
    expect(isSingleRouteGroup(group('almacen'), {
      isOwner: false, hasPermission: (c) => c === 'warehouse.view',
    })).toBe(true)
  })

  it('un grupo sin ítems visibles no cuenta como de una sola ruta', () => {
    expect(isSingleRouteGroup(group('dinero'), { isOwner: false, hasPermission: () => false })).toBe(false)
  })
})

describe('Cajero (solo pos.use)', () => {
  const cajeroCtx = { isOwner: false, hasPermission: (code) => code === 'pos.use' }

  it('no ve Panel General ni la pestaña Inicio, y sí el Mostrador', () => {
    expect(visibleGroupItems(group('inicio'), cajeroCtx)).toEqual([])
    expect(isNavItemVisible(mobileCategoryTabs()[0], cajeroCtx)).toBe(false)
    const all = NAV_GROUPS.flatMap((g) => visibleGroupItems(g, cajeroCtx).map((i) => i.to))
    expect(all).toEqual(['/mostrador', '/cuenta/dispositivos'])
  })

  it('el titular y quien tiene dashboard.view siguen viendo Panel General', () => {
    expect(visibleGroupItems(group('inicio'), { isOwner: true })).toHaveLength(1)
    expect(visibleGroupItems(group('inicio'), editorCtx)).toHaveLength(1)
  })
})
