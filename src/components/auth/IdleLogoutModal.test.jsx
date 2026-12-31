import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'

import { IdleLogoutModal } from './IdleLogoutModal'

const setup = (props = {}) => {
  const onStay = vi.fn()
  const onLeave = vi.fn()
  render(<IdleLogoutModal open secondsLeft={18} onStay={onStay} onLeave={onLeave} {...props} />)
  return { onStay, onLeave }
}

/** Pasado el margen que descarta el toque que hizo aparecer el aviso. */
const later = () => vi.setSystemTime(Date.now() + 1000)

describe('IdleLogoutModal', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }))
  afterEach(() => vi.useRealTimers())

  it('muestra los textos y deja el foco en «Seguir en Gestia»', () => {
    setup()
    expect(screen.getByRole('alertdialog', { name: '¿Sigues ahí?' })).toBeTruthy()
    const visible = screen.getByTestId('idle-message')
    expect(visible.textContent).toBe(
      'Llevas un rato sin actividad. Por tu seguridad cerraremos la sesión en 18 s.',
    )
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Seguir en Gestia' }))
  })

  it('el lector de pantalla recibe un texto fijo, no la cuenta de cada segundo', () => {
    setup({ secondsLeft: 7 })
    const dialog = screen.getByRole('alertdialog')
    const described = document.getElementById(dialog.getAttribute('aria-describedby'))
    expect(described.textContent).toContain('en 20 s.')
    expect(screen.getByTestId('idle-message').getAttribute('aria-hidden')).toBe('true')
    expect(dialog.querySelector('[aria-live]')).toBeNull()
  })

  it('«Seguir en Gestia» y «Cerrar sesión ahora» avisan cada uno a lo suyo', () => {
    const { onStay, onLeave } = setup()
    fireEvent.click(screen.getByRole('button', { name: 'Seguir en Gestia' }))
    later()
    fireEvent.click(screen.getByRole('button', { name: 'Cerrar sesión ahora' }))
    expect(onStay).toHaveBeenCalledTimes(1)
    expect(onLeave).toHaveBeenCalledTimes(1)
  })

  it('el toque que hizo aparecer el aviso no cierra la sesión', () => {
    const { onLeave } = setup()
    fireEvent.click(screen.getByRole('button', { name: 'Cerrar sesión ahora' }))
    expect(onLeave).not.toHaveBeenCalled()
  })

  it('Escape y tocar fuera no lo descartan', () => {
    const { onStay, onLeave } = setup()
    fireEvent.keyDown(screen.getByRole('alertdialog'), { key: 'Escape' })
    fireEvent.pointerDown(document.body)
    fireEvent.click(document.body)
    expect(screen.getByRole('alertdialog')).toBeTruthy()
    expect(onStay).not.toHaveBeenCalled()
    expect(onLeave).not.toHaveBeenCalled()
  })

  it('con trabajo sin subir pide confirmar antes de perderlo', () => {
    const { onStay, onLeave } = setup({ unsynced: true })
    expect(screen.getByRole('alert').textContent).toContain('sin subir')
    fireEvent.click(screen.getByRole('button', { name: 'Volver' }))
    expect(onStay).toHaveBeenCalled()
    later()
    fireEvent.click(screen.getByRole('button', { name: 'Salir y perderlos' }))
    expect(onLeave).toHaveBeenCalledWith({ force: true })
  })

  it('mientras cierra no se puede pulsar nada', () => {
    setup({ busy: true })
    screen.getAllByRole('button').forEach((b) => expect(b.disabled).toBe(true))
  })

  it('cerrado no pinta nada', () => {
    setup({ open: false })
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })
})
