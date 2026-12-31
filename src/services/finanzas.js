import { calendarStartIso, calendarMonthIndex } from '@/utils/dateBounds'
import { supabase } from '@/config/supabase'
import { withCrud } from '@/services/notifyWrap'
import { logAction } from '@/services/auditLogger'
import { getEffectiveUserId } from '@/services/team'
import { getRateForDate } from '@/services/exchangeRates'
import { payloadHasBinaryAttachments } from '@/offline/serializeMutation'
import { prepareUpload } from '@/utils/imageCompress'
// `exportUtils` (jspdf/xlsx) se importa dinámicamente dentro de exportTransactions
// para no arrastrar las librerías pesadas de exportación en la carga de Finanzas (P3.5).

/**
 * Sube adjuntos al bucket `transaction-images`.
 * `userId` DEBE ser el businessId/owner del negocio (getEffectiveUserId),
 * no el auth.uid() de un miembro: la carpeta `{businessId}/…` es lo que
 * aíslan las policies Storage (P0-001 → get_current_business_id()).
 */
export async function uploadAttachments(files, userId) {
  if (!userId || typeof userId !== 'string') {
    throw new Error('uploadAttachments: falta businessId/userId de carpeta')
  }
  // Comprimir/validar TODO antes de subir nada: un archivo inválido no deja otros huérfanos.
  const ready = []
  for (const file of files) {
    ready.push(typeof file === 'string' ? file : await prepareUpload(file, 'receipt'))
  }

  const urls = []
  const uploaded = []
  for (const item of ready) {
    if (typeof item === 'string') {
      urls.push(item) // ya es una URL
      continue
    }
    const fileName = `${userId}/${Date.now()}-${Math.random().toString(36).substring(2, 15)}.${item.ext}`
    const { error } = await supabase.storage
      .from('transaction-images')
      .upload(fileName, item.blob, { contentType: item.type })

    if (error) {
      if (uploaded.length > 0) {
        await supabase.storage.from('transaction-images').remove(uploaded).catch(() => {})
      }
      throw error
    }
    uploaded.push(fileName)

    const { data: { publicUrl } } = supabase.storage
      .from('transaction-images')
      .getPublicUrl(fileName)
    urls.push(publicUrl)
  }
  return urls
}

/**
 * Sube los archivos nuevos de un movimiento y devuelve el payload con sus URLs. Debe llamarse
 * ANTES de encolar la mutación: el outbox solo guarda texto y descarta cualquier File/Blob.
 */
export async function uploadPendingAttachments(payload, businessFolder) {
  if (!payloadHasBinaryAttachments(payload)) return payload
  return { ...payload, attachments: await uploadAttachments(payload.attachments, businessFolder) }
}

/**
 * Añade los comprobantes al ingreso de una venta de producto (`register_sale` no los conoce).
 * Mejor esfuerzo: la venta ya está registrada, así que devuelve false en vez de lanzar.
 */
export async function setTransactionAttachments(transactionId, urls) {
  if (transactionId == null || !urls?.length) return false
  try {
    const { data, error } = await supabase
      .from('transactions').select('details').eq('id', Number(transactionId)).single()
    if (error) return false
    const { error: updateError } = await supabase
      .from('transactions')
      .update({ image_url: urls[0], details: { ...(data?.details || {}), attachments: urls } })
      .eq('id', Number(transactionId))
    return !updateError
  } catch {
    return false
  }
}

/**
 * Borra objetos por URL pública. La autorización real la hace RLS Storage
 * (carpeta = get_current_business_id). Defensa en cliente: solo intenta
 * borrar rutas bajo `businessFolder` cuando se pasa.
 */
export async function deleteAttachments(urls, businessFolder) {
  if (!urls || urls.length === 0) return;

  const paths = urls.map(url => {
    if (typeof url !== 'string') return null;
    const parts = url.split('/transaction-images/');
    return parts.length > 1 ? parts[1] : null;
  }).filter(Boolean);

  const scoped = businessFolder
    ? paths.filter((p) => p === businessFolder || p.startsWith(`${businessFolder}/`))
    : paths;

  if (scoped.length > 0) {
    const { error } = await supabase.storage
      .from('transaction-images')
      .remove(scoped);

    if (error) {
      return
    }
  }
}

export async function getFinanceCategories() {
  const { data, error } = await supabase
    .from('finance_categories')
    .select('name, type')
    .eq('is_active', true)
    .order('name')

  if (error || !data || data.length === 0) {
    return {
      income: [
        'Ventas', 'Servicios Profesionales', 'Inversiones', 'Reembolsos',
        'Consultoría', 'Licencias', 'Dividendos', 'Alquileres',
        'Comisiones', 'Subvenciones', 'Intereses', 'Otros'
      ],
      expense: [
        'Servicios', 'Suministros', 'Transporte', 'Alimentación',
        'Tecnología', 'Marketing', 'Nómina', 'Impuestos',
        'Mantenimiento', 'Seguros', 'Alquiler', 'Capacitación',
        'Software', 'Mobiliario', 'Otros'
      ]
    }
  }

  const categories = { income: [], expense: [] }
  data?.forEach(cat => {
    if (categories[cat.type]) {
      categories[cat.type].push(cat.name)
    }
  })

  return categories
}

