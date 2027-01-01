import { format, isValid, parseISO } from 'date-fns'
import { es } from 'date-fns/locale'
import { stockUnitLabel } from '@/utils/stockUnit'
import { SALE_CHANNELS } from '@/utils/preparedProducts'
import { planLabel } from '@/lib/plans'

/**
 * Formato de los campos de un registro de Actividad (auditoría):
 * etiquetas en español para las claves de `details` / `old_value` / `new_value`
 * y valores legibles (fechas, estados, sí/no), para no mostrar JSON crudo,
 * nombres de columna en inglés ni fechas ISO en el modal de detalle.
 */
export const AUDIT_FIELD_LABELS = {
  // Movimientos (Finanzas)
  transaction_id: 'ID de movimiento',
  type: 'Tipo',
  date: 'Fecha',
  category: 'Categoría',
  currency: 'Moneda',
  currency_code: 'Moneda',
  amount: 'Monto',
  paid_amount: 'Abonado',
  status: 'Estado',
  due_date: 'Vence',
  description: 'Descripción',
  account_id: 'Cuenta (ID)',
  contact_id: 'Contacto (ID)',
  section_key: 'Sección',
  document_type: 'Tipo de documento',
  document_folio: 'Folio',
  external_ref: 'Referencia externa',
  tax_rate: 'Tasa de impuesto (%)',
  tax_amount: 'Impuesto',
  details: 'Detalles',
  client_uuid: 'ID interno',
  // Contactos
  name: 'Nombre',
  kind: 'Tipo de contacto',
  phone: 'Teléfono',
  email: 'Correo',
  address: 'Dirección',
  website: 'Sitio web',
  notes: 'Notas',
  profile: 'Perfil',
  is_active: 'Activo',
  // Equipo
  rol: 'Rol',
  nuevo_rol: 'Nuevo rol',
  correo: 'Correo',
  permission_count: 'N.º de permisos',
  // Productos (Almacén)
  unit_price: 'Precio',
  avg_cost: 'Costo promedio',
  stock: 'Existencias',
  min_stock: 'Existencias mínimas',
  max_stock: 'Existencias máximas',
  sku: 'Código interno',
  barcode: 'Código de barras',
  stock_unit: 'Unidad',
  units_per_box: 'Unidades por empaque',
  purchase_unit: 'Unidad de compra',
  purchase_factor: 'Unidades por compra',
  is_for_sale: 'A la venta',
  is_prepared: 'Elaborado',
  sale_channel: 'Canal de venta',
  sale_quota: 'Límite visible en tienda',
  issue_strategy: 'Estrategia de salida',
  track_lot: 'Controla lotes',
  track_serial: 'Controla números de serie',
  track_expiry: 'Controla vencimiento',
  target_margin_pct: 'Margen objetivo (%)',
  // Configuración
  closed_through: 'Cerrado hasta',
  fx: 'Preferencias de tasa de cambio',
  region: 'Región',
  company: 'Empresa',
  valuation_method: 'Método de valoración',
  reminder_lead_days: 'Días de aviso',
  grace_days: 'Días de gracia',
  admin_whatsapp: 'WhatsApp de cobro',
  units_per_base: 'Tasa (unidades por moneda base)',
  fx_units_per_base: 'Tasa del día',
  // Almacén / inventario
  product_id: 'Producto (ID)',
  product_name: 'Producto',
  qty: 'Cantidad',
  new_stock: 'Existencias nuevas',
  unit_cost: 'Costo unitario',
  doc_number: 'N.º de documento',
  document_id: 'Documento (ID)',
  area_id: 'Área (ID)',
  itemId: 'Ítem (ID)',
  values: 'Valores',
  slug: 'Identificador',
  icon: 'Icono',
  template_id: 'Plantilla',
  domain_type: 'Tipo de área',
  // Cobros y movimientos
  payment_id: 'Pago (ID)',
  abono: 'Abono',
  contact_name: 'Contacto',
  cambios: 'Cambios',
  adjuntos_eliminados: 'Adjuntos eliminados',
  deleted_urls: 'Archivos eliminados',
  period: 'Período',
  // Planes y usuarios
  billing_cycle: 'Ciclo de cobro',
  old_plan: 'Plan anterior',
  new_plan: 'Plan nuevo',
  current_plan: 'Plan actual',
  requested_plan: 'Plan solicitado',
  approved_plan: 'Plan aprobado',
  requested_months: 'Meses solicitados',
  approved_months: 'Meses aprobados',
  requested_amount: 'Importe solicitado',
  period_end: 'Fin del período',
  current_period_end: 'Fin del período actual',
  previous_period_end: 'Fin del período anterior',
  is_renewal: 'Es renovación',
  plan_locked: 'Plan bloqueado',
  request_id: 'Solicitud (ID)',
  target_email: 'Correo del usuario',
  target_user_id: 'Usuario (ID)',
  session_id: 'Sesión (ID)',
  token_preview: 'Token (inicio)',
  impact: 'Impacto',
  reason: 'Motivo',
  role: 'Rol',
  permissions: 'Permisos',
  id: 'ID',
  created_at: 'Creado el',
  updated_at: 'Actualizado el',
  // Claves dentro de objetos (fx, region, company, impact, period, cambios)
  last_fx_prompt_date: 'Último aviso de tasa',
  daily_fx_reminder: 'Aviso diario de tasa',
  config_review_ack: 'Revisión de configuración vista',
  timeZone: 'Zona horaria',
  dateFormat: 'Formato de fecha',
  numberFormat: 'Formato de números',
  legalName: 'Razón social',
  tradeName: 'Nombre comercial',
  taxId: 'Identificación fiscal',
  logoUrl: 'Logo',
  logoDataUrl: 'Logo',
  counts: 'Registros por tabla',
  is_member: 'Es miembro',
  is_owner: 'Es titular',
  is_system_admin: 'Es administrador del sistema',
  total_rows: 'Total de registros',
  day_of_month: 'Día del mes',
  mode: 'Modo',
  de: 'Antes',
  a: 'Después',
}

