import { describe, it, expect, beforeEach, vi } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import { ThemeProvider, useTheme, themeStorageKey, themeScopeFor } from './ThemeContext'

function Probe() {
  const { theme, setTheme, setScope } = useTheme()
  return (
    <div>
      <span data-testid="theme">{theme}</span>
      <button onClick={() => setTheme('dark')}>dark</button>
      <button onClick={() => setScope('u1:cajero')}>scope-u1</button>
      <button onClick={() => setScope('u2:owner')}>scope-u2</button>
    </div>
  )
}

describe('tema por usuario y rol', () => {
  beforeEach(() => {
    localStorage.clear()
    window.matchMedia = vi.fn().mockReturnValue({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })
  })

  it('arma la clave con usuario y rol', () => {
    expect(themeStorageKey('app-theme', null)).toBe('app-theme')
    expect(themeStorageKey('app-theme', 'u1:cajero')).toBe('app-theme:u1:cajero')
    expect(themeScopeFor({ userId: 'u1', isOwner: true })).toBe('u1:owner')
    expect(themeScopeFor({ userId: 'u1', isOwner: false, roleId: 'r1' })).toBe('u1:r1')
    expect(themeScopeFor({ userId: null })).toBeNull()
  })

  it('guarda el tema bajo la clave del usuario+rol y cada cuenta conserva el suyo', () => {
    render(
      <ThemeProvider storageKey="app-theme">
        <Probe />
      </ThemeProvider>,
    )
    act(() => screen.getByText('scope-u1').click())
    act(() => screen.getByText('dark').click())
    expect(localStorage.getItem('app-theme:u1:cajero')).toBe('dark')
    expect(screen.getByTestId('theme').textContent).toBe('dark')

    // Otro usuario sin valor propio hereda el último global; luego fija el suyo sin tocar el de u1.
    act(() => screen.getByText('scope-u2').click())
    expect(localStorage.getItem('app-theme:u2:owner')).toBeNull()
    expect(localStorage.getItem('app-theme:u1:cajero')).toBe('dark')

    // Volver a u1 recupera su tema.
    localStorage.setItem('app-theme:u2:owner', 'light')
    act(() => screen.getByText('scope-u1').click())
    expect(screen.getByTestId('theme').textContent).toBe('dark')
    act(() => screen.getByText('scope-u2').click())
    expect(screen.getByTestId('theme').textContent).toBe('light')
  })
})
