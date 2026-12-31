import { notify, getSupabaseErrorMessage } from '@/services/notifications'
import { isNetworkError } from '@/offline/isNetworkError'

/** Entidad + género gramatical (mensajes en español). */
export const CRUD_ENTITIES = {
  products: { singular: 'Producto', gender: 'm' },
  movements: { singular: 'Movimiento', gender: 'm' },
  transactions: { singular: 'Movimiento', gender: 'm' },
  recurring_transactions: { singular: 'Repetición', gender: 'f' },
  inventory_items: { singular: 'Producto', gender: 'm' },
  configuracion_balance: { singular: 'Configuración', gender: 'f' },
  contacts: { singular: 'Contacto', gender: 'm' },
  exchange_rates: { singular: 'Tipo de cambio', gender: 'm' },
  accounts: { singular: 'Cuenta', gender: 'f' },
}

const DEFAULT_ENTITY = { singular: 'Operación', gender: 'f' }

const PARTICIPLE = {
  added: { m: 'agregado', f: 'agregada' },
  updated: { m: 'actualizado', f: 'actualizada' },
  deleted: { m: 'eliminado', f: 'eliminada' },
  registered: { m: 'registrado', f: 'registrada' },
}

export function resolveCrudEntity(table) {
  return CRUD_ENTITIES[table] || DEFAULT_ENTITY
}

/** Mensaje de éxito con concordancia de género (exportado para tests). */
export function buildCrudSuccessMessage(action, table) {
  const { singular, gender } = resolveCrudEntity(table)
  const g = gender === 'f' ? 'f' : 'm'
  switch (action) {
    case 'create':
      return `${singular} ${PARTICIPLE.added[g]} satisfactoriamente`
    case 'update':
      return `${singular} ${PARTICIPLE.updated[g]} correctamente`
    case 'delete':
      return `${singular} ${PARTICIPLE.deleted[g]} exitosamente`
    case 'register':
      return `${singular} ${PARTICIPLE.registered[g]} correctamente`
    default:
      return 'Operación realizada correctamente'
  }
}

/** Toast honesto cuando la mutación queda en cola offline (outbox). */
export function notifyOfflineQueued(label = 'Operación') {
  notify.info(`${label} guardada. Se sincronizará al reconectar.`)
}

// `silent`: quien llama agrupa varias operaciones y avisa él una sola vez (éxito y error).
export async function withCrud({ action, table, silent = false }, fn) {
  try {
    const result = await fn()
    if (result?.idempotent) return result
    if (!silent) notify.success(buildCrudSuccessMessage(action, table))
    return result
  } catch (error) {
    if (isNetworkError(error)) throw error
    if (!silent) notify.error(getSupabaseErrorMessage(error))
    throw error
  }
}