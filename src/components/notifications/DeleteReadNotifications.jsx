import { useState } from 'react'
import { Trash2 } from 'lucide-react'
import { useNotifications } from '@/context/NotificationsContext'
import { cn } from '@/lib/utils'

/**
 * «Borrar leídas» con confirmación en línea (sin diálogo: vive dentro del popover/hoja de la
 * campana, donde un modal encima pelea por el foco). Solo el titular; se oculta si no hay leídas.
 * La bandeja es compartida: borrar quita esos avisos para todo el equipo.
 */
export function DeleteReadNotifications({ className }) {
  const { canDeleteRead, readCount, deleteRead, deletingRead } = useNotifications()
  const [confirming, setConfirming] = useState(false)

  if (!canDeleteRead || readCount === 0) return null

  const label = readCount === 1 ? '1 leída' : `${readCount} leídas`

  if (confirming) {
    return (
      <div
        role="group"
        aria-label="Confirmar borrado de notificaciones leídas"
        className={cn('flex flex-wrap items-center justify-between gap-2', className)}
      >
        <p className="min-w-0 text-xs text-muted-foreground">
          ¿Borrar {label}? Se quitan para todo el equipo.
        </p>
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => setConfirming(false)}
            disabled={deletingRead}
            className="inline-flex h-9 items-center rounded-lg px-3 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={() => { deleteRead(); setConfirming(false) }}
            disabled={deletingRead}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-destructive px-3 text-xs font-medium text-destructive-foreground transition-colors hover:bg-destructive/90"
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
            Borrar
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className={cn('flex items-center justify-end', className)}>
      <button
        type="button"
        onClick={() => setConfirming(true)}
        className="inline-flex h-9 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
      >
        <Trash2 className="h-4 w-4" aria-hidden="true" />
        Borrar leídas ({readCount})
      </button>
    </div>
  )
}
