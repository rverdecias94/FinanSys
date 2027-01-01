// Quién entra a Estadísticas: el titular o quien administra el negocio.
// «Administra» = permiso `team.manage` (el que da el rol Administrador y el que se marca en
// Roles y acceso). No hay permiso propio de estadísticas.

export const STATS_ACCESS_PERMISSION = 'team.manage'

export function canAccessStats({ isOwner, hasPermission }) {
  return Boolean(isOwner || hasPermission(STATS_ACCESS_PERMISSION))
}

/**
 * Pestañas que esa persona puede ver.
 * - «Sitio Web» (store): solo si el negocio tiene web, es decir plan Élite (`isElite`).
 *   El plan Negocio no tiene Sitio Web, así que no ve esa pestaña.
 * - «Mostrador» (pos): titular o `finanzas.view` (sus cifras salen de Finanzas).
 * - «Ganancia» (profit): igual que Mostrador, y solo con un plan de pago (`isPaid`).
 */
export function statsTabsFor({ isOwner, hasPermission, isElite = false, isPaid = isElite }) {
  if (!canAccessStats({ isOwner, hasPermission })) return []
  const tabs = []
  if (isElite) tabs.push('store')
  if (isOwner || hasPermission('finanzas.view')) tabs.push('pos')
  if (isPaid && tabs.includes('pos')) tabs.push('profit')
  return tabs
}
