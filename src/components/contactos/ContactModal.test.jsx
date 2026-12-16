import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { ContactModal } from './ContactModal'

const setup = (props = {}) => {
  const onSubmit = vi.fn()
  render(<ContactModal open onOpenChange={() => {}} onSubmit={onSubmit} {...props} />)
  return { onSubmit }
}

describe('ContactModal', () => {
  it('marca con asterisco solo nombre y tipo', () => {
    setup()
    expect(screen.getByText('Nombre').parentElement.textContent).toContain('*')
    expect(screen.getByText('Tipo').parentElement.textContent).toContain('*')
    expect(screen.getByText('Teléfono').parentElement.textContent).not.toContain('*')
    expect(screen.getByText('Correo').parentElement.textContent).not.toContain('*')
  })

  it('sin nombre muestra mensaje en el campo y no guarda', () => {
    const { onSubmit } = setup()
    fireEvent.click(screen.getByRole('button', { name: 'Crear' }))
    expect(screen.getByText('Escribe el nombre del contacto')).toBeTruthy()
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('guarda con solo el nombre (teléfono y correo vacíos)', () => {
    const { onSubmit } = setup()
    fireEvent.change(screen.getByLabelText(/Nombre/), { target: { value: 'Ana' } })
    fireEvent.click(screen.getByRole('button', { name: 'Crear' }))
    expect(onSubmit).toHaveBeenCalledTimes(1)
    expect(onSubmit.mock.calls[0][0]).toMatchObject({ name: 'Ana', kind: 'cliente', phone: '', email: '' })
  })

  it('web, dirección y notas están plegados y se abren con «Más opciones»', () => {
    setup()
    expect(screen.queryByLabelText('Dirección')).toBeNull()
    const btn = screen.getByRole('button', { name: /Más opciones/ })
    expect(btn.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(btn)
    expect(screen.getByLabelText('Dirección')).toBeTruthy()
    expect(screen.getByLabelText('Notas')).toBeTruthy()
  })

  it('al editar un contacto con dirección, la sección ya viene abierta', () => {
    setup({ contact: { name: 'Beto', kind: 'proveedor', address: 'Calle 1' } })
    expect(screen.getByLabelText('Dirección').value).toBe('Calle 1')
  })

  it('un error en un campo plegado abre la sección', () => {
    setup()
    fireEvent.change(screen.getByLabelText(/Nombre/), { target: { value: 'Ana' } })
    fireEvent.click(screen.getByRole('button', { name: /Más opciones/ }))
    fireEvent.change(screen.getByLabelText('Sitio web'), { target: { value: 'hola' } })
    fireEvent.click(screen.getByRole('button', { name: /Menos opciones/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Crear' }))
    expect(screen.getByLabelText('Sitio web')).toBeTruthy()
  })
})
