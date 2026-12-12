// Cola offline del Mostrador (Fase 5): encolar sin red, idempotencia por client_uuid y flush al
// reconectar EN VIVO (sin recargar) y TRAS RECARGAR (cola persistida → rehidratada).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  QueryClient, MutationObserver, onlineManager, dehydrate, hydrate, defaultShouldDehydrateMutation,
} from '@tanstack/react-query'
import { registerMutationDefaults, POS_SALE_CREATE_KEY } from './mutationDefaults'
import { countQueuedMutations, setupSyncEngine } from './syncEngine'
import { applyOptimisticPosStock, buildPosSaleSummary, describePosSale } from './optimisticPos'

vi.mock('@/services/finanzas', () => ({
  createTransaction: vi.fn(), updateTransaction: vi.fn(), registerSale: vi.fn(), registerPayment: vi.fn(),
}))
vi.mock('@/services/contacts', () => ({ createContact: vi.fn(), updateContact: vi.fn(), deleteContact: vi.fn() }))
vi.mock('@/services/dynamicInventory', () => ({
  createItem: vi.fn(), updateItem: vi.fn(), deleteItem: vi.fn(), createArea: vi.fn(), updateArea: vi.fn(),
}))
vi.mock('@/services/almacen', () => ({ registerMovement: vi.fn(), createProduct: vi.fn(), updateProduct: vi.fn() }))
vi.mock('@/services/recurringTransactions', () => ({
  createRecurringTransaction: vi.fn(), updateRecurringTransaction: vi.fn(),
  deleteRecurringTransaction: vi.fn(), setRecurringActive: vi.fn(),
}))
vi.mock('@/services/store', () => ({ registerCounterSale: vi.fn() }))
vi.mock('@/services/notifications', () => ({
  notify: { info: vi.fn(), error: vi.fn(), success: vi.fn() },
  getSupabaseErrorMessage: (e) => e?.message || 'error',
}))

const { registerCounterSale } = await import('@/services/store')
const { notify } = await import('@/services/notifications')

const UUID = '11111111-1111-4111-8111-111111111111'
const VARS = {
  payload: { payment_method: 'cash', local_date: '2026-12-12' },
  items: [{ product_id: 7, quantity: 2, unit_price: 5 }],
  overrides: {},
  clientUuid: UUID,
  summary: '2 × Refresco (10.00 USD)',
  offline: true,
}

const flush = () => new Promise((r) => setTimeout(r, 0))
const newClient = () => {
  const qc = new QueryClient({ defaultOptions: { mutations: { networkMode: 'online' } } })
  registerMutationDefaults(qc)
  qc.mount()
  return qc
}
const enqueue = (qc, vars = VARS) => new MutationObserver(qc, { mutationKey: POS_SALE_CREATE_KEY }).mutate(vars).catch(() => {})

