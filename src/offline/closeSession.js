// Cierre de sesión que no tira trabajo: main.jsx borra la cola offline y la bandeja de ventas
// rechazadas en todo SIGNED_OUT, así que antes de salir se deja subir lo pendiente.
import { onlineManager } from '@tanstack/react-query'
import {
  isAuthError,
  isAuthRetryableFetchError,
  isAuthSessionMissingError,
} from '@supabase/supabase-js'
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

/** El servidor respondió con un error de sesión (no es la red). */
const isServerAnswer = (error) => isAuthError(error) && !isAuthRetryableFetchError(error)

/**
 * `signOut` + el caso que auth-js no resuelve: si el servidor ya había cerrado la sesión, /logout da
 * `session_not_found` y signOut devuelve error SIN borrar la local. Pedir un refresh sí la borra (y
 * emite SIGNED_OUT), porque el servidor lo rechaza.
 */
async function signOutAndVerify() {
  const { error } = await supabase.auth.signOut({ scope: 'local' })
  if (!isServerAnswer(error)) return { error }

  if (isAuthSessionMissingError(error)) {
    const { error: refreshError } = await supabase.auth.refreshSession()
    if (refreshError && !isServerAnswer(refreshError)) return { error: refreshError }
  }
  // Manda lo que queda en el dispositivo: solo es un éxito si ya no hay sesión.
  const { data, error: readError } = await supabase.auth.getSession()
  return { error: data?.session || readError ? error : null }
}

let signingOut = null
/** `{ error }`. Una sola salida a la vez: reintentar se une a la que siga en marcha. */
function signOutHere() {
  signingOut ??= track(
    signOutAndVerify()
      .catch((error) => ({ error }))
      .finally(() => {
        signingOut = null
      })
  )
  return signingOut
}

/**
 * Cierra la sesión solo en este dispositivo, sin mirar si queda trabajo sin subir (para eso,
 * `closeSession`). Nunca lanza ni se queda colgada. Con `error` (red o tiempo agotado) la sesión
 * puede seguir abierta.
 */
export async function signOutLocal() {
  try {
    return await withTimeout(signOutHere(), NETWORK_BUDGET_MS)
  } catch (error) {
    return { error }
  }
}

async function drainAndSignOut(queryClient, { maxWaitMs, force }) {
  if (onlineManager.isOnline() && hasPendingMutations(queryClient)) {
    await drainQueue(queryClient, maxWaitMs)
  }
  if (!force && hasUnsyncedWork(queryClient)) return { error: null, unsynced: true }
  const { error } = await signOutLocal()
  return { error, unsynced: false }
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
