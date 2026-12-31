import { supabase } from '@/config/supabase'
import { withCrud } from '@/services/notifyWrap'
import { getEffectiveUserId } from '@/services/team'
import { fetchAllRows } from '@/services/fetchAllRows'
import { listAccounts } from '@/services/accounts'
import { getRateForDate } from '@/services/exchangeRates'
import { notify } from '@/services/notifications'
import { isDateInClosedPeriod } from '@/utils/periodLock'
import { todayLocalIso } from '@/utils/dailyFxReminder'
import { selectActionableReminders } from '@/utils/reminderSchedule'
import {
  alignResultMessage,
  planRecurringPostingAlign,
  recurringIdOf,
} from '@/utils/recurringPostingAlign'

export const FREQUENCY_LABELS = {
  daily: 'Cada día',
  weekly: 'Cada semana',
  biweekly: 'Cada 2 semanas',
  monthly: 'Cada mes',
  yearly: 'Cada año',
}

export async function listRecurringTransactions({ userId, businessId } = {}) {
  const effectiveUserId = getEffectiveUserId(userId, businessId)
  const { data, error } = await supabase
    .from('recurring_transactions')
    .select('*, contact:contacts(id, name)')
    .eq('user_id', effectiveUserId)
    .order('is_active', { ascending: false })
    .order('next_run', { ascending: true })
    .order('created_at', { ascending: false })

  if (error) throw error
  return data || []
}

export async function createRecurringTransaction(payload, userId, businessId) {
  const effectiveUserId = getEffectiveUserId(userId, businessId)
  const clientUuid = payload.client_uuid || null
  const dbPayload = {
    user_id: effectiveUserId,
    type: payload.type,
    amount: Number(payload.amount),
    currency: payload.currency,
    category: payload.category,
    description: payload.description,
    payment_method: payload.payment_method || null,
    contact_id: payload.contact_id || null,
    account_id: payload.account_id ? Number(payload.account_id) : null,
    status: payload.status || 'paid',
    frequency: payload.frequency,
    next_run: payload.next_run,
    end_date: payload.end_date || null,
    notes: payload.notes || null,
    is_active: payload.is_active !== false,
    client_uuid: clientUuid,
    execution_mode: payload.execution_mode === 'reminder' ? 'reminder' : 'auto',
    execution_time: payload.execution_time || null,
  }
  if (payload.weekdays) dbPayload.weekdays = payload.weekdays

  const row = await withCrud({ action: 'create', table: 'recurring_transactions' }, async () => {
    const { data, error } = await supabase
      .from('recurring_transactions')
      .insert(dbPayload)
      .select()
      .single()
    // Idempotencia outbox: mismo client_uuid → devolver existente.
    if (error) {
      if (error.code === '23505' && clientUuid) {
        const { data: existing, error: fetchErr } = await supabase
          .from('recurring_transactions')
          .select('*')
          .eq('user_id', effectiveUserId)
          .eq('client_uuid', clientUuid)
          .maybeSingle()
        if (fetchErr) throw fetchErr
        if (existing) return { ...existing, idempotent: true }
      }
      throw error
    }
    return data
  })

  // Alta con «desde hoy»: materializar vencidas y avanzar next_run (p. ej. mensual → próximo mes).
  if (row?.id && !row.idempotent && typeof navigator !== 'undefined' && navigator.onLine) {
    const start = String(row.next_run || '').slice(0, 10)
    const today = todayLocalIso()
    if (start && start <= today) {
      try {
        await generateDueRecurring()
      } catch {
        /* no bloquear el alta */
      }
      const { data: refreshed } = await supabase
        .from('recurring_transactions')
        .select('*')
        .eq('id', row.id)
        .single()
      return refreshed || row
    }
  }
  return row
}

export async function updateRecurringTransaction(id, payload, userId, businessId) {
  const effectiveUserId = getEffectiveUserId(userId, businessId)
  const dbPayload = {
    type: payload.type,
    amount: Number(payload.amount),
    currency: payload.currency,
    category: payload.category,
    description: payload.description,
    payment_method: payload.payment_method || null,
    contact_id: payload.contact_id || null,
    account_id: payload.account_id ? Number(payload.account_id) : null,
    status: payload.status || 'paid',
    frequency: payload.frequency,
    next_run: payload.next_run,
    end_date: payload.end_date || null,
    notes: payload.notes || null,
    is_active: payload.is_active !== false,
    updated_at: new Date().toISOString(),
    execution_mode: payload.execution_mode === 'reminder' ? 'reminder' : 'auto',
    execution_time: payload.execution_time || null,
  }
  if ('weekdays' in payload) dbPayload.weekdays = payload.weekdays

  const data = await withCrud({ action: 'update', table: 'recurring_transactions' }, async () => {
    const { data: row, error } = await supabase
      .from('recurring_transactions')
      .update(dbPayload)
      .eq('id', id)
      .eq('user_id', effectiveUserId)
      .select()
      .single()
    if (error) throw error
    return row
  })

  // El panel suma los pagos ya generados. Corregir la plantilla (USD → CUP)
  // no los cambia solo: hay que alinear los del período abierto.
  try {
    if (typeof navigator === 'undefined' || navigator.onLine !== false) {
      const aligned = await alignRecurringPostings({
        userId,
        businessId,
        templates: [data],
      })
      const message = alignResultMessage(aligned)
      if (message) notify.info(message)
    }
  } catch {
    notify.warning('La plantilla se guardó, pero los pagos ya registrados no se pudieron corregir.')
  }

  return data
}

