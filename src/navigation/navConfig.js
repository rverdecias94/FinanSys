import {
  ChartArea, Wallet, Users, HandCoins, Warehouse, Layers, FileText,
  Sparkles, ShieldAlert, ShieldCheck, Crown, Building2, Coins, Palette, Briefcase, Store, Bell, ShoppingCart, BarChart3,
} from 'lucide-react'
import { NOTIFICATION_PERMISSIONS } from '@/utils/notificationTypes'

/**
 * Fuente única de agrupaciones del menú (sidebar desktop + bottom nav móvil).
 */
export const NAV_GROUPS = [
  {
    id: 'inicio',
    label: null,
    items: [
      { to: '/', label: 'Panel General', icon: ChartArea, permission: 'dashboard.view' },
    ],
  },
  {
    id: 'dinero',
    label: 'Dinero',
    mobileTo: '/finanzas',
    mobileLabel: 'Dinero',
    mobileIcon: Wallet,
    mobileDescription: 'Movimientos, caja, deudas y reportes',
    items: [
      { to: '/finanzas', label: 'Finanzas', icon: Wallet, permission: 'finanzas.view', hint: 'Movimientos, caja y saldos' },
      { to: '/cuentas', label: 'Por cobrar / pagar', icon: HandCoins, permission: 'finanzas.view', hint: 'Deudas con clientes y proveedores' },
      { to: '/contactos', label: 'Contactos', icon: Users, permission: 'finanzas.view', hint: 'Clientes y proveedores' },
      { to: '/reportes', label: 'Reportes', icon: FileText, permission: 'reports.view', hint: 'Resúmenes del negocio' },
      { to: '/herramientas', label: 'Copiloto', icon: Sparkles, permission: 'finanzas.view', hint: 'Ayuda inteligente' },
      { to: '/cuenta/personal', label: 'Plantilla y Nómina', icon: Briefcase, permission: 'config.view', hint: 'Empleados y sueldos (no es acceso al sistema)' },
    ],
  },
  {
    id: 'almacen',
    label: 'Almacén',
    mobileTo: '/almacen',
    mobileLabel: 'Almacén',
    mobileIcon: Warehouse,
    mobileDescription: 'Existencias e inventario',
    items: [
      { to: '/almacen', label: 'Almacén', icon: Warehouse, permission: 'warehouse.view', hint: 'Productos que compras y vendes' },
      { to: '/inventario', label: 'Inventario', icon: Layers, permission: 'inventory.view', hint: 'Áreas, equipos y listas personalizadas' },
    ],
  },
  {
    id: 'tienda',
    label: 'Ventas',
    mobileTo: '/sitio-web',
    mobileLabel: 'Ventas',
    mobileIcon: Store,
    mobileDescription: 'Mostrador, catálogo y estadísticas',
    items: [
      // Negocio NO tiene web: ahí solo prepara el catálogo y las cajas del Mostrador. Por eso,
      // para ese plan, el ítem se llama «Catálogo» y no «Sitio Web» (que prometería una tienda
      // online que no tiene). Élite (e Inicial, como gancho de mejora) sí ven «Sitio Web».
      {
        to: '/sitio-web',
        label: 'Sitio Web',
        labelFor: (ctx) => (ctx?.isNegocio ? 'Catálogo' : 'Sitio Web'),
        icon: Store,
        ownerOnly: true,
        hint: 'Tienda online con pedidos por WhatsApp',
        hintFor: (ctx) => (ctx?.isNegocio ? 'Productos y cajas del Mostrador' : 'Tienda online con pedidos por WhatsApp'),
      },
      { to: '/mostrador', label: 'Mostrador', icon: ShoppingCart, permission: 'pos.use', hint: 'Cobra ventas en persona' },
      // Titular o quien administra (team.manage); la pestaña del Mostrador exige además finanzas.view.
      { to: '/estadisticas', label: 'Estadísticas', icon: BarChart3, permission: 'team.manage', hint: 'Cómo se vende: Sitio Web y Mostrador' },
    ],
  },
  {
    id: 'cuenta',
    label: 'Cuenta',
    mobileTo: '/cuenta/negocio',
    mobileLabel: 'Cuenta',
    mobileIcon: Building2,
    mobileDescription: 'Negocio, equipo, plan y avisos',
    items: [
      { to: '/cuenta/negocio', label: 'Perfil de la Empresa', icon: Building2, permission: 'config.view', hint: 'Datos y cierre de período' },
      { to: '/cuenta/equipo', label: 'Equipo y roles', icon: Users, permission: 'team.manage', hint: 'Invitar usuarios y asignar permisos' },
      { to: '/cuenta/plan', label: 'Mi plan', icon: Crown, permission: 'config.view', ownerOnly: true, hint: 'Suscripción y límites' },
      { to: '/cuenta/monedas', label: 'Monedas', icon: Coins, permission: 'config.view', hint: 'Tasas y monedas activas' },
      { to: '/cuenta/apariencia', label: 'Apariencia', icon: Palette, permission: 'config.view', hint: 'Tema y formato' },
      { to: '/logs', label: 'Actividad', icon: ShieldAlert, permission: 'logs.view', hint: 'Quién hizo qué en el negocio' },
      {
        to: '/notificaciones',
        label: 'Notificaciones',
        icon: Bell,
        // Titular siempre; un miembro solo si su rol tiene algún permiso «notifications.*».
        anyPermission: NOTIFICATION_PERMISSIONS,
        badge: 'unread',
        // En desktop el ítem abre el popover de notificaciones; /notificaciones sigue como página completa.
        opensPanel: true,
        hint: 'Historial de avisos y qué avisos recibir',
      },
    ],
  },
]

