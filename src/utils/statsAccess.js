// Quién entra a Estadísticas: el titular o quien administra el negocio.
// «Administra» = permiso `team.manage` (el que da el rol Administrador y el que se marca en
// Roles y acceso). No hay permiso propio de estadísticas.

export const STATS_ACCESS_PERMISSION = 'team.manage'

export function canAccessStats({ isOwner, hasPermission }) {
  return Boolean(isOwner || hasPermission(STATS_ACCESS_PERMISSION))
}

/** Pestañas que esa persona puede ver (los datos del Mostrador salen de Finanzas). */
export function statsTabsFor({ isOwner, hasPermission }) {
  if (!canAccessStats({ isOwner, hasPermission })) return []
  const tabs = ['store']
  if (isOwner || hasPermission('finanzas.view')) tabs.push('pos')
  return tabs
}
