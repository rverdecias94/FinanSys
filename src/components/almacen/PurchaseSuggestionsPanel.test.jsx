import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

const getPurchaseSuggestions = vi.fn()
const savePurchaseCoverDays = vi.fn()
let plan = 'ultra'
let isOwner = true
let perms = []
vi.mock('@/services/almacen', () => ({
  getPurchaseSuggestions: (...a) => getPurchaseSuggestions(...a),
  savePurchaseCoverDays: (...a) => savePurchaseCoverDays(...a),
}))
vi.mock('@/services/notifications', () => ({ notify: { error: vi.fn() }, getSupabaseErrorMessage: (e) => e.message }))
vi.mock('@/context/SubscriptionContext', () => ({ useSubscription: () => ({ subscription: { plan_id: plan }, loading: false }) }))
vi.mock('@/context/BusinessContext', () => ({ useBusiness: () => ({ isOwner }) }))
vi.mock('@/context/PermissionContext', () => ({ usePermissions: () => ({ hasPermission: (p) => perms.includes(p) }) }))
vi.mock('@/context/CurrencyContext', () => ({ useCurrency: () => ({ formatCurrency: (n, c) => `${n} ${c}` }) }))
vi.mock('@/hooks/useIsMobile', () => ({ useIsMobile: () => false }))

import { PurchaseSuggestionsPanel } from './PurchaseSuggestionsPanel'

const row = (over) => ({
  product_id: 1, name: 'Refresco', stock: 10, min_stock: 3, stock_unit: 'box', currency: 'USD', avg_cost: 7, last_cost: 8,
  last_supplier: 'Sol', days_with_stock: 30, out_days: 12, qty_sold: 60, qty_internal: 0,
  period_from: '2026-11-27', period_to: '2026-12-26', ...over,
})
const PRODUCTS = [
  row(),
  row({ product_id: 2, name: 'Café', stock: 0, currency: 'CUP', out_days: 1, qty_sold: 2, last_cost: 100, last_supplier: null }),
  row({ product_id: 3, name: 'Sal', stock: 50, out_days: 0, qty_sold: 0 }),
]

function show(props = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter><PurchaseSuggestionsPanel userId="u1" businessId="u1" {...props} /></MemoryRouter>
    </QueryClientProvider>,
  )
}
const whatsappText = () => decodeURIComponent(screen.getByRole('link', { name: /WhatsApp/ }).getAttribute('href').split('text=')[1])

describe('PurchaseSuggestionsPanel', () => {
  beforeEach(() => {
    plan = 'ultra'; isOwner = true; perms = []
    getPurchaseSuggestions.mockReset().mockResolvedValue({ coverDays: 15, products: PRODUCTS })
    savePurchaseCoverDays.mockReset().mockResolvedValue()
  })

  it('Negocio ve la invitación y no se pide el cálculo', () => {
    plan = 'premium'
    show()
    expect(screen.getByRole('link', { name: /Ver Élite/ })).toHaveAttribute('href', '/cuenta/plan')
    expect(getPurchaseSuggestions).not.toHaveBeenCalled()
  })

  it('un miembro que no puede ver el plan no recibe la invitación', () => {
    plan = 'premium'; isOwner = false
    const { container } = show()
    expect(container).toBeEmptyDOMElement()
  })

  it('sin la migración no muestra nada', async () => {
    getPurchaseSuggestions.mockResolvedValue(null)
    const { container } = show()
    await waitFor(() => expect(container).toBeEmptyDOMElement())
  })

  it('recomienda, deja en blanco lo que no tiene datos y separa monedas', async () => {
    show()
    expect(await screen.findByLabelText('Cantidad a pedir de Refresco')).toHaveValue('20')
    const cafe = screen.getByLabelText('Cantidad a pedir de Café')
    expect(cafe).toHaveValue('')
    expect(screen.getByText('Decide tú la cantidad')).toBeInTheDocument()
    expect(screen.getByText(/1 producto con existencias aún no tiene datos/)).toBeInTheDocument()
    expect(screen.getByTestId('purchase-totals')).toHaveTextContent('160 USD')
    await userEvent.type(cafe, '3')
    expect(screen.getByTestId('purchase-totals')).toHaveTextContent('300 CUP160 USD')
    expect(whatsappText()).toContain('*Sin proveedor*\n• Café: 3 cajas')
    expect(whatsappText()).not.toMatch(/USD|CUP/)
  })

  it('una cantidad no válida bloquea el envío y dice cuál es', async () => {
    show()
    const input = await screen.findByLabelText('Cantidad a pedir de Refresco')
    await userEvent.clear(input)
    await userEvent.type(input, '2,5')
    expect(screen.getByText(/Corrige la cantidad de Refresco/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /WhatsApp/ })).toBeDisabled()
  })

  it('«Ya llegó» pasa solo los productos con cantidad', async () => {
    const onReceive = vi.fn()
    show({ onReceive })
    await screen.findByLabelText('Cantidad a pedir de Refresco')
    await userEvent.click(screen.getByRole('button', { name: /Ya llegó/ }))
    expect(onReceive).toHaveBeenCalledWith({ productIds: [1], partner: '' })
  })

  it('el titular cambia los días y se recalcula', async () => {
    show()
    await screen.findByLabelText('Cantidad a pedir de Refresco')
    await userEvent.click(screen.getByRole('radio', { name: '30 días' }))
    expect(savePurchaseCoverDays).toHaveBeenCalledWith(30, 'u1', 'u1')
    await waitFor(() => expect(screen.getByLabelText('Cantidad a pedir de Refresco')).toHaveValue('50'))
  })

  it('si no se pueden guardar los días, vuelve a los anteriores', async () => {
    savePurchaseCoverDays.mockRejectedValue(new Error('no'))
    show()
    await screen.findByLabelText('Cantidad a pedir de Refresco')
    await userEvent.click(screen.getByRole('radio', { name: '30 días' }))
    await waitFor(() => expect(screen.getByRole('radio', { name: '15 días' })).toBeChecked())
    expect(screen.getByLabelText('Cantidad a pedir de Refresco')).toHaveValue('20')
  })

  it('el equipo ve los días pero no los cambia', async () => {
    isOwner = false
    show()
    expect(await screen.findByText(/lo elige el titular/)).toBeInTheDocument()
    expect(screen.queryByRole('radio')).toBeNull()
  })

  it('cuando todo alcanza lo dice', async () => {
    getPurchaseSuggestions.mockResolvedValue({ coverDays: 7, products: [row({ stock: 50 })] })
    show()
    expect(await screen.findByText(/alcanza para 7 días/)).toBeInTheDocument()
  })
})
