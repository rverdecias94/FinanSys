import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useSession } from '@/hooks/useSession'
import { useSubscription } from '@/context/SubscriptionContext'
import { useBusiness } from '@/context/BusinessContext'
import { useAccountStatus } from '@/hooks/useAccountStatus'
import {
  getPaymentContact,
  getPendingPlanRequest,
  requestPlanChange,
} from '@/services/planRequests'
import { isSystemAdmin } from '@/services/permissions'
import { getBusinessSettings } from '@/services/businessSettings'
import PagoAtrasado from './PagoAtrasado'

const navigate = vi.fn()
vi.mock('react-router-dom', () => ({ useNavigate: () => navigate }))
vi.mock('@/hooks/useSession', () => ({ useSession: vi.fn() }))
vi.mock('@/context/SubscriptionContext', () => ({ useSubscription: vi.fn() }))
vi.mock('@/context/BusinessContext', () => ({ useBusiness: vi.fn() }))
vi.mock('@/hooks/useAccountStatus', () => ({ useAccountStatus: vi.fn() }))
vi.mock('@/config/supabase', () => ({ supabase: { auth: { signOut: vi.fn() } } }))
vi.mock('@/components/BrandLogo', () => ({ default: () => null }))
vi.mock('@/components/config/DowngradeToFreeDialog', () => ({ DowngradeToFreeDialog: () => null }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/services/businessSettings', () => ({ getBusinessSettings: vi.fn() }))
vi.mock('@/services/planRequests', () => ({
  getPendingPlanRequest: vi.fn(),
  getPaymentContact: vi.fn(),
  requestPlanChange: vi.fn(),
  cancelMyPendingPlanChangeRequest: vi.fn(),
}))
vi.mock('@/services/permissions', () => ({ isSystemAdmin: vi.fn() }))

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <PagoAtrasado />
    </QueryClientProvider>
  )
}

const pending = {
  id: 'ab12cd34-0000-0000-0000-000000000000',
  requested_plan_id: 'premium',
  current_plan_id: 'premium',
  billing_cycle: 'monthly',
  requested_amount: 10,
  payment_method: 'transferencia',
  contact_name: 'Ana',
  contact_phone: '+5355551234',
  created_at: '2026-12-01T10:00:00Z',
}

describe('PagoAtrasado — solicitud de pago', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useSession.mockReturnValue({ session: { user: { id: 'owner-1' } }, loading: false })
    useSubscription.mockReturnValue({
      paymentState: 'blocked',
      loading: false,
      refreshSubscription: vi.fn(),
      subscription: { plan_id: 'premium', billing_cycle: 'monthly' },
      pricing: { premium: { monthly: 10, annual: 96 } },
    })
    useBusiness.mockReturnValue({ isOwner: true, businessId: 'owner-1' })
    useAccountStatus.mockReturnValue('active')
    isSystemAdmin.mockResolvedValue(false)
    getPaymentContact.mockResolvedValue({ whatsapp: '5355500000' })
    getBusinessSettings.mockResolvedValue({ company: { tradeName: 'Cafetería La Esquina' } })
  })

  afterEach(() => cleanup())

  it('sin solicitud: muestra "Solicitar renovación" junto a Plan Inicial y Cerrar sesión', async () => {
    getPendingPlanRequest.mockResolvedValue(null)
    renderPage()
    expect(await screen.findByRole('button', { name: /Solicitar renovación/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Cambiar a Plan Inicial/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Cerrar sesión/i })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /WhatsApp/i })).toBeNull()
  })

  it('envía la solicitud de renovación del plan actual', async () => {
    getPendingPlanRequest.mockResolvedValueOnce(null).mockResolvedValue(pending)
    requestPlanChange.mockResolvedValue({ request_id: pending.id, status: 'pending', is_renewal: true })
    renderPage()

    fireEvent.click(await screen.findByRole('button', { name: /Solicitar renovación/i }))
    fireEvent.change(screen.getByLabelText('Tu nombre'), { target: { value: 'Ana' } })
    fireEvent.change(screen.getByLabelText('Teléfono o WhatsApp'), { target: { value: '+5355551234' } })
    fireEvent.click(screen.getByRole('button', { name: /Enviar solicitud/i }))

    await waitFor(() =>
      expect(requestPlanChange).toHaveBeenCalledWith({
        targetPlanId: 'premium',
        billingCycle: 'monthly',
        contactName: 'Ana',
        contactPhone: '+5355551234',
        paymentMethod: 'transferencia',
      })
    )
    expect(await screen.findByTestId('pending-payment-request')).toBeInTheDocument()
  })

  it('valida nombre y teléfono antes de enviar', async () => {
    getPendingPlanRequest.mockResolvedValue(null)
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: /Solicitar renovación/i }))
    fireEvent.click(screen.getByRole('button', { name: /Enviar solicitud/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Indica tu nombre')
    expect(requestPlanChange).not.toHaveBeenCalled()
  })

  it('con solicitud pendiente: muestra el estado y el enlace de WhatsApp al admin', async () => {
    getPendingPlanRequest.mockResolvedValue(pending)
    renderPage()

    const link = await screen.findByRole('link', { name: /Enviar por WhatsApp/i })
    await waitFor(() => expect(link.getAttribute('href')).toContain('Cafeter%C3%ADa%20La%20Esquina'))
    const href = link.getAttribute('href')
    expect(href.startsWith('https://wa.me/5355500000?text=')).toBe(true)
    const text = decodeURIComponent(href.split('?text=')[1])
    expect(text).toContain('Quiero renovar el Plan Negocio (mensual): 10.00 USD.')
    expect(text).toContain('Solicitud: #AB12CD34')
    expect(link).toHaveAttribute('target', '_blank')
    expect(screen.getByTestId('pending-payment-request')).toHaveTextContent('Pendiente de revisión')
    expect(screen.queryByRole('button', { name: /Solicitar renovación/i })).toBeNull()
  })

  it('un miembro no ve el flujo de solicitud', async () => {
    useBusiness.mockReturnValue({ isOwner: false, businessId: 'owner-1' })
    getPendingPlanRequest.mockResolvedValue(null)
    renderPage()
    expect(await screen.findByText('Pago del negocio pendiente')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Solicitar renovación/i })).toBeNull()
    expect(getPendingPlanRequest).not.toHaveBeenCalled()
  })
})
