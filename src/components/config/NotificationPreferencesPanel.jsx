import { useMemo } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { RotateCcw, Volume2, VolumeX } from 'lucide-react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Switch } from '@/components/ui/switch'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { useBusiness } from '@/context/BusinessContext'
import { useNotifications } from '@/context/NotificationsContext'
import { getNotificationPreferences, saveNotificationPreferences } from '@/services/notificationsCenter'
import { isSystemAdmin } from '@/services/permissions'
import { isNotificationTypeEnabled, listConfigurableGroups } from '@/utils/notificationTypes'
import { playNotificationSound, unlockNotificationAudio } from '@/utils/notificationSound'

/**
 * Un switch por tipo de aviso (agrupados) + sonido de la cuenta (todos los dispositivos).
 * Solo el titular guarda los tipos; los productores (triggers/RPC) consultan esas preferencias.
 */
export function NotificationPreferencesPanel() {
  const { businessId, isOwner, permissions } = useBusiness()
  const { available, soundEnabled, setSoundEnabled } = useNotifications()
  const queryClient = useQueryClient()
  const key = useMemo(() => ['notification-preferences', businessId], [businessId])

  const prefsQuery = useQuery({
    queryKey: key,
    queryFn: () => getNotificationPreferences({ businessId }),
    enabled: !!businessId && available,
    staleTime: 30_000,
  })
  const adminQuery = useQuery({ queryKey: ['isSystemAdmin'], queryFn: isSystemAdmin, staleTime: 5 * 60_000 })

  const types = useMemo(() => prefsQuery.data?.types || {}, [prefsQuery.data])
  // Solo los grupos de avisos que esta persona puede recibir (según su rol).
  const groups = useMemo(
    () => listConfigurableGroups({
      isAdmin: adminQuery.data === true,
      access: { isOwner, hasPermission: (code) => Array.isArray(permissions) && permissions.includes(code) },
    }),
    [adminQuery.data, isOwner, permissions],
  )

  const save = useMutation({
    mutationFn: (next) => saveNotificationPreferences({ businessId, types: next }),
    onMutate: async (next) => {
      await queryClient.cancelQueries({ queryKey: key })
      const prev = queryClient.getQueryData(key)
      queryClient.setQueryData(key, { types: next })
      return { prev }
    },
    onError: (_e, _next, ctx) => {
      if (ctx?.prev) queryClient.setQueryData(key, ctx.prev)
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: key }),
    meta: { errorMessage: 'No se pudo guardar la preferencia. Inténtalo de nuevo.' },
  })

  const toggle = (id, on) => save.mutate({ ...types, [id]: on })
  const hasCustom = Object.keys(types).length > 0

  const toggleSound = (on) => {
    setSoundEnabled(on)
    if (on) {
      unlockNotificationAudio()
      playNotificationSound()
    }
  }

  if (!available) {
    return (
      <Card>
        <CardContent className="py-8 text-center text-sm text-muted-foreground">
          El centro de notificaciones aún no está activo en tu cuenta.
        </CardContent>
      </Card>
    )
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="flex items-start justify-between gap-4 py-4">
          <div className="flex min-w-0 items-start gap-3">
            <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
              {soundEnabled ? <Volume2 className="h-[18px] w-[18px]" aria-hidden="true" /> : <VolumeX className="h-[18px] w-[18px]" aria-hidden="true" />}
            </span>
            <div className="min-w-0">
              <p className="text-sm font-semibold">Sonido al llegar un aviso</p>
              <p className="text-xs text-muted-foreground">Se guarda en tu cuenta y vale en todos tus dispositivos. Apagado por defecto.</p>
            </div>
          </div>
          <Switch checked={soundEnabled} onCheckedChange={toggleSound} aria-label="Sonido de notificaciones" className="mt-1" />
        </CardContent>
      </Card>

      {prefsQuery.isLoading ? (
        <div className="grid gap-4 lg:grid-cols-2" aria-hidden="true">
          <Skeleton className="h-40 w-full rounded-xl" />
          <Skeleton className="h-40 w-full rounded-xl" />
        </div>
      ) : (
        // Una columna en móvil; dos desde lg, con tarjetas de la misma altura por fila.
        <div className="grid items-stretch gap-4 lg:grid-cols-2">
          {groups.map((g) => (
            <Card key={g.id} className="h-full">
              <CardHeader className="pb-2">
                <CardTitle className="text-base">{g.label}</CardTitle>
                {g.adminOnly && <CardDescription>Solo los ves como administrador del sistema.</CardDescription>}
              </CardHeader>
              <CardContent className="divide-y divide-border/70 pt-0">
                {g.types.map((ty) => {
                  const on = isNotificationTypeEnabled(types, ty.id)
                  return (
                    <div key={ty.id} className="flex items-start justify-between gap-4 py-3 first:pt-1 last:pb-1">
                      <label htmlFor={`np-${ty.id}`} className="min-w-0 flex-1 cursor-pointer">
                        <span className="block text-sm font-medium leading-snug">{ty.label}</span>
                        <span className="mt-0.5 block text-xs text-muted-foreground">{ty.description}</span>
                      </label>
                      <Switch
                        id={`np-${ty.id}`}
                        checked={on}
                        disabled={!isOwner || save.isPending}
                        onCheckedChange={(v) => toggle(ty.id, v)}
                        className="mt-0.5"
                      />
                    </div>
                  )
                })}
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {isOwner && hasCustom && (
        <div className="flex justify-end">
          <Button variant="outline" size="sm" onClick={() => save.mutate({})} disabled={save.isPending}>
            <RotateCcw className="mr-2 h-4 w-4" aria-hidden="true" />
            Restablecer a lo recomendado
          </Button>
        </div>
      )}
    </div>
  )
}
