import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { SidebarPlanCard } from './SidebarPlanCard'

const renderCard = (props) =>
  render(
    <MemoryRouter>
      <SidebarPlanCard {...props} />
    </MemoryRouter>,
  )

describe('SidebarPlanCard', () => {
  it('Élite: sin pastilla de mejora, enlaza a Mi plan', () => {
    renderCard({ planId: 'ultra', isOwner: true })
    expect(screen.queryByText('Mejorar')).toBeNull()
    expect(screen.getByRole('link', { name: /Plan Élite/ })).toHaveAttribute('href', '/cuenta/plan')
    expect(screen.getByText('Propietario')).toBeInTheDocument()
  })
  it('Negocio: ofrece subir a Élite', () => {
    renderCard({ planId: 'premium', isOwner: true })
    expect(screen.getByText('Mejorar')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Mejorar a Élite/ })).toBeInTheDocument()
  })
  it('Inicial: ofrece mejorar', () => {
    renderCard({ planId: 'free', isOwner: true })
    expect(screen.getByText('Plan Inicial')).toBeInTheDocument()
    expect(screen.getByText('Mejorar')).toBeInTheDocument()
  })
  it('Miembro: muestra su rol, sin enlace ni mejora', () => {
    renderCard({ planId: 'premium', isOwner: false, roleName: 'Cajero' })
    expect(screen.getByText('Cajero')).toBeInTheDocument()
    expect(screen.queryByRole('link')).toBeNull()
    expect(screen.queryByText('Mejorar')).toBeNull()
  })
})
