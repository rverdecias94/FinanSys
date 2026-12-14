import { format, isSameDay, subDays, formatDistanceStrict } from 'date-fns'
import { es } from 'date-fns/locale'

/**
 * Catálogo del centro de notificaciones.
 * ⚠️ `defaultOn` debe coincidir con `public.notification_default_enabled()` en
 * supabase/migrations/20261208_notifications_center.sql (🟢 = true).
 * `implemented`: solo los tipos con productor real aparecen en Configuración
 * (un switch sin productor engañaría al usuario).
 */

/** Permiso que ningún rol tiene: el aviso lo ve solo el titular del negocio. */
export const OWNER_ONLY = 'owner'

/**
 * `permission`: código de `public.permissions` que un miembro necesita para recibir/ver los avisos
 * del grupo. ⚠️ Debe coincidir con `public.notification_type_permission()` en
 * supabase/migrations/20261209_notification_permissions.sql (lo vigila notificationTypes.test.js).
 */
export const NOTIFICATION_GROUPS = [
  { id: 'finanzas', label: 'Finanzas y caja', permission: 'notifications.finance' },
  { id: 'almacen', label: 'Almacén e inventario', permission: 'notifications.warehouse' },
  { id: 'tienda', label: 'Tienda Élite', permission: 'notifications.store' },
  { id: 'equipo', label: 'Equipo y acceso', permission: 'notifications.team' },
  { id: 'plan', label: 'Plan y suscripción', permission: OWNER_ONLY },
  { id: 'sistema', label: 'Sistema y datos', permission: OWNER_ONLY },
  { id: 'admin', label: 'Administración', adminOnly: true, permission: OWNER_ONLY },
]

/** Los 4 permisos de módulo «Notificaciones» que un rol puede tener. */
export const NOTIFICATION_PERMISSIONS = NOTIFICATION_GROUPS
  .map((g) => g.permission)
  .filter((p) => p !== OWNER_ONLY)

const t = (id, group, label, description, defaultOn, extra = {}) => ({
  id,
  group,
  label,
  description,
  defaultOn,
  severity: 'info',
  implemented: false,
  ...extra,
})

export const NOTIFICATION_TYPES = [
  // Finanzas / caja
  t('recurring_due', 'finanzas', 'Pago recurrente que vence hoy', 'Te recuerda registrar el pago a la hora que aplazaste.', true, { severity: 'warning', implemented: true }),
  t('recurring_auto_registered', 'finanzas', 'Pago recurrente registrado automáticamente', 'Cuando el sistema anota solo un pago a su hora.', true, { severity: 'success', implemented: true }),
  t('receivable_overdue', 'finanzas', 'Cliente con cobro vencido', 'Una cuenta por cobrar pasó su fecha.', true, { severity: 'warning' }),
  t('payable_overdue', 'finanzas', 'Pago a proveedor vencido', 'Una cuenta por pagar pasó su fecha.', false, { severity: 'warning' }),
  t('account_low_balance', 'finanzas', 'Saldo de cuenta bajo o negativo', 'Una cuenta de caja se queda sin fondos.', false, { severity: 'warning' }),
  t('expense_unusual', 'finanzas', 'Gasto inusualmente alto', 'Un gasto supera lo habitual del negocio.', false, { severity: 'warning' }),
  t('member_finance_activity', 'finanzas', 'Movimiento hecho por otro miembro', 'Un miembro del equipo registró un ingreso o gasto.', true, { implemented: true }),
  // Almacén / inventario
  t('stock_low', 'almacen', 'Stock bajo', 'Un producto llegó a su mínimo.', true, { severity: 'warning', implemented: true }),
  t('stock_out', 'almacen', 'Producto agotado', 'Un producto se quedó en cero.', true, { severity: 'critical', implemented: true }),
  t('member_stock_activity', 'almacen', 'Entrada o salida hecha por otro miembro', 'Un miembro movió mercancía en el almacén.', true, { implemented: true }),
  t('stock_count_diff', 'almacen', 'Conteo físico con diferencia grande', 'El conteo no coincide con el stock del sistema.', false, { severity: 'warning' }),
  // Tienda Élite
  t('store_order_new', 'tienda', 'Nuevo pedido recibido', 'Un cliente hizo un pedido en tu tienda.', true, { severity: 'success', implemented: true }),
  t('store_order_shipping', 'tienda', 'Pedido con mensajería por coordinar', 'Hay un pedido con entrega a domicilio sin coordinar.', true, { severity: 'warning', implemented: true }),
  t('store_order_decision', 'tienda', 'Pedido aceptado o rechazado', 'Confirmación cuando resuelves un pedido.', false),
  // Equipo / acceso
  t('member_joined', 'equipo', 'Invitado se unió al equipo', 'Alguien aceptó tu invitación.', true, { severity: 'success', implemented: true }),
  t('invitation_expiring', 'equipo', 'Invitación por expirar', 'Una invitación pendiente está a punto de vencer.', false),
  t('member_removed', 'equipo', 'Miembro eliminado', 'Se quitó a alguien del equipo.', false),
  // Plan / suscripción
  t('plan_cycle', 'plan', 'Plan por vencer o en gracia', 'Aviso de cobro próximo, periodo de gracia o bloqueo.', true, { severity: 'warning', implemented: true }),
  t('plan_payment_confirmed', 'plan', 'Pago del plan confirmado', 'Se aprobó tu pago de suscripción.', true, { severity: 'success', implemented: true }),
  // Sistema / datos
  t('fx_rate_missing', 'sistema', 'Falta la tasa del dólar de hoy', 'Aún no registraste la tasa del día.', false),
  t('period_close_due', 'sistema', 'Período contable por cerrar', 'Se acerca el fin de un período abierto.', false),
  t('offline_sync', 'sistema', 'Sincronización sin conexión', 'Terminó de sincronizar o hubo conflictos.', false),
  // Admin
  t('admin_new_business', 'admin', 'Nuevo negocio registrado', 'Se creó una cuenta nueva.', true, { severity: 'success', implemented: true }),
  t('admin_payment_request', 'admin', 'Nueva solicitud de pago', 'Un negocio pidió cambiar o pagar su plan.', true, { severity: 'warning', implemented: true }),
  // Sin productor propio: coincide con admin_new_business y ya existe el push del admin.
  t('admin_free_subscription', 'admin', 'Suscripción free creada', 'Un usuario nuevo quedó en plan gratis.', true),
]

