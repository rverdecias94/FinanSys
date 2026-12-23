import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'

const MAX_WAIT_MS = 5000
const POLL_MS = 100
const FLASH_CLASS = 'deep-link-flash'

/**
 * Enlaces a una sección exacta: `/ruta?tab=x#id-de-la-seccion`.
 * Espera a que el elemento exista (pestañas, datos o secciones que montan tarde),
 * hace scroll suave hasta él y lo resalta un instante para que el usuario lo vea.
 * Funciona con cualquier `#ancla` de la app: basta con poner `id` al bloque destino.
 */
export function useDeepLinkScroll() {
  const { pathname, search, hash, key } = useLocation()

  useEffect(() => {
    if (!hash || hash.length < 2) return undefined
    let id = hash.slice(1)
    try { id = decodeURIComponent(id) } catch { /* se usa tal cual */ }

    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches
    let elapsed = 0
    let flashTimer
    let settleTimer
    let target = null

    const go = (el) => {
      el.style.scrollMarginTop = el.style.scrollMarginTop || '5rem'
      el.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' })
    }

    const poll = setInterval(() => {
      elapsed += POLL_MS
      const el = document.getElementById(id)
      if (el) {
        clearInterval(poll)
        target = el
        go(el)
        el.classList.add(FLASH_CLASS)
        flashTimer = setTimeout(() => el.classList.remove(FLASH_CLASS), 2200)
        // El contenido de arriba puede terminar de cargar y mover la sección: reajusta una vez.
        settleTimer = setTimeout(() => { if (target?.isConnected) go(target) }, 600)
      } else if (elapsed >= MAX_WAIT_MS) {
        clearInterval(poll)
      }
    }, POLL_MS)

    return () => {
      clearInterval(poll)
      clearTimeout(flashTimer)
      clearTimeout(settleTimer)
      target?.classList.remove(FLASH_CLASS)
    }
  }, [pathname, search, hash, key])
}
