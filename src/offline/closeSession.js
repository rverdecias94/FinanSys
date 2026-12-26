// Cierre de sesión que no tira trabajo: main.jsx borra la cola offline y la bandeja de ventas
// rechazadas en todo SIGNED_OUT, así que antes de salir se deja subir lo pendiente.
import { onlineManager } from '@tanstack/react-query'
import { supabase } from '@/config/supabase'
import { getFailedPosSales } from '@/offline/posFailedSales'
import { NETWORK_BUDGET_MS, withTimeout } from '@/utils/withTimeout'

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

/** Cierres en marcha, incluidos los signOut que siguen tras agotar su tiempo. Ninguno rechaza. */
const inFlight = new Set()
function track(promise) {
  inFlight.add(promise)
  promise.then(() => inFlight.delete(promise))
  return promise
}

/**
 * Termina cuando no queda ningún cierre en marcha. Esperarlo antes de iniciar otra sesión: un
 * signOut tardío borraría la sesión nueva.
 */
export async function closeSettled() {
  while (inFlight.size) await Promise.all(inFlight)
}

let signingOut = null
/** `{ error }`. Un solo signOut a la vez: reintentar se une al que siga en marcha. */
function signOutHere() {
  signingOut ??= track(
    supabase.auth
      .signOut({ scope: 'local' })
      .then(({ error }) => ({ error }), (error) => ({ error }))
      .finally(() => {
        signingOut = null
      })
  )
  return signingOut
}

async function drainAndSignOut(queryClient, { maxWaitMs, force }) {
  if (onlineManager.isOnline() && hasPendingMutations(queryClient)) {
    await drainQueue(queryClient, maxWaitMs)
  }
  if (!force && hasUnsyncedWork(queryClient)) return { error: null, unsynced: true }
  try {
    const { error } = await withTimeout(signOutHere(), NETWORK_BUDGET_MS)
    return { error, unsynced: false }
  } catch (error) {
    return { error, unsynced: false }
  }
}

/**
 * Cierra la sesión solo en este dispositivo, esperando antes (como mucho `maxWaitMs`) a que suba la
 * cola. Nunca lanza ni se queda colgada.
 * - `unsynced: true`: aún hay trabajo que se perdería y NO se cerró; `force` cierra igual.
 * - `error`: no se pudo cerrar (red o tiempo agotado); la sesión puede seguir abierta.
 */
export function closeSession(queryClient, { maxWaitMs = 10000, force = false } = {}) {
  return track(drainAndSignOut(queryClient, { maxWaitMs, force }))
}
