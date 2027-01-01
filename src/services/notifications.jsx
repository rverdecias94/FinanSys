import { toast } from "sonner"
import { CheckCircle, AlertTriangle, XCircle, Info } from "lucide-react"
import { isStockUnitCheckError } from "@/utils/stockUnit"

/**
 * Servicio centralizado de notificaciones
 */
export const notify = {
  success: (message, options = {}) => {
    const { duration, ...rest } = options
    toast.success(message, {
      icon: <CheckCircle className="h-4 w-4 text-green-500" />,
      className: "border-green-500/20 bg-card",
      // Nunca Infinity: si se actualiza un toast.loading, Sonner puede heredarla.
      duration: duration === Infinity || duration == null ? 3500 : duration,
      ...rest,
    })
  },
  error: (message, options = {}) => {
    toast.error(message, {
      icon: <XCircle className="h-4 w-4 text-red-500" />,
      className: "border-red-500/20 bg-card",
      duration: 5000,
      ...options,
    })
  },
  warning: (message, options = {}) => {
    toast.warning(message, {
      icon: <AlertTriangle className="h-4 w-4 text-amber-500" />,
      className: "border-amber-500/20 bg-card",
      ...options,
    })
  },
  info: (message, options = {}) => {
    toast.info(message, {
      icon: <Info className="h-4 w-4 text-blue-500" />,
      className: "border-blue-500/20 bg-card",
      ...options,
    })
  },
  /** Toast persistente (p. ej. sincronización offline). Usar el mismo `id` para actualizarlo. */
  loading: (message, options = {}) => {
    return toast.loading(message, {
      className: "border-primary/20 bg-card",
      duration: Infinity,
      ...options,
    })
  },
  dismiss: (id) => {
    toast.dismiss(id)
  },
  promise: (promise, messages = {}) => {
    return toast.promise(promise, {
      loading: messages.loading || 'Procesando...',
      success: messages.success || 'Operación exitosa',
      error: messages.error || 'Ocurrió un error',
    })
  }
}

// Errores de autenticación (Supabase Auth / GoTrue). En supabase-js v2 llegan con
// `code` en snake_case (versiones recientes) y/o un `message` en inglés. Traducimos
// por ambas vías para que el usuario nunca vea texto crudo en inglés (hallazgo UX:
// el alta de cuenta mostraba "Invalid login credentials"/"Email not confirmed").
const AUTH_ERROR_MESSAGES = {
  invalid_credentials: 'Correo o contraseña incorrectos. Verifica tus datos e inténtalo de nuevo.',
  email_not_confirmed: 'Tu correo aún no está confirmado. Revisa tu bandeja de entrada (y la carpeta de spam) y abre el enlace que te enviamos.',
  user_already_exists: 'Ya existe una cuenta con este correo. Inicia sesión o recupera tu contraseña.',
  email_exists: 'Ya existe una cuenta con este correo. Inicia sesión o recupera tu contraseña.',
  weak_password: 'La contraseña es demasiado débil. Usa al menos 8 caracteres, con letras y números.',
  same_password: 'La nueva contraseña debe ser diferente a la anterior.',
  over_email_send_rate_limit: 'Enviamos demasiados correos en poco tiempo. Espera unos minutos e inténtalo de nuevo.',
  over_request_rate_limit: 'Demasiados intentos seguidos. Espera unos minutos e inténtalo de nuevo.',
  validation_failed: 'Revisa los datos ingresados: hay un campo con formato inválido.',
  email_address_invalid: 'El correo electrónico no tiene un formato válido.',
  user_not_found: 'No existe una cuenta con este correo electrónico.',
  signup_disabled: 'El registro de nuevas cuentas está deshabilitado temporalmente.',
}

// Respaldo por el texto en inglés, para versiones/errores que no traen `code`.
const AUTH_MESSAGE_FALLBACKS = [
  [/invalid login credentials/i, AUTH_ERROR_MESSAGES.invalid_credentials],
  [/email not confirmed/i, AUTH_ERROR_MESSAGES.email_not_confirmed],
  [/already registered|already been registered|user already exists/i, AUTH_ERROR_MESSAGES.user_already_exists],
  [/new password should be different/i, AUTH_ERROR_MESSAGES.same_password],
  [/password should be at least|weak password/i, AUTH_ERROR_MESSAGES.weak_password],
  [/email rate limit exceeded|over_email_send_rate_limit/i, AUTH_ERROR_MESSAGES.over_email_send_rate_limit],
  [/for security purposes|rate limit|too many requests/i, AUTH_ERROR_MESSAGES.over_request_rate_limit],
  [/unable to validate email address|invalid format/i, AUTH_ERROR_MESSAGES.email_address_invalid],
  [/user not found/i, AUTH_ERROR_MESSAGES.user_not_found],
]

