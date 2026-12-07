import { useState } from 'react'
import { Navigate, useNavigate, useParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { RoleEditor } from '@/components/config/role/RoleEditor'
import { useBusiness } from '@/context/BusinessContext'
import { useSession } from '@/hooks/useSession'
import { createRole, getPermissions, getRoles, updateRole } from '@/services/team'
import { readLocalCache, writeLocalCache } from '@/offline/localCache'

export const ROLES_TAB_PATH = '/cuenta/equipo?tab=roles'

/** Roles + permisos; si no hay red, lo último guardado en este dispositivo. */
async function loadRoleData(uid) {
  try {
    const [roles, permissions] = await Promise.all([getRoles(), getPermissions()])
    writeLocalCache(`roles:list:${uid}`, roles)
    writeLocalCache('roles:permissions', permissions)
    return { roles, permissions }
  } catch (error) {
    const roles = readLocalCache(`roles:list:${uid}`)
    const permissions = readLocalCache('roles:permissions')
    if (roles && permissions) return { roles, permissions }
    throw error
  }
}

function PageSkeleton() {
  return (
    <div className="space-y-6" aria-hidden="true">
      <Skeleton className="h-10 w-44" />
      <Skeleton className="h-9 w-64" />
      <div className="grid gap-4 sm:grid-cols-2">
        <Skeleton className="h-11" />
        <Skeleton className="h-11" />
      </div>
      <div className="grid gap-2.5 sm:grid-cols-2">
        {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-14 rounded-xl" />)}
      </div>
    </div>
  )
}

/** /cuenta/equipo/roles/nuevo y /cuenta/equipo/roles/:id (los roles de sistema son solo lectura). */
export default function RolePage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { session } = useSession()
  const { businessId, isOwner } = useBusiness()
  const uid = session?.user?.id
  const [saving, setSaving] = useState(false)

  const dataQuery = useQuery({
    queryKey: ['team-roles', uid],
    queryFn: () => loadRoleData(uid),
    enabled: Boolean(uid),
    staleTime: 0,
    meta: { silent: true },
  })

  const goBack = () => navigate(ROLES_TAB_PATH)

  // Crear roles es cosa del titular: un miembro con team.manage solo consulta.
  if (!id && !isOwner) return <Navigate to={ROLES_TAB_PATH} replace />

  if (dataQuery.isLoading || !uid) return <PageSkeleton />

  if (dataQuery.isError || !dataQuery.data) {
    return (
      <div className="space-y-4 py-10 text-center">
        <p className="text-sm text-muted-foreground">No se pudieron cargar los roles. Revisa tu conexión e inténtalo de nuevo.</p>
        <div className="flex justify-center gap-2">
          <Button variant="outline" className="h-11" onClick={goBack}>Volver</Button>
          <Button className="h-11" onClick={() => dataQuery.refetch()}>Reintentar</Button>
        </div>
      </div>
    )
  }

  const { roles, permissions } = dataQuery.data
  const role = id ? roles.find((r) => r.id === id) : null

  if (id && !role) {
    return (
      <div className="space-y-4 py-10 text-center">
        <p className="text-sm text-muted-foreground">No encontramos este rol. Puede que ya se haya eliminado.</p>
        <Button variant="outline" className="h-11" onClick={goBack}>Volver a plantillas de rol</Button>
      </div>
    )
  }

  const readOnly = Boolean(role?.is_system) || !isOwner

  const handleSave = async ({ name, description, permissionIds }) => {
    if (!role && !businessId) {
      toast.error('No se pudo identificar el negocio. Recarga la página e inténtalo de nuevo.')
      return
    }
    setSaving(true)
    try {
      if (role) {
        await updateRole(role.id, { name, description, permissionIds })
        toast.success('Rol actualizado correctamente')
      } else {
        await createRole({ name, description, permissionIds, owner_id: businessId })
        toast.success('Rol creado correctamente')
      }
      await queryClient.invalidateQueries({ queryKey: ['team-roles'] })
      goBack()
    } catch {
      toast.error('No se pudo guardar el rol. Inténtalo de nuevo.')
      setSaving(false)
    }
  }

  return (
    <RoleEditor
      key={role?.id || 'nuevo'}
      role={role}
      permissions={permissions}
      readOnly={readOnly}
      saving={saving}
      onSave={handleSave}
      onCancel={goBack}
    />
  )
}
