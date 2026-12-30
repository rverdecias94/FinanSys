import { useCallback, useEffect, useRef, useState } from 'react'
import { onlineManager, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { supabase } from '@/config/supabase'
import { useSession } from '@/hooks/useSession'
import { closeSession } from '@/offline/closeSession'
import { shouldTreatAsOffline } from '@/offline/isNetworkError'
import { getSecuritySettings, registerSession, revokeSession, touchSession } from '@/services/sessions'
import { getAuthSessionId } from '@/utils/authSession'
import { NETWORK_BUDGET_MS, withTimeout } from '@/utils/withTimeout'

const TOUCH_EVERY_MS = 60_000
const ACTIVITY_EVENTS = ['mousemove', 'keydown', 'touchstart', 'scroll']
// `capture`: el scroll de un contenedor interno no burbujea hasta window.
const LISTENER_OPTIONS = { capture: true, passive: true }

export const REVOKED_REMOTE_MSG = 'Tu sesión se cerró desde otro dispositivo.'

const initialState = {
  /** Tope lleno: `{ cap, sessions, inactivityMinutes }`. */
  blocked: null,
  /** Sesión cerrada en el servidor, saliendo de este dispositivo: `{ failed }`. */
  closing: null,
  busy: false,
  error: null,
  unsynced: false,
}

/**
 * Mantiene registrada la sesión de este dispositivo y reacciona a los cortes (tope lleno o cierre
 * a distancia). Un fallo técnico no hace nada: solo un 'blocked' / 'revoked' explícito del servidor
 * quita el acceso. Sin fila en `active_sessions` se registra, nunca se expulsa.
 */
export function useSessionGuard() {
  const { session } = useSession()
  const queryClient = useQueryClient()
  const userId = session?.user?.id ?? null
  const sessionId = session ? getAuthSessionId(session) : null

  const [state, setState] = useState(initialState)
  const patch = useCallback((changes) => setState((s) => ({ ...s, ...changes })), [])

  /** Lo que comparten los eventos sin volver a suscribirlos. */
  const ref = useRef({ lastBeat: 0, registered: false, blocked: false, revoked: false, leaving: false })
  const identityRef = useRef(null)
  /** Sesión que se está vigilando ahora; null sin sesión o desmontado. */
  const liveRef = useRef(null)

  const leave = useCallback(async () => {
    if (ref.current.leaving) return
    ref.current.leaving = true
    patch({ closing: { failed: false } })
    const { error } = await closeSession(queryClient, { force: true })
    ref.current.leaving = false
    if (error) patch({ closing: { failed: true } })
  }, [queryClient, patch])

  const revoke = useCallback(() => {
    if (ref.current.revoked) return
    ref.current.revoked = true
    // id fijo: Realtime y el latido pueden avisar a la vez.
    toast.info(REVOKED_REMOTE_MSG, { id: 'session-revoked', duration: 8000 })
    leave()
  }, [leave])

  /** Alta (o refresco) de esta sesión. Devuelve la respuesta del servidor. */
  const register = useCallback(async () => {
    ref.current.registered = true
    ref.current.lastBeat = Date.now()
    const watched = liveRef.current
    const result = await registerSession()
    // Respuesta tardía tras salir (p. ej. «Cerrar sesión» con el alta en vuelo): no vale.
    if (liveRef.current !== watched) return result
    if (result.status === 'revoked') {
      revoke()
    } else if (result.status === 'blocked') {
      ref.current.blocked = true
      const { inactivity_minutes: inactivityMinutes } = await getSecuritySettings()
      patch({
        blocked: { cap: result.cap, sessions: result.sessions, inactivityMinutes },
        busy: false,
        unsynced: false,
      })
    } else {
      ref.current.blocked = false
      patch({ blocked: null, busy: false, error: null, unsynced: false })
    }
    return result
  }, [patch, revoke])

  useEffect(() => {
    if (!userId) return undefined

    const identity = `${userId}:${sessionId}`
    // Otra sesión en la misma pestaña: lo anterior ya no vale.
    if (identityRef.current && identityRef.current !== identity) {
      Object.assign(ref.current, { registered: false, blocked: false, revoked: false })
      setState(initialState)
    }
    identityRef.current = identity
    liveRef.current = identity

    let alive = true
    const canBeat = () => !ref.current.blocked && !ref.current.revoked && onlineManager.isOnline()

    const beat = async () => {
      if (!canBeat()) return
      if (!ref.current.registered) {
        await register()
        return
      }
      ref.current.lastBeat = Date.now()
      const { status } = await touchSession()
      if (!alive) return
      if (status === 'revoked') revoke()
      else if (status === 'unregistered') await register()
    }

    const onActivity = () => {
      if (Date.now() - ref.current.lastBeat >= TOUCH_EVERY_MS) beat()
    }
    const onVisible = () => {
      if (document.visibilityState === 'visible') beat()
    }

    ACTIVITY_EVENTS.forEach((type) => window.addEventListener(type, onActivity, LISTENER_OPTIONS))
    document.addEventListener('visibilitychange', onVisible)
    const unsubscribeOnline = onlineManager.subscribe((online) => {
      if (!online) return
      if (ref.current.revoked) leave()
      else beat()
    })

    // Aviso inmediato del cierre; si el canal falla, basta el latido.
    const channel = supabase
      .channel(`active-sessions-${sessionId}`)
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'active_sessions', filter: `user_id=eq.${userId}` },
        ({ new: row }) => {
          if (row?.revoked_at && row.auth_session_id === sessionId) revoke()
        }
      )
      .subscribe()

    if (!ref.current.registered && canBeat()) register()

    return () => {
      alive = false
      liveRef.current = null
      ACTIVITY_EVENTS.forEach((type) => window.removeEventListener(type, onActivity, LISTENER_OPTIONS))
      document.removeEventListener('visibilitychange', onVisible)
      unsubscribeOnline()
      supabase.removeChannel(channel)
    }
  }, [userId, sessionId, register, revoke, leave])

  const closeAndEnter = async (id) => {
    patch({ busy: true, error: null, unsynced: false })
    try {
      await withTimeout(revokeSession(id), NETWORK_BUDGET_MS)
    } catch (err) {
      // Sin código no respondió el servidor. Con código rechazó el cierre (p. ej. también se cerró
      // esta sesión): se le vuelve a preguntar.
      if (!err?.code || shouldTreatAsOffline(err)) {
        patch({
          busy: false,
          error: 'No se pudo cerrar ese dispositivo. Revisa tu conexión e inténtalo otra vez.',
        })
        return
      }
    }
    const result = await register()
    if (result.status === 'blocked' && result.sessions.some((s) => s.id === id)) {
      patch({ error: 'No se pudo cerrar ese dispositivo. Inténtalo otra vez.' })
    }
  }

  const cancel = async ({ force = false } = {}) => {
    patch({ busy: true, error: null })
    const { error, unsynced } = await closeSession(queryClient, { force })
    if (unsynced) patch({ busy: false, unsynced: true })
    else if (error) {
      patch({ busy: false, unsynced: false, error: 'No se pudo salir. Revisa tu conexión e inténtalo otra vez.' })
    }
    // Sin error: SIGNED_OUT lleva al login; la pantalla sigue ocupada hasta entonces.
  }

  return {
    ...state,
    closeAndEnter,
    cancel: () => cancel(),
    keep: () => patch({ unsynced: false }),
    discard: () => cancel({ force: true }),
    retryClose: leave,
  }
}