describe('cola offline del Mostrador', () => {
  let qc
  let unsub

  beforeEach(() => {
    vi.clearAllMocks()
    registerCounterSale.mockResolvedValue({ folio: 'T-0001', idempotent: false })
    onlineManager.setOnline(false)
    qc = newClient()
    unsub = setupSyncEngine(qc)
  })

  afterEach(() => {
    unsub?.()
    qc.unmount()
    qc.clear()
    onlineManager.setOnline(true)
  })

  it('sin red encola la venta y NO llama al servidor', async () => {
    enqueue(qc)
    await flush()
    expect(registerCounterSale).not.toHaveBeenCalled()
    expect(countQueuedMutations(qc, POS_SALE_CREATE_KEY)).toBe(1)
  })

  it('al reconectar EN VIVO (sin recargar) envía la venta una sola vez con su client_uuid', async () => {
    enqueue(qc)
    await flush()
    onlineManager.setOnline(true)
    await vi.waitFor(() => expect(registerCounterSale).toHaveBeenCalledTimes(1))
    expect(registerCounterSale).toHaveBeenCalledWith({
      payload: VARS.payload, items: VARS.items, overrides: {}, clientUuid: UUID,
    })
    await vi.waitFor(() => expect(countQueuedMutations(qc, POS_SALE_CREATE_KEY)).toBe(0))
    // Eventos online repetidos (el SO/networkGuard los dispara varias veces) no reenvían.
    onlineManager.setOnline(false)
    onlineManager.setOnline(true)
    await flush()
    expect(registerCounterSale).toHaveBeenCalledTimes(1)
  })

  it('tras sincronizar invalida stock, finanzas, cajas y turno', async () => {
    const spy = vi.spyOn(qc, 'invalidateQueries')
    enqueue(qc)
    onlineManager.setOnline(true)
    await vi.waitFor(() => expect(registerCounterSale).toHaveBeenCalled())
    await vi.waitFor(() => expect(spy).toHaveBeenCalled())
    const keys = spy.mock.calls.map((c) => c[0].queryKey[0])
    expect(keys).toEqual(expect.arrayContaining(['pos-context', 'pos-shift', 'transactions', 'accounts', 'dashboard']))
  })

  it('tras RECARGAR: la cola persistida se rehidrata y se reanuda sin duplicar', async () => {
    enqueue(qc)
    await flush()
    const snapshot = JSON.parse(JSON.stringify(
      dehydrate(qc, { shouldDehydrateMutation: defaultShouldDehydrateMutation }),
    ))
    expect(snapshot.mutations).toHaveLength(1)
    expect(snapshot.mutations[0].state.variables.clientUuid).toBe(UUID)

    // «Recarga»: cliente nuevo, misma cola, mutationFn reconstruido desde los defaults.
    const reloaded = newClient()
    hydrate(reloaded, snapshot)
    expect(registerCounterSale).not.toHaveBeenCalled()
    onlineManager.setOnline(true)
    await reloaded.resumePausedMutations()
    expect(registerCounterSale).toHaveBeenCalledTimes(1)
    expect(registerCounterSale.mock.calls[0][0].clientUuid).toBe(UUID)
    reloaded.unmount()
  })

  it('reintento idempotente (el servidor ya la tenía): avisa y no duplica', async () => {
    registerCounterSale.mockResolvedValue({ folio: 'T-0001', idempotent: true })
    enqueue(qc)
    onlineManager.setOnline(true)
    await vi.waitFor(() => expect(notify.info).toHaveBeenCalledWith(expect.stringMatching(/no se duplicó/)))
    expect(registerCounterSale).toHaveBeenCalledTimes(1)
  })

  it('si el servidor la rechaza al sincronizar (stock) explica QUÉ venta falló y refresca el catálogo', async () => {
    registerCounterSale.mockRejectedValue(Object.assign(new Error('Stock insuficiente de Refresco'), { code: '23514' }))
    const spy = vi.spyOn(qc, 'invalidateQueries')
    enqueue(qc)
    onlineManager.setOnline(true)
    await vi.waitFor(() => expect(notify.error).toHaveBeenCalledTimes(1))
    const [title, opts] = notify.error.mock.calls[0]
    expect(title).toMatch(/venta hecha sin conexión/)
    expect(opts.description).toContain('2 × Refresco')
    expect(opts.description).toContain('Stock insuficiente')
    expect(spy.mock.calls.some((c) => c[0].queryKey[0] === 'pos-context')).toBe(true)
    expect(registerCounterSale).toHaveBeenCalledTimes(1) // un rechazo del servidor NO se reintenta
  })

  it('si la red cae justo al sincronizar, la venta se conserva y se reintenta (no se pierde)', async () => {
    registerCounterSale
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValue({ folio: 'T-0002', idempotent: false })
    enqueue(qc)
    onlineManager.setOnline(true)
    await vi.waitFor(() => expect(registerCounterSale).toHaveBeenCalledTimes(2), { timeout: 4000 })
    expect(registerCounterSale.mock.calls[1][0].clientUuid).toBe(UUID) // mismo uuid → idempotente
    expect(notify.error).not.toHaveBeenCalled()
  })

  it('dos ventas distintas en cola se envían las dos, una vez cada una', async () => {
    enqueue(qc)
    enqueue(qc, { ...VARS, clientUuid: '22222222-2222-4222-8222-222222222222' })
    await flush()
    expect(countQueuedMutations(qc, POS_SALE_CREATE_KEY)).toBe(2)
    onlineManager.setOnline(true)
    await vi.waitFor(() => expect(registerCounterSale).toHaveBeenCalledTimes(2))
    const uuids = registerCounterSale.mock.calls.map((c) => c[0].clientUuid).sort()
    expect(uuids).toEqual([UUID, '22222222-2222-4222-8222-222222222222'])
  })
})

describe('efectos locales de la venta en cola', () => {
  it('descuenta el stock del catálogo en caché (sin pasar de 0) y no toca otros productos', () => {
    const qc = new QueryClient()
    qc.setQueryData(['pos-context', 'b1'], {
      products: [{ id: 7, stock: 5 }, { id: 8, stock: 1 }, { id: 9, stock: 3 }],
      fx: { date: '2026-12-12' },
    })
    const touched = applyOptimisticPosStock(qc, 'b1', [
      { product_id: 7, quantity: 2 }, { product_id: 8, quantity: 4 },
    ])
    expect(touched).toBe(true)
    const data = qc.getQueryData(['pos-context', 'b1'])
    expect(data.products.map((p) => p.stock)).toEqual([3, 0, 3])
    expect(data.fx.date).toBe('2026-12-12')
  })

  it('sin catálogo en caché no hace nada', () => {
    const qc = new QueryClient()
    expect(applyOptimisticPosStock(qc, 'b1', [{ product_id: 7, quantity: 1 }])).toBe(false)
  })

  it('resumen legible de la venta', () => {
    const summary = buildPosSaleSummary(
      [{ quantity: 2, name: 'Refresco' }, { quantity: 1, name: 'Pan' }],
      [{ currency: 'USD', amount: 12.5 }],
    )
    expect(summary).toBe('2 × Refresco, 1 × Pan (12.50 USD)')
    expect(describePosSale({ summary })).toBe(summary)
    expect(describePosSale({ items: [{}, {}] })).toBe('Venta de 2 productos')
  })
})
