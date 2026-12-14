/**
 * Sonido opcional de las notificaciones (Web Audio, sin archivos).
 * - APAGADO por defecto; se guarda por dispositivo en localStorage.
 * - Los navegadores bloquean el audio hasta que el usuario interactúa con la página:
 *   si el contexto no arranca (autoplay), se omite en silencio. `installAudioUnlock`
 *   lo desbloquea con el primer clic/toque/tecla en cualquier parte (tras recargar la
 *   página el contexto vuelve a empezar bloqueado).
 * - Antirrebote: dos avisos casi a la vez (campana + tarjeta de recordatorio) suenan una sola vez.
 */

const KEY = 'gestia:notification-sound'

export function isSoundEnabled() {
  try {
    return localStorage.getItem(KEY) === '1'
  } catch {
    return false
  }
}

export function setSoundEnabled(on) {
  try {
    localStorage.setItem(KEY, on ? '1' : '0')
  } catch {
    // almacenamiento no disponible
  }
}

let ctx = null
let lastPlayedAt = 0
const DEBOUNCE_MS = 1500
const RESUME_WAIT_MS = 300

function getContext() {
  if (ctx) return ctx
  const Ctor = typeof window !== 'undefined' ? window.AudioContext || window.webkitAudioContext : null
  if (!Ctor) return null
  try {
    ctx = new Ctor()
  } catch {
    ctx = null
  }
  return ctx
}

/** Dos notas suaves (campanilla corta). Devuelve true si llegó a sonar. */
export async function playNotificationSound() {
  if (Date.now() - lastPlayedAt < DEBOUNCE_MS) return false
  const audio = getContext()
  if (!audio) return false
  try {
    // Sin gesto previo Chrome NO rechaza resume(): lo deja pendiente hasta el primer clic y el aviso
    // sonaría tarde, de golpe. Si no se desbloquea enseguida, ese aviso se descarta.
    if (audio.state === 'suspended') {
      await Promise.race([audio.resume(), new Promise((resolve) => setTimeout(resolve, RESUME_WAIT_MS))])
    }
    if (audio.state !== 'running') return false // autoplay bloqueado
    lastPlayedAt = Date.now()
    const start = audio.currentTime + 0.01
    ;[
      { f: 880, at: 0 },
      { f: 1318.5, at: 0.12 },
    ].forEach(({ f, at }) => {
      const osc = audio.createOscillator()
      const gain = audio.createGain()
      osc.type = 'sine'
      osc.frequency.value = f
      gain.gain.setValueAtTime(0.0001, start + at)
      gain.gain.exponentialRampToValueAtTime(0.16, start + at + 0.02)
      gain.gain.exponentialRampToValueAtTime(0.0001, start + at + 0.28)
      osc.connect(gain).connect(audio.destination)
      osc.start(start + at)
      osc.stop(start + at + 0.3)
    })
    return true
  } catch {
    return false
  }
}

/** Suena solo si el usuario activó el sonido en este dispositivo. */
export function playNotificationSoundIfEnabled() {
  return isSoundEnabled() ? playNotificationSound() : Promise.resolve(false)
}

/**
 * Desbloquea el audio con el primer gesto del usuario (clic, toque o tecla) en cualquier parte
 * de la app, para que el aviso pueda sonar aunque aún no haya tocado el interruptor de sonido.
 * Idempotente; devuelve la función que quita los escuchas.
 */
let unlockInstalled = false
export function installAudioUnlock() {
  if (unlockInstalled || typeof window === 'undefined') return () => {}
  unlockInstalled = true
  const events = ['pointerdown', 'keydown', 'touchstart']
  const remove = () => {
    events.forEach((e) => window.removeEventListener(e, onGesture, true))
    unlockInstalled = false
  }
  function onGesture() {
    const audio = getContext() // se crea DENTRO del gesto: así nace desbloqueable
    if (!audio) return remove()
    if (audio.state === 'running') return remove()
    audio.resume().then(() => { if (audio.state === 'running') remove() }).catch(() => {})
  }
  events.forEach((e) => window.addEventListener(e, onGesture, true))
  return remove
}

/** Llamar tras un gesto del usuario (p. ej. al activar el switch) para desbloquear el audio. */
export function unlockNotificationAudio() {
  const audio = getContext()
  if (audio && audio.state === 'suspended') audio.resume().catch(() => {})
}