export async function getPaymentMethods() {
  const { data, error } = await supabase
    .from('payment_methods')
    .select('name')
    .eq('is_active', true)
    .order('name')

  if (error || !data || data.length === 0) {
    return [
      'Efectivo', 'Transferencia Bancaria', 'Tarjeta de Débito',
      'Tarjeta de Crédito', 'Cheque', 'Depósito Bancario',
      'PayPal', 'Zelle', 'Otro'
    ]
  }

  return data?.map(method => method.name) || []
}

export async function createTransaction(payload, userId, businessId) {
  const effectiveUserId = getEffectiveUserId(userId, businessId);

  const {
    date, amount, currency, category, description, type,
    payment_method, bank_account_id, account_id, reference_number, notes, attachments,
    contact_id, status, due_date, paid_amount, client_uuid,
    tax_rate, tax_amount, document_type, external_ref,
  } = payload

  // Offline outbox: nunca subir File/Blob aquí; solo URLs string ya existentes.
  const safeAttachments = Array.isArray(attachments)
    ? attachments.filter((a) => typeof a === 'string' && a.trim() !== '')
    : []

  let finalAttachments = [];
  if (safeAttachments.length > 0) {
    finalAttachments = await uploadAttachments(safeAttachments, effectiveUserId);
  }

  // CxC/CxP (Fase 1): por defecto 'paid' (efectivo, realidad cubana). Si queda
  // pendiente, paid_amount arranca en 0 (o el abono parcial recibido).
  // amount ya incluye impuesto (total); tax_* es desglose.
  const finalStatus = status || 'paid'
  const finalPaid = finalStatus === 'paid' ? Number(amount) : Number(paid_amount || 0)

  // Nivel 2 (devaluación): sella la tasa vigente el día de la operación. Defensivo:
  // si no hay tasa o falla la consulta, queda null y NUNCA bloquea la transacción.
  let fxUnitsPerBase = null
  try { fxUnitsPerBase = await getRateForDate(currency, date, userId, businessId) } catch { fxUnitsPerBase = null }

  const dbPayload = {
    date,
    amount,
    currency,
    category,
    description,
    type,
    user_id: effectiveUserId, // Usar ID efectivo
    contact_id: contact_id || null,
    account_id: account_id ? Number(account_id) : null,
    tax_rate: Number(tax_rate) || 0,
    tax_amount: Number(tax_amount) || 0,
    document_type: document_type || null,
    external_ref: external_ref || null,
    fx_units_per_base: fxUnitsPerBase,
    status: finalStatus,
    due_date: finalStatus === 'paid' ? null : (due_date || null),
    paid_amount: finalPaid,
    image_url: finalAttachments.length > 0 ? finalAttachments[0] : null,
    client_uuid: client_uuid || null,
    // F4: etiqueta de sección; solo viaja si el negocio la usa (sin la migración la columna no existe).
    ...(payload.section_key !== undefined ? { section_key: payload.section_key || null } : {}),
    details: {
      payment_method: payment_method || null,
      // Legacy: bank_account_id en details ya no es fuente de verdad (usar account_id).
      bank_account_id: bank_account_id || null,
      reference_number: reference_number || null,
      notes: notes || null,
      attachments: finalAttachments
    }
  }

  return await withCrud({ action: 'create', table: 'transactions' }, async () => {
    const { data, error } = await supabase.from('transactions').insert(dbPayload).select().single()
    // Idempotencia (outbox): reintento con el mismo client_uuid → devolver la fila existente.
    if (error) {
      if (error.code === '23505' && client_uuid) {
        const { data: existing, error: fetchErr } = await supabase
          .from('transactions')
          .select('*')
          .eq('user_id', effectiveUserId)
          .eq('client_uuid', client_uuid)
          .maybeSingle()
        if (fetchErr) throw fetchErr
        if (existing) return { ...existing, idempotent: true }
      }
      throw error
    }
    // S4: la auditoría (incl. antes/después) la registra el trigger de BD audit_row_change.
    return data
  })
}

