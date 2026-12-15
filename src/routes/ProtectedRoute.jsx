import { useEffect } from 'react'
import { Navigate, Outlet } from 'react-router-dom'
import { toast } from 'sonner'
import { useQuery } from '@tanstack/react-query'
import { useSession } from '@/hooks/useSession'
import { usePermissions } from '@/context/PermissionContext'
import { useBusiness } from '@/context/BusinessContext'
import { isSystemAdmin } from '@/services/permissions'
import { FullPageSkeleton, PageContentSkeleton } from '@/components/common/pageSkeletons'

export const NO_ACCESS_MESSAGE = 'No tienes acceso a esa sección'

/** Avisa una sola vez (id fijo: ni StrictMode ni rebotes seguidos apilan toasts) y vuelve al inicio. */
function DeniedRedirect() {
  useEffect(() => {
    toast.error(NO_ACCESS_MESSAGE, { id: 'route-denied' })
  }, [])
  return <Navigate to="/" replace />
}

/**
 * Protected Route with RBAC support
 *
 * @param {string} requiredPermission - Code of permission required to access route
 */
export default function ProtectedRoute({ requiredPermission, systemAdminOnly }) {
  const { session, loading: sessionLoading } = useSession()
  const { hasPermission, loading: permLoading, isOwner } = usePermissions()
  const { loading: businessLoading } = useBusiness()

  const adminQuery = useQuery({
    queryKey: ['isSystemAdmin'],
    queryFn: isSystemAdmin,
    enabled: !!session && systemAdminOnly,
    staleTime: 5 * 60 * 1000
  })

  if (sessionLoading || permLoading || businessLoading || (systemAdminOnly && adminQuery.isLoading)) {
    // Ruta anidada (ya hay sidebar): skeleton de contenido.
    // Ruta raíz de auth: skeleton a pantalla completa.
    return requiredPermission || systemAdminOnly
      ? <PageContentSkeleton />
      : <FullPageSkeleton />
  }

  if (!session) {
    return <Navigate to="/login" replace />
  }

  if (systemAdminOnly && !adminQuery.data) {
    return <DeniedRedirect />
  }

  if (requiredPermission) {
    if (isOwner) return <Outlet />
    if (!hasPermission(requiredPermission)) {
      return <DeniedRedirect />
    }
  }

  return <Outlet />
}
