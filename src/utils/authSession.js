/** Claim `session_id` del token de acceso, o null si no hay sesión o el token es ilegible. */
export function getAuthSessionId(session) {
  try {
    const payload = session.access_token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')
    const id = JSON.parse(atob(payload)).session_id
    return typeof id === 'string' && id ? id : null
  } catch {
    return null
  }
}