export async function updateTransaction(transactionId, payload, userId, businessId) {
  const effectiveUserId = getEffectiveUserId(userId, businessId);

  const {
    date, amount, currency, category, description, type,
    payment_method, bank_account_id, account_id, reference_number, notes, attachments, deleted_attachments,
    contact_id, status, due_date, paid_amount,
    tax_rate, tax_amount, document_type, external_ref,
  } = payload

  if (deleted_attachments && deleted_attachments.length > 0) {
    await deleteAttachments(deleted_attachments, effectiveUserId);
    await logAction({
      action: 'Eliminar',
      resource: `Adjunto(s) de Transacción: ${description || 'Sin descripción'}`,
      details: { deleted_urls: deleted_attachments, transaction_id: transactionId },
      area: 'Finanzas'
    })
  }

  let finalAttachments = [];
  if (attachments && attachments.length > 0) {
    finalAttachments = await uploadAttachments(attachments, effectiveUserId);
  }

  // Si se marca pagada -> total; si queda pendiente, conserva lo ya abonado
  // (no pierde pagos parciales) y recalcula a 'partial' cuando corresponda.
  const reqStatus = status || 'paid'
  let finalStatus, finalPaid
  if (reqStatus === 'paid') {
    finalStatus = 'paid'
    finalPaid = Number(amount)
  } else {
    finalPaid = Number(paid_amount || 0)
    finalStatus = finalPaid > 0 && finalPaid < Number(amount) ? 'partial' : 'pending'
  }

  // Nivel 2 (devaluación): re-sella la tasa vigente para la fecha/moneda de la
  // transacción. Defensivo: si falla queda null y no bloquea la edición.
  let fxUnitsPerBase = null
  try { fxUnitsPerBase = await getRateForDate(currency, date, userId, businessId) } catch { fxUnitsPerBase = null }

  const dbPayload = {
    date,
    amount,
    currency,
    category,
    description,
    type,
    contact_id: contact_id || null,
    account_id: account_id ? Number(account_id) : null,
    tax_rate: Number(tax_rate) || 0,
    tax_amount: Number(tax_amount) || 0,
    document_type: document_type || null,
    external_ref: external_ref || null,
    fx_units_per_base: fxUnitsPerBase,
    status: finalStatus,
    due_date: finalStatus === 'paid' ? null : (due_date || null),
    paid_amount: finalPaid,
    image_url: finalAttachments.length > 0 ? finalAttachments[0] : null,
    ...(payload.section_key !== undefined ? { section_key: payload.section_key || null } : {}),
    details: {
      payment_method: payment_method || null,
      bank_account_id: bank_account_id || null,
      reference_number: reference_number || null,
      notes: notes || null,
      attachments: finalAttachments
    }
  }

  let q = supabase.from('transactions').update(dbPayload).eq('id', transactionId).eq('user_id', effectiveUserId) // Usar ID efectivo

  return await withCrud({ action: 'update', table: 'transactions' }, async () => {
    const { data, error } = await q.select().single()
    if (error) throw error
    // S4: la auditoría (incl. antes/después) la registra el trigger de BD audit_row_change.
    return data
  })
}

// Categorías «mecánicas» de movimiento de divisa: mueven las cajas pero NO son
// ingresos/gastos del negocio, así que no se cuentan como operación ni salen en
// las gráficas/Reportes (las cajas sí las reflejan para cuadrar al céntimo).
//  · «Cambio de moneda»     → asientos del Mostrador al cobrar en otra moneda.
//  · «Diferencia de cambio» → diferencia realizada al cobrar un abono en otra tasa.
//  · «Mensajería (de paso)» → envío cobrado al cliente y pagado al mensajero (F5·A): dinero de paso,
//    ni ingreso ni gasto del negocio.
export const FX_CATEGORY = 'Cambio de moneda'
export const FX_DIFF_CATEGORY = 'Diferencia de cambio'
export const PASS_THROUGH_CATEGORY = 'Mensajería (de paso)'
export const FX_CATEGORIES = [FX_CATEGORY, FX_DIFF_CATEGORY, PASS_THROUGH_CATEGORY]
const FX_CATEGORY_SET = new Set(FX_CATEGORIES)
export const isFxCategory = (category) => FX_CATEGORY_SET.has(category)
// Filtro PostgREST: conserva filas sin categoría y excluye las mecánicas de divisa.
// Se usa and(neq,…) anidado (no not.in) para no meter una coma dentro del or().
export const fxExclusionFilter = () =>
  `category.is.null,and(${FX_CATEGORIES.map((c) => `category.neq."${c}"`).join(',')})`
const withoutFxCategory = (q) => q.or(fxExclusionFilter())

export async function getTransactionById(transactionId, userId, businessId) {
  const effectiveUserId = getEffectiveUserId(userId, businessId)
  const { data, error } = await supabase
    .from('transactions')
    .select('*')
    .eq('id', transactionId)
    .eq('user_id', effectiveUserId)
    .maybeSingle()
  if (error) throw error
  return data
}

export async function listTransactions({
  from, to, category, type, currency, contactId, userId, businessId, limit, page, pageSize, excludeFx = false,
}) {
  const effectiveUserId = getEffectiveUserId(userId, businessId);

  let q = supabase
    .from('transactions')
    .select('*', { count: 'exact' })
    .eq('user_id', effectiveUserId) // Usar ID efectivo
    // Fecha de negocio primero; id (bigserial) desempata: lo recién guardado sale arriba
    // aunque varias txs compartan la misma fecha. (La tabla no tiene created_at.)
    .order('date', { ascending: false })
    .order('id', { ascending: false })

  if (limit) {
    q = q.limit(limit)
  } else if (page && pageSize) {
    const fromRange = (page - 1) * pageSize
    const toRange = fromRange + pageSize - 1
    q = q.range(fromRange, toRange)
  }

  if (from) q = q.gte('date', from)
  if (to) q = q.lte('date', to)
  if (category) q = q.eq('category', category)
  if (type) q = q.eq('type', type)
  if (currency) q = q.eq('currency', currency)
  if (contactId) q = q.eq('contact_id', contactId)
  if (excludeFx) q = withoutFxCategory(q)

  const { data, error, count } = await q
  if (error) throw error

  if (page && pageSize) {
    return { data, count }
  }
  return data
}

