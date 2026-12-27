import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'

const who = { isOwner: true, plan: 'ultra' }
vi.mock('@/context/BusinessContext', () => ({ useBusiness: () => ({ businessId: 'biz-1', isOwner: who.isOwner }) }))
vi.mock('@/context/SubscriptionContext', () => ({
  useSubscription: () => ({ subscription: { plan_id: who.plan }, loading: false }),
}))
vi.mock('@/utils/dailyFxReminder', () => ({ todayLocalIso: () => '2026-12-26' }))
vi.mock('@/config/supabase', () => ({ supabase: {} }))
vi.mock('@/hooks/useIsMobile', () => ({ useIsMobile: () => false }))
vi.mock('@/services/contacts', () => ({ createContact: vi.fn().mockResolvedValue({ id: 9 }) }))
vi.mock('@/services/customers', async (orig) => ({
  ...(await orig()), getCustomers: vi.fn(), getCustomerDetail: vi.fn(), hideCustomer: vi.fn().mockResolvedValue(),
}))

import ClientesPage from './ClientesPage'
import { createContact } from '@/services/contacts'
import { getCustomerDetail, getCustomers, hideCustomer } from '@/services/customers'

const ana = {
  key: 'p:5350000001', phone: '5350000001', name: 'Ana Prueba', contact_id: 1, contact_ids: [1],
  totals: { CUP: 200, USD: 5 }, debt: { CUP: 30 }, purchases: 4, visits: 4, first: '2026-06-01', last: '2026-11-01', rhythm: 10,
}
const beto = {
  key: 'p:5350000002', phone: '5350000002', name: 'Beto Prueba', contact_id: null, contact_ids: [],
  totals: { CUP: 900 }, debt: {}, purchases: 1, visits: 1, first: '2026-12-20', last: '2026-12-20', rhythm: null,
}
const caro = {
  key: 'c:7', phone: null, name: 'Caro Prueba', contact_id: 7, contact_ids: [7],
  totals: { USD: 40 }, debt: {}, purchases: 3, visits: 3, first: '2026-05-01', last: '2026-12-20', rhythm: 12,
}
const summary = { business_name: 'La Esquina', customers: [ana, beto, caro], unassigned: 2, truncated: false }

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}><MemoryRouter><ClientesPage /></MemoryRouter></QueryClientProvider>,
  )
}
const names = () => screen.getAllByRole('button', { name: /Ver la ficha de/ })
  .map((b) => b.getAttribute('aria-label').replace('Ver la ficha de ', ''))

