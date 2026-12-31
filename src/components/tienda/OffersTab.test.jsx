import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('@/config/supabase', () => ({ supabase: { from: vi.fn(), rpc: vi.fn() } }))
vi.mock('@/services/notifications', () => ({
  notify: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
  getSupabaseErrorMessage: (e) => String(e?.message || e),
}))
vi.mock('@/services/storeOffers', async (original) => ({
  ...await original(),
  listOfferProducts: vi.fn(), listStoreOffers: vi.fn(), listStoreCoupons: vi.fn(),
  saveStoreOffer: vi.fn(), saveStoreCoupon: vi.fn(), setStoreCouponActive: vi.fn(),
  deleteStoreOffer: vi.fn(), deleteStoreCoupon: vi.fn(),
}))
vi.mock('@/utils/dailyFxReminder', async (original) => ({ ...await original(), todayLocalIso: () => '2026-12-26' }))

import OffersTab, { couponMessage } from './OffersTab'
import { notify } from '@/services/notifications'
import * as api from '@/services/storeOffers'

const cafe = { id: 'p1', name: 'Café', unit_price: 1000, currency: 'CUP', avg_cost: 850, stock_unit: 'unit' }
const pan = { id: 'p2', name: 'Pan', unit_price: 100, currency: 'CUP', avg_cost: 95, stock_unit: 'unit' }
const offer = { id: 'o1', product_id: 'p1', offer_price: 800, currency: 'CUP', starts_on: '2026-12-20', ends_on: '2026-12-31', products: cafe }
const coupon = { id: 'c1', code: 'VERANO10', kind: 'percent', value: 10, currency: null, min_purchase: null, ends_on: '2026-12-31', max_uses: 30, is_active: true, uses: 12 }

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  render(<QueryClientProvider client={client}><OffersTab businessId="b1" storeUrl="https://x/tienda/b" /></QueryClientProvider>)
}
const type = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } })

beforeEach(() => {
  vi.clearAllMocks()
  api.listOfferProducts.mockResolvedValue([cafe, pan])
  api.listStoreOffers.mockResolvedValue([offer])
  api.listStoreCoupons.mockResolvedValue([coupon])
  api.saveStoreCoupon.mockResolvedValue({ id: 'c2' })
  api.saveStoreOffer.mockResolvedValue({ id: 'o1' })
})

describe('Ofertas y cupones (titular)', () => {
  it('lista con estado, pérdida por debajo del costo y usos', async () => {
    show()
    expect(await screen.findByText('Café')).toBeInTheDocument()
    expect(screen.getByText(/Pierdes .*50.* por .*te costó .*850/)).toBeInTheDocument()
    expect(screen.getByText(/Usado 12 de 30/)).toBeInTheDocument()
    expect(screen.getByText(/Valen solo en tu Sitio Web/)).toBeInTheDocument()
  })

  it('editar una oferta: avisa de la pérdida, valida y guarda', async () => {
    show()
    fireEvent.click(await screen.findByRole('button', { name: 'Editar oferta de Café' }))
    expect(screen.getByText(/Vas a perder/)).toBeInTheDocument()
    type(/Precio de oferta/, '1000')
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }))
    expect(screen.getByText('Debe ser menor que el precio normal.')).toBeInTheDocument()
    expect(api.saveStoreOffer).not.toHaveBeenCalled()
    type(/Precio de oferta/, '900,5')
    expect(screen.queryByText(/Vas a perder/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }))
    await waitFor(() => expect(api.saveStoreOffer).toHaveBeenCalledWith({
      businessId: 'b1', productId: 'p1',
      value: { offer_price: 900.5, currency: 'CUP', starts_on: '2026-12-20', ends_on: '2026-12-31' },
    }))
  })

  it('crear cupón: normaliza el código, avisa de productos bajo costo y guarda', async () => {
    show()
    fireEvent.click(await screen.findByRole('button', { name: /Nuevo cupón/ }))
    type(/Código/, 'amigos-10')
    expect(screen.getByLabelText(/Código/).value).toBe('AMIGOS10')
    type(/Descuento \(%\)/, '10')
    // Café está en oferta (no admite cupón); Pan quedaría a 90 con costo 95.
    expect(screen.getByText(/por debajo del costo: Pan\./)).toBeInTheDocument()
    type(/Último día/, '2026-12-31')
    fireEvent.click(screen.getByRole('button', { name: 'Crear cupón' }))
    await waitFor(() => expect(api.saveStoreCoupon).toHaveBeenCalledWith(expect.objectContaining({
      businessId: 'b1', value: expect.objectContaining({ code: 'AMIGOS10', kind: 'percent', value: 10, currency: null, max_uses: null }),
    })))
  })

  it('código repetido y plan sin Élite: mensajes claros', async () => {
    api.saveStoreCoupon.mockRejectedValueOnce({ code: '23505' }).mockRejectedValueOnce({ code: '42501' })
    show()
    fireEvent.click(await screen.findByRole('button', { name: /Nuevo cupón/ }))
    type(/Código/, 'VERANO10'); type(/Descuento \(%\)/, '10'); type(/Último día/, '2026-12-31')
    fireEvent.click(screen.getByRole('button', { name: 'Crear cupón' }))
    expect(await screen.findByText('Ya tienes un cupón con ese código.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Crear cupón' }))
    await waitFor(() => expect(notify.error).toHaveBeenCalledWith(expect.stringMatching(/plan Élite/)))
  })

  it('pausar y eliminar (con confirmación)', async () => {
    api.setStoreCouponActive.mockResolvedValue({}); api.deleteStoreCoupon.mockResolvedValue(null)
    show()
    fireEvent.click(await screen.findByRole('button', { name: 'Pausar cupón VERANO10' }))
    await waitFor(() => expect(api.setStoreCouponActive).toHaveBeenCalledWith('c1', false))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Eliminar cupón VERANO10' })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: 'Eliminar cupón VERANO10' }))
    expect(api.deleteStoreCoupon).not.toHaveBeenCalled()
    fireEvent.click(await screen.findByRole('button', { name: 'Eliminar' }))
    await waitFor(() => expect(api.deleteStoreCoupon).toHaveBeenCalledWith('c1'))
  })

  it('sin la migración aplicada avisa sin romper', async () => {
    api.listStoreOffers.mockRejectedValue({ code: 'PGRST205' })
    show()
    expect(await screen.findByText(/aún no están activos/)).toBeInTheDocument()
  })

  it('mensaje para WhatsApp', () => {
    expect(couponMessage({ ...coupon, kind: 'amount', value: 5, currency: 'USD', min_purchase: 20 }, 'https://x'))
      .toMatch(/\*VERANO10\*.*5.*en compras desde .*20[\s\S]*Vale hasta el 31 dic[\s\S]*https:\/\/x/)
  })
})