// Cuentas por cobrar/pagar (Fase 1): transacciones con saldo pendiente.
// direction 'receivable' = ingresos pendientes (te deben); 'payable' = gastos pendientes (debes).
export async function listOpenAccounts({ direction = 'receivable', page = 1, pageSize = 5, userId, businessId } = {}) {
  if (!userId) throw new Error('User ID is required')
  const effectiveUserId = getEffectiveUserId(userId, businessId)
  const type = direction === 'payable' ? 'expense' : 'income'

  let q = supabase
    .from('transactions')
    .select('*, contact:contacts(name)', { count: 'exact' })
    .eq('user_id', effectiveUserId)
    .eq('type', type)
    .in('status', ['pending', 'partial'])
    .order('due_date', { ascending: true, nullsFirst: false })

  const from = (page - 1) * pageSize
  const to = from + pageSize - 1
  q = q.range(from, to)

  const { data, count, error } = await q
  if (error) throw error
  return { data: data || [], count: count || 0 }
}

// Registrar un abono (parcial o total) sobre una cuenta pendiente.
// S2: delega en la RPC atómica register_account_payment, que inserta el abono en
// el libro `account_payments` y recalcula paid_amount=SUM(abonos)+status en una sola
// transacción (sin lost-update; rechaza sobrepago). El negocio se resuelve
// server-side con get_current_business_id().
export async function registerPayment(transactionId, abono, userId, businessId, options = {}) {
  if (!userId) throw new Error('User ID is required')
  const add = Number(abono)
  if (!Number.isFinite(add) || add <= 0) throw new Error('El monto del pago debe ser mayor que cero.')

  const { data, error } = await supabase.rpc('register_account_payment', {
    p_transaction_id: transactionId,
    p_amount: add,
    p_method: options.method || null,
    p_note: options.note || null,
    p_client_uuid: options.clientUuid || null,
    p_fx_units_per_base: options.fxUnitsPerBase ?? null,
  })
  if (error) throw error
  // S4: la actualización de la cuenta (paid_amount/status) la audita el trigger de BD.
  return data
}

// Historial de abonos (libro account_payments) de una cuenta. RLS por negocio.
export async function listAccountPayments(transactionId) {
  if (!transactionId) return []
  const { data, error } = await supabase
    .from('account_payments')
    .select('id, amount, paid_at, method, note')
    .eq('transaction_id', transactionId)
    .order('paid_at', { ascending: true })
  if (error) throw error
  return data || []
}

// Antigüedad de saldos (Q10): clasifica las cuentas pendientes (pending/partial)
// por tramos de vencimiento respecto a hoy — por vencer / 1-30 / 31-60 / 61-90 / +90
// días — con saldo = amount - paid_amount, AGREGADO POR MONEDA (1 fila por moneda).
// direction 'receivable' = por cobrar (income); 'payable' = por pagar (expense).
// La RPC get_aging_report ancla el negocio en get_current_business_id() y exige
// finanzas.view (es SECURITY DEFINER → valida el permiso server-side).
export async function getAgingReport(direction = 'receivable') {
  const { data, error } = await supabase.rpc('get_aging_report', { p_direction: direction })
  if (error) throw error
  return data || []
}

// Venta conectada (S7): registra la venta de un producto en UNA operación atómica
// (RPC register_sale). Crea el ingreso (en la moneda del producto, monto = qty*precio
// calculado server-side), descuenta stock y sella el COGS = avg_cost. El payload lleva
// los datos de la transacción (date, category, description, contact_id, status,
// due_date, payment_method); la moneda y el monto los resuelve la RPC. Devuelve
// { transaction_id, amount, currency, cogs, margin, new_stock }. clientUuid (opcional) da
// idempotencia: un reintento con el mismo UUID no duplica la venta (devuelve idempotent:true).
export async function registerSale(payload, productId, qty, unitPrice, clientUuid) {
  const { data, error } = await supabase.rpc('register_sale', {
    p_payload: payload || {},
    p_product_id: Number(productId),
    p_qty: Number(qty),
    p_unit_price: Number(unitPrice),
    p_client_uuid: clientUuid || null
  })
  if (error) throw error
  return data
}

// Anula una venta de almacén (RPC reverse_sale): repone stock, deja la caja
// como si no se hubiera cobrado y marca la transacción anulada. La segunda
// llamada con el mismo id no mueve el stock otra vez.
export async function reverseSale(transactionId) {
  const { data, error } = await supabase.rpc('reverse_sale', {
    p_transaction_id: Number(transactionId),
  })
  if (error) throw error
  return data
}

function movementTypeLabel(row) {
  const base = row.type === 'income' ? 'Ingreso' : row.type === 'expense' ? 'Gasto' : (row.type || '')
  return row.status === 'void' ? `${base} anulado` : base
}

