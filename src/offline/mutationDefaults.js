// Mutation defaults (Capa C / outbox): reconstruyen mutationFn tras recargar
// desde IndexedDB. Las páginas SOLO pasan variables serializables + mutationKey;
// no cierran userId/businessId en un closure.
//
// Claves:
//   ['transactions', 'create'|'update']
//   ['contacts', 'create'|'update'|'delete']
//   ['account_payments', 'create']
//   ['inventory_items', 'create'|'update'|'delete']
//   ['inventory_areas', 'create'|'update']
//   ['warehouse_movements', 'create']
//   ['products', 'create'|'update']
//   ['recurring_transactions', 'create'|'update'|'delete'|'toggle']
//   ['pos_sales', 'create']   (cobro del Mostrador; RPC register_counter_sale)

import { createTransaction, updateTransaction, registerSale, registerPayment, setTransactionAttachments } from '@/services/finanzas'
import { setTransactionSection } from '@/services/sections'
import { registerCounterSale } from '@/services/store'
import { notify, getSupabaseErrorMessage } from '@/services/notifications'
import { isNetworkError, shouldTreatAsOffline } from '@/offline/isNetworkError'
import { describePosSale } from '@/offline/optimisticPos'
import { addFailedPosSale, removeFailedPosSale } from '@/offline/posFailedSales'
import { createContact, updateContact, deleteContact } from '@/services/contacts'
import {
  createItem,
  updateItem,
  deleteItem,
  createArea,
  updateArea,
} from '@/services/dynamicInventory'
import { registerMovement, createProduct, updateProduct } from '@/services/almacen'
import {
  createRecurringTransaction,
  updateRecurringTransaction,
  deleteRecurringTransaction,
  setRecurringActive,
} from '@/services/recurringTransactions'
import { serializeTransactionPayload } from '@/offline/serializeMutation'
import { markOptimisticSynced, clearOptimisticPending, applyOptimisticUpdate } from '@/offline/optimisticTransactions'
import { serializeInventoryValues, clearOptimisticItem, clearOptimisticArea } from '@/offline/optimisticInventory'
import { serializeProductPayload, clearOptimisticProduct, clearOptimisticMovement, clearProductPendingFlag } from '@/offline/optimisticWarehouse'
import { serializeRecurringPayload, clearOptimisticRecurring } from '@/offline/optimisticRecurring'
import { clearOptimisticContact } from '@/offline/optimisticContacts'

export const TX_CREATE_KEY = ['transactions', 'create']
export const TX_UPDATE_KEY = ['transactions', 'update']
export const CONTACT_CREATE_KEY = ['contacts', 'create']
export const CONTACT_UPDATE_KEY = ['contacts', 'update']
export const CONTACT_DELETE_KEY = ['contacts', 'delete']
export const PAYMENT_CREATE_KEY = ['account_payments', 'create']
export const INV_ITEM_CREATE_KEY = ['inventory_items', 'create']
export const INV_ITEM_UPDATE_KEY = ['inventory_items', 'update']
export const INV_ITEM_DELETE_KEY = ['inventory_items', 'delete']
export const INV_AREA_CREATE_KEY = ['inventory_areas', 'create']
export const INV_AREA_UPDATE_KEY = ['inventory_areas', 'update']
export const WH_MOVEMENT_CREATE_KEY = ['warehouse_movements', 'create']
export const PRODUCT_CREATE_KEY = ['products', 'create']
export const PRODUCT_UPDATE_KEY = ['products', 'update']
export const RECURRING_CREATE_KEY = ['recurring_transactions', 'create']
export const RECURRING_UPDATE_KEY = ['recurring_transactions', 'update']
export const RECURRING_DELETE_KEY = ['recurring_transactions', 'delete']
export const RECURRING_TOGGLE_KEY = ['recurring_transactions', 'toggle']
export const POS_SALE_CREATE_KEY = ['pos_sales', 'create']

// Vistas que cambian al cerrarse una venta de mostrador (ingreso, stock, cajas, turno).
const POS_SALE_INVALIDATE = [
  'pos-context', 'store-products', 'pos-shift', 'dashboard', 'transactions',
  'filteredTotals', 'products', 'warehouse', 'accounts',
]

export function serializeContactPayload(payload = {}) {
  return {
    name: typeof payload.name === 'string' ? payload.name.trim() : payload.name,
    kind: payload.kind || 'cliente',
    phone: payload.phone || null,
    email: payload.email || null,
    website: payload.website || null,
    address: payload.address || null,
    notes: payload.notes || null,
    profile: payload.profile && typeof payload.profile === 'object' ? payload.profile : {},
    client_uuid: payload.client_uuid || null,
  }
}

