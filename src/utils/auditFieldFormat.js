import { format, isValid, parseISO } from 'date-fns'
import { es } from 'date-fns/locale'
import { stockUnitLabel } from '@/utils/stockUnit'
import { SALE_CHANNELS } from '@/utils/preparedProducts'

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
  min_stock: 'Stock mínimo',
  max_stock: 'Stock máximo',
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
}

const TYPE_LABELS = { income: 'Ingreso', expense: 'Gasto', transfer: 'Transferencia' }
const STATUS_LABELS = { paid: 'Pagado', pending: 'Pendiente', partial: 'Parcial', void: 'Anulado' }
const ISSUE_STRATEGY_LABELS = { none: 'Ninguna', fifo: 'FIFO' }
const BOOLEAN_KEYS = new Set([
  'is_active', 'is_for_sale', 'is_prepared', 'track_lot', 'track_serial', 'track_expiry',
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
  if (typeof value === 'object') return JSON.stringify(value)
  return formatAuditDate(String(value)) ?? String(value)
}