// Cierre de período (S5): fecha (inclusive) hasta la cual los movimientos están
// bloqueados. getPeriodLock lee el candado; setPeriodLock cierra (date) o reabre (null).
export async function getPeriodLock(userId, businessId) {
  if (!userId) return null
  const effectiveUserId = getEffectiveUserId(userId, businessId)
  const { data, error } = await supabase
    .from('period_locks')
    .select('closed_through, updated_at')
    .eq('user_id', effectiveUserId)
    .maybeSingle()
  if (error) throw error
  return data || null
}

export async function setPeriodLock(through, userId) {
  if (!userId) throw new Error('User ID is required')
  let p = null
  if (through instanceof Date) {
    // Fecha de calendario LOCAL (no toISOString: en zonas UTC+ puede restar un día).
    const y = through.getFullYear()
    const m = String(through.getMonth() + 1).padStart(2, '0')
    const d = String(through.getDate()).padStart(2, '0')
    p = `${y}-${m}-${d}`
  } else if (typeof through === 'string' && through) {
    p = through.slice(0, 10)
  }
  const { data, error } = await supabase.rpc('set_period_lock', { p_through: p })
  if (error) throw error
  return data
}

export async function fetchTransactionsForExport({
  from, to, category, type, currency, contactId, userId, businessId, excludeFx = false,
}) {
  const pageSize = 1000
  const first = await listTransactions({
    from, to, category, type, currency, contactId, userId, businessId, page: 1, pageSize, excludeFx,
  })
  const initialRows = first?.data || []
  const count = Number(first?.count || 0)

  if (!count || initialRows.length === 0) return []

  const totalPages = Math.ceil(count / pageSize)
  if (totalPages <= 1) return initialRows

  const rows = [...initialRows]
  for (let page = 2; page <= totalPages; page++) {
    const res = await listTransactions({
      from, to, category, type, currency, contactId, userId, businessId, page, pageSize, excludeFx,
    })
    rows.push(...(res?.data || []))
  }

  return rows
}

export async function exportTransactions({
  from, to, category, type, currency, contactId, userId, businessId, format = 'xlsx',
}) {
  const { exportToExcel, exportToPDF } = await import('@/utils/exportUtils')
  const rows = await fetchTransactionsForExport({
    from, to, category, type, currency, contactId, userId, businessId,
  })

  const filename = `finanzas_${new Date().toISOString().slice(0, 10)}`

  const hasTax = rows.some((r) => Number(r.tax_amount) > 0 || Number(r.tax_rate) > 0)

  if (format === 'pdf') {
    const headers = hasTax
      ? ['Fecha', 'Tipo', 'Categoría', 'Monto', 'Impuesto', 'Moneda', 'Descripción']
      : ['Fecha', 'Tipo', 'Categoría', 'Monto', 'Moneda', 'Descripción']
    const body = rows.map(r => {
      const base = [
        r.date ? new Date(r.date).toLocaleString() : '',
        movementTypeLabel(r),
        r.category || '',
        r.amount ?? '',
      ]
      if (hasTax) base.push(r.tax_amount ?? 0)
      base.push(r.currency || '', r.description || '')
      return base
    })
    exportToPDF('Finanzas (Filtrado)', headers, body, filename)
    return { count: rows.length }
  }

  const excelRows = rows.map(r => ({
    Fecha: r.date ? new Date(r.date).toLocaleString() : '',
    Tipo: movementTypeLabel(r),
    Categoría: r.category || '',
    Monto: r.amount ?? '',
    ...(hasTax ? { Impuesto: r.tax_amount ?? 0, 'Tasa %': r.tax_rate ?? 0 } : {}),
    Moneda: r.currency || '',
    Descripción: r.description || '',
    'Método de Pago': r.details?.payment_method || '',
    Referencia: r.details?.reference_number || '',
    Notas: r.details?.notes || '',
  }))

  exportToExcel('Finanzas', excelRows, filename)
  return { count: rows.length }
}

export const DRILLDOWN_PAGE_SIZE = 100

async function fetchAllTransactionPages(buildQuery) {
  const rows = []
  let offset = 0
  let page

  do {
    const { data, error } = await buildQuery()
      .order('date', { ascending: false })
      .order('id', { ascending: false })
      .range(offset, offset + DRILLDOWN_PAGE_SIZE - 1)

    if (error) throw error

    page = data || []
    rows.push(...page)
    offset += DRILLDOWN_PAGE_SIZE
  } while (page.length === DRILLDOWN_PAGE_SIZE)

  return rows
}

function buildFilteredTransactionQuery({
  columns,
  from,
  to,
  category,
  type,
  currency,
  contactId,
  userId,
  businessId,
  excludeVoided = false,
  incomeAndExpenseOnly = false,
  excludeFx = false,
}) {
  let q = supabase
    .from('transactions')
    .select(columns)
    .eq('user_id', getEffectiveUserId(userId, businessId))

  if (excludeVoided) q = q.neq('status', 'void')
  if (incomeAndExpenseOnly) q = q.in('type', ['income', 'expense'])
  if (from) q = q.gte('date', from)
  if (to) q = q.lte('date', to)
  if (category) q = q.eq('category', category)
  if (type) q = q.eq('type', type)
  if (currency) q = q.eq('currency', currency)
  if (contactId) q = q.eq('contact_id', contactId)
  if (excludeFx) q = withoutFxCategory(q)

  return q
}

