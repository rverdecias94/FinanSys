import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

const perms = { isOwner: false, codes: [], loading: false }
vi.mock('@/context/PermissionContext', () => ({
  usePermissions: () => ({
    isOwner: perms.isOwner,
    loading: perms.loading,
    hasPermission: (c) => perms.isOwner || perms.codes.includes(c),
  }),
}))
vi.mock('@/context/BusinessContext', () => ({ useBusiness: () => ({ businessId: 'biz-1' }) }))
vi.mock('@/components/tienda/StoreStatsPanel', () => ({
  default: ({ isOwner }) => <div>panel-sitio owner={String(isOwner)}</div>,
}))
vi.mock('@/components/mostrador/PosStatsPanel', () => ({ default: () => <div>panel-mostrador</div> }))

import EstadisticasPage from './EstadisticasPage'

function renderAt(url = '/estadisticas') {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route path="/estadisticas" element={<EstadisticasPage />} />
        <Route path="/" element={<div>inicio</div>} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('EstadisticasPage', () => {
  beforeEach(() => { Object.assign(perms, { isOwner: false, codes: [], loading: false }) })

  it('el titular ve las dos pestañas y puede cambiar a Mostrador', async () => {
    perms.isOwner = true
    renderAt()
    expect(screen.getByText(/panel-sitio owner=true/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('tab', { name: /Mostrador/ }))
    expect(await screen.findByText('panel-mostrador')).toBeInTheDocument()
  })

  it('un administrador (team.manage + finanzas.view) ve las dos y Sitio Web va por la función segura', () => {
    perms.codes = ['team.manage', 'finanzas.view']
    renderAt()
    expect(screen.getAllByRole('tab')).toHaveLength(2)
    expect(screen.getByText(/panel-sitio owner=false/)).toBeInTheDocument()
  })

  it('team.manage sin finanzas.view: solo Sitio Web, sin barra de pestañas', () => {
    perms.codes = ['team.manage']
    renderAt('/estadisticas?tab=pos')
    expect(screen.queryAllByRole('tab')).toHaveLength(0)
    expect(screen.getByText(/panel-sitio/)).toBeInTheDocument()
    expect(screen.queryByText('panel-mostrador')).not.toBeInTheDocument()
  })

  it('sin team.manage redirige al inicio', () => {
    perms.codes = ['finanzas.view', 'pos.use']
    renderAt()
    expect(screen.getByText('inicio')).toBeInTheDocument()
  })
})
