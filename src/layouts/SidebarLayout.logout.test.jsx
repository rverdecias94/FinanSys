import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest'
import { render, screen, fireEvent, act } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

const signOut = vi.hoisted(() => vi.fn(() => Promise.resolve({ error: null })))
const guard = vi.hoisted(() => ({ current: null }))
vi.mock('@/hooks/useSessionGuard', () => ({ useSessionGuard: () => guard.current }))
vi.mock('@/services/sessions', () => ({
  getSecuritySettings: () => Promise.resolve({ cap: null, inactivity_minutes: 1 }),
}))
vi.mock('@/config/supabase', () => ({ supabase: { auth: { signOut } } }))
vi.mock('@/hooks/useSession', () => ({ useSession: () => ({ session: null }) }))
vi.mock('@/context/BusinessContext', () => ({ useBusiness: () => ({ isOwner: true }) }))
vi.mock('@/context/SubscriptionContext', () => ({ useSubscription: () => ({ subscription: { plan_id: 'free' } }) }))
vi.mock('@/context/PermissionContext', () => ({ usePermissions: () => ({ hasPermission: () => false, loading: false }) }))
vi.mock('@/context/NotificationsContext', () => ({
  NotificationsProvider: ({ children }) => children,
  useNotifications: () => ({ available: false, loading: false, unreadCount: 0, setPanelOpen: () => {} }),
}))
vi.mock('@/context/FxGateContext', () => ({ FxGateProvider: ({ children }) => children }))
vi.mock('@/hooks/useRepairRecurringPostings', () => ({ useRepairRecurringPostings: () => {} }))
vi.mock('@/hooks/useEnsureMonthlyPeriodLock', () => ({ useEnsureMonthlyPeriodLock: () => {} }))
vi.mock('@/hooks/useRecurringReminders', () => ({ useRecurringReminders: () => ({}) }))
vi.mock('@/hooks/usePlanCycleNotification', () => ({ usePlanCycleNotification: () => {} }))
vi.mock('@/hooks/useDeepLinkScroll', () => ({ useDeepLinkScroll: () => {} }))
vi.mock('@/components/finanzas/RecurringReminderAlert', () => ({ RecurringReminderAlert: () => null }))
vi.mock('@/components/SubscriptionGuard', () => ({ default: () => null }))
vi.mock('@/components/common/OfflineBanner', () => ({ OfflineBanner: () => null }))
vi.mock('@/components/common/PaymentReminderBanner', () => ({ PaymentReminderBanner: () => null }))
vi.mock('@/components/auth/AccountGate', () => ({ AccountGate: () => null }))
vi.mock('@/components/auth/LegalConsentGate', () => ({ LegalConsentGate: () => null }))
vi.mock('@/components/onboarding/OnboardingWizard', () => ({ OnboardingWizard: () => null }))
vi.mock('@/components/notifications/NotificationBell', () => ({ NotificationBell: () => null }))
vi.mock('@/components/navigation/MobileBottomNav', () => ({ MobileBottomNav: () => null }))
vi.mock('@/components/navigation/ThemeToggle', () => ({ ThemeToggle: () => null, useThemeScopeSync: () => {} }))
vi.mock('@/components/BrandLogo', () => ({ default: () => null }))

import SidebarLayout from './SidebarLayout'
import { closeSettled } from '@/offline/closeSession'

const free = { blocked: null, closing: null }

const renderLayout = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter><SidebarLayout /></MemoryRouter>
    </QueryClientProvider>,
  )

describe('SidebarLayout · sesión', () => {
  beforeAll(() => {
    window.matchMedia = (q) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })
  })
  beforeEach(() => {
    guard.current = free
    signOut.mockClear()
  })

  it('cierra solo este dispositivo (sidebar, riel y header móvil)', async () => {
    renderLayout()
    const buttons = screen.getAllByRole('button', { name: 'Cerrar sesión' })
    for (const button of buttons) {
      fireEvent.click(button)
      await act(() => closeSettled())
    }
    expect(signOut.mock.calls).toEqual(buttons.map(() => [{ scope: 'local' }]))
  })

  it('con el tope lleno pinta la pantalla de dispositivos en lugar de la app', () => {
    guard.current = {
      ...free,
      blocked: { cap: 1, sessions: [{ id: 'a', device_label: 'Teléfono' }], inactivityMinutes: 30 },
    }
    renderLayout()
    expect(screen.getByRole('button', { name: /Cerrar esta y entrar/ })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Cerrar sesión' })).toBeNull()
  })

  it('mientras sale de una sesión cerrada no deja usar la app y permite reintentar', () => {
    const retryClose = vi.fn()
    guard.current = { ...free, closing: { failed: true }, retryClose }
    renderLayout()
    expect(screen.queryByRole('button', { name: 'Cerrar sesión' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
    expect(retryClose).toHaveBeenCalled()
  })

  it('avisa por inactividad con los minutos configurados', async () => {
    vi.useFakeTimers()
    try {
      renderLayout()
      await act(async () => {}) // llegan los minutos configurados
      await act(() => vi.advanceTimersByTimeAsync(60_000))
      expect(screen.getByRole('alertdialog', { name: '¿Sigues ahí?' })).toBeTruthy()
    } finally {
      vi.useRealTimers()
    }
  })
})
