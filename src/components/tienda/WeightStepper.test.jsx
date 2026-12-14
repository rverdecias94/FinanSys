import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import WeightStepper from './WeightStepper'

function setup(props = {}) {
  const onChange = vi.fn()
  render(<WeightStepper quantity={1} max={12.5} unit="kg" ariaName="Arroz" onChange={onChange} {...props} />)
  return { onChange, input: screen.getByLabelText('Cantidad de Arroz en kg') }
}

describe('WeightStepper (tienda)', () => {
  it('+ y − avanzan de medio en medio', async () => {
    const { onChange } = setup()
    await userEvent.click(screen.getByRole('button', { name: /Añadir medio kg/ }))
    expect(onChange).toHaveBeenLastCalledWith(1.5)
    await userEvent.click(screen.getByRole('button', { name: /Quitar medio kg/ }))
    expect(onChange).toHaveBeenLastCalledWith(0.5)
  })

  it('− desde 0.5 quita el producto (0) y + se desactiva al tope', async () => {
    const { onChange } = setup({ quantity: 0.5 })
    await userEvent.click(screen.getByRole('button', { name: /Quitar medio kg/ }))
    expect(onChange).toHaveBeenLastCalledWith(0)
  })

  it('al tope el + está desactivado', () => {
    setup({ quantity: 12.5 })
    expect(screen.getByRole('button', { name: /Máximo disponible de Arroz/ })).toBeDisabled()
  })

  it('se puede teclear con coma y se confirma al salir del campo', async () => {
    const { onChange, input } = setup()
    await userEvent.clear(input)
    await userEvent.type(input, '0,730')
    await userEvent.tab()
    expect(onChange).toHaveBeenCalledWith(0.73)
  })

  it('Enter confirma y un valor mayor al disponible se recorta al tope', async () => {
    const { onChange, input } = setup()
    await userEvent.clear(input)
    await userEvent.type(input, '50{Enter}')
    expect(onChange).toHaveBeenCalledWith(12.5)
  })

  it('Enter en el campo no sube al contenedor (la tarjeta abre el detalle con Enter)', async () => {
    const onKeyDown = vi.fn()
    const onChange = vi.fn()
    render(
      <div onKeyDown={onKeyDown}>
        <WeightStepper quantity={1} max={12.5} unit="kg" ariaName="Arroz" onChange={onChange} />
      </div>,
    )
    const input = screen.getByLabelText('Cantidad de Arroz en kg')
    await userEvent.clear(input)
    await userEvent.type(input, '2{Enter}')
    expect(onChange).toHaveBeenCalledWith(2)
    expect(onKeyDown).not.toHaveBeenCalled()
  })

  it('un valor no válido vuelve al anterior sin avisar al carrito', async () => {
    const { onChange, input } = setup({ quantity: 2 })
    await userEvent.clear(input)
    await userEvent.type(input, 'abc')
    await userEvent.tab()
    expect(onChange).not.toHaveBeenCalled()
    expect(input).toHaveValue('2')
  })

  it('escribir 0 quita el producto', async () => {
    const { onChange, input } = setup({ quantity: 2 })
    await userEvent.clear(input)
    await userEvent.type(input, '0')
    await userEvent.tab()
    expect(onChange).toHaveBeenCalledWith(0)
  })
})
