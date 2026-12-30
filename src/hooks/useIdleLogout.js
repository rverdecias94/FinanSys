import { useCallback, useEffect, useRef, useState } from 'react'
import { onlineManager, useQueryClient } from '@tanstack/react-query'
import { closeSession, hasUnsyncedWork } from '@/offline/closeSession'

export const WARNING_SECONDS = 20
const DEFAULT_MINUTES = 30
const ACTIVITY_EVENTS = ['mousemove', 'keydown', 'touchstart', 'scroll']
// `capture`: el scroll de un contenedor interno no burbujea hasta window.
const LISTENER_OPTIONS = { capture: true, passive: true }
const ACTIVITY_THROTTLE_MS = 1000

// Última actividad, compartida entre pestañas.
const CHANNEL = 'gestia-activity'
const ACTIVITY_KEY = 'gestia:last-activity'
// Cada pestaña con trabajo sin subir deja una marca: las demás no pueden cerrar la sesión de todas.
const HOLD_PREFIX = 'gestia:activity-hold:'

// Hueco entre revisiones que solo explica un equipo suspendido. Una pestaña oculta puede tener los
// temporizadores frenados a uno por minuto, así que ahí el margen es mayor.
const VISIBLE_GAP_MS = 5000
const HIDDEN_GAP_MS = 90_000

const initialState = { warning: false, secondsLeft: WARNING_SECONDS, unsynced: false, busy: false }

/** localStorage puede faltar o estar lleno (modo privado): entonces cada pestaña va por su cuenta. */
function storage(action, fallback) {
  try {
    return action(window.localStorage)
  } catch {
    return fallback
  }
}

function heldElsewhere(ownKey, now) {
  return storage((store) => {
    const keys = Array.from({ length: store.length }, (_, i) => store.key(i))
      .filter((key) => key.startsWith(HOLD_PREFIX) && key !== ownKey)
    return keys.filter((key) => {
      const alive = now - Number(store.getItem(key)) < HIDDEN_GAP_MS
      if (!alive) store.removeItem(key)
      return alive
    }).length > 0
  }, false)
}

/**
 * Cierra la sesión de este dispositivo tras `inactivityMinutes` sin actividad, avisando antes con una
 * cuenta atrás. Nunca avisa ni cierra sin conexión o con trabajo sin subir.
 * `leave()` cierra ya; si se perdería trabajo pone `unsynced` y `leave({ force: true })` lo confirma.
 */
export function useIdleLogout({ inactivityMinutes, enabled = true }) {
  const queryClient = useQueryClient()
  const [state, setState] = useState(initialState)
  const limitRef = useRef(DEFAULT_MINUTES * 60_000)
  limitRef.current = (inactivityMinutes > 0 ? inactivityMinutes : DEFAULT_MINUTES) * 60_000
  const actionsRef = useRef({ stay: () => {}, leave: () => {} })

  useEffect(() => {
    if (!enabled) return undefined

    const holdKey = `${HOLD_PREFIX}${Math.random().toString(36).slice(2)}`
    const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel(CHANNEL) : null
    let last = Date.now()
    let lastCheck = last
    let deadline = null
    let confirming = false
    let closing = false

    const record = () => {
      last = Date.now()
      storage((store) => store.setItem(ACTIVITY_KEY, String(last)))
      channel?.postMessage({ at: last })
    }

    const show = (changes) => setState((s) => {
      const next = { ...s, ...changes }
      return Object.keys(next).every((key) => next[key] === s[key]) ? s : next
    })

    const hide = () => {
      deadline = null
      confirming = false
      show(initialState)
    }

    const open = () => {
      deadline = Date.now() + WARNING_SECONDS * 1000
      confirming = false
      show({ ...initialState, warning: true })
    }

    /** Actividad o «Seguir» en otra pestaña. */
    const receive = (at) => {
      if (closing || !(at > last) || at > Date.now() + VISIBLE_GAP_MS) return
      last = at
      hide()
    }

    const close = async ({ force = false, manual = false } = {}) => {
      if (closing) return
      if (!onlineManager.isOnline()) {
        hide()
        return
      }
      closing = true
      show({ busy: true })
      const { error, unsynced } = await closeSession(queryClient, { force })
      // Cerrada: SIGNED_OUT lleva al login; el aviso sigue ocupado hasta entonces.
      if (!error && !unsynced) return
      closing = false
      if (error) open()
      else if (manual) {
        confirming = true
        show({ busy: false, unsynced: true })
      } else hide()
    }

    const check = () => {
      if (closing) return
      const now = Date.now()
      const gap = now - lastCheck
      lastCheck = now

      const unsynced = hasUnsyncedWork(queryClient)
      storage((store) => {
        if (unsynced) store.setItem(holdKey, String(now))
        else store.removeItem(holdKey)
      })
      receive(Number(storage((store) => store.getItem(ACTIVITY_KEY), 0)))

      if (!onlineManager.isOnline()) {
        hide()
        return
      }
      if (confirming) return
      if (unsynced || heldElsewhere(holdKey, now)) {
        hide()
        return
      }
      if (deadline === null) {
        if (now - last >= limitRef.current) open()
      } else if (gap > (document.visibilityState === 'hidden' ? HIDDEN_GAP_MS : VISIBLE_GAP_MS)) {
        open()
      } else if (now >= deadline) {
        close()
      } else {
        show({ secondsLeft: Math.ceil((deadline - now) / 1000) })
      }
    }

    const onActivity = () => {
      // Con el aviso abierto solo vale «Seguir en Gestia».
      if (closing || deadline !== null || Date.now() - last < ACTIVITY_THROTTLE_MS) return
      // Primero se mira el reloj: el primer movimiento tras suspender no borra las horas fuera.
      check()
      if (deadline === null) record()
    }
    const onMessage = (event) => receive(event.data?.at)
    const onStorage = (event) => {
      if (event.key === ACTIVITY_KEY) receive(Number(event.newValue))
    }

    actionsRef.current = {
      stay: () => {
        if (closing) return
        record()
        hide()
      },
      leave: ({ force = false } = {}) => close({ force, manual: true }),
    }

    record() // abrir o recargar la app cuenta como actividad
    ACTIVITY_EVENTS.forEach((type) => window.addEventListener(type, onActivity, LISTENER_OPTIONS))
    window.addEventListener('storage', onStorage)
    document.addEventListener('visibilitychange', check)
    channel?.addEventListener('message', onMessage)
    const unsubscribeOnline = onlineManager.subscribe(check)
    const timer = setInterval(check, 1000)

    return () => {
      clearInterval(timer)
      ACTIVITY_EVENTS.forEach((type) => window.removeEventListener(type, onActivity, LISTENER_OPTIONS))
      window.removeEventListener('storage', onStorage)
      document.removeEventListener('visibilitychange', check)
      unsubscribeOnline()
      channel?.close()
      storage((store) => store.removeItem(holdKey))
      actionsRef.current = { stay: () => {}, leave: () => {} }
      setState(initialState)
    }
  }, [enabled, queryClient])

  const stay = useCallback(() => actionsRef.current.stay(), [])
  const leave = useCallback((options) => actionsRef.current.leave(options), [])

  return { ...state, stay, leave }
}
