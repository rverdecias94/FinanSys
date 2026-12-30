/* eslint-disable react/prop-types */
import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { MonitorSmartphone, Pencil, Check, X } from 'lucide-react'
import { toast } from 'sonner'
import { supabase } from '@/config/supabase'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { ResponsiveListing } from '@/components/common/ResponsiveListing'
import { ListingRowsSkeleton } from '@/components/common/pageSkeletons'
import { useSession } from '@/hooks/useSession'
import { getSecuritySettings, listMySessions, renameSession, revokeSession } from '@/services/sessions'
import { sessionLastSeen, sessionConnectedSince } from '@/utils/sessionTime'

export const MY_SESSIONS_KEY = 'my-sessions'
export const MY_SESSIONS_LIST_KEY = 'my-sessions-list'

const deviceName = (row) => row.device_name || row.device_label || 'Dispositivo sin nombre'

function Notice({ children }) {
  return <p className="rounded-lg border bg-muted/30 p-4 text-sm text-muted-foreground">{children}</p>
}

function DeviceRow({
  row, busy, onClose,
  editing, editValue, savingName, onEditValue, onStartEdit, onCancelEdit, onSaveName,
}) {
  return (
    <div className="flex flex-col gap-3 rounded-lg border p-4 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
          <MonitorSmartphone className="h-5 w-5" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          {editing ? (
            <form
              className="flex items-center gap-1.5"
              onSubmit={(e) => { e.preventDefault(); onSaveName() }}
            >
              <Input
                value={editValue}
                onChange={(e) => onEditValue(e.target.value)}
                maxLength={60}
                autoFocus
                disabled={savingName}
                aria-label="Nombre del dispositivo"
                placeholder={row.device_label || 'Dispositivo'}
                className="h-9"
              />
              <Button
                type="submit" size="icon" variant="ghost" className="h-9 w-9 shrink-0"
                disabled={savingName} aria-label="Guardar nombre"
              >
                <Check className="h-4 w-4" aria-hidden="true" />
              </Button>
              <Button
                type="button" size="icon" variant="ghost" className="h-9 w-9 shrink-0"
                disabled={savingName} aria-label="Cancelar" onClick={onCancelEdit}
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </Button>
            </form>
          ) : (
            <div className="flex items-center gap-1.5">
              <p className="break-words text-sm font-medium">{deviceName(row)}</p>
              <button
                type="button" onClick={onStartEdit} disabled={busy}
                aria-label={`Renombrar ${deviceName(row)}`}
                className="shrink-0 rounded p-0.5 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          )}
          <p className="text-xs text-muted-foreground">{sessionLastSeen(row.last_seen_at)}</p>
          {sessionConnectedSince(row.created_at) && (
            <p className="text-xs text-muted-foreground">Conectado: {sessionConnectedSince(row.created_at)}</p>
          )}
        </div>
      </div>
      <div className="flex shrink-0 border-t pt-3 sm:border-0 sm:pt-0">
        {row.is_current ? (
          <Badge variant="secondary">este dispositivo</Badge>
        ) : (
          <Button
            type="button" variant="outline" size="sm" className="h-11 w-full text-destructive sm:h-9 sm:w-auto"
            disabled={busy} aria-label={`Cerrar esta sesión: ${deviceName(row)}`} onClick={() => onClose([row])}
          >
            Cerrar esta sesión
          </Button>
        )}
      </div>
    </div>
  )
}

/** Sesiones abiertas de la cuenta propia: ver dónde está conectada y cerrar las demás. */
export function DevicesPanel() {
  const { session } = useSession()
  const userId = session?.user?.id
  const queryClient = useQueryClient()
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [editingId, setEditingId] = useState(null)
  const [editValue, setEditValue] = useState('')
  const [savingName, setSavingName] = useState(false)

  const sessionsQuery = useQuery({
    queryKey: [MY_SESSIONS_KEY, userId],
    queryFn: listMySessions,
    enabled: !!userId,
    staleTime: 0,
    refetchOnMount: 'always',
    retry: false,
    meta: { silent: true },
  })

  // Autorecarga en vivo: un nuevo dispositivo (INSERT) o un cierre (UPDATE de revoked_at) refresca la
  // lista sin que el usuario tenga que recargar. La RLS de active_sessions acota a las filas propias.
  useEffect(() => {
    if (!userId) return undefined
    const channel = supabase
      .channel(`my-sessions-${userId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'active_sessions', filter: `user_id=eq.${userId}` },
        () => { queryClient.invalidateQueries({ queryKey: [MY_SESSIONS_KEY, userId] }) }
      )
      .subscribe()
    return () => { supabase.removeChannel(channel) }
  }, [userId, queryClient])
  const { data: settings } = useQuery({
    queryKey: ['security-settings', userId],
    queryFn: getSecuritySettings,
    enabled: !!userId,
  })

  const rows = sessionsQuery.data || []
  const others = rows.filter((row) => !row.is_current)
  const used = rows.length
  const cap = settings?.cap

  const startEdit = (row) => { setEditingId(row.id); setEditValue(row.device_name || '') }
  const cancelEdit = () => { setEditingId(null); setEditValue('') }
  const saveName = async () => {
    setSavingName(true)
    try {
      await renameSession(editingId, editValue)
      toast.success('Nombre guardado')
      setEditingId(null)
      setEditValue('')
      void sessionsQuery.refetch()
    } catch {
      toast.error('No se pudo cambiar el nombre')
    } finally {
      setSavingName(false)
    }
  }

  const close = async (targets) => {
    setBusy(true)
    const results = await Promise.allSettled(targets.map((row) => revokeSession(row.id)))
    const failed = targets.filter((_, i) => results[i].status === 'rejected')
    if (failed.length) toast.error(`No se pudo cerrar: ${failed.map(deviceName).join(', ')}`)
    else toast.success(targets.length > 1 ? 'Sesiones cerradas' : 'Sesión cerrada')
    setBusy(false)
    setConfirmOpen(false)
    // Sin await: sin red la consulta queda en pausa y dejaría el diálogo colgado.
    void sessionsQuery.refetch()
  }

  let body
  if (used === 0) {
    if (sessionsQuery.fetchStatus === 'paused') {
      body = <Notice>Sin conexión. Conéctate a internet para ver tus dispositivos.</Notice>
    } else if (sessionsQuery.isPending) {
      body = (
        <div role="status" aria-label="Cargando dispositivos">
          <ListingRowsSkeleton rows={2} />
        </div>
      )
    } else {
      body = <Notice>La lista de dispositivos no está disponible en este momento. Inténtalo más tarde.</Notice>
    }
  } else {
    body = (
      <div className="space-y-4">
        <p className="text-sm" data-testid="devices-usage">
          Estás usando <strong>{cap != null && used <= cap ? `${used} de ${cap}` : used}</strong>
        </p>
        <ResponsiveListing
          // La clave solo cambia si cambian las filas (así un refresco no parpadea); los datos frescos salen de `rows`.
          queryKey={[MY_SESSIONS_LIST_KEY, userId, rows.map((r) => r.id).join()]}
          queryFn={async ({ page, pageSize }) => ({
            data: rows.slice((page - 1) * pageSize, page * pageSize),
            count: rows.length,
          })}
          getItemKey={(row) => row.id}
          renderItem={(item) => {
            const r = rows.find((x) => x.id === item.id) || item
            return (
              <DeviceRow
                row={r} busy={busy} onClose={close}
                editing={editingId === r.id} editValue={editValue} savingName={savingName}
                onEditValue={setEditValue} onStartEdit={() => startEdit(r)}
                onCancelEdit={cancelEdit} onSaveName={saveName}
              />
            )
          }}
          showSummary={false}
        />
        {others.length === 0 && (
          <p className="text-sm text-muted-foreground">Solo tienes este dispositivo conectado.</p>
        )}
        {others.length >= 2 && (
          <Button
            type="button" variant="outline" className="h-11 w-full text-destructive sm:w-auto"
            disabled={busy} onClick={() => setConfirmOpen(true)}
          >
            Cerrar las demás sesiones
          </Button>
        )}
      </div>
    )
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Dispositivos conectados</CardTitle>
        <CardDescription>Cierra las sesiones que no reconozcas o ya no uses.</CardDescription>
      </CardHeader>
      <CardContent>{body}</CardContent>
      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title="¿Cerrar las demás sesiones?"
        description="Los otros dispositivos tendrán que volver a iniciar sesión. Este seguirá conectado."
        confirmText="Cerrar las demás"
        tone="destructive"
        loading={busy}
        onConfirm={() => close(others)}
      />
    </Card>
  )
}