const TYPE_LABELS = {
  income: 'Ingreso', expense: 'Gasto', transfer: 'Transferencia',
  in: 'Entrada', out: 'Salida', cash: 'Efectivo',
}
const CYCLE_LABELS = { monthly: 'Mensual', annual: 'Anual', yearly: 'Anual' }
const REASON_LABELS = { user: 'Por el usuario' }
const DOMAIN_TYPE_LABELS = { custom: 'Personalizada', fixed_asset: 'Activos fijos' }
const TEMPLATE_LABELS = { custom_blank: 'En blanco', assets_equipment: 'Activos y equipos' }
const PLAN_KEYS = new Set(['old_plan', 'new_plan', 'current_plan', 'requested_plan', 'approved_plan'])
const STATUS_LABELS = { paid: 'Pagado', pending: 'Pendiente', partial: 'Parcial', void: 'Anulado' }
const ISSUE_STRATEGY_LABELS = { none: 'Ninguna', fifo: 'FIFO' }
const BOOLEAN_KEYS = new Set([
  'is_active', 'is_for_sale', 'is_prepared', 'track_lot', 'track_serial', 'track_expiry',
  'is_renewal', 'plan_locked', 'daily_fx_reminder', 'config_review_ack',
  'is_member', 'is_owner', 'is_system_admin',
])

export function auditFieldLabel(key) {
  return AUDIT_FIELD_LABELS[key] || String(key).replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())
}

const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/
const TIMESTAMP_RE = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}(:?\d{2})?)?$/
const UTC_MIDNIGHT_RE = /^(\d{4}-\d{2}-\d{2})[T ]00:00(:00(\.0+)?)?(Z|[+-]00(:?00)?)$/

const DAY_FORMAT = "dd 'de' MMMM yyyy"
const DAY_TIME_FORMAT = "dd 'de' MMMM yyyy, HH:mm"

/**
 * Fecha ISO de la base → texto legible en español, en la zona del navegador.
 * - `2026-11-30` (solo día) → «30 de noviembre 2026».
 * - Medianoche UTC exacta: así se guardan las fechas de calendario antiguas;
 *   se muestra el día tal cual (igual que la lista de Finanzas), sin hora.
 * - Medianoche local: solo el día.
 * - Cualquier otra hora: día y hora local.
 * Devuelve null si el texto no es una fecha ISO.
 */