describe('ClientesPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    Object.assign(who, { isOwner: true, plan: 'ultra' })
    getCustomers.mockResolvedValue(summary)
    getCustomerDetail.mockResolvedValue({
      names: ['Ana Prueba', 'Anita'],
      top_products: [{ name: 'Café', stock_unit: 'unit', purchases: 2, qty: 6 }],
      purchases: [
        { id: 'f:1', day: '2026-11-01', source: 'mostrador', folio: 'R-000012', totals: { CUP: 50 }, items: [{ name: 'Café', qty: 2, stock_unit: 'unit' }] },
        { id: 'o:1', day: '2026-06-01', source: 'web', order_number: 3, totals: { CUP: 150, USD: 5 }, items: [] },
      ],
    })
  })

  it('ordena por la moneda más usada, marca quién dejó de venir y cuenta las ventas sin cliente', async () => {
    renderPage()
    await screen.findByText('Ana Prueba')
    expect(names()).toEqual(['Beto Prueba', 'Ana Prueba', 'Caro Prueba'])
    expect(screen.getByRole('button', { name: /Dejaron de venir 1/ })).toBeInTheDocument()
    expect(screen.getByText(/2 ventas no tienen un cliente reconocible/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Falta su teléfono' })).toBeDisabled()

    await userEvent.click(screen.getByRole('button', { name: /Dejaron de venir/ }))
    await waitFor(() => expect(names()).toEqual(['Ana Prueba']))
    const link = screen.getByRole('link', { name: 'WhatsApp' })
    expect(link.href).toContain('https://wa.me/5350000001?text=')
    expect(decodeURIComponent(link.href)).toContain('te escribo de La Esquina. Hace tiempo que no te vemos')
  })

  it('la ficha explica el motivo, la deuda y sus compras', async () => {
    renderPage()
    await userEvent.click(await screen.findByRole('button', { name: 'Ver la ficha de Ana Prueba' }))
    const sheet = await screen.findByRole('dialog')
    expect(within(sheet).getByText('Suele comprar cada 10 días; lleva 55 días sin venir.')).toBeInTheDocument()
    expect(within(sheet).getByText(/Te debe/)).toBeInTheDocument()
    expect(await within(sheet).findByText(/venta #12/)).toBeInTheDocument()
    expect(within(sheet).getByText(/pedido #3/)).toBeInTheDocument()
    expect(within(sheet).getByText('También aparece como: Anita.')).toBeInTheDocument()
    expect(within(sheet).getByText('6 en 2 compras')).toBeInTheDocument()
    expect(within(sheet).queryByRole('button', { name: /Guardar en Contactos/ })).not.toBeInTheDocument()
  })

  it('quien solo compró por la web se puede guardar en Contactos', async () => {
    renderPage()
    await userEvent.click(await screen.findByRole('button', { name: 'Ver la ficha de Beto Prueba' }))
    await userEvent.click(await screen.findByRole('button', { name: /Guardar en Contactos/ }))
    expect(await screen.findByLabelText(/Nombre/)).toHaveValue('Beto Prueba')
    expect(screen.getByLabelText('Teléfono')).toHaveValue('+5350000002')
    await userEvent.click(screen.getByRole('button', { name: /^(Guardar|Crear)/ }))
    await waitFor(() => expect(createContact).toHaveBeenCalled())
    expect(createContact.mock.calls[0][0]).toMatchObject({ name: 'Beto Prueba', kind: 'cliente', phone: '+5350000002' })
  })

  it('quitar de la lista pide confirmación y avisa si también sale de Contactos', async () => {
    renderPage()
    await userEvent.click(await screen.findByRole('button', { name: 'Ver la ficha de Ana Prueba' }))
    await userEvent.click(await screen.findByRole('button', { name: /Quitar de la lista/ }))
    expect(await screen.findByText(/y también en Contactos/)).toBeInTheDocument()
    expect(hideCustomer).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: 'Quitar' }))
    await waitFor(() => expect(hideCustomer).toHaveBeenCalledWith({ customer: expect.objectContaining({ key: ana.key }), businessId: 'biz-1' }))
  })

  it('sin Élite invita y no consulta nada; un miembro no entra', () => {
    who.plan = 'premium'
    const { unmount } = renderPage()
    expect(screen.getByText('Clientes: plan Élite')).toBeInTheDocument()
    unmount()
    Object.assign(who, { plan: 'ultra', isOwner: false })
    renderPage()
    expect(screen.getByText(/Solo el propietario/)).toBeInTheDocument()
    expect(getCustomers).not.toHaveBeenCalled()
  })

  it('si el plan venció en la base, muestra la invitación en vez de un error', async () => {
    getCustomers.mockRejectedValue({ code: '42501', message: 'elite' })
    renderPage()
    expect(await screen.findByText('Clientes: plan Élite')).toBeInTheDocument()
  })

  it('si la función aún no existe en la base, avisa con calma', async () => {
    getCustomers.mockRejectedValue({ code: 'PGRST202', message: 'no function' })
    renderPage()
    expect(await screen.findByText(/aún no está activo/)).toBeInTheDocument()
  })

  it('sin ventas con cliente explica cómo se llena', async () => {
    getCustomers.mockResolvedValue({ business_name: null, customers: [], unassigned: 0, truncated: false })
    renderPage()
    expect(await screen.findByText(/Aparecerán solos cuando aceptes pedidos/)).toBeInTheDocument()
  })
})
