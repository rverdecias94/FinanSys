import { describe, it, expect, vi, beforeAll } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

const signOut = vi.hoisted(() => vi.fn())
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

describe('SidebarLayout · Cerrar sesión', () => {
  beforeAll(() => {
    window.matchMedia = (q) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })
  })

  it('cierra solo este dispositivo (sidebar, riel y header móvil)', () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter><SidebarLayout /></MemoryRouter>
      </QueryClientProvider>,
    )
    const buttons = screen.getAllByRole('button', { name: 'Cerrar sesión' })
    buttons.forEach((b) => fireEvent.click(b))
    expect(signOut.mock.calls).toEqual(buttons.map(() => [{ scope: 'local' }]))
  })
})