export async function getFilteredTotals(filters) {
  const rows = await fetchAllTransactionPages(() => buildFilteredTransactionQuery({
    ...filters,
    columns: 'amount, type, currency, status, paid_amount',
    excludeVoided: true,
  }))
  return computeTotals(rows)
}

export async function listDrilldownTransactions(filters) {
  return fetchAllTransactionPages(() => buildFilteredTransactionQuery({
    ...filters,
    columns: 'id, date, description, category, amount, currency, type, status, paid_amount, due_date, contact_id, account_id, details, tax_rate, tax_amount, document_folio, external_ref',
    excludeVoided: true,
    incomeAndExpenseOnly: true,
  }))
}

export function computeTotals(rows) {
  // Dynamic totals: { income: { USD: 0, CUP: 0, ... }, expense: { USD: 0, ... } }
  // To keep backward compatibility or easy usage, we might flatten it or return structured object
  // Let's return structured object

  // `pending`: parte de esos totales que sigue por cobrar/pagar (saldo abierto
  // amount - paid_amount de filas pending/partial). Solo informativo para la UI;
  // income/expense siguen siendo el flujo REGISTRADO (devengo).
  const totals = {
    income: {},
    expense: {},
    pending: { income: {}, expense: {} },
  }

  for (const r of rows || []) {
    // E2: type=transfer no es ingreso/gasto. Una venta anulada tampoco cuenta.
    if (r.status === 'void') continue
    if (r.type !== 'income' && r.type !== 'expense') continue
    if (!totals[r.type][r.currency]) {
      totals[r.type][r.currency] = 0
    }
    totals[r.type][r.currency] += Number(r.amount)

    if (r.status === 'pending' || r.status === 'partial') {
      const open = Math.max(0, Number(r.amount || 0) - Number(r.paid_amount || 0))
      if (open > 0) {
        const bucket = totals.pending[r.type]
        bucket[r.currency] = Number(bucket[r.currency] || 0) + open
      }
    }
  }

  return totals
}

/**
 * E2 — Fuentes para flujo liquidado (settled) en un período.
 * Abonos por paid_at + candidatos a alta al contado (paid sin ledger).
 * No usa paid_amount como movimiento de caja (es caché).
 */
export async function fetchSettledCashSources({ from, to, userId, businessId, excludeFx = false } = {}) {
  const effectiveUserId = getEffectiveUserId(userId, businessId)

  let payQ = supabase
    .from('account_payments')
    .select('id, amount, paid_at, transaction_id, transactions!inner(id, type, currency, status, amount, paid_amount, date)')
    .eq('user_id', effectiveUserId)
  if (from) payQ = payQ.gte('paid_at', from)
  if (to) payQ = payQ.lte('paid_at', to)

  const { data: payRows, error: payErr } = await payQ
  if (payErr) throw payErr

  const payments = (payRows || []).map((p) => ({
    id: p.id,
    amount: p.amount,
    paid_at: p.paid_at,
    transaction_id: p.transaction_id,
  }))

  let txQ = supabase
    .from('transactions')
    .select('id, type, currency, status, amount, paid_amount, date')
    .eq('user_id', effectiveUserId)
    .eq('status', 'paid')
    .in('type', ['income', 'expense'])
  if (from) txQ = txQ.gte('date', from)
  if (to) txQ = txQ.lte('date', to)
  if (excludeFx) txQ = withoutFxCategory(txQ)

  const { data: paidTxs, error: txErr } = await txQ
  if (txErr) throw txErr

  const paymentCountsByTx = {}
  for (const p of payments) {
    const id = Number(p.transaction_id)
    paymentCountsByTx[id] = (paymentCountsByTx[id] || 0) + 1
  }

  const candidateIds = (paidTxs || []).map((t) => Number(t.id))
  const needCount = candidateIds.filter((id) => paymentCountsByTx[id] == null)
  if (needCount.length) {
    const { data: allPays, error: cntErr } = await supabase
      .from('account_payments')
      .select('transaction_id')
      .eq('user_id', effectiveUserId)
      .in('transaction_id', needCount)
    if (cntErr) throw cntErr
    for (const id of needCount) paymentCountsByTx[id] = 0
    for (const p of allPays || []) {
      const id = Number(p.transaction_id)
      paymentCountsByTx[id] = (paymentCountsByTx[id] || 0) + 1
    }
  }

  const byId = new Map()
  for (const p of payRows || []) {
    if (p.transactions) byId.set(Number(p.transactions.id), p.transactions)
  }
  for (const t of paidTxs || []) byId.set(Number(t.id), t)

  return {
    transactions: [...byId.values()],
    payments,
    paymentCountsByTx,
    period: { from, to },
  }
}