/**
 * Iguala monto y moneda de los pagos generados por una plantilla
 * (details.recurring_id) cuando el período sigue abierto.
 * @returns {Promise<{ updated: number, locked: number, currencies: string[] }>}
 */
export async function alignRecurringPostings({ userId, businessId, templates, currencyOnly = false } = {}) {
  const effectiveUserId = getEffectiveUserId(userId, businessId)
  const rows = templates || await listRecurringTransactions({ userId, businessId })
  if (!rows?.length) return { updated: 0, locked: 0, currencies: [] }

  const { data: lockRow, error: lockErr } = await supabase
    .from('period_locks')
    .select('closed_through')
    .eq('user_id', effectiveUserId)
    .maybeSingle()
  if (lockErr) throw lockErr

  const accounts = await listAccounts({ userId, businessId, activeOnly: true })
  const txs = await fetchAllRows(() => supabase
    .from('transactions')
    .select('id, date, amount, currency, paid_amount, status, account_id, details')
    .eq('user_id', effectiveUserId)
    .not('details->>recurring_id', 'is', null))

  const wanted = new Set(rows.map((row) => String(row.id)))
  const byTemplate = new Map(rows.map((row) => [String(row.id), row]))
  let updated = 0
  let locked = 0
  const currencies = new Set()

  for (const tx of txs) {
    const recurringId = recurringIdOf(tx)
    if (!wanted.has(recurringId)) continue
    const template = byTemplate.get(recurringId)
    const plan = planRecurringPostingAlign(template, tx, {
      closedThrough: lockRow?.closed_through || null,
      accounts,
      isDateLocked: isDateInClosedPeriod,
      currencyOnly,
    })
    if (plan.action === 'locked') {
      locked += 1
      continue
    }
    if (plan.action !== 'update') continue

    let fxUnitsPerBase = null
    try {
      fxUnitsPerBase = await getRateForDate(plan.patch.currency, tx.date, userId, businessId)
    } catch {
      fxUnitsPerBase = null
    }

    const { error: upErr } = await supabase
      .from('transactions')
      .update({ ...plan.patch, fx_units_per_base: fxUnitsPerBase })
      .eq('id', tx.id)
      .eq('user_id', effectiveUserId)
    if (upErr) {
      if (upErr.code === 'P0010') {
        locked += 1
        continue
      }
      throw upErr
    }
    updated += 1
    if (plan.patch.currency) currencies.add(plan.patch.currency)
  }

  return { updated, locked, currencies: [...currencies] }
}

export async function setRecurringActive(id, isActive, userId, businessId) {
  const effectiveUserId = getEffectiveUserId(userId, businessId)
  const { data, error } = await supabase
    .from('recurring_transactions')
    .update({ is_active: Boolean(isActive), updated_at: new Date().toISOString() })
    .eq('id', id)
    .eq('user_id', effectiveUserId)
    .select()
    .single()
  if (error) throw error
  return data
}

export async function deleteRecurringTransaction(id, userId, businessId) {
  const effectiveUserId = getEffectiveUserId(userId, businessId)
  return await withCrud({ action: 'delete', table: 'recurring_transactions' }, async () => {
    const { error } = await supabase
      .from('recurring_transactions')
      .delete()
      .eq('id', id)
      .eq('user_id', effectiveUserId)
    if (error) throw error
    return true
  })
}

/** Materializa vencidos del negocio. Seguro llamar al abrir Finanzas. */
export async function generateDueRecurring() {
  // p_today = fecha local del titular: evita que una recurrente se adelante por la
  // noche (el servidor usa UTC, un día por delante de Cuba a esa hora).
  const { data, error } = await supabase.rpc('generate_due_recurring_transactions', {
    p_today: todayLocalIso(),
  })
  if (error) throw error
  return data || { created: 0, skipped: 0, limit_hit: false }
}

export async function runRecurringNow(id) {
  const { data, error } = await supabase.rpc('run_recurring_now', {
    p_id: id,
    p_today: todayLocalIso(),
  })
  if (error) throw error
  return data
}

/**
 * Registra un recordatorio recurrente. Si estaba vencido, registra también los días/periodos
 * omitidos (uno por ocurrencia, cada uno en su fecha). Devuelve { created, first_tx, dates, more }.
 * Si la RPC aún no existe (migración sin aplicar) cae al registro de siempre (un solo movimiento).
 */
