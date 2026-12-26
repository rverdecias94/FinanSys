import { describe, it, expect, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { SessionLimitScreen } from './SessionLimitScreen'

const minutesAgo = (n) => new Date(Date.now() - n * 60_000).toISOString()
const sessions = [
  { id: 's1', device_label: 'Android · Chrome', last_seen_at: minutesAgo(0) },
  { id: 's2', device_label: null, last_seen_at: minutesAgo(12) },
]

const ui = (props) => (
  <MemoryRouter>
    <SessionLimitScreen
      cap={2}
      sessions={sessions}
      inactivityMinutes={30}
      onCloseAndEnter={() => {}}
      onCancel={() => {}}
      {...props}
    />
  </MemoryRouter>
)

describe('SessionLimitScreen', () => {
  it('muestra el tope, cada dispositivo con su actividad y el pie', () => {
    render(ui())
    expect(screen.getByRole('heading', { name: 'Iniciar sesión' })).toBeInTheDocument()
    expect(
      screen.getByText((_t, el) =>
        el.tagName === 'P' &&
        el.textContent === 'Esta cuenta ya usa sus 2 dispositivos. Cierra uno para entrar aquí.')
    ).toHaveFocus()
    const rows = within(screen.getByRole('list')).getAllByRole('listitem')
    expect(rows).toHaveLength(2)
    expect(rows[0]).toHaveTextContent('Android · Chrome')
    expect(rows[0]).toHaveTextContent('Activo ahora')
    expect(rows[1]).toHaveTextContent('Dispositivo')
    expect(rows[1]).toHaveTextContent('Hace 12 min')
    expect(
      screen.getByText('Si las otras están colgadas, se liberan solas a los 30 min.')
    ).toBeInTheDocument()
  })

  it('con cupo 1 usa el texto en singular', () => {
    render(ui({ cap: 1, sessions: sessions.slice(0, 1) }))
    expect(
      screen.getByText('Esta cuenta ya está abierta en otro dispositivo. Ciérralo para entrar aquí.')
    ).toBeInTheDocument()
    expect(screen.getByText('Si quedó colgada, se libera sola a los 30 min.')).toBeInTheDocument()
  })

  it('con trabajo sin subir pide confirmación, con «Volver» enfocado', async () => {
    const user = userEvent.setup()
    const onKeep = vi.fn()
    const onDiscard = vi.fn()
    const { rerender } = render(ui({ onKeep, onDiscard }))
    rerender(ui({ unsynced: true, onKeep, onDiscard }))
    expect(screen.getByRole('alert')).toHaveTextContent(
      'En este dispositivo quedan ventas o cambios sin subir. Si sales ahora, se perderán.'
    )
    expect(screen.queryByRole('button', { name: 'Cancelar' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Volver' })).toHaveFocus()
    await user.click(screen.getByRole('button', { name: 'Volver' }))
    expect(onKeep).toHaveBeenCalledOnce()
    expect(onDiscard).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Salir y perderlos' }))
    expect(onDiscard).toHaveBeenCalledOnce()

    rerender(ui({ onKeep, onDiscard }))
    expect(screen.getByRole('button', { name: 'Cancelar' })).toBeInTheDocument()
    expect(screen.getByText(/Cierra uno para entrar aquí/)).toHaveFocus()
  })

  it('el nombre accesible del botón dice qué dispositivo cierra', async () => {
    const user = userEvent.setup()
    const onCloseAndEnter = vi.fn()
    const onCancel = vi.fn()
    render(ui({ onCloseAndEnter, onCancel }))
    await user.click(
      screen.getByRole('button', { name: 'Cerrar esta y entrar: Dispositivo, Hace 12 min' })
    )
    expect(onCloseAndEnter).toHaveBeenCalledExactlyOnceWith('s2')
    await user.click(screen.getByRole('button', { name: 'Cancelar' }))
    expect(onCancel).toHaveBeenCalledOnce()
  })

  it('ocupada: desactiva todo y marca solo el botón pulsado', async () => {
    const user = userEvent.setup()
    const { rerender } = render(ui())
    await user.click(screen.getByRole('button', { name: /Android · Chrome/ }))
    rerender(ui({ busy: true }))
    screen.getAllByRole('button').forEach((b) => expect(b).toBeDisabled())
    expect(screen.getByRole('button', { name: /Android · Chrome/ })).toHaveAttribute('aria-busy', 'true')
    expect(screen.getByRole('button', { name: 'Cancelar' })).not.toHaveAttribute('aria-busy')
  })

  it('anuncia el error y le lleva el foco; con lista nueva lo devuelve al mensaje', () => {
    const { rerender } = render(ui())
    rerender(ui({ error: 'No se pudo cerrar.' }))
    expect(screen.getByRole('alert')).toHaveTextContent('No se pudo cerrar.')
    expect(screen.getByRole('alert')).toHaveFocus()
    rerender(ui({ sessions: [sessions[1]] }))
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByText(/Cierra uno para entrar aquí/)).toHaveFocus()
  })
})
