import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, act } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { useDeepLinkScroll } from '@/hooks/useDeepLinkScroll'

function Probe() {
  useDeepLinkScroll()
  return null
}

describe('useDeepLinkScroll', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    Element.prototype.scrollIntoView = vi.fn()
  })
  afterEach(() => {
    vi.useRealTimers()
    document.body.innerHTML = ''
  })

  it('hace scroll al elemento del #ancla aunque monte tarde y lo resalta', () => {
    render(
      <MemoryRouter initialEntries={['/cuenta/monedas#secciones-reporte']}>
        <Probe />
      </MemoryRouter>,
    )
    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled()

    const el = document.createElement('div')
    el.id = 'secciones-reporte'
    act(() => {
      setTimeout(() => document.body.appendChild(el), 300)
      vi.advanceTimersByTime(500)
    })
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled()
    expect(el.classList.contains('deep-link-flash')).toBe(true)
  })

  it('sin ancla no hace nada', () => {
    render(
      <MemoryRouter initialEntries={['/cuenta/monedas']}>
        <Probe />
      </MemoryRouter>,
    )
    act(() => { vi.advanceTimersByTime(1000) })
    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled()
  })
})