export function formatAuditDate(value) {
  if (typeof value !== 'string') return null
  const v = value.trim()
  if (DATE_ONLY_RE.test(v)) {
    const d = parseISO(v)
    return isValid(d) ? format(d, DAY_FORMAT, { locale: es }) : null
  }
  if (!TIMESTAMP_RE.test(v)) return null
  const utcMidnight = v.match(UTC_MIDNIGHT_RE)
  if (utcMidnight) {
    const d = parseISO(utcMidnight[1])
    return isValid(d) ? format(d, DAY_FORMAT, { locale: es }) : null
  }
  const d = new Date(v)
  if (!isValid(d)) return null
  const midnight = d.getHours() === 0 && d.getMinutes() === 0 && d.getSeconds() === 0
  return format(d, midnight ? DAY_FORMAT : DAY_TIME_FORMAT, { locale: es })
}

/** Valor de un campo de auditoría → texto legible. */
export function formatAuditValue(key, value) {
  if (value === null || value === undefined || value === '') return '—'
  if (key === 'type' && TYPE_LABELS[value]) return TYPE_LABELS[value]
  if (key === 'status' && STATUS_LABELS[value]) return STATUS_LABELS[value]
  if (key === 'issue_strategy' && ISSUE_STRATEGY_LABELS[value]) return ISSUE_STRATEGY_LABELS[value]
  if (key === 'billing_cycle' && CYCLE_LABELS[value]) return CYCLE_LABELS[value]
  if (key === 'reason' && REASON_LABELS[value]) return REASON_LABELS[value]
  if (key === 'domain_type' && DOMAIN_TYPE_LABELS[value]) return DOMAIN_TYPE_LABELS[value]
  if (key === 'template_id' && TEMPLATE_LABELS[value]) return TEMPLATE_LABELS[value]
  if (PLAN_KEYS.has(key) && typeof value === 'string') return planLabel(value)
  if ((key === 'stock_unit' || key === 'purchase_unit') && typeof value === 'string') {
    const label = stockUnitLabel(value)
    return label.charAt(0).toUpperCase() + label.slice(1)
  }
  if (key === 'sale_channel') {
    const channel = SALE_CHANNELS.find((c) => c.value === value)
    if (channel) return channel.label
  }
  if (typeof value === 'boolean' || BOOLEAN_KEYS.has(key)) {
    if (value === true || value === 'true') return 'Sí'
    if (value === false || value === 'false') return 'No'
  }
  if (Array.isArray(value)) {
    return value.length ? value.map((v) => formatAuditValue(key, v)).join(', ') : '—'
  }
  if (typeof value === 'object') {
    const entries = Object.entries(value).filter(([k]) => k !== 'logoDataUrl')
    if (!entries.length) return '—'
    return entries
      .map(([k, v]) => `${auditFieldLabel(k)}: ${formatAuditValue(k, v)}`)
      .join(' · ')
  }
  return formatAuditDate(String(value)) ?? String(value)
}

/**
 * Nombres antiguos guardados en `audit_logs` (inglés o nombres internos de plan):
 * se muestran con el nombre actual sin tocar la base.
 */
const LEGACY_RESOURCE_LABELS = {
  'Preferencias FX': 'Preferencias de tasa de cambio',
  'Plan Premium': 'Plan Negocio',
  'Plan Ultra': 'Plan Élite',
  'Plan Free': 'Plan Inicial',
}
const LEGACY_ACTION_LABELS = {
  'Enviar Email Invitación': 'Enviar invitación por correo',
}

/** Registro de auditoría con recurso/acción antiguos ya traducidos (para pantalla y exportes). */
export function localizeAuditLog(log) {
  if (!log || typeof log !== 'object') return log
  const resource = LEGACY_RESOURCE_LABELS[log.resource] || log.resource
  const action = LEGACY_ACTION_LABELS[log.action] || log.action
  if (resource === log.resource && action === log.action) return log
  return { ...log, resource, action }
}
