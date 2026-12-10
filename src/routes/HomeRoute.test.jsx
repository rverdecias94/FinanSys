import { describe, it, expect, vi } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { render, screen } from '@testing-library/react'
import HomeRoute from './HomeRoute'

let perms = { isOwner: false, loading: false, codes: [] }
vi.mock('@/context/PermissionContext', () => ({
  usePermissions: () => ({
    isOwner: perms.isOwner,
    loading: perms.loading,
    hasPermission: (c) => perms.isOwner || perms.codes.includes(c),
  }),
}))

function renderHome() {
  return render(
    <MemoryRouter initialEntries={['/']}>
      <Routes>
        <Route path="/" element={<HomeRoute><p>Panel</p></HomeRoute>} />
        <Route path="/mostrador" element={<p>Mostrador</p>} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('HomeRoute', () => {
  it('Cajero (solo pos.use) va al Mostrador', () => {
    perms = { isOwner: false, loading: false, codes: ['pos.use'] }
    renderHome()
    expect(screen.getByText('Mostrador')).toBeInTheDocument()
  })

  it('titular y miembros con panel ven el Panel General', () => {
    perms = { isOwner: true, loading: false, codes: [] }
    renderHome()
    expect(screen.getByText('Panel')).toBeInTheDocument()
  })

  it('miembro con pos.use y dashboard.view se queda en el panel', () => {
    perms = { isOwner: false, loading: false, codes: ['pos.use', 'dashboard.view'] }
    renderHome()
    expect(screen.getByText('Panel')).toBeInTheDocument()
  })

  it('no decide mientras cargan los permisos', () => {
    perms = { isOwner: false, loading: true, codes: ['pos.use'] }
    renderHome()
    expect(screen.getByText('Panel')).toBeInTheDocument()
  })
})
