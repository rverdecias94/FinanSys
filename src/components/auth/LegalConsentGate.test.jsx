import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('@/config/supabase', () => ({ supabase: { auth: { signOut: vi.fn() } } }))
vi.mock('@/hooks/useSession', () => ({ useSession: () => ({ session: { user: { id: 'u1' } } }) }))
const getStatus = vi.fn()
vi.mock('@/services/legal', () => ({
  getLegalAcceptanceStatus: (...a) => getStatus(...a),
  recordLegalAcceptance: vi.fn(),
  CURRENT_LEGAL_VERSION: 'v-test',
}))

import { LegalConsentGate } from './LegalConsentGate'
import { LEGAL } from '@/config/legal'

function renderGate() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <LegalConsentGate />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

beforeEach(() => getStatus.mockReset())

describe('LegalConsentGate', () => {
  it('usuario nuevo: aviso normal, sin resumen de cambios', async () => {
    getStatus.mockResolvedValue({ accepted: false, hadPrevious: false })
    renderGate()
    expect(await screen.findByText('Términos y Privacidad')).toBeInTheDocument()
    expect(screen.queryByText('Lo que cambió:')).not.toBeInTheDocument()
  })

  it('ya aceptó una versión anterior: dice que se actualizaron y qué cambió', async () => {
    getStatus.mockResolvedValue({ accepted: false, hadPrevious: true })
    renderGate()
    expect(await screen.findByText('Actualizamos los Términos y la Privacidad')).toBeInTheDocument()
    expect(screen.getByText(new RegExp(`El ${LEGAL.ultimaActualizacion} actualizamos`))).toBeInTheDocument()
    expect(screen.getByText('Lo que cambió:')).toBeInTheDocument()
    for (const c of LEGAL.cambios) expect(screen.getByText(c)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Aceptar y continuar' })).toBeInTheDocument()
    expect(screen.getByText('Términos de Servicio')).toBeInTheDocument()
  })

  it('ya aceptó la versión vigente: no muestra nada', async () => {
    getStatus.mockResolvedValue({ accepted: true, hadPrevious: true })
    const { container } = renderGate()
    await new Promise((r) => setTimeout(r, 0))
    expect(container).toBeEmptyDOMElement()
  })
})