export async function getMonthlySummary(userId, businessId, year, month) {
  const effectiveUserId = getEffectiveUserId(userId, businessId);

  const startDate = calendarStartIso(new Date(year, month - 1, 1))
  const endDate = calendarStartIso(new Date(year, month, 1))

  const { data, error } = await supabase
    .from('transactions')
    .select('type, currency, amount, category, status')
    .eq('user_id', effectiveUserId)
    .neq('status', 'void')
    .gte('date', startDate)
    .lt('date', endDate)

  if (error) throw error

  const summary = {
    income: { byCurrency: {}, byCategory: {} },
    expense: { byCurrency: {}, byCategory: {} }
  }

  data?.forEach(transaction => {
    const { type, currency, amount, category } = transaction

    // By Currency
    if (!summary[type].byCurrency[currency]) summary[type].byCurrency[currency] = 0
    summary[type].byCurrency[currency] += Number(amount)

    // By Category
    if (!summary[type].byCategory[category]) {
      summary[type].byCategory[category] = {}
    }
    if (!summary[type].byCategory[category][currency]) summary[type].byCategory[category][currency] = 0
    summary[type].byCategory[category][currency] += Number(amount)
  })

  return summary
}

export async function getYearlySummary(userId, businessId, year, currency = 'all') {
  const effectiveUserId = getEffectiveUserId(userId, businessId);

  const startDate = calendarStartIso(new Date(year, 0, 1))
  const endDate = calendarStartIso(new Date(year + 1, 0, 1))

  let query = supabase
    .from('transactions')
    .select('type, currency, amount, date, status')
    .eq('user_id', effectiveUserId)
    .neq('status', 'void')
    .gte('date', startDate)
    .lt('date', endDate)

  // Las categorías mecánicas de divisa no son ingreso/gasto: fuera del resumen anual.
  query = withoutFxCategory(query)

  if (currency !== 'all') {
    query = query.eq('currency', currency)
  }

  const { data, error } = await query
  if (error) throw error

  const monthlyData = {}

  for (let month = 1; month <= 12; month++) {
    monthlyData[month] = {
      income: {},
      expense: {}
    }
  }

  data?.forEach(transaction => {
    const month = calendarMonthIndex(transaction.date) + 1
    const { type, currency, amount } = transaction

    if (monthlyData[month]) {
      if (!monthlyData[month][type][currency]) monthlyData[month][type][currency] = 0
      monthlyData[month][type][currency] += Number(amount)
    }
  })

  return monthlyData
}

// Replaced getBalanceConfig with dynamic version
export async function getBalanceConfig(userId, businessId) {
  const effectiveUserId = getEffectiveUserId(userId, businessId);

  const { data, error } = await supabase
    .from('business_balances')
    .select('*')
    .eq('user_id', effectiveUserId) // Usar ID efectivo

  if (error) {
    return []
  }

  return data || []
}

// Replaced updateBalanceConfig with dynamic version
export async function updateBalanceConfig(userId, businessId, balances) {
  // balances: [{ currency_code, initial_balance }]

  if (!balances || !Array.isArray(balances) || balances.length === 0) return null

  const effectiveUserId = getEffectiveUserId(userId, businessId);
  const results = []

  // Update each balance individually
  // Ideally we should recalculate current balance here or trigger a recalc
  // For now we just update initial balance. 
  // We need to fetch current total transactions to update current_balance properly
  // Or we can assume the caller will trigger a recalc or we rely on the previous logic
  // The previous logic used a secure RPC. We should probably create a new RPC or handle it here.

  // Let's implement a simple update loop for now. 
  // For production, a batch RPC would be better.

  for (const bal of balances) {
    const { currency_code, initial_balance } = bal

    // Calculate total transactions for this currency to update current_balance
    // Or we can fetch the current one and adjust.
    // Better: Calculate fresh from transactions.

    const { data: transactions, error: txError } = await supabase
      .from('transactions')
      .select('amount, type, status')
      .eq('user_id', effectiveUserId)
      .eq('currency', currency_code)
      .neq('status', 'void')

    let totalIncome = 0
    let totalExpense = 0

    if (!txError && transactions) {
      transactions.forEach(t => {
        // P1.12: sumar como gasto SOLO 'expense' (antes el `else` contaba cualquier
        // tipo no-income como gasto, distorsionando el balance). Coherente con
        // computeTotals/getDashboardStats, que filtran por tipo explícito.
        if (t.type === 'income') totalIncome += Number(t.amount)
        else if (t.type === 'expense') totalExpense += Number(t.amount)
      })
    }

    const current_balance = Number(initial_balance) + totalIncome - totalExpense

    const { data, error } = await supabase
      .from('business_balances')
      .upsert({
        user_id: effectiveUserId, // Usar ID efectivo
        currency_code,
        initial_balance: Number(initial_balance),
        current_balance,
        last_updated: new Date()
      }, { onConflict: 'user_id, currency_code' })
      .select()
      .single()

    if (!error && data) results.push(data)
  }

  await logAction({
    action: 'Actualizar',
    resource: 'Configuración de Balance',
    details: balances,
    area: 'Configuración'
  })

  return results
}

