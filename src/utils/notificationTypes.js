import { format, isSameDay, subDays, formatDistanceStrict } from 'date-fns'
import { es } from 'date-fns/locale'

/**
 * Catálogo del centro de notificaciones.
 * ⚠️ `defaultOn` debe coincidir con `public.notification_default_enabled()` en
 * supabase/migrations/20261208_notifications_center.sql (🟢 = true).
 * `implemented`: solo los tipos con productor real aparecen en Configuración
 * (un switch sin productor engañaría al usuario).
 */

export const NOTIFICATION_GROUPS = [
  { id: 'finanzas', label: 'Finanzas y caja' },
  { id: 'almacen', label: 'Almacén e inventario' },
  { id: 'tienda', label: 'Tienda Élite' },
  { id: 'equipo', label: 'Equipo y acceso' },
  { id: 'plan', label: 'Plan y suscripción' },
  { id: 'sistema', label: 'Sistema y datos' },
  { id: 'admin', label: 'Administración', adminOnly: true },
]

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

/** Tipos visibles en Configuración, agrupados (solo los que ya tienen productor). */
export function listConfigurableGroups({ isAdmin = false } = {}) {
  return NOTIFICATION_GROUPS.filter((g) => !g.adminOnly || isAdmin)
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
