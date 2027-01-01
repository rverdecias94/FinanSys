import {
  Bell, FileText, Layers, LayoutDashboard, Settings, ShieldAlert, ShieldCheck, ShoppingCart, Wallet, Warehouse,
} from 'lucide-react'

/**
 * Orden e icono de cada módulo de permisos. Las claves son EXACTAMENTE `permissions.module` en la BD.
 * Un módulo nuevo que no esté aquí se muestra al final con el icono genérico.
 */
export const MODULE_META = [
  { module: 'Dashboard', label: 'Panel General', icon: LayoutDashboard },
  { module: 'Finanzas', icon: Wallet },
  { module: 'Almacén', icon: Warehouse },
  { module: 'Inventario', icon: Layers },
  { module: 'Reportes', icon: FileText },
  { module: 'Configuración', icon: Settings },
  { module: 'Logs', label: 'Actividad', icon: ShieldAlert },
  { module: 'Mostrador', icon: ShoppingCart },
  { module: 'Notificaciones', icon: Bell },
]

const FALLBACK_ICON = ShieldCheck

/** Nombre visible del módulo (la BD guarda algunos en inglés: Dashboard, Logs). */
export function moduleLabel(name) {
  return MODULE_META.find((m) => m.module === name)?.label || name
}

export function moduleIcon(name) {
  return MODULE_META.find((m) => m.module === name)?.icon || FALLBACK_ICON
}

/** Agrupa los permisos por módulo respetando el orden de MODULE_META (los desconocidos, al final). */
export function groupPermissionsByModule(permissions = []) {
  const byModule = new Map()
  for (const perm of permissions) {
    const key = perm.module || 'Otros'
    if (!byModule.has(key)) byModule.set(key, [])
    byModule.get(key).push(perm)
  }
  const known = MODULE_META.map((m) => m.module).filter((m) => byModule.has(m))
  const extra = [...byModule.keys()].filter((m) => !known.includes(m)).sort((a, b) => a.localeCompare(b, 'es'))
  return [...known, ...extra].map((module) => ({
    module,
    label: moduleLabel(module),
    icon: moduleIcon(module),
    perms: byModule.get(module),
  }))
}
