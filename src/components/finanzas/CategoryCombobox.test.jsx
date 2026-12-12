import { describe, it, expect, vi, beforeAll } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { CategoryCombobox } from './CategoryCombobox'

// Radix Popover + cmdk usan APIs del navegador que jsdom no implementa.
beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn()
  Element.prototype.hasPointerCapture = vi.fn()
  Element.prototype.setPointerCapture = vi.fn()
  Element.prototype.releasePointerCapture = vi.fn()
  if (!global.ResizeObserver) {
    global.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  }
})

const OPTIONS = ['Nómina', 'Alquiler', 'Internet']

describe('CategoryCombobox', () => {
  it('muestra el placeholder cuando no hay valor y la etiqueta cuando lo hay', () => {
    const { rerender } = render(
      <CategoryCombobox value="" onChange={() => {}} options={OPTIONS} placeholder="Elige categoría" />,
    )
    expect(screen.getByRole('combobox')).toHaveTextContent('Elige categoría')

    rerender(
      <CategoryCombobox value="Alquiler" onChange={() => {}} options={OPTIONS} placeholder="Elige categoría" />,
    )
    expect(screen.getByRole('combobox')).toHaveTextContent('Alquiler')
  })

  it('al escribir filtra (insensible a acentos) y seleccionar llama onChange con el value', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<CategoryCombobox value="" onChange={onChange} options={OPTIONS} />)

    await user.click(screen.getByRole('combobox'))
    // Todas las opciones visibles al abrir.
    expect(await screen.findByRole('option', { name: 'Nómina' })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: 'Alquiler' })).toBeInTheDocument()

    // Escribir "nomina" (sin tilde) filtra a solo "Nómina".
    await user.type(screen.getByPlaceholderText('Buscar categoría…'), 'nomina')
    expect(await screen.findByRole('option', { name: 'Nómina' })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: 'Alquiler' })).not.toBeInTheDocument()
    expect(screen.queryByRole('option', { name: 'Internet' })).not.toBeInTheDocument()

    await user.click(screen.getByRole('option', { name: 'Nómina' }))
    expect(onChange).toHaveBeenCalledWith('Nómina')
  })

  it('mapea value→label cuando options son objetos (p. ej. opción "todas")', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(
      <CategoryCombobox
        value="all"
        onChange={onChange}
        options={[{ value: 'all', label: 'Todas las categorías' }, 'Nómina']}
      />,
    )
    expect(screen.getByRole('combobox')).toHaveTextContent('Todas las categorías')

    await user.click(screen.getByRole('combobox'))
    await user.click(await screen.findByRole('option', { name: 'Nómina' }))
    expect(onChange).toHaveBeenCalledWith('Nómina')
  })
})