const BY_ID = new Map(NOTIFICATION_TYPES.map((x) => [x.id, x]))

export function getNotificationType(id) {
  return BY_ID.get(id) || null
}

/** Switch efectivo: preferencia guardada o default del tipo. */
export function isNotificationTypeEnabled(types, id) {
  const saved = types && typeof types === 'object' ? types[id] : undefined
  if (typeof saved === 'boolean') return saved
  return BY_ID.get(id)?.defaultOn ?? false
}

/**
 * ¿Puede esta persona recibir/ver avisos que exigen `permission`?
 * El titular siempre; un miembro solo si su rol incluye ese código. `OWNER_ONLY` = nadie más.
 */
export function canReceivePermission(permission, { isOwner = false, hasPermission = () => false } = {}) {
  if (isOwner) return true
  if (!permission) return true
  if (permission === OWNER_ONLY) return false
  return Boolean(hasPermission(permission))
}

export function permissionForType(typeId) {
  const type = BY_ID.get(typeId)
  if (!type) return OWNER_ONLY
  return NOTIFICATION_GROUPS.find((g) => g.id === type.group)?.permission ?? OWNER_ONLY
}

export function canReceiveType(typeId, access) {
  return canReceivePermission(permissionForType(typeId), access)
}

/** ¿Recibiría esta persona al menos un grupo de avisos? (titular, o algún `notifications.*`). */
export function canReceiveAnyNotification(access) {
  return Boolean(access?.isOwner) || NOTIFICATION_PERMISSIONS.some((p) => canReceivePermission(p, access))
}

/**
 * Tipos visibles en Configuración, agrupados (solo los que ya tienen productor).
 * Con `access` ({ isOwner, hasPermission }) oculta los grupos que esa persona no recibe.
 */
export function listConfigurableGroups({ isAdmin = false, access = null } = {}) {
  return NOTIFICATION_GROUPS.filter((g) => !g.adminOnly || isAdmin)
    .filter((g) => !access || canReceivePermission(g.permission, access))
    .map((g) => ({
      ...g,
      types: NOTIFICATION_TYPES.filter((x) => x.group === g.id && x.implemented),
    }))
    .filter((g) => g.types.length > 0)
}

/** Agrupa por día local: "Hoy", "Ayer" o "7 de diciembre". Conserva el orden recibido. */
export function groupNotificationsByDay(items, now = new Date()) {
  const yesterday = subDays(now, 1)
  const groups = []
  for (const item of items || []) {
    const d = new Date(item.created_at)
    const label = isSameDay(d, now)
      ? 'Hoy'
      : isSameDay(d, yesterday)
        ? 'Ayer'
        : format(d, "d 'de' MMMM", { locale: es })
    const last = groups[groups.length - 1]
    if (last && last.label === label) last.items.push(item)
    else groups.push({ label, items: [item] })
  }
  return groups
}

export function formatRelativeTime(iso, now = new Date()) {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  if (Math.abs(now.getTime() - d.getTime()) < 45_000) return 'justo ahora'
  return formatDistanceStrict(d, now, { locale: es, addSuffix: true })
}

/** Texto del badge: nada si 0, "99+" si pasa de 99. */
export function formatBadgeCount(n) {
  const v = Number(n) || 0
  if (v <= 0) return ''
  return v > 99 ? '99+' : String(v)
}

/**
 * Destino real de una notificación. Los avisos de pedidos de la tienda (nuevos o ya
 * guardados con '/mi-tienda') abren la pestaña de PEDIDOS del Sitio Web, no Configuración.
 * La ruta antigua '/mi-tienda' (avisos guardados) se traduce a '/sitio-web'.
 */
export function resolveNotificationUrl(n) {
  const url = n?.action_url
  if (!url) return null
  if (typeof n.type === 'string' && n.type.startsWith('store_order') && url === '/mi-tienda') {
    return '/sitio-web?tab=orders'
  }
  return url.replace(/^\/mi-tienda(?=$|[?#])/, '/sitio-web')
}