export async function getDashboardStats(userId, businessId) {
  const effectiveUserId = getEffectiveUserId(userId, businessId);

  const now = new Date()
  const currentYear = now.getFullYear()
  const currentMonth = now.getMonth() // 0-indexed

  const startCurrentMonth = calendarStartIso(new Date(currentYear, currentMonth, 1))
  const endCurrentMonth = calendarStartIso(new Date(currentYear, currentMonth + 1, 1))

  const startPrevMonth = calendarStartIso(new Date(currentYear, currentMonth - 1, 1))
  const endPrevMonth = calendarStartIso(new Date(currentYear, currentMonth, 1))

  // Fetch balance
  const balanceConfig = await getBalanceConfig(userId, businessId)
  // balanceConfig is now array of { currency_code, current_balance, ... }

  // Fetch transactions (sin las categorías mecánicas de divisa: no son ingreso/gasto)
  const { data: currentMonthData, error: currentError } = await withoutFxCategory(
    supabase
      .from('transactions')
      .select('amount, type, currency, status')
      .eq('user_id', effectiveUserId)
      .neq('status', 'void')
      .gte('date', startCurrentMonth)
      .lt('date', endCurrentMonth)
  )

  const { data: prevMonthData, error: prevError } = await withoutFxCategory(
    supabase
      .from('transactions')
      .select('amount, type, currency, status')
      .eq('user_id', effectiveUserId)
      .neq('status', 'void')
      .gte('date', startPrevMonth)
      .lt('date', endPrevMonth)
  )

  if (currentError || prevError) {
    throw currentError || prevError
  }

  const sumAmounts = (transactions, type, currency) => {
    return transactions
      .filter(t => t.status !== 'void' && t.type === type && t.currency === currency)
      .reduce((acc, t) => acc + Number(t.amount), 0)
  }

  // Get all unique currencies involved
  const allCurrencies = new Set([
    ...balanceConfig.map(b => b.currency_code),
    ...currentMonthData.map(t => t.currency),
    ...prevMonthData.map(t => t.currency)
  ])

  const stats = {
    balance: {},
    income: { current: {}, change: {} },
    expense: { current: {}, change: {} }
  }

  // Initialize balances
  balanceConfig.forEach(b => {
    stats.balance[b.currency_code] = b.current_balance
  })

  allCurrencies.forEach(currency => {
    // Current
    const curIncome = sumAmounts(currentMonthData, 'income', currency)
    const curExpense = sumAmounts(currentMonthData, 'expense', currency)

    stats.income.current[currency] = curIncome
    stats.expense.current[currency] = curExpense

    // Previous
    const prevIncome = sumAmounts(prevMonthData, 'income', currency)
    const prevExpense = sumAmounts(prevMonthData, 'expense', currency)

    // Change
    const calcChange = (cur, prev) => {
      if (prev === 0) return null
      return ((cur - prev) / prev) * 100
    }

    stats.income.change[currency] = calcChange(curIncome, prevIncome)
    stats.expense.change[currency] = calcChange(curExpense, prevExpense)

    // Ensure balance exists (defaults to 0 if not in config but in txs)
    if (stats.balance[currency] === undefined) stats.balance[currency] = 0
  })

  return stats
}

export async function getRecentActivity(userId, businessId) {
  const effectiveUserId = getEffectiveUserId(userId, businessId);

  const thirtyDaysAgo = new Date()
  thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30)

  const { data, error } = await supabase
    .from('transactions')
    .select('*')
    .eq('user_id', effectiveUserId) // Usar ID efectivo
    .gte('date', thirtyDaysAgo.toISOString())
    .order('date', { ascending: false })
    .order('id', { ascending: false })

  if (error) throw error

  return data
}

export async function getFinancialDistribution(userId, businessId, type = 'all', currency = 'all', period = 'ALL') {
  const effectiveUserId = getEffectiveUserId(userId, businessId);

  // La distribución "Por categoría" es seleccionable desde su propio filtro:
  // Mes actual / Año completo / trimestres del año actual.
  const now = new Date()
  const year = now.getFullYear()
  let fromMonth
  let toMonth
  if (period === 'MONTH') {
    fromMonth = now.getMonth()
    toMonth = fromMonth + 1
  } else {
    [fromMonth, toMonth] = { Q1: [0, 3], Q2: [3, 6], Q3: [6, 9], Q4: [9, 12] }[period] || [0, 12]
  }
  const startDate = calendarStartIso(new Date(year, fromMonth, 1))
  const endDate = calendarStartIso(new Date(year, toMonth, 1))

  let query = supabase
    .from('transactions')
    .select('category, amount, currency, type, status')
    .eq('user_id', effectiveUserId)
    .neq('status', 'void')
    .gte('date', startDate)
    .lt('date', endDate)

  // Las categorías mecánicas de divisa no son ingreso/gasto: fuera de la gráfica.
  query = withoutFxCategory(query)

  if (type !== 'all') {
    query = query.eq('type', type)
  }

  if (currency !== 'all') {
    query = query.eq('currency', currency)
  }

  const { data, error } = await query

  if (error) throw error

  const distribution = {}
  data.forEach(t => {
    const key = `${t.type}_${t.category}_${t.currency}`
    if (!distribution[key]) {
      distribution[key] = {
        name: t.category,
        value: 0,
        type: t.type,
        currency: t.currency
      }
    }
    distribution[key].value += Number(t.amount)
  })

  return Object.values(distribution)
}
