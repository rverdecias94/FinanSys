// Cierre de sesión que no tira trabajo: main.jsx borra la cola offline y la bandeja de ventas
// rechazadas en todo SIGNED_OUT, así que antes de salir se deja subir lo pendiente.
import { onlineManager } from '@tanstack/react-query'
import { supabase } from '@/config/supabase'
import { getFailedPosSales } from '@/offline/posFailedSales'

/** En cola o en vuelo. */
const hasPendingMutations = (queryClient) =>
  queryClient.getMutationCache().getAll().some((m) => m.state.status === 'pending')

/** ¿Se perdería algo al cerrar sesión ahora? */
export function hasUnsyncedWork(queryClient) {
  return hasPendingMutations(queryClient) || getFailedPosSales().length > 0
}

function drainQueue(queryClient, maxWaitMs) {
  return new Promise((resolve) => {
    let unsubscribe = () => {}
    const finish = () => {
      clearTimeout(timer)
      unsubscribe()
      resolve()
    }
    const timer = setTimeout(finish, maxWaitMs)
    unsubscribe = queryClient.getMutationCache().subscribe(() => {
      if (!hasPendingMutations(queryClient)) finish()
    })
    queryClient.resumePausedMutations().catch(() => {})
  })
}

/**
 * Cierra la sesión solo en este dispositivo, esperando antes (como mucho `maxWaitMs`) a que suba la
 * cola. Nunca lanza: con `error` (p. ej. sin red) la sesión sigue abierta.
 */
export async function closeSession(queryClient, { maxWaitMs = 10000 } = {}) {
  if (onlineManager.isOnline() && hasPendingMutations(queryClient)) {
    await drainQueue(queryClient, maxWaitMs)
  }
  try {
    const { error } = await supabase.auth.signOut({ scope: 'local' })
    return { error }
  } catch (error) {
    return { error }
  }
}