export function registerMutationDefaults(queryClient) {
  queryClient.setMutationDefaults(TX_CREATE_KEY, {
    mutationFn: async (vars) => {
      const { payload, userId, businessId } = vars || {}
      const clean = serializeTransactionPayload(payload || {})
      if (clean.isSale) {
        const salePayload = {
          date: clean.date || '',
          category: clean.category,
          description: clean.description,
          contact_id: clean.contact_id != null ? String(clean.contact_id) : '',
          status: clean.status,
          due_date: clean.due_date || '',
          payment_method: clean.payment_method || '',
        }
        const sale = await registerSale(
          salePayload,
          clean.product_id,
          clean.qty,
          clean.unit_price,
          clean.client_uuid,
        )
        // F4: register_sale no conoce la sección; se etiqueta el ingreso recién creado (best-effort).
        if (clean.section_key && sale?.transaction_id != null && !sale?.idempotent) {
          await setTransactionSection(sale.transaction_id, clean.section_key)
        }
        // Tampoco conoce los comprobantes: se añaden al ingreso recién creado (best-effort).
        if (clean.attachments.length > 0 && sale?.transaction_id != null && !sale?.idempotent) {
          await setTransactionAttachments(sale.transaction_id, clean.attachments)
        }
        return sale
      }
      return createTransaction(clean, userId, businessId)
    },
    // Reconciliar la fila optimista al sincronizar. CLAVE: debe vivir aquí (en los
    // defaults), no en el onSuccess de la página: tras recargar, la mutación en cola
    // se reanuda SIN observador, así que el onSuccess de la página NO se dispara y la
    // fila quedaría "Por sincronizar" para siempre. Sin `context` (onMutate no re-corre
    // en resume): usar solo `variables`.
    onSuccess: (data, vars) => {
      const uuid = vars?.payload?.client_uuid
      if (!uuid) return
      if (!vars?.payload?.isSale && data && data.id != null) {
        markOptimisticSynced(queryClient, uuid, data) // reemplaza la fila optimista por la real
      } else {
        clearOptimisticPending(queryClient, uuid) // venta (RPC): quitar la optimista
        queryClient.invalidateQueries({ queryKey: ['transactions'] })
      }
    },
  })

  queryClient.setMutationDefaults(TX_UPDATE_KEY, {
    mutationFn: async (vars) => {
      const { id, payload, userId, businessId } = vars || {}
      const clean = serializeTransactionPayload(payload || {})
      return updateTransaction(id, clean, userId, businessId)
    },
    // Limpiar el flag _pending del edit optimista tras sincronizar (igual que create:
    // debe estar en los defaults para que funcione también tras recargar).
    onSuccess: (_data, vars) => {
      const id = vars?.id
      if (id != null) applyOptimisticUpdate(queryClient, id, { _pending: false })
    },
  })

  queryClient.setMutationDefaults(CONTACT_CREATE_KEY, {
    mutationFn: async (vars) => {
      const { payload, userId, businessId } = vars || {}
      return createContact(serializeContactPayload(payload || {}), userId, businessId)
    },
    // Reconciliar al sincronizar (en los defaults → también tras recargar).
    onSuccess: (_d, vars) => {
      const uuid = vars?.payload?.client_uuid
      if (uuid) clearOptimisticContact(queryClient, uuid)
      queryClient.invalidateQueries({ queryKey: ['contacts'] })
    },
  })

  queryClient.setMutationDefaults(CONTACT_UPDATE_KEY, {
    mutationFn: async (vars) => {
      const { id, payload, userId, businessId } = vars || {}
      const clean = serializeContactPayload(payload || {})
      // update no debe reenviar client_uuid como cambio de negocio
      const rest = { ...clean }
      delete rest.client_uuid
      return updateContact(id, rest, userId, businessId)
    },
    // El refetch trae la fila limpia (quita el flag _pending del edit optimista).
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['contacts'] }),
  })

  queryClient.setMutationDefaults(CONTACT_DELETE_KEY, {
    mutationFn: async (vars) => {
      const { id, userId, businessId } = vars || {}
      return deleteContact(id, userId, businessId)
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['contacts'] }),
  })

  queryClient.setMutationDefaults(PAYMENT_CREATE_KEY, {
    mutationFn: async (vars) => {
      const { transactionId, amount, userId, businessId, client_uuid, method, note, fx_units_per_base } = vars || {}
      return registerPayment(transactionId, amount, userId, businessId, {
        method: method || null,
        note: note || null,
        clientUuid: client_uuid || null,
        fxUnitsPerBase: fx_units_per_base ?? null,
      })
    },
    // El abono parchea una fila existente con _pending_payment; el refetch la limpia.
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['open-accounts'] })
      queryClient.invalidateQueries({ queryKey: ['transactions'] })
      queryClient.invalidateQueries({ queryKey: ['account-payments'] })
    },
  })

  queryClient.setMutationDefaults(INV_ITEM_CREATE_KEY, {
    mutationFn: async (vars) => {
      const { areaId, values, userId, businessId, client_uuid } = vars || {}
      const effective = businessId || userId
      return createItem(
        areaId,
        serializeInventoryValues(values || {}),
        effective,
        client_uuid || null,
      )
    },
    onSuccess: (_d, vars) => {
      const uuid = vars?.client_uuid
      if (uuid) clearOptimisticItem(queryClient, vars?.areaId, uuid)
      queryClient.invalidateQueries({ queryKey: ['inventoryItems'] })
    },
  })

  queryClient.setMutationDefaults(INV_ITEM_UPDATE_KEY, {
    mutationFn: async (vars) => {
      const { id, values, userId, businessId } = vars || {}
      const effective = businessId || userId
      return updateItem(id, serializeInventoryValues(values || {}), effective)
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['inventoryItems'] }),
  })

  queryClient.setMutationDefaults(INV_ITEM_DELETE_KEY, {
    mutationFn: async (vars) => {
      const { id, userId, businessId } = vars || {}
      const effective = businessId || userId
      return deleteItem(id, effective)
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['inventoryItems'] }),
  })

  queryClient.setMutationDefaults(INV_AREA_CREATE_KEY, {
    mutationFn: async (vars) => {
      const { payload, userId, businessId } = vars || {}
      const p = payload || {}
      return createArea({
        name: typeof p.name === 'string' ? p.name.trim() : p.name,
        icon: p.icon || 'Home',
        slug: p.slug ?? '',
        prefix: p.prefix ?? '',
        domain_type: p.domain_type || 'custom',
        template_id: p.template_id || 'custom_blank',
        client_uuid: p.client_uuid || null,
      }, userId, businessId)
    },
    onSuccess: (_d, vars) => {
      const uuid = vars?.payload?.client_uuid
      if (uuid) clearOptimisticArea(queryClient, uuid)
      queryClient.invalidateQueries({ queryKey: ['inventoryAreas'] })
    },
  })

  queryClient.setMutationDefaults(INV_AREA_UPDATE_KEY, {
    mutationFn: async (vars) => {
      const { id, payload, userId, businessId } = vars || {}
      const clean = {
        name: typeof payload?.name === 'string' ? payload.name.trim() : payload?.name,
        icon: payload?.icon || null,
        slug: payload?.slug ?? '',
        prefix: payload?.prefix ?? '',
      }
      return updateArea(id, clean, userId, businessId)
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['inventoryAreas'] }),
  })

  queryClient.setMutationDefaults(WH_MOVEMENT_CREATE_KEY, {
    mutationFn: async (vars) => {
      const {
        product_id,
        qty,
        type,
        unit_cost,
        userId,
        businessId,
        notes,
        client_uuid,
        fx_units_per_base,
      } = vars || {}
      return registerMovement({
        product_id,
        qty,
        type,
        unit_cost,
        userId,
        businessId: businessId || null,
        notes: notes || null,
        client_uuid: client_uuid || null,
        fx_units_per_base: fx_units_per_base ?? null,
      })
    },
    onSuccess: (_d, vars) => {
      const uuid = vars?.client_uuid
      if (uuid) clearOptimisticMovement(queryClient, uuid)
      queryClient.invalidateQueries({ queryKey: ['warehouse'] })
    },
  })

  queryClient.setMutationDefaults(PRODUCT_CREATE_KEY, {
    mutationFn: async (vars) => {
      const { payload, userId, businessId } = vars || {}
      return createProduct(serializeProductPayload(payload || {}), userId, businessId)
    },
    onSuccess: (_d, vars) => {
      const uuid = vars?.payload?.client_uuid
      if (uuid) clearOptimisticProduct(queryClient, uuid)
      queryClient.invalidateQueries({ queryKey: ['warehouse'] })
    },
  })

  queryClient.setMutationDefaults(PRODUCT_UPDATE_KEY, {
    mutationFn: async (vars) => {
      const { id, payload, userId, businessId } = vars || {}
      const clean = serializeProductPayload(payload || {})
      // update no debe tocar stock ni reenviar client_uuid
      const rest = { ...clean }
      delete rest.stock
      delete rest.client_uuid
      return updateProduct(id, rest, userId, businessId)
    },
    onSuccess: (_d, vars) => {
      if (vars?.id != null) clearProductPendingFlag(queryClient, vars.id)
      queryClient.invalidateQueries({ queryKey: ['warehouse'] })
    },
  })

  queryClient.setMutationDefaults(RECURRING_CREATE_KEY, {
    mutationFn: async (vars) => {
      const { payload, userId, businessId } = vars || {}
      return createRecurringTransaction(serializeRecurringPayload(payload || {}), userId, businessId)
    },
    onSuccess: (_d, vars) => {
      const uuid = vars?.payload?.client_uuid
      if (uuid) clearOptimisticRecurring(queryClient, uuid)
      queryClient.invalidateQueries({ queryKey: ['recurring-transactions'] })
    },
  })

  queryClient.setMutationDefaults(RECURRING_UPDATE_KEY, {
    mutationFn: async (vars) => {
      const { id, payload, userId, businessId } = vars || {}
      const clean = serializeRecurringPayload(payload || {})
      const rest = { ...clean }
      delete rest.client_uuid
      return updateRecurringTransaction(id, rest, userId, businessId)
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['recurring-transactions'] }),
  })

  queryClient.setMutationDefaults(RECURRING_DELETE_KEY, {
    mutationFn: async (vars) => {
      const { id, userId, businessId } = vars || {}
      return deleteRecurringTransaction(id, userId, businessId)
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['recurring-transactions'] }),
  })

  queryClient.setMutationDefaults(RECURRING_TOGGLE_KEY, {
    mutationFn: async (vars) => {
      const { id, is_active, userId, businessId } = vars || {}
      return setRecurringActive(id, is_active, userId, businessId)
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['recurring-transactions'] }),
  })

  // Cobro del Mostrador. register_counter_sale es atómica e idempotente por `clientUuid`
  // (se genera al abrir el cobro y viaja en las variables): reintentar al reconectar, o tras
  // recargar con la cola persistida, nunca duplica la venta. Variables 100 % serializables.
  queryClient.setMutationDefaults(POS_SALE_CREATE_KEY, {
    mutationFn: async (vars) => {
      const { payload, items, overrides, clientUuid } = vars || {}
      return registerCounterSale({ payload, items, overrides, clientUuid })
    },
    // Si la red cae justo al sincronizar, la venta NO se pierde: se reintenta (y se re-pausa mientras
    // no haya red) solo ante errores de red. Un rechazo del servidor (stock…) no se reintenta.
    // La página usa `retry: false` en su cobro en línea para no quedarse esperando.
    retry: (_count, error) => isNetworkError(error),
    retryDelay: (count) => Math.min(1000 * 2 ** count, 15000),
    // El error de una venta en cola ocurre sin nadie mirando (al reconectar): el toast genérico
    // del MutationCache no basta, hay que decir QUÉ venta falló. `silentError` lo evita duplicado.
    meta: { silentError: true },
    // En los defaults (no en la página): tras recargar la cola se reanuda SIN observador.
    onSuccess: (data, vars) => {
      // Si venía de la bandeja de fallidas (reintento), ya entró: se saca de ahí.
      if (vars?.clientUuid) removeFailedPosSale(vars.clientUuid)
      for (const key of POS_SALE_INVALIDATE) queryClient.invalidateQueries({ queryKey: [key] })
      if (data?.idempotent) notify.info('Una venta del Mostrador ya estaba registrada; no se duplicó.')
    },
    onError: (error, vars) => {
      if (isNetworkError(error) || shouldTreatAsOffline(error)) return // se reintenta al reconectar
      // El servidor rechazó la venta (p. ej. stock insuficiente): refresca el catálogo real.
      queryClient.invalidateQueries({ queryKey: ['pos-context'] })
      // Las ventas hechas en línea ya las explica la propia página; aquí solo las de la cola.
      if (vars?.offline) {
        // Bandeja persistente: la venta no se pierde de vista, el cajero la reintenta o descarta.
        addFailedPosSale(vars, getSupabaseErrorMessage(error))
        notify.error('No se pudo confirmar una venta hecha sin conexión', {
          description: `${describePosSale(vars)} · ${getSupabaseErrorMessage(error)}. Quedó en «Ventas con error» del Mostrador.`,
          duration: 30000,
        })
      }
    },
  })
}
