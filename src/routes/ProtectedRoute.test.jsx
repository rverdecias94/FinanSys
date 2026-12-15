import { describe, it, expect, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { render, screen } from '@testing-library/react'
import { toast } from 'sonner'
import ProtectedRoute from './ProtectedRoute'

vi.mock('sonner', () => ({ toast: { error: vi.fn() } }))

const perms = vi.hoisted(() => ({ isOwner: true, allowed: [] }))

vi.mock('@/hooks/useSession', () => ({
  useSession: () => ({ session: { user: { id: 'u1' } }, loading: false })
}))

vi.mock('@/context/PermissionContext', () => ({
  usePermissions: () => ({ hasPermission: (c) => perms.allowed.includes(c), loading: false, isOwner: perms.isOwner })
}))

vi.mock('@/context/BusinessContext', () => ({
  useBusiness: () => ({ loading: false })
}))

vi.mock('@/services/permissions', () => ({
  isSystemAdmin: vi.fn().mockResolvedValue(false)
}))

function wrap(ui, initialEntries) {
  const qc = new QueryClient({
    defaultOptions: {
      queries: { retry: false }
    }
  })

  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={initialEntries}>{ui}</MemoryRouter>
    </QueryClientProvider>
  )
}

describe('ProtectedRoute systemAdminOnly', () => {
  it('redirects to / when not system admin', async () => {
    wrap(
      <Routes>
        <Route path="/" element={<div>HOME</div>} />
        <Route element={<ProtectedRoute systemAdminOnly />}>
          <Route path="/admin/planes" element={<div>ADMIN</div>} />
        </Route>
      </Routes>,
      ['/admin/planes']
    )

    expect(await screen.findByText('HOME')).toBeInTheDocument()
  })
})


describe('ProtectedRoute sin permiso', () => {
  const tree = (
    <Routes>
      <Route path="/" element={<div>HOME</div>} />
      <Route element={<ProtectedRoute requiredPermission="logs.view" />}>
        <Route path="/logs" element={<div>LOGS</div>} />
      </Route>
    </Routes>
  )

  it('avisa con un toast y redirige al inicio, sin bucle', async () => {
    perms.isOwner = false
    perms.allowed = []
    toast.error.mockClear()
    wrap(tree, ['/logs'])
    expect(await screen.findByText('HOME')).toBeInTheDocument()
    expect(toast.error).toHaveBeenCalledTimes(1)
    expect(toast.error.mock.calls[0][0]).toBe('No tienes acceso a esa sección')
  })

  it('con permiso entra sin toast', async () => {
    perms.isOwner = false
    perms.allowed = ['logs.view']
    toast.error.mockClear()
    wrap(tree, ['/logs'])
    expect(await screen.findByText('LOGS')).toBeInTheDocument()
    expect(toast.error).not.toHaveBeenCalled()
  })
})
