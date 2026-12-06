import { describe, it, expect, afterEach, vi, beforeEach } from 'vitest'
import { render, screen, act } from '@testing-library/react'
import { QueryClient, QueryClientProvider, onlineManager } from '@tanstack/react-query'
import { OfflineBanner, SYNC_TOAST_ID } from './OfflineBanner'

vi.mock('@/services/notifications', () => ({
  notify: {
    loading: vi.fn(),
    success: vi.fn(),
    dismiss: vi.fn(),
  },
}))

import { notify } from '@/services/notifications'

// Los hooks de conexión/cola se mockean como passthrough (impl real por defecto,
// restaurada en beforeEach). Los dos tests de toast los sobrescriben para fijar
// (online, pending) de forma determinista: el toast depende solo de esas entradas,
// y así no dependemos del orden interno de resumePausedMutations de react-query.
// El conteo real contra el MutationCache sigue cubierto por el test de la línea ~64.
const hookReals = vi.hoisted(() => ({ online: null, pending: null }))

vi.mock('@/hooks/useOnlineStatus', async (importOriginal) => {
  const actual = await importOriginal()
  hookReals.online = actual.useOnlineStatus
  return { useOnlineStatus: vi.fn(actual.useOnlineStatus) }
})

vi.mock('@/hooks/usePendingMutationsCount', async (importOriginal) => {
  const actual = await importOriginal()
  hookReals.pending = actual.usePendingMutationsCount
  return { usePendingMutationsCount: vi.fn(actual.usePendingMutationsCount) }
})

import { useOnlineStatus } from '@/hooks/useOnlineStatus'
import { usePendingMutationsCount } from '@/hooks/usePendingMutationsCount'

function setOnline(value) {
  act(() => {
    onlineManager.setOnline(value)
  })
}

function renderBanner(queryClient = new QueryClient()) {
  return render(
    <QueryClientProvider client={queryClient}>
      <OfflineBanner />
    </QueryClientProvider>,
  )
}

describe('OfflineBanner', () => {
  beforeEach(() => {
    setOnline(true)
    vi.clearAllMocks()
    // Restaurar passthrough (los tests de toast sobrescriben con mockReturnValue).
    useOnlineStatus.mockImplementation(hookReals.online)
    usePendingMutationsCount.mockImplementation(hookReals.pending)
  })

  afterEach(() => {
    setOnline(true)
  })

  it('no renderiza nada cuando hay conexión y no hay pendientes', () => {
    setOnline(true)
    const { container } = renderBanner()
    expect(container).toBeEmptyDOMElement()
  })

  it('sin conexión y sin copia local: mensaje honesto (no promete datos)', () => {
    setOnline(false)
    renderBanner()
    const banner = screen.getByRole('status')
    expect(banner).toBeInTheDocument()
    expect(banner).toHaveTextContent(/sin conexión/i)
    expect(banner).toHaveTextContent(/aún no hay copia local/i)
  })

  it('sin conexión con datos en caché: indica que muestra datos guardados', () => {
    setOnline(false)
    const queryClient = new QueryClient()
    queryClient.setQueryData(['transactions', { demo: true }], { data: [{ id: 1 }], count: 1 })
    renderBanner(queryClient)
    const banner = screen.getByRole('status')
    expect(banner).toHaveTextContent(/datos guardados/i)
  })

  it('muestra el contador de pendientes cuando hay mutaciones en cola offline', () => {
    setOnline(false)
    const queryClient = new QueryClient()
    const mutation = queryClient.getMutationCache().build(queryClient, {
      mutationKey: ['transactions', 'create'],
      mutationFn: vi.fn(),
    })
    mutation.state.status = 'pending'
    mutation.state.isPaused = true

    renderBanner(queryClient)
    const banner = screen.getByRole('status')
    expect(banner).toHaveTextContent(/1 pendiente/i)
  })

  it('al reconectar muestra banner verde y toast de sincronización si hay cola', () => {
    // Offline con 1 pendiente → online: transición que dispara el flash verde y el toast.
    useOnlineStatus.mockReturnValue(false)
    usePendingMutationsCount.mockReturnValue(1)
    const queryClient = new QueryClient()
    const { rerender } = renderBanner(queryClient)

    useOnlineStatus.mockReturnValue(true)
    act(() => {
      rerender(
        <QueryClientProvider client={queryClient}>
          <OfflineBanner />
        </QueryClientProvider>,
      )
    })

    expect(screen.getByRole('status')).toHaveTextContent(/vuelves a tener conexión/i)
    expect(notify.loading).toHaveBeenCalledWith(
      expect.stringMatching(/sincronizando/i),
      expect.objectContaining({ id: SYNC_TOAST_ID }),
    )
  })

  it('al vaciar la cola cierra el toast loading y muestra success con duración finita', () => {
    // Online con cola (1) → cola vaciada (0): loading y luego dismiss + success.
    useOnlineStatus.mockReturnValue(true)
    usePendingMutationsCount.mockReturnValue(1)
    const queryClient = new QueryClient()
    const { rerender } = renderBanner(queryClient)

    expect(notify.loading).toHaveBeenCalled()

    usePendingMutationsCount.mockReturnValue(0)
    act(() => {
      rerender(
        <QueryClientProvider client={queryClient}>
          <OfflineBanner />
        </QueryClientProvider>,
      )
    })

    expect(notify.dismiss).toHaveBeenCalledWith(SYNC_TOAST_ID)
    expect(notify.success).toHaveBeenCalledWith(
      expect.stringMatching(/sincronizados/i),
      expect.objectContaining({ duration: 3200 }),
    )
  })
})

