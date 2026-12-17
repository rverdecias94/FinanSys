import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

const hookState = { issues: [], canConfirm: true, confirm: vi.fn(), confirming: false }
vi.mock('@/hooks/useConfigReview', () => ({ useConfigReview: () => hookState }))
const biz = { businessId: 'b1', isOwner: true }
vi.mock('@/context/BusinessContext', () => ({ useBusiness: () => biz }))
const perms = { hasPermission: () => true }
vi.mock('@/context/PermissionContext', () => ({ usePermissions: () => perms }))

import { MostradorCajaNotice, ConfigReviewCard } from './ConfigReview'

const mostradorIssue = {
  id: 'mostrador-inherited', title: 'El Mostrador no tiene caja propia',
  lines: ['Tus cobros del Mostrador en CUP entran en Caja Tienda CUP, la misma caja de la tienda web.'],
  to: '/sitio-web?tab=settings&open=cajas', actionLabel: 'Elegir otra caja', acks: { 'mostrador:cash:CUP': '2' },
}
const wrap = (ui) => render(<MemoryRouter>{ui}</MemoryRouter>)

beforeEach(() => {
  sessionStorage.clear()
  hookState.issues = []
  hookState.canConfirm = true
  hookState.confirm = vi.fn()
  perms.hasPermission = () => true
  biz.isOwner = true
})

describe('MostradorCajaNotice', () => {
  it('no pinta nada sin avisos', () => {
    const { container } = wrap(<MostradorCajaNotice accounts={[]} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('titular: pregunta, confirma y ofrece elegir otra caja', () => {
    hookState.issues = [mostradorIssue]
    wrap(<MostradorCajaNotice accounts={[]} />)
    expect(screen.getByText(/entran en Caja Tienda CUP/)).toBeInTheDocument()
    expect(screen.getByText('¿Es correcto?')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Elegir otra caja' })).toHaveAttribute('href', mostradorIssue.to)
    fireEvent.click(screen.getByRole('button', { name: /Sí, es correcto/ }))
    expect(hookState.confirm).toHaveBeenCalledWith(mostradorIssue)
  })

  it('«Más tarde» lo oculta y queda recordado en la sesión', () => {
    hookState.issues = [mostradorIssue]
    const { unmount } = wrap(<MostradorCajaNotice accounts={[]} />)
    fireEvent.click(screen.getByRole('button', { name: 'Más tarde' }))
    expect(screen.queryByText(/entran en Caja Tienda CUP/)).not.toBeInTheDocument()
    unmount()
    wrap(<MostradorCajaNotice accounts={[]} />)
    expect(screen.queryByText(/entran en Caja Tienda CUP/)).not.toBeInTheDocument()
  })

  it('cajero: solo informativo, sin acciones de configuración', () => {
    hookState.issues = [mostradorIssue]
    hookState.canConfirm = false
    wrap(<MostradorCajaNotice accounts={[]} />)
    expect(screen.getByText(/entran en Caja Tienda CUP/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Sí, es correcto/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Elegir otra caja' })).not.toBeInTheDocument()
    expect(screen.queryByText('¿Es correcto?')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Más tarde' })).toBeInTheDocument()
  })
})

describe('ConfigReviewCard', () => {
  it('invisible si no hay nada que revisar', () => {
    const { container } = wrap(<ConfigReviewCard />)
    expect(container).toBeEmptyDOMElement()
  })

  it('lista avisos con enlace y «Está bien así»', () => {
    hookState.issues = [mostradorIssue]
    wrap(<ConfigReviewCard />)
    expect(screen.getByText('Revisión de tu configuración')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Elegir otra caja' })).toHaveAttribute('href', mostradorIssue.to)
    fireEvent.click(screen.getByRole('button', { name: 'Está bien así' }))
    expect(hookState.confirm).toHaveBeenCalledWith(mostradorIssue)
  })

  it('sin permiso de configuración no se muestra', () => {
    hookState.issues = [mostradorIssue]
    biz.isOwner = false
    perms.hasPermission = () => false
    const { container } = wrap(<ConfigReviewCard />)
    expect(container).toBeEmptyDOMElement()
  })

  it('con config.view pero sin poder escribir: enlace sí, «Está bien así» no', () => {
    hookState.issues = [mostradorIssue]
    hookState.canConfirm = false
    biz.isOwner = false
    wrap(<ConfigReviewCard />)
    expect(screen.getByRole('link', { name: 'Elegir otra caja' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Está bien así' })).not.toBeInTheDocument()
  })
})
