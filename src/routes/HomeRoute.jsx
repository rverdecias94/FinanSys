import { Navigate } from 'react-router-dom'
import { usePermissions } from '@/context/PermissionContext'

/** ¿Debe esta persona aterrizar en el Mostrador en vez del Panel General? (Cajero: pos.use sin dashboard.view). */
export function landsOnCounter({ isOwner, hasPermission }) {
  return !isOwner && hasPermission('pos.use') && !hasPermission('dashboard.view')
}

/**
 * Ruta «/»: un Cajero (miembro con pos.use y sin dashboard.view) va directo al Mostrador;
 * el resto ve el Panel General. Mientras cargan los permisos no se decide nada.
 */
export default function HomeRoute({ children }) {
  const { isOwner, hasPermission, loading } = usePermissions()
  if (!loading && landsOnCounter({ isOwner, hasPermission })) {
    return <Navigate to="/mostrador" replace />
  }
  return children
}