export async function runRecurringCatchup(id) {
  const { data, error } = await supabase.rpc('run_recurring_catchup', {
    p_id: id,
    p_today: todayLocalIso(),
  })
  if (error) {
    if (error.code === 'PGRST202' || error.code === '42883') {
      const txId = await runRecurringNow(id)
      return { created: txId == null ? 0 : 1, first_tx: txId, dates: [], more: false }
    }
    throw error
  }
  return data || { created: 0, first_tx: null, dates: [], more: false }
}

// ── Recordatorios ────────────────────────────────────────────

/** Plantillas en modo recordatorio vencidas hoy o antes. */
export async function listDueReminderTemplates({ userId, businessId } = {}) {
  const effectiveUserId = getEffectiveUserId(userId, businessId)
  const today = todayLocalIso()
  const { data, error } = await supabase
    .from('recurring_transactions')
    .select('id, next_run, description, amount, currency, category, is_active, execution_mode, contact:contacts(id, name)')
    .eq('user_id', effectiveUserId)
    .eq('is_active', true)
    .eq('execution_mode', 'reminder')
    .lte('next_run', today)
  if (error) throw error
  return data || []
}

/** Crea el evento de recordatorio si no existe (idempotente). */
export async function upsertReminderEvent({ userId, businessId, recurringId, dueDate } = {}) {
  const effectiveUserId = getEffectiveUserId(userId, businessId)
  // UNIQUE (recurring_id, due_date): si el aviso ya existe no hay nada que crear. Con
  // ignoreDuplicates (ON CONFLICT DO NOTHING) el servidor responde 201 en vez de 409, así
  // la consola no se llena de errores falsos en cada carga.
  const { error } = await supabase
    .from('recurring_reminders')
    .upsert(
      {
        user_id: effectiveUserId,
        recurring_id: recurringId,
        due_date: dueDate,
        state: 'pending',
      },
      { onConflict: 'recurring_id,due_date', ignoreDuplicates: true },
    )
  if (error && error.code !== '23505') throw error
}

/** Todos los recordatorios abiertos (pendientes, aplazados y pospuestos), aunque aún no toque mostrarlos. */
export async function listOpenReminders({ userId, businessId } = {}) {
  const effectiveUserId = getEffectiveUserId(userId, businessId)
  const { data, error } = await supabase
    .from('recurring_reminders')
    .select(`
      id, recurring_id, due_date, state, snooze_until, postponed_to, created_at,
      recurring:recurring_transactions!recurring_id(
        id, description, amount, currency, category,
        contact:contacts!contact_id(id, name)
      )
    `)
    .eq('user_id', effectiveUserId)
    .in('state', ['pending', 'snoozed', 'postponed'])
    .order('created_at', { ascending: true })
  if (error) throw error
  return data || []
}

/** Recordatorios pendientes/pospuestos/aplazados que ya es hora de mostrar. */
export async function listActionableReminders({ userId, businessId } = {}) {
  return selectActionableReminders(await listOpenReminders({ userId, businessId }))
}

export async function resolveReminder(id, { userId, businessId } = {}) {
  const effectiveUserId = getEffectiveUserId(userId, businessId)
  const { error } = await supabase
    .from('recurring_reminders')
    .update({ state: 'resolved', resolved_at: new Date().toISOString() })
    .eq('id', id)
    .eq('user_id', effectiveUserId)
  if (error) throw error
}

export async function snoozeReminder(id, snoozeUntil, { userId, businessId } = {}) {
  const effectiveUserId = getEffectiveUserId(userId, businessId)
  const { error } = await supabase
    .from('recurring_reminders')
    .update({ state: 'snoozed', snooze_until: snoozeUntil })
    .eq('id', id)
    .eq('user_id', effectiveUserId)
  if (error) throw error
}

export async function postponeReminder(id, postponedTo, { userId, businessId } = {}) {
  const effectiveUserId = getEffectiveUserId(userId, businessId)
  const { error } = await supabase
    .from('recurring_reminders')
    .update({ state: 'postponed', postponed_to: postponedTo })
    .eq('id', id)
    .eq('user_id', effectiveUserId)
  if (error) throw error
}

// ── Notificaciones de registro automático (Fase 2) ────────────

/** Notificaciones de pagos que el cron registró mientras no había sesión. */
export async function listUnreadAutoNotifications({ userId, businessId } = {}) {
  const effectiveUserId = getEffectiveUserId(userId, businessId)
  const { data, error } = await supabase
    .from('auto_register_notifications')
    .select('id, description, amount, currency, registered_at')
    .eq('user_id', effectiveUserId)
    .eq('read', false)
    .order('registered_at', { ascending: true })
  if (error) throw error
  return data || []
}

/** Marca todas las notificaciones no leídas del negocio como leídas. */
export async function markAutoNotificationsRead({ userId, businessId } = {}) {
  const effectiveUserId = getEffectiveUserId(userId, businessId)
  const { error } = await supabase
    .from('auto_register_notifications')
    .update({ read: true })
    .eq('user_id', effectiveUserId)
    .eq('read', false)
  if (error) throw error
}
