import { useMutationState } from '@tanstack/react-query'
import { POS_SALE_CREATE_KEY } from '@/offline/mutationDefaults'

/** Cuántas ventas del Mostrador están en cola (cobradas sin conexión, aún sin confirmar). */
export function usePendingPosSales() {
  const paused = useMutationState({
    filters: { mutationKey: POS_SALE_CREATE_KEY, status: 'pending' },
    select: (mutation) => Boolean(mutation.state.isPaused),
  })
  return paused.filter(Boolean).length
}