// Devuelve el mensaje traducido de un error de autenticación, o null si no aplica.
const getAuthErrorMessage = (error) => {
  if (!error) return null
  if (error.code && Object.prototype.hasOwnProperty.call(AUTH_ERROR_MESSAGES, error.code)) {
    return AUTH_ERROR_MESSAGES[error.code]
  }
  if (typeof error.message === 'string') {
    for (const [pattern, message] of AUTH_MESSAGE_FALLBACKS) {
      if (pattern.test(error.message)) return message
    }
  }
  // Red de seguridad: si es un error de autenticación no catalogado (GoTrue marca
  // sus errores con __isAuthError / name 'AuthApiError'), no dejamos pasar el texto
  // en inglés crudo. Supabase desaconseja depender del message, así que damos un
  // genérico en español. Los errores de Postgres/red NO son AuthError → no entran aquí.
  const isAuthError = error.__isAuthError === true ||
    (typeof error.name === 'string' && error.name.startsWith('Auth'))
  if (isAuthError) {
    return 'No se pudo completar la operación. Revisa tus datos e inténtalo de nuevo.'
  }
  return null
}

/**
 * Parsea errores de Supabase y devuelve un mensaje amigable
 */
export const getSupabaseErrorMessage = (error) => {
  if (!error) return "Error desconocido"

  // Red / offline antes que Auth: sin red GoTrue a veces marca AuthApiError
  // y caería en el genérico "No se pudo completar…".
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return 'Sin conexión. Verifica tu internet e inténtalo de nuevo.'
  }
  if (error.message === 'Failed to fetch' || /failed to fetch|networkerror|network request failed/i.test(String(error.message || ''))) {
    return 'Error de conexión. Verifica tu internet.'
  }

  // Errores de autenticación (por code snake_case o por texto en inglés).
  // Se resuelven antes del switch de Postgres porque el `code` de Auth no es numérico.
  const authMessage = getAuthErrorMessage(error)
  if (authMessage) return authMessage

  // Código de error PostgreSQL
  if (error.code) {
    switch (error.code) {
      case '23505': // unique_violation
        if (/barcode/i.test(String(error.message || ''))) return "Ya hay un producto con ese código de barras."
        return "Este registro ya existe (valor duplicado)."
      case '23503': // foreign_key_violation
        return "No se puede realizar esta acción porque el registro está relacionado con otros datos."
      case '42P01': // undefined_table
        return "Error de configuración: Tabla no encontrada."
      case '42501': // insufficient_privilege
        return "No tienes permisos para realizar esta acción."
      case '23514': // check_violation — CHECK stock>=0 (mensaje crudo de PG) o RAISE de sobrepago de abonos (S2, mensaje propio)
        // CHECK antiguo de stock_unit (solo unit/box) mientras la migración 20261212 no está aplicada.
        if (isStockUnitCheckError(error)) {
          return "Esta unidad de conteo aún no está habilitada en tu cuenta. Elige «Unidad / pieza» o «Caja» por ahora."
        }
        return (error.message && !/check constraint|violates/i.test(error.message))
          ? error.message
          : "El stock no puede quedar en negativo. Revisa la cantidad disponible."
      case '53400': // configuration_limit_exceeded — límite del plan server-side (P1.11)
        return error.message || "Has alcanzado un límite de tu plan. Pasa a Negocio o Élite para ampliarlo."
      case 'P0010': // período cerrado (S5)
        return error.message || "Ese período está cerrado. No puedes registrar ni editar movimientos con esa fecha."
      default:
        // Mensaje técnico en desarrollo, genérico en producción
        return import.meta.env.DEV
          ? `Error técnico (${error.code}): ${error.message}`
          : "Ocurrió un error al procesar la solicitud."
    }
  }

  // Errores de red o cliente
  if (error.message === 'Failed to fetch') return "Error de conexión. Verifica tu internet."

  const message = error.message || ''
  if (!message) return "Error inesperado"
  // Un error del servidor o de una librería sin traducir (texto en inglés) no se
  // muestra tal cual en producción: se cambia por un genérico en español.
  if (!import.meta.env.DEV && looksEnglish(message)) {
    return "Ocurrió un error al procesar la solicitud."
  }
  return message
}

const ENGLISH_HINT = /\b(the|is|are|was|not|required|invalid|denied|failed|cannot|could not|unable|must|already|does|found|permission|violates|unexpected|missing|error|exceeded|timeout|unauthorized|forbidden|null value|duplicate key|relation|column|function)\b/i
const SPANISH_HINT = /[áéíóúñ¿¡]|\b(el|la|los|las|del|que|para|con|por|una|uno|tu|su|sin|está|hay|puedes|se)\b/i

/** ¿El texto parece inglés? (ASCII, palabras típicas en inglés y ninguna señal de español). */
export function looksEnglish(text) {
  const t = String(text || '')
  if (!t.trim()) return false
  return ENGLISH_HINT.test(t) && !SPANISH_HINT.test(t)
}

/**
 * ¿El error indica que el correo aún no está confirmado? Se usa en Login para
 * ofrecer reenviar el enlace de confirmación (supabase.auth.resend).
 */
export const isEmailNotConfirmedError = (error) => {
  if (!error) return false
  if (error.code === 'email_not_confirmed') return true
  return typeof error.message === 'string' && /email not confirmed/i.test(error.message)
}
