import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'

// Simula OFFLINE: cualquier consulta a supabase (thenable) rechaza al hacer await.
vi.mock('@/config/supabase', () => {
  const makeThenable = () => {
    const b = {}
    const methods = ['select', 'eq', 'neq', 'gte', 'lt', 'order', 'single', 'maybeSingle', 'insert', 'update', 'delete', 'upsert']
    methods.forEach((m) => { b[m] = () => b })
    b.then = (_resolve, reject) => { reject(new Error('offline')) }
    return b
  }
  return {
    supabase: {
      from: () => makeThenable(),
      rpc: () => Promise.reject(new Error('offline')),
      auth: { onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) },
    },
  }
})

// IMPORTANTE: devolver SIEMPRE la MISMA referencia de session/business. El efecto de
// SubscriptionProvider depende de `[session, businessId, businessLoading]`; si el mock
// crea un objeto `session` nuevo en cada render, esa dependencia cambia en cada render
// → el efecto se re-ejecuta → setState → re-render → bucle infinito → el worker agota el
// heap (OOM). En producción `session` viene de useState (referencia estable), así que
// fijar la referencia aquí reproduce el comportamiento real, no lo enmascara.
const SESSION = { session: { user: { id: 'u1' } }, loading: false }
vi.mock('@/hooks/useSession', () => ({
  useSession: () => SESSION,
}))
const BUSINESS = { businessId: 'u1', isOwner: true, loading: false }
vi.mock('@/context/BusinessContext', () => ({
  useBusiness: () => BUSINESS,
}))
vi.mock('@/services/planRequests', () => ({
  getPendingPlanRequest: vi.fn().mockResolvedValue(null),
  cancelMyPendingPlanChangeRequest: vi.fn(),
  requestPlanChange: vi.fn(),
}))
vi.mock('@/services/auditLogger', () => ({ logAction: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() } }))

import { SubscriptionProvider, useSubscription } from './SubscriptionContext'
import { writeLocalCache } from '@/offline/localCache'

function Probe() {
  const { getPlanType, loading } = useSubscription()
  return <div>plan:{loading ? 'loading' : getPlanType()}</div>
}

describe('SubscriptionContext (offline)', () => {
  beforeEach(() => localStorage.clear())

  it('mantiene Premium guardado cuando el fetch falla (offline)', async () => {
    writeLocalCache('subscription:u1', { plan_id: 'premium', status: 'active' })
    render(<SubscriptionProvider><Probe /></SubscriptionProvider>)
    await waitFor(() => expect(screen.getByText('plan:premium')).toBeInTheDocument())
  })

  it('cae a free si el fetch falla y no hay nada cacheado', async () => {
    render(<SubscriptionProvider><Probe /></SubscriptionProvider>)
    await waitFor(() => expect(screen.getByText('plan:free')).toBeInTheDocument())
  })
})
