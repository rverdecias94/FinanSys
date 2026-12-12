// Bandeja de ventas rechazadas por el servidor: solo rechazos (no red), reintento con el mismo uuid,
// descartar y persistencia tras recarga.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { QueryClient, MutationObserver, onlineManager } from '@tanstack/react-query'
import { registerMutationDefaults, POS_SALE_CREATE_KEY } from './mutationDefaults'
import { getFailedPosSales, removeFailedPosSale, reloadFailedPosSales, POS_FAILED_KEY } from './posFailedSales'
import { retryFailedPosSale } from './posFailedRetry'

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

const UUID = '22222222-2222-4222-8222-222222222222'
const VARS = {
  payload: { payment_method: 'cash', local_date: '2026-12-12' },
  items: [{ product_id: 7, quantity: 2, unit_price: 5 }],
  overrides: {},
  clientUuid: UUID,
  summary: '2 × Refresco (10.00 USD)',
  ticket: {
    lines: [{ name: 'Refresco', quantity: 2, unit_price: 5, currency: 'USD', amount: 10 }],
    totals: [{ currency: 'USD', amount: 10 }],
  },
  offline: true,
}
const flush = () => new Promise((r) => setTimeout(r, 10))

describe('bandeja de ventas rechazadas', () => {
  let qc
  const send = (vars = VARS) =>
    new MutationObserver(qc, { mutationKey: POS_SALE_CREATE_KEY, retry: false }).mutate(vars).catch(() => {})

  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    reloadFailedPosSales()
    onlineManager.setOnline(true)
    qc = new QueryClient({ defaultOptions: { mutations: { networkMode: 'online' } } })
    registerMutationDefaults(qc)
    qc.mount()
  })
  afterEach(() => {
    qc.unmount()
    qc.clear()
  })

  it('un rechazo del servidor cae en la bandeja con motivo, líneas, totales, hora y uuid', async () => {
    registerCounterSale.mockRejectedValue(new Error('Stock insuficiente de Refresco'))
    await send()
    await flush()
    const [f] = getFailedPosSales()
    expect(getFailedPosSales()).toHaveLength(1)
    expect(f.clientUuid).toBe(UUID)
    expect(f.reason).toBe('Stock insuficiente de Refresco')
    expect(f.lines[0].name).toBe('Refresco')
    expect(f.totals).toEqual([{ currency: 'USD', amount: 10 }])
    expect(Number.isNaN(Date.parse(f.failedAt))).toBe(false)
  })

  it('un fallo de RED NO entra en la bandeja', async () => {
    registerCounterSale.mockRejectedValue(new TypeError('Failed to fetch'))
    await send()
    await flush()
    expect(getFailedPosSales()).toHaveLength(0)
  })

  it('una venta hecha en línea (sin offline) no va a la bandeja: la explica la propia página', async () => {
    registerCounterSale.mockRejectedValue(new Error('Stock insuficiente'))
    await send({ ...VARS, offline: false })
    await flush()
    expect(getFailedPosSales()).toHaveLength(0)
  })

  it('persiste tras recargar (se relee de localStorage)', async () => {
    registerCounterSale.mockRejectedValue(new Error('Stock insuficiente'))
    await send()
    await flush()
    expect(localStorage.getItem(`gestia:cache:${POS_FAILED_KEY}`)).toContain(UUID)
    reloadFailedPosSales()
    expect(getFailedPosSales().map((f) => f.clientUuid)).toEqual([UUID])
  })

  it('«Reintentar» re-encola con el MISMO uuid y, si entra, la saca de la bandeja', async () => {
    registerCounterSale.mockRejectedValueOnce(new Error('Stock insuficiente'))
    await send()
    await flush()
    registerCounterSale.mockResolvedValueOnce({ folio: 'T-0009', idempotent: false })
    await retryFailedPosSale(qc, UUID)
    await flush()
    expect(registerCounterSale).toHaveBeenCalledTimes(2)
    expect(registerCounterSale.mock.calls[1][0].clientUuid).toBe(UUID)
    expect(getFailedPosSales()).toHaveLength(0)
  })

  it('«Reintentar» rechazado otra vez: sigue en la bandeja (sin duplicarse) con el motivo nuevo', async () => {
    registerCounterSale.mockRejectedValueOnce(new Error('Stock insuficiente'))
    await send()
    await flush()
    registerCounterSale.mockRejectedValueOnce(new Error('Caja cerrada'))
    await retryFailedPosSale(qc, UUID).catch(() => {})
    await flush()
    expect(getFailedPosSales()).toHaveLength(1)
    expect(getFailedPosSales()[0].reason).toBe('Caja cerrada')
  })

  it('«Reintentar» con fallo de red: la venta sigue en la bandeja', async () => {
    registerCounterSale.mockRejectedValueOnce(new Error('Stock insuficiente'))
    await send()
    await flush()
    registerCounterSale.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    await retryFailedPosSale(qc, UUID).catch(() => {})
    await flush()
    expect(getFailedPosSales().map((f) => f.clientUuid)).toEqual([UUID])
  })

  it('«Descartar» la quita y persiste el cambio', async () => {
    registerCounterSale.mockRejectedValue(new Error('Stock insuficiente'))
    await send()
    await flush()
    removeFailedPosSale(UUID)
    expect(getFailedPosSales()).toHaveLength(0)
    reloadFailedPosSales()
    expect(getFailedPosSales()).toHaveLength(0)
  })
})