/** Ítem del superadmin (solo móvil lo inyecta en «Cuenta»; en desktop vive en el bloque de admin). */
export const ADMIN_NAV_ITEM = {
  to: '/admin/planes',
  label: 'Negocios y pagos',
  icon: ShieldCheck,
  hint: 'Administración del sistema: negocios, planes y pagos',
}

export function pathMatches(pathname, to) {
  if (to === '/') return pathname === '/'
  return pathname === to || pathname.startsWith(`${to}/`)
}

export function groupContainsPath(group, pathname) {
  return (group.items || []).some((item) => pathMatches(pathname, item.to))
}

export function findGroupForPath(pathname) {
  return NAV_GROUPS.find((g) => g.label && groupContainsPath(g, pathname)) || null
}

/**
 * Ítem visible para el rol actual.
 * Mientras cargan los permisos se muestran todos, para no vaciar el menú un instante.
 */
export function isNavItemVisible(item, {
  isOwner = false,
  hasPermission = () => false,
  permissionsLoading = false,
} = {}) {
  if (!item) return false
  if (permissionsLoading) return true
  if (item.ownerOnly && !isOwner) return false
  if (isOwner) return true
  if (Array.isArray(item.anyPermission) && item.anyPermission.length > 0) {
    return item.anyPermission.some((code) => Boolean(hasPermission(code)))
  }
  if (!item.permission) return true
  return Boolean(hasPermission(item.permission))
}

/** Un grupo con un solo ítem visible se pinta como enlace directo (sin acordeón ni flecha). */
export function isSingleRouteGroup(group, ctx) {
  return visibleGroupItems(group, ctx).length === 1
}

/**
 * Resuelve label/hint que dependen del plan (p. ej. «Sitio Web» para Élite vs «Catálogo» para
 * Negocio). Devuelve el mismo ítem si no tiene resolutores, para no clonar de más.
 */
export function resolveNavItem(item, ctx = {}) {
  if (!item || (!item.labelFor && !item.hintFor)) return item
  return {
    ...item,
    label: item.labelFor ? item.labelFor(ctx) : item.label,
    hint: item.hintFor ? item.hintFor(ctx) : item.hint,
  }
}

export function visibleGroupItems(group, ctx) {
  return (group?.items || [])
    .filter((item) => isNavItemVisible(item, ctx))
    .map((item) => resolveNavItem(item, ctx))
}

/** Tabs del bottom nav móvil: Inicio + 4 categorías (sin «Más»). */
export function mobileCategoryTabs() {
  return [
    { id: 'inicio', to: '/', label: 'Inicio', icon: ChartArea, end: true, permission: 'dashboard.view', match: (p) => p === '/' },
    ...NAV_GROUPS.filter((g) => g.mobileTo).map((g) => ({
      id: g.id,
      to: g.mobileTo,
      label: g.mobileLabel || g.label,
      icon: g.mobileIcon || g.items[0]?.icon,
      end: false,
      match: (p) => groupContainsPath(g, p),
      permission: g.items.find((i) => i.to === g.mobileTo)?.permission,
      anyPermission: g.items.find((i) => i.to === g.mobileTo)?.anyPermission,
      siblings: g.items,
    })),
  ]
}
